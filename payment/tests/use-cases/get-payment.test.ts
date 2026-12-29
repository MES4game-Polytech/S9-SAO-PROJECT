import { beforeEach, describe, expect, it } from 'vitest';

import { Payment } from '../../src/contexts/payment/domain/payment.js';
import { NotPaymentOwner, PaymentNotFound } from '../../src/contexts/payment/domain/payment.errors.js';
import { GetPayment } from '../../src/contexts/payment/use-cases/get-payment.js';
import { InMemoryPaymentRepository } from '../support/in-memory-payment.repository.js';

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';

describe('GetPayment', () => {
  let payments: InMemoryPaymentRepository;
  let getPayment: GetPayment;
  let id: string;

  beforeEach(async () => {
    payments = new InMemoryPaymentRepository();
    getPayment = new GetPayment(payments);

    const payment = Payment.create({ referenceId: 'ref-1', userId: ALICE, amountCents: 4200 });
    await payments.create(payment);
    id = payment.id;
  });

  it('le propriétaire lit son paiement', async () => {
    const payment = await getPayment.execute(id, { userId: ALICE, role: 'user' });

    expect(payment.id).toBe(id);
  });

  it('un tiers reçoit 403, pas 404', async () => {
    // Un 404 ferait deviner que la ressource existe ; un 403 dit la vérité, et
    // le contrat l'exige explicitement (« autre utilisateur → 403 »).
    await expect(getPayment.execute(id, { userId: BOB, role: 'user' })).rejects.toBeInstanceOf(
      NotPaymentOwner,
    );
  });

  it('un admin lit n’importe quel paiement', async () => {
    const payment = await getPayment.execute(id, { userId: BOB, role: 'admin' });

    expect(payment.userId).toBe(ALICE);
  });

  it('un identifiant inconnu fait 404', async () => {
    await expect(
      getPayment.execute('00000000-0000-4000-8000-000000000000', { userId: ALICE, role: 'user' }),
    ).rejects.toBeInstanceOf(PaymentNotFound);
  });
});
