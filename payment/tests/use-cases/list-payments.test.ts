import { beforeEach, describe, expect, it } from 'vitest';

import { Payment } from '../../src/contexts/payment/domain/payment.js';
import { ListPayments } from '../../src/contexts/payment/use-cases/list-payments.js';
import { InMemoryPaymentRepository } from '../support/in-memory-payment.repository.js';

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const USER = { userId: ALICE, role: 'user' as const };
const ADMIN = { userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', role: 'admin' as const };

describe('ListPayments', () => {
  let payments: InMemoryPaymentRepository;
  let listPayments: ListPayments;

  const base = { page: 1, pageSize: 20 };

  beforeEach(async () => {
    payments = new InMemoryPaymentRepository();
    listPayments = new ListPayments(payments);

    await payments.create(Payment.create({ referenceId: 'ref-a', userId: ALICE, amountCents: 100 }));
    await payments.create(Payment.create({ referenceId: 'ref-b', userId: ALICE, amountCents: 200 }));
    await payments.create(Payment.create({ referenceId: 'ref-c', userId: BOB, amountCents: 300 }));
  });

  it('un utilisateur ne voit que ses paiements, quel que soit ce qu’il demande', async () => {
    const page = await listPayments.execute({ ...base, userId: BOB }, USER);

    // Le filtre demandé est ignoré : un `?userId=<autre>` ne doit pas ouvrir la
    // liste d'un tiers. C'est le rôle qui décide, pas la requête.
    expect(page.total).toBe(2);
    expect(page.items.every((item) => item.userId === ALICE)).toBe(true);
  });

  it('un admin voit tout, et peut cibler un utilisateur', async () => {
    expect((await listPayments.execute(base, ADMIN)).total).toBe(3);

    const ofBob = await listPayments.execute({ ...base, userId: BOB }, ADMIN);
    expect(ofBob.items.map((item) => item.referenceId)).toEqual(['ref-c']);
  });

  it('filtre sur referenceId', async () => {
    const page = await listPayments.execute({ ...base, referenceId: 'ref-b' }, USER);

    expect(page.items.map((item) => item.referenceId)).toEqual(['ref-b']);
  });

  it('page et compte, sans décalage entre les deux', async () => {
    const first = await listPayments.execute({ page: 1, pageSize: 2 }, USER);
    const second = await listPayments.execute({ page: 2, pageSize: 2 }, USER);

    expect(first.total).toBe(2);
    expect(second.total).toBe(2);
    expect(first.items).toHaveLength(2);
    expect(second.items).toHaveLength(0);
    expect(first.page).toBe(1);
    expect(first.pageSize).toBe(2);
  });

  it('une page hors plage rend du vide, pas une erreur', async () => {
    const page = await listPayments.execute({ page: 9, pageSize: 20 }, USER);

    expect(page.items).toEqual([]);
    expect(page.total).toBe(2);
  });
});
