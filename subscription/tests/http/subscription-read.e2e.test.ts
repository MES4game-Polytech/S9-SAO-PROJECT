import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { TestApp } from '../support/http-test-app.js';
import { bearer, createTestApp } from '../support/http-test-app.js';
import type { SubscriptionPlan } from '../../src/contexts/subscription/domain/subscription-plan.js';
import { Subscription } from '../../src/contexts/subscription/domain/subscription.js';

describe('Lecture de l’API subscription (e2e)', () => {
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
  });

  const http = (): request.Agent => request(test.app.getHttpServer());

  async function seed(userId: string, plan: SubscriptionPlan = 'PREMIUM_MONTHLY') {
    const subscription = Subscription.create({ userId, plan });
    await test.subscriptions.create(subscription);

    return subscription;
  }

  it('exige un jeton', async () => {
    await http().get('/api/v1/subscriptions').expect(401);
  });

  it('renvoie une page vide et sa forme complète', async () => {
    const response = await http()
      .get('/api/v1/subscriptions')
      .set('Authorization', bearer(randomUUID()))
      .expect(200);

    expect(response.body).toEqual({ items: [], page: 1, pageSize: 20, total: 0 });
  });

  it('ne montre que mes abonnements', async () => {
    const mine = randomUUID();
    const visible = await seed(mine);
    await seed(randomUUID());

    const response = await http()
      .get('/api/v1/subscriptions')
      .set('Authorization', bearer(mine))
      .expect(200);

    expect(response.body.total).toBe(1);
    expect(response.body.items.map((item: { id: string }) => item.id)).toEqual([visible.id]);
    expect(response.body.items[0]).toMatchObject({
      userId: mine,
      plan: 'PREMIUM_MONTHLY',
      status: 'PENDING',
      priceCents: 499,
      currency: 'EUR',
      startsAt: null,
      cancelledAt: null,
    });
  });

  it('laisse un admin lister tout le monde, ou un seul propriétaire', async () => {
    const first = randomUUID();
    await seed(first);
    await seed(randomUUID());

    const all = await http()
      .get('/api/v1/subscriptions')
      .set('Authorization', bearer(randomUUID(), 'admin'))
      .expect(200);
    expect(all.body.total).toBe(2);

    const one = await http()
      .get('/api/v1/subscriptions')
      .query({ userId: first })
      .set('Authorization', bearer(randomUUID(), 'admin'))
      .expect(200);
    expect(one.body.total).toBe(1);
    expect(one.body.items[0].userId).toBe(first);
  });

  it('page, filtre par statut et trie', async () => {
    const userId = randomUUID();
    const first = await seed(userId);
    first.activate('pay-1');
    await test.subscriptions.save(first, 'PENDING');
    const second = await seed(userId);
    const third = await seed(userId, 'PREMIUM_YEARLY');

    const byStatus = await http()
      .get('/api/v1/subscriptions')
      .query({ status: 'PENDING' })
      .set('Authorization', bearer(userId))
      .expect(200);
    expect(byStatus.body.total).toBe(2);

    const ascending = await http()
      .get('/api/v1/subscriptions')
      .query({ sort: 'createdAt', pageSize: 2 })
      .set('Authorization', bearer(userId))
      .expect(200);
    expect(ascending.body.items.map((item: { id: string }) => item.id)).toEqual([
      first.id,
      second.id,
    ]);

    const secondPage = await http()
      .get('/api/v1/subscriptions')
      .query({ sort: 'createdAt', page: 2, pageSize: 2 })
      .set('Authorization', bearer(userId))
      .expect(200);
    expect(secondPage.body.items.map((item: { id: string }) => item.id)).toEqual([third.id]);
  });

  it('refuse une entrée invalide en problem+json, avec le champ fautif', async () => {
    const response = await http()
      .get('/api/v1/subscriptions')
      .query({ pageSize: 5000 })
      .set('Authorization', bearer(randomUUID()))
      .expect(400);

    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.body.detail).toContain('pageSize');
  });

  it('refuse un numéro de page hors bornes plutôt que de partir en 500', async () => {
    // Sans plafond, `?page=9e306` devient un `skip` infini rejeté par Prisma :
    // une erreur interne pour une query légitime en apparence. Un offset de
    // quelques milliards, lui, ferait scaner la table sur une seule requête.
    const response = await http()
      .get('/api/v1/subscriptions')
      .query({ page: 1_000_001 })
      .set('Authorization', bearer(randomUUID()))
      .expect(400);

    expect(response.body.detail).toContain('page');
  });

  it('ignore un filtre userId posé par un non-admin', async () => {
    const mine = randomUUID();
    const other = randomUUID();
    await seed(mine);
    await seed(other);

    const response = await http()
      .get('/api/v1/subscriptions')
      .query({ userId: other })
      .set('Authorization', bearer(mine))
      .expect(200);

    expect(response.body.total).toBe(1);
    expect(response.body.items[0].userId).toBe(mine);
  });

  it('donne le détail à son propriétaire', async () => {
    const userId = randomUUID();
    const subscription = await seed(userId);

    const response = await http()
      .get(`/api/v1/subscriptions/${subscription.id}`)
      .set('Authorization', bearer(userId))
      .expect(200);

    expect(response.body).toMatchObject({ id: subscription.id, status: 'PENDING' });
  });

  it('rend 404 pour un identifiant inconnu et 403 pour celui d’un autre', async () => {
    const userId = randomUUID();
    await http()
      .get(`/api/v1/subscriptions/${randomUUID()}`)
      .set('Authorization', bearer(userId))
      .expect(404);

    const theirs = await seed(randomUUID());
    await http()
      .get(`/api/v1/subscriptions/${theirs.id}`)
      .set('Authorization', bearer(userId))
      .expect(403);
  });

  it('rend 400 sur un identifiant qui n’est pas un UUID', async () => {
    const response = await http()
      .get('/api/v1/subscriptions/pas-un-uuid')
      .set('Authorization', bearer(randomUUID()))
      .expect(400);

    expect(response.body.detail).toContain('id');
  });

  it('un admin voit l’abonnement d’un autre', async () => {
    const subscription = await seed(randomUUID());

    await http()
      .get(`/api/v1/subscriptions/${subscription.id}`)
      .set('Authorization', bearer(randomUUID(), 'admin'))
      .expect(200);
  });
});
