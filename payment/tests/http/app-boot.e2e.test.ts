import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import { config } from '../../src/config.js';
import { bearer } from '../support/http-test-app.js';

/**
 * Scénario de bout en bout sur la vraie application : `AppModule`, PostgreSQL,
 * Redis, la documentation servie. C'est le seul test qui prouve que le graphe
 * d'injection entier se construit et que les adaptateurs réels tiennent debout
 * ensemble — les suites unitaires branchent des fakes, celle-ci ne branche rien.
 *
 * Il ne tourne que sur demande explicite, parce qu'il exige les deux services :
 *
 *   docker compose up -d payment-db redis
 *   DATABASE_URL=postgresql://polybird:polybird@localhost:5434/payments npx prisma migrate deploy
 *   DATABASE_URL=… TEST_DATABASE_URL=… npm run test:e2e
 */
const describeBoot = process.env.BOOT_TEST === '1' ? describe : describe.skip;

describeBoot('Démarrage réel (AppModule + PostgreSQL + Redis)', () => {
  let app: Awaited<ReturnType<typeof createApp>>;

  beforeAll(async () => {
    // Même composition qu'en production : helmet, corrélation, logs, docs.
    app = await createApp();
    // Sans `init()`, le graphe n'est pas encore démarré : les modules se
    // construisent (et donc la connexion à la base) à ce moment-là.
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const http = (): request.Agent => request(app.getHttpServer());

  it('répond à la liveness sans dépendance', async () => {
    const response = await http().get('/health').expect(200);

    // Le contrat se contente de `{ status: "ok", service }` — et le script de
    // conformité ne regarde que le code. Rien de plus ici, pour ne pas laisser
    // un hôte s'appuyer sur un champ qui n'existe pas dans l'accord.
    expect(response.body).toEqual({ status: 'ok', service: 'payment' });
  });

  it('déclare la readiness vérifiée : base et bus joignables', async () => {
    const response = await http().get('/ready').expect(200);

    expect(response.body).toMatchObject({
      status: 'ok',
      checks: { database: { status: 'ok' }, events: { status: 'ok' } },
    });
  });

  it('joue le parcours complet : paiement, rejeu, liste, fait publié', async () => {
    const userId = randomUUID();
    const referenceId = `boot-${randomUUID()}`;

    const created = await http()
      .post('/api/v1/payments')
      .set('Authorization', bearer(userId))
      .set('x-request-id', 'boot-run')
      .send({ referenceId, amountCents: 4200 })
      .expect(201);

    expect(created.body).toMatchObject({
      userId,
      referenceId,
      status: 'SUCCEEDED',
      currency: 'EUR',
    });

    const replay = await http()
      .post('/api/v1/payments')
      .set('Authorization', bearer(userId))
      .send({ referenceId, amountCents: 4200 })
      .expect(200);
    expect(replay.body.id).toBe(created.body.id);

    // Un autre utilisateur, la même référence : deux paiements distincts.
    await http()
      .post('/api/v1/payments')
      .set('Authorization', bearer(randomUUID()))
      .send({ referenceId, amountCents: 4200 })
      .expect(201);

    await http()
      .get(`/api/v1/payments/${created.body.id}`)
      .set('Authorization', bearer(userId))
      .expect(200);

    const listed = await http()
      .get(`/api/v1/payments?referenceId=${referenceId}`)
      .set('Authorization', bearer(userId))
      .expect(200);
    expect(listed.body.total).toBe(1);

    // Le fait doit être dans le stream, avec l'enveloppe et le requestId.
    await new Promise((resolve) => setTimeout(resolve, 300));

    const { createClient } = await import('redis');
    const probe = createClient({ url: config.REDIS_URL });
    probe.on('error', () => undefined);
    await probe.connect();

    const range = (await probe.xRange(config.EVENTS_STREAM, '-', '+')) ?? [];
    const envelopes = range
      .map((entry) => JSON.parse((entry.message as { event?: string }).event ?? '{}') as Record<string, unknown>)
      .filter((envelope) => String(envelope.type ?? '').startsWith('payment.'));

    expect(envelopes.map((envelope) => envelope.type)).toContain('payment.succeeded');
    // `check-payment.sh` vérifie que le x-request-id de la requête traverse
    // jusqu'à l'enveloppe : c'est ce qui relie un paiement à une trace.
    expect(
      envelopes.some(
        (envelope) =>
          envelope.requestId === 'boot-run' &&
          (envelope.payload as { referenceId?: string }).referenceId === referenceId,
      ),
    ).toBe(true);

    await probe.quit();
  });

  it('sert sa documentation sur /docs', async () => {
    const response = await http().get('/docs/').expect(200);

    expect(response.text).toContain('swagger-ui');
    expect(response.text).toContain('PolyBird — payment');
  });

  it('rend une erreur métier en problem+json avec l’identifiant de corrélation', async () => {
    const response = await http()
      .get(`/api/v1/payments/${randomUUID()}`)
      .set('Authorization', bearer(randomUUID()))
      .set('x-request-id', 'demo-correlation')
      .expect(404);

    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.headers['x-request-id']).toBe('demo-correlation');
    expect(response.body).toMatchObject({
      type: 'https://polybird/errors/payment-not-found',
      status: 404,
      requestId: 'demo-correlation',
    });
  });
});
