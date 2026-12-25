import { PrismaPg } from '@prisma/adapter-pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PrismaSubscriptionRepository } from '../../src/contexts/subscription/infrastructure/persistence/prisma-subscription.repository.js';
import { SubscriptionAlreadyPendingOrActive } from '../../src/contexts/subscription/domain/subscription.errors.js';
import { Subscription } from '../../src/contexts/subscription/domain/subscription.js';
import { PrismaClient } from '../../src/generated/prisma/client.js';

const connectionString = process.env.TEST_DATABASE_URL;

/**
 * Ces tests tapent une vraie PostgreSQL : ils vérifient justement ce que les
 * tests unitaires ne peuvent pas — le compare-and-set, l'index unique partiel,
 * les colonnes `@db.Uuid` et `@db.Char(3)`.
 *
 * Sans `TEST_DATABASE_URL`, la suite est annoncée sautée plutôt que faussement
 * verte, et `npm test` reste exécutable sans Docker :
 *
 *   docker run -d --name sub-db -e POSTGRES_USER=polybird -e POSTGRES_PASSWORD=polybird \
 *     -e POSTGRES_DB=subscriptions -p 5433:5432 postgres:17-alpine
 *   DATABASE_URL=postgresql://polybird:polybird@localhost:5433/subscriptions npx prisma migrate deploy
 *   TEST_DATABASE_URL=postgresql://polybird:polybird@localhost:5433/subscriptions npm run test:db
 */
const describeDb = connectionString ? describe : describe.skip;

describeDb('PrismaSubscriptionRepository (intégration PostgreSQL)', () => {
  let prisma: PrismaClient;
  let repository: PrismaSubscriptionRepository;

  beforeAll(async () => {
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    await prisma.$connect();
    repository = new PrismaSubscriptionRepository(prisma);
    await prisma.subscription.deleteMany();
  });

  afterAll(async () => {
    await prisma.subscription.deleteMany();
    await prisma.$disconnect();
  });

  function pending(userId = randomUUID()): Subscription {
    return Subscription.create({ userId, plan: 'PREMIUM_MONTHLY' });
  }

  it('écrit et relit un abonnement à l’identique', async () => {
    const subscription = pending();
    await repository.create(subscription);

    const loaded = await repository.findById(subscription.id);

    expect(loaded?.toProps()).toEqual({
      id: subscription.id,
      userId: subscription.userId,
      plan: 'PREMIUM_MONTHLY',
      status: 'PENDING',
      priceCents: 499,
      currency: 'EUR',
      paymentId: null,
      failureReason: null,
      startsAt: null,
      endsAt: null,
      cancelledAt: null,
      createdAt: expect.any(Date),
      updatedAt: expect.any(Date),
    });
  });

  it('refuse d’écrire par-dessus un état attendu différent', async () => {
    const subscription = pending();
    await repository.create(subscription);
    subscription.activate('pay-1');

    // La ligne est PENDING : on prétend qu'elle est ACTIVE, personne ne gagne.
    await expect(repository.save(subscription, 'ACTIVE')).resolves.toBe(false);
    expect((await repository.findById(subscription.id))?.status).toBe('PENDING');

    await expect(repository.save(subscription, 'PENDING')).resolves.toBe(true);
    const activated = await repository.findById(subscription.id);
    expect(activated?.status).toBe('ACTIVE');
    expect(activated?.paymentId).toBe('pay-1');
    expect(activated?.endsAt).not.toBeNull();
  });

  it('ne voit comme concurrents que PENDING et ACTIVE', async () => {
    const userId = randomUUID();

    const failed = pending(userId);
    await repository.create(failed);
    failed.fail('card declined');
    await repository.save(failed, 'PENDING');

    expect(await repository.findPendingOrActiveByUserId(userId)).toBeNull();

    const active = pending(userId);
    await repository.create(active);
    active.activate('pay-2');
    await repository.save(active, 'PENDING');

    expect((await repository.findPendingOrActiveByUserId(userId))?.id).toBe(active.id);
  });

  it('paie la pagination : filtre, ordre et total', async () => {
    const userId = randomUUID();
    const otherUser = randomUUID();

    // Trois lignes pour le même utilisateur, mais un seul état vivant à la fois :
    // c'est exactement ce que l'index unique partiel autorise.
    const oldest = pending(userId);
    await repository.create(oldest);
    oldest.activate('pay-1');
    await repository.save(oldest, 'PENDING');
    oldest.cancel();
    await repository.save(oldest, 'ACTIVE'); // terminal : la place se libère

    const middle = pending(userId);
    await repository.create(middle);
    middle.fail('card declined');
    await repository.save(middle, 'PENDING'); // terminal aussi

    const newest = pending(userId);
    await repository.create(newest);
    newest.activate('pay-2');
    await repository.save(newest, 'PENDING'); // seul état vivant de la série

    await repository.create(pending(otherUser));

    const firstPage = await repository.findPage({ userId, page: 1, pageSize: 2 });
    expect(firstPage).toMatchObject({ page: 1, pageSize: 2, total: 3 });
    // Le plus récent d'abord : l'ordre suit created_at, horloge de la base.
    expect(firstPage.items.map((item) => item.id)).toEqual([newest.id, middle.id]);

    const secondPage = await repository.findPage({ userId, page: 2, pageSize: 2 });
    expect(secondPage.items.map((item) => item.id)).toEqual([oldest.id]);

    const activeOnly = await repository.findPage({ userId, status: 'ACTIVE', page: 1, pageSize: 10 });
    expect(activeOnly.items.map((item) => item.id)).toEqual([newest.id]);

    // Le total compte les lignes de cet utilisateur, jamais celles du voisin.
    const others = await repository.findPage({ userId: otherUser, page: 1, pageSize: 10 });
    expect(others.total).toBe(1);
  });

  it('laisse l’index unique trancher la course entre deux créations', async () => {
    const userId = randomUUID();
    const first = pending(userId);
    await repository.create(first);

    // Deux POST simultanés passent tous deux la vérification applicative :
    // c'est la base qui refuse le second, et le repository doit le redire en
    // erreur métier, pas en erreur technique.
    await expect(repository.create(pending(userId))).rejects.toBeInstanceOf(
      SubscriptionAlreadyPendingOrActive,
    );

    // Un échec puis un nouvel essai reste autorisé : seuls les états vivants comptent.
    first.fail('card declined');
    await repository.save(first, 'PENDING');
    await expect(repository.create(pending(userId))).resolves.toBeUndefined();
  });
});
