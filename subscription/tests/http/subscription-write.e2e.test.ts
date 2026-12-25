import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { PaymentUnavailable } from '../../src/contexts/subscription/domain/payment-gateway.js';
import { Subscription } from '../../src/contexts/subscription/domain/subscription.js';
import type { TestApp } from '../support/http-test-app.js';
import { bearer, createTestApp } from '../support/http-test-app.js';

describe('Écriture sur l’API subscription (e2e)', () => {
  let test: TestApp;

  beforeAll(async () => {
    test = await createTestApp();
  });

  afterAll(async () => {
    await test.app.close();
  });

  beforeEach(() => {
    test.subscriptions.clear();
    test.events.published.length = 0;
    test.payments.calls.length = 0;
    test.payments.nextOutcome = { status: 'SUCCEEDED', paymentId: 'pay-test-1' };
  });

  const http = (): request.Agent => request(test.app.getHttpServer());

  async function seedActive(userId: string): Promise<Subscription> {
    const subscription = Subscription.create({ userId, plan: 'PREMIUM_MONTHLY' });
    await test.subscriptions.create(subscription);
    subscription.activate('pay-seed');
    await test.subscriptions.save(subscription, 'PENDING');

    return subscription;
  }

  describe('POST /api/v1/subscriptions', () => {
    it('crée, paie et active : 201, Location et événement publié', async () => {
      const userId = randomUUID();

      const response = await http()
        .post('/api/v1/subscriptions')
        .set('Authorization', bearer(userId))
        .send({ plan: 'PREMIUM_MONTHLY' })
        .expect(201);

      expect(response.headers.location).toBe(`/api/v1/subscriptions/${response.body.id}`);
      expect(response.body).toMatchObject({
        userId,
        plan: 'PREMIUM_MONTHLY',
        status: 'ACTIVE',
        priceCents: 499,
        currency: 'EUR',
        paymentId: 'pay-test-1',
      });
      expect(response.body.startsAt).not.toBeNull();
      expect(response.body.endsAt).not.toBeNull();

      expect(test.events.published.map((event) => event.type)).toEqual(['subscription.activated']);
      expect(test.events.published[0]?.payload).toMatchObject({
        subscriptionId: response.body.id,
        userId,
        plan: 'PREMIUM_MONTHLY',
      });
    });

    it('propage le jeton de l’appelant à payment', async () => {
      const userId = randomUUID();

      await http()
        .post('/api/v1/subscriptions')
        .set('Authorization', bearer(userId, 'admin'))
        .send({ plan: 'PREMIUM_YEARLY' })
        .expect(201);

      // payment identifie le payeur d'après le JWT présenté : c'est bien celui de
      // l'appelant qui part, et le prix est calculé côté serveur.
      expect(test.payments.calls[0]).toEqual({
        referenceId: expect.any(String),
        userId,
        amountCents: 4999,
        currency: 'EUR',
      });
    });

    it('un paiement refusé reste une création : 201 avec FAILED, aucun événement', async () => {
      test.payments.nextOutcome = { status: 'FAILED', paymentId: 'pay-2', reason: 'card declined' };

      const response = await http()
        .post('/api/v1/subscriptions')
        .set('Authorization', bearer(randomUUID()))
        .send({ plan: 'PREMIUM_MONTHLY' })
        .expect(201);

      expect(response.body).toMatchObject({ status: 'FAILED', failureReason: 'card declined' });
      expect(test.events.published).toHaveLength(0);
    });

    it('payment injoignable : 503 en problem+json et abonnement laissé PENDING', async () => {
      const userId = randomUUID();
      test.payments.nextOutcome = new PaymentUnavailable('ref');

      const response = await http()
        .post('/api/v1/subscriptions')
        .set('Authorization', bearer(userId))
        .send({ plan: 'PREMIUM_MONTHLY' })
        .expect(503);

      expect(response.body).toMatchObject({
        type: 'https://polybird/errors/payment-unavailable',
        status: 503,
      });

      // La partie n'est pas perdue : l'issue du paiement est inconnue, pas négative.
      const listed = await http()
        .get('/api/v1/subscriptions')
        .set('Authorization', bearer(userId))
        .expect(200);
      expect(listed.body.items.map((item: { status: string }) => item.status)).toEqual(['PENDING']);
    });

    it('refuse un second abonnement en cours par un 409 métier', async () => {
      const userId = randomUUID();

      await http()
        .post('/api/v1/subscriptions')
        .set('Authorization', bearer(userId))
        .send({ plan: 'PREMIUM_MONTHLY' })
        .expect(201);

      const response = await http()
        .post('/api/v1/subscriptions')
        .set('Authorization', bearer(userId))
        .send({ plan: 'PREMIUM_YEARLY' })
        .expect(409);

      expect(response.body.type).toBe('https://polybird/errors/subscription-already-pending-or-active');
    });

    it('refuse un plan inconnu et un corps trop bavard', async () => {
      const userId = randomUUID();

      await http()
        .post('/api/v1/subscriptions')
        .set('Authorization', bearer(userId))
        .send({ plan: 'PREMIUM_PERPETUEL' })
        .expect(400);

      // `strip()` : un client qui envoie son propre prix ne doit pas passer.
      await http()
        .post('/api/v1/subscriptions')
        .set('Authorization', bearer(randomUUID()))
        .send({ plan: 'PREMIUM_MONTHLY', priceCents: 1 })
        .expect(400);
    });

    it('refuse de créer sans jeton', async () => {
      await http().post('/api/v1/subscriptions').send({ plan: 'PREMIUM_MONTHLY' }).expect(401);
    });
  });

  describe('POST /api/v1/subscriptions/:id/cancel', () => {
    it('annule un ACTIVE, publie subscription.cancelled', async () => {
      const userId = randomUUID();
      const subscription = await seedActive(userId);

      const response = await http()
        .post(`/api/v1/subscriptions/${subscription.id}/cancel`)
        .set('Authorization', bearer(userId))
        .expect(200);

      expect(response.body).toMatchObject({ status: 'CANCELLED' });
      expect(response.body.cancelledAt).not.toBeNull();
      expect(test.events.published.map((event) => event.type)).toEqual(['subscription.cancelled']);
    });

    it('refuse d’annuler un abonnement qui n’est pas ACTIVE', async () => {
      const userId = randomUUID();
      const pending = Subscription.create({ userId, plan: 'PREMIUM_MONTHLY' });
      await test.subscriptions.create(pending);

      const response = await http()
        .post(`/api/v1/subscriptions/${pending.id}/cancel`)
        .set('Authorization', bearer(userId))
        .expect(409);

      expect(response.body.type).toBe('https://polybird/errors/invalid-subscription-transition');
      expect(test.events.published).toHaveLength(0);
    });

    it('refuse l’annulation par un autre utilisateur, mais l’autorise à un admin', async () => {
      const owner = randomUUID();
      const subscription = await seedActive(owner);

      await http()
        .post(`/api/v1/subscriptions/${subscription.id}/cancel`)
        .set('Authorization', bearer(randomUUID()))
        .expect(403);

      await http()
        .post(`/api/v1/subscriptions/${subscription.id}/cancel`)
        .set('Authorization', bearer(randomUUID(), 'admin'))
        .expect(200);
    });

    it('annuler deux fois ne publie deux fois rien', async () => {
      const userId = randomUUID();
      const subscription = await seedActive(userId);

      await http()
        .post(`/api/v1/subscriptions/${subscription.id}/cancel`)
        .set('Authorization', bearer(userId))
        .expect(200);
      test.events.published.length = 0;

      await http()
        .post(`/api/v1/subscriptions/${subscription.id}/cancel`)
        .set('Authorization', bearer(userId))
        .expect(409);
      expect(test.events.published).toHaveLength(0);
    });
  });
});
