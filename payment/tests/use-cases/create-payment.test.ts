import { beforeEach, describe, expect, it } from 'vitest';

import { CreatePayment } from '../../src/contexts/payment/use-cases/create-payment.js';
import { InMemoryPaymentRepository } from '../support/in-memory-payment.repository.js';
import { RecordingEventPublisher } from '../support/recording-event-publisher.js';

const NOW = new Date('2026-12-26T09:00:00.000Z');
const USER_ID = '11111111-1111-4111-8111-111111111111';

function setup() {
  const payments = new InMemoryPaymentRepository();
  const events = new RecordingEventPublisher();

  return { payments, events, createPayment: new CreatePayment(payments, events) };
}

describe('CreatePayment', () => {
  let env: ReturnType<typeof setup>;

  beforeEach(() => {
    env = setup();
  });

  it('enregistre le paiement et publie payment.succeeded', async () => {
    const { payment, created } = await env.createPayment.execute({
      referenceId: 'ref-1',
      userId: USER_ID,
      amountCents: 4200,
      requestId: 'req-1',
      now: NOW,
    });

    expect(created).toBe(true);
    expect(payment.status).toBe('SUCCEEDED');

    expect(env.events.published).toEqual([
      {
        id: expect.any(String),
        type: 'payment.succeeded',
        occurredAt: NOW.toISOString(),
        requestId: 'req-1',
        payload: {
          paymentId: payment.id,
          referenceId: 'ref-1',
          userId: USER_ID,
          amountCents: 4200,
        },
      },
    ]);
  });

  it('publie payment.failed avec la raison', async () => {
    const { payment } = await env.createPayment.execute({
      referenceId: 'ref-2',
      userId: USER_ID,
      amountCents: 100,
      simulate: 'fail',
      now: NOW,
    });

    expect(payment.status).toBe('FAILED');
    expect(env.events.published[0]).toMatchObject({
      type: 'payment.failed',
      payload: { paymentId: payment.id, referenceId: 'ref-2', reason: 'simulated' },
    });
  });

  it('ne publie rien au rejeu et rend le paiement déjà en place', async () => {
    const command = { referenceId: 'ref-3', userId: USER_ID, amountCents: 4200, now: NOW };

    const first = await env.createPayment.execute(command);
    const replay = await env.createPayment.execute({ ...command, amountCents: 1 });

    expect(replay.created).toBe(false);
    expect(replay.payment.id).toBe(first.payment.id);
    // Le montant du rejeu n'a pas à être identique : l'idempotence est sur le
    // couple (referenceId, userId), et le premier fait reste le fait.
    expect(replay.payment.amountCents).toBe(4200);

    // Un second paiement publicerait deux fois la même nouvelle chez l'hôte :
    // activation d'abonnement ou email en double.
    expect(env.events.published).toHaveLength(1);
  });

  it('laisse deux hôtes différents payer la même référence', async () => {
    const command = { referenceId: 'ref-commune', amountCents: 4200, now: NOW };

    const a = await env.createPayment.execute({ ...command, userId: USER_ID });
    const b = await env.createPayment.execute({
      ...command,
      userId: '22222222-2222-4222-8222-222222222222',
    });

    expect(b.created).toBe(true);
    expect(b.payment.id).not.toBe(a.payment.id);
  });

  it('omet requestId de l’enveloppe quand la requête n’en porte pas', async () => {
    await env.createPayment.execute({
      referenceId: 'ref-4',
      userId: USER_ID,
      amountCents: 100,
      now: NOW,
    });

    // Présence de la clé avec la valeur undefined : le piège classique du JSON,
    // où un consommateur lirait un requestId « présent mais vide ».
    expect('requestId' in (env.events.published[0] as object)).toBe(false);
  });
});
