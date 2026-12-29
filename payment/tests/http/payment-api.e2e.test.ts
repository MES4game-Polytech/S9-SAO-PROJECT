import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { TestApp } from '../support/http-test-app.js';
import { alice, bearer, bob, createTestApp } from '../support/http-test-app.js';

/**
 * Le même parcours que `check-payment.sh`, mais rejouable sans Docker, sans
 * service `auth` et en quelques centaines de millisecondes. Ce qui n'est vérifié
 * ICI que par accident ne le sera jamais ailleurs : la liste ci-dessous reprend
 * point par point les attentes du script de conformité.
 */
describe('API payment (e2e, bordure HTTP)', () => {
  let test: TestApp;
  const ALICE = alice();
  const BOB = bob();

  const http = (): request.Agent => request(test.app.getHttpServer());

  beforeAll(async () => {
    test = await createTestApp();
  });

  afterAll(async () => {
    await test.app.close();
  });

  beforeEach(() => {
    test.payments.clear();
    test.events.published.length = 0;
  });

  const post = (body: unknown, token: string = bearer(ALICE)) =>
    http().post('/api/v1/payments').set('Authorization', token).send(body as request.Request);

  it('refuse une requête sans jeton', async () => {
    await http().get('/api/v1/payments').expect(401);
    // `post()` pose un jeton par défaut : ici c'est justement son absence qu'on
    // vérifie, donc l'appel part sans en-tête d'authentification.
    await http().post('/api/v1/payments').send({ referenceId: 'ref-1', amountCents: 100 }).expect(401);
  });

  it('crée un paiement : 201, Location et corps conforme au contrat', async () => {
    const response = await post({ referenceId: 'ref-1', amountCents: 4200 }).expect(201);

    expect(response.headers.location).toBe(`/api/v1/payments/${response.body.id}`);
    expect(response.body).toMatchObject({
      referenceId: 'ref-1',
      userId: ALICE,
      amountCents: 4200,
      currency: 'EUR',
      status: 'SUCCEEDED',
    });
    expect(response.body.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Date(response.body.createdAt).toISOString()).toBe(response.body.createdAt);
    // `failureReason` n'est pas dans le contrat : il ne fuit pas vers l'hôte.
    expect(response.body.failureReason).toBeUndefined();
  });

  it('rejoue le même POST : 200 avec le même identifiant, et un seul événement', async () => {
    const first = await post({ referenceId: 'ref-idem', amountCents: 4200 }).expect(201);
    const replay = await post({ referenceId: 'ref-idem', amountCents: 4200 }).expect(200);

    expect(replay.body.id).toBe(first.body.id);
    expect(test.events.published.filter((event) => event.type === 'payment.succeeded')).toHaveLength(1);
  });

  it('force l’échec avec simulate=fail, et le dit dans le stream', async () => {
    const response = await post({
      referenceId: 'ref-fail',
      amountCents: 100,
      simulate: 'fail',
    }).expect(201);

    expect(response.body.status).toBe('FAILED');
    expect(test.events.published[0]).toMatchObject({
      type: 'payment.failed',
      payload: { paymentId: response.body.id, reason: expect.any(String) },
    });
  });

  it('publie le requestId de la requête dans l’enveloppe', async () => {
    await post({ referenceId: 'ref-req', amountCents: 100 })
      .set('x-request-id', 'contract-42')
      .expect(201);

    expect(test.events.published[0]).toMatchObject({ requestId: 'contract-42' });
  });

  describe('lecture d’un paiement', () => {
    let id: string;

    beforeEach(async () => {
      const response = await post({ referenceId: 'ref-read', amountCents: 4200 });
      id = response.body.id;
    });

    it('le propriétaire le lit', async () => {
      await http().get(`/api/v1/payments/${id}`).set('Authorization', bearer(ALICE)).expect(200);
    });

    it('un admin le lit aussi', async () => {
      await http()
        .get(`/api/v1/payments/${id}`)
        .set('Authorization', bearer(BOB, 'admin'))
        .expect(200);
    });

    it('un autre utilisateur reçoit 403', async () => {
      await http().get(`/api/v1/payments/${id}`).set('Authorization', bearer(BOB)).expect(403);
    });

    it('un identifiant inconnu répond 404 en problem+json', async () => {
      const response = await http()
        .get('/api/v1/payments/00000000-0000-4000-8000-000000000000')
        .set('Authorization', bearer(ALICE))
        .expect(404);

      expect(response.headers['content-type']).toContain('application/problem+json');
      expect(response.body).toMatchObject({ status: 404, title: 'Payment Not Found' });
    });

    it('un identifiant qui n’est pas un UUID répond 400, pas 500', async () => {
      const response = await http()
        .get('/api/v1/payments/pas-un-uuid')
        .set('Authorization', bearer(ALICE))
        .expect(400);

      expect(response.headers['content-type']).toContain('application/problem+json');
    });
  });

  describe('liste', () => {
    beforeEach(async () => {
      await post({ referenceId: 'ref-a', amountCents: 100 });
      await post({ referenceId: 'ref-b', amountCents: 200 });
      await post({ referenceId: 'ref-c', amountCents: 300 }, bearer(BOB));
    });

    it('rend la forme paginée demandée', async () => {
      const response = await http()
        .get('/api/v1/payments')
        .set('Authorization', bearer(ALICE))
        .expect(200);

      expect(Object.keys(response.body).sort()).toEqual(['items', 'page', 'pageSize', 'total']);
      expect(response.body).toMatchObject({ page: 1, pageSize: 20, total: 2 });
    });

    it('filtrée sur referenceId', async () => {
      const response = await http()
        .get('/api/v1/payments?referenceId=ref-a')
        .set('Authorization', bearer(ALICE))
        .expect(200);

      expect(response.body.items).toHaveLength(1);
      expect(response.body.total).toBe(1);
    });

    it('un utilisateur ne voit pas les paiements d’un autre', async () => {
      const response = await http()
        .get('/api/v1/payments')
        .set('Authorization', bearer(BOB))
        .expect(200);

      expect(response.body.total).toBe(1);
    });

    it('un admin voit tout', async () => {
      const response = await http()
        .get('/api/v1/payments')
        .set('Authorization', bearer(randomUUID(), 'admin'))
        .expect(200);

      expect(response.body.total).toBe(3);
    });

    it('garde la page et son total d’accord', async () => {
      const response = await http()
        .get('/api/v1/payments?page=2&pageSize=1')
        .set('Authorization', bearer(ALICE))
        .expect(200);

      expect(response.body.items).toHaveLength(1);
      expect(response.body.total).toBe(2);
    });

    it('refuse un pageSize au-dessus du contrat', async () => {
      await http()
        .get('/api/v1/payments?pageSize=5000')
        .set('Authorization', bearer(ALICE))
        .expect(400);
    });

    it('refuse un numéro de page démesuré au lieu de scanner la table', async () => {
      await http()
        .get('/api/v1/payments?page=1000001')
        .set('Authorization', bearer(ALICE))
        .expect(400);
    });
  });

  describe('corps de requête', () => {
    it('refuse un montant négatif ou fractionnaire', async () => {
      await post({ referenceId: 'ref-x', amountCents: -5 }).expect(400);
      await post({ referenceId: 'ref-x', amountCents: 1.5 }).expect(400);
    });

    it('refuse un montant absent ou une référence vide', async () => {
      await post({ referenceId: 'ref-x' }).expect(400);
      await post({ referenceId: '', amountCents: 10 }).expect(400);
    });

    it('refuse une devise qui n’a pas trois lettres', async () => {
      await post({ referenceId: 'ref-x', amountCents: 10, currency: 'euros' }).expect(400);
    });

    it('refuse un userId passé dans le corps', async () => {
      // Le contrat ne définit pas ce champ : le payeur se lit dans le jeton.
      // L'accepter serait laisser un client payer « au nom de » n'importe qui.
      const response = await post({
        referenceId: 'ref-x',
        amountCents: 10,
        userId: BOB,
      }).expect(400);

      expect(response.body.detail).toContain('userId');
    });
  });
});
