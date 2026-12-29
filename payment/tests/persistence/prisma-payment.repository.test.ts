import { PrismaPg } from '@prisma/adapter-pg';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { PrismaPaymentRepository } from '../../src/contexts/payment/infrastructure/persistence/prisma-payment.repository.js';
import { Payment } from '../../src/contexts/payment/domain/payment.js';
import { PrismaClient } from '../../src/generated/prisma/client.js';

const connectionString = process.env.TEST_DATABASE_URL;

/**
 * Ces tests tapent une vraie PostgreSQL : ils vérifient ce que le faux dépôt ne
 * peut pas vérifier — l'index unique qui porte l'idempotence, les colonnes
 * `@db.VarChar` qui acceptent un identifiant non-UUID, et l'accord entre la page
 * et son total.
 *
 * Sans `TEST_DATABASE_URL`, la suite est annoncée sautée plutôt que faussement
 * verte, et `npm test` reste exécutable sans Docker :
 *
 *   docker compose up -d payment-db
 *   DATABASE_URL=postgresql://polybird:polybird@localhost:5434/payments npx prisma migrate deploy
 *   TEST_DATABASE_URL=postgresql://polybird:polybird@localhost:5434/payments_test npm run test:db
 */
const describeDb = connectionString ? describe : describe.skip;

describeDb('PrismaPaymentRepository (intégration PostgreSQL)', () => {
  let prisma: PrismaClient;
  let repository: PrismaPaymentRepository;

  beforeAll(async () => {
    prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    await prisma.$connect();
    repository = new PrismaPaymentRepository(prisma);
    await prisma.payment.deleteMany();
  });

  afterAll(async () => {
    await prisma.payment.deleteMany();
    await prisma.$disconnect();
  });

  it('écrit et relit un paiement à l’identique', async () => {
    const payment = Payment.create({
      referenceId: 'ref-1',
      userId: randomUUID(),
      amountCents: 4200,
    });

    const created = await repository.create(payment);
    expect(created.created).toBe(true);

    const loaded = await repository.findById(payment.id);
    expect(loaded?.toProps()).toEqual({
      id: payment.id,
      referenceId: 'ref-1',
      userId: payment.userId,
      amountCents: 4200,
      currency: 'EUR',
      status: 'SUCCEEDED',
      failureReason: null,
      createdAt: expect.any(Date),
    });
  });

  it('rend le paiement déjà en place plutôt qu’un doublon', async () => {
    const userId = randomUUID();
    const first = await repository.create(
      Payment.create({ referenceId: 'ref-idem', userId, amountCents: 100 }),
    );
    const second = await repository.create(
      Payment.create({ referenceId: 'ref-idem', userId, amountCents: 999 }),
    );

    expect(second.created).toBe(false);
    expect(second.payment.id).toBe(first.payment.id);
    expect(second.payment.amountCents).toBe(100);

    expect(await prisma.payment.count({ where: { userId, referenceId: 'ref-idem' } })).toBe(1);
  });

  it('laisse l’index unique trancher deux créations simultanées', async () => {
    const userId = randomUUID();
    const make = () =>
      repository.create(Payment.create({ referenceId: 'ref-race', userId, amountCents: 500 }));

    // Les deux appels partent en même temps : aucun ne peut « voir » l'autre.
    // Si l'idempotence était un SELECT avant l'INSERT, les deux créeraient.
    const results = await Promise.all([make(), make(), make()]);

    expect(results.filter((result) => result.created)).toHaveLength(1);
    expect(new Set(results.map((result) => result.payment.id)).size).toBe(1);
  });

  it('enregistre un payeur qui n’est pas un UUID', async () => {
    // Le contrat ne fixe le format de `userId` ni de `referenceId`. Une colonne
    // @db.Uuid ferait de cette ligne une erreur 500 — et notre service
    // refuserait un hôte parfaitement conforme.
    const payment = Payment.create({
      referenceId: 'ref-1735123456',
      userId: 'utilisateur-existant-42',
      amountCents: 100,
    });

    await expect(repository.create(payment)).resolves.toMatchObject({ created: true });
    expect((await repository.findById(payment.id))?.userId).toBe('utilisateur-existant-42');
  });

  it('paie la pagination : filtre, ordre et total', async () => {
    const userId = randomUUID();
    const otherUser = randomUUID();

    await repository.create(Payment.create({ referenceId: 'ref-a', userId, amountCents: 100 }));
    await repository.create(Payment.create({ referenceId: 'ref-a', userId: otherUser, amountCents: 100 }));
    const b = Payment.create({ referenceId: 'ref-b', userId, amountCents: 200 });
    await repository.create(b);

    const firstPage = await repository.findPage({ userId, page: 1, pageSize: 1 });
    expect(firstPage).toMatchObject({ page: 1, pageSize: 1, total: 2 });
    // Le plus récent d'abord : created_at est l'horloge de la base.
    expect(firstPage.items.map((item) => item.id)).toEqual([b.id]);

    const filtered = await repository.findPage({ userId, referenceId: 'ref-a', page: 1, pageSize: 10 });
    expect(filtered.total).toBe(1);

    // Le total compte les lignes de cet utilisateur, jamais celles du voisin.
    expect((await repository.findPage({ userId: otherUser, page: 1, pageSize: 10 })).total).toBe(1);

    // Sans filtre (cas admin) : la plateforme entière.
    expect((await repository.findPage({ page: 1, pageSize: 50 })).total).toBeGreaterThanOrEqual(3);
  });
});
