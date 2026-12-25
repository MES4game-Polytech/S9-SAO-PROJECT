import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import { config } from '../../src/config.js';
import { bearer } from '../support/http-test-app.js';

/**
 * Scénario de bout en bout sur la vraie application : `AppModule`, PostgreSQL,
 * Redis, et un faux `payment` sur le port annoncé par la configuration.
 *
 * C'est le seul test qui prouve que le graphe d'injection entier se construit et
 * que les adaptateurs réels tiennent debout ensemble — les suites unitaires
 * branchent des fakes, celle-ci ne branche rien.
 *
 * Il ne tourne que sur demande explicite, parce qu'il exige les deux services :
 *
 *   docker run -d --name sub-db -e POSTGRES_USER=polybird -e POSTGRES_PASSWORD=polybird \
 *     -e POSTGRES_DB=subscriptions -p 5433:5432 postgres:17-alpine
 *   docker run -d -p 6379:6379 redis:7-alpine
 *   DATABASE_URL=postgresql://polybird:polybird@localhost:5433/subscriptions \
 *     npx prisma migrate deploy
 *   BOOT_TEST=1 npm run test:e2e
 */
const describeBoot = process.env.BOOT_TEST === '1' ? describe : describe.skip;

// Le faux `payment` écoute là où la configuration dit de l'appeler, et nulle part
// ailleurs : c'est vitest.e2e.config.ts qui fixe ce port, distinct de celui de la
// suite d'adaptateur, pour que les deux tournent sans se marcher dessus.
const PAYMENT_PORT = Number(new URL(config.PAYMENT_URL).port);

describeBoot('Démarrage réel (AppModule + PostgreSQL + Redis)', () => {
  let app: Awaited<ReturnType<typeof bootstrap>>;
  let paymentStub: Server;

  async function bootstrap() {
    // Même composition qu'en production : helmet, corrélation, logs, docs.
    return createApp();
  }

  beforeAll(async () => {
    paymentStub = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        res.writeHead(201, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            id: `pay-${randomUUID()}`,
            status: 'SUCCEEDED',
            amountCents: 499,
            currency: 'EUR',
          }),
        );
      });
    });

    await new Promise<void>((resolve) => paymentStub.listen(PAYMENT_PORT, '127.0.0.1', resolve));

    app = await bootstrap();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolve) => {
      paymentStub.close(() => resolve());
    });
  });

  const http = (): request.Agent => request(app.getHttpServer());

  it('répond à la liveness sans dépendance', async () => {
    const response = await http().get('/health').expect(200);

    expect(response.body).toEqual({ status: 'ok', service: 'subscription' });
  });

  it('déclare la readiness vérifiée : base et bus joignables', async () => {
    const response = await http().get('/ready').expect(200);

    expect(response.body).toMatchObject({
      status: 'ok',
      checks: { database: { status: 'ok' }, events: { status: 'ok' } },
    });
  });

  it('joue le parcours complet : souscription, paiement, activation, annulation', async () => {
    const userId = randomUUID();

    const created = await http()
      .post('/api/v1/subscriptions')
      .set('Authorization', bearer(userId))
      .send({ plan: 'PREMIUM_MONTHLY' })
      .expect(201);

    expect(created.body).toMatchObject({ userId, status: 'ACTIVE', priceCents: 499 });
    expect(created.headers.location).toContain(`/api/v1/subscriptions/${created.body.id}`);

    // Un second essai pendant que le premier est actif : la règle tient, et en
    // base par-dessus le cas d'usage (index unique partiel).
    await http()
      .post('/api/v1/subscriptions')
      .set('Authorization', bearer(userId))
      .send({ plan: 'PREMIUM_YEARLY' })
      .expect(409);

    const listed = await http()
      .get('/api/v1/subscriptions')
      .set('Authorization', bearer(userId))
      .expect(200);
    expect(listed.body.total).toBe(1);

    await http()
      .post(`/api/v1/subscriptions/${created.body.id}/cancel`)
      .set('Authorization', bearer(userId))
      .expect(200);

    // Les deux faits doivent être dans le stream, avec l'enveloppe du contrat.
    await new Promise((resolve) => setTimeout(resolve, 500));

    const { createClient } = await import('redis');
    const probe = createClient({ url: config.REDIS_URL });
    probe.on('error', () => undefined);
    await probe.connect();

    const range = (await probe.xRange(config.EVENTS_STREAM, '-', '+')) ?? [];
    const mine = range
      .map((entry) => JSON.parse((entry.message as { event?: string }).event ?? '{}') as { type?: string })
      .map((envelope) => envelope.type)
      .filter((type) => type?.startsWith('subscription.'));

    expect(mine).toContain('subscription.activated');
    expect(mine).toContain('subscription.cancelled');

    await probe.quit();
  });

  it('sert sa documentation sur /docs', async () => {
    const response = await http().get('/docs/').expect(200);

    // Le titre est personnalisé : on vérifie la interface Swagger elle-même.
    expect(response.text).toContain('swagger-ui');
    expect(response.text).toContain('PolyBird — subscription');
  });

  it('rend une erreur métier en problem+json avec l’identifiant de corrélation', async () => {
    const response = await http()
      .get(`/api/v1/subscriptions/${randomUUID()}`)
      .set('Authorization', bearer(randomUUID()))
      .set('x-request-id', 'demo-correlation')
      .expect(404);

    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.headers['x-request-id']).toBe('demo-correlation');
    expect(response.body).toMatchObject({
      type: 'https://polybird/errors/subscription-not-found',
      status: 404,
      requestId: 'demo-correlation',
    });
  });
});
