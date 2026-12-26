import { describe, expect, it } from 'vitest';

import type {
  PaymentFailedPayload,
  PaymentSucceededPayload,
} from '../../src/contexts/subscription/domain/payment-events.js';
import { Subscription } from '../../src/contexts/subscription/domain/subscription.js';
import { ActivateSubscriptionOnPaymentSucceeded } from '../../src/contexts/subscription/use-cases/activate-subscription-on-payment-succeeded.js';
import { FailSubscriptionOnPaymentFailed } from '../../src/contexts/subscription/use-cases/fail-subscription-on-payment-failed.js';
import { InMemorySubscriptionRepository } from '../support/in-memory-subscription.repository.js';
import { RecordingEventPublisher } from '../support/recording-event-publisher.js';

const NOW = new Date('2026-11-18T09:00:00.000Z');
const USER_ID = '11111111-1111-4111-8111-111111111111';
const SUBSCRIPTION_ID = '33333333-3333-4333-8333-333333333333';

async function seed(status: 'PENDING' | 'ACTIVE' | 'FAILED') {
  const subscriptions = new InMemorySubscriptionRepository();
  const events = new RecordingEventPublisher();

  const subscription = Subscription.create({
    id: SUBSCRIPTION_ID,
    userId: USER_ID,
    plan: 'PREMIUM_MONTHLY',
    now: NOW,
  });
  if (status === 'ACTIVE') subscription.activate('pay-seed', NOW);
  if (status === 'FAILED') subscription.fail('card_declined', NOW);
  await subscriptions.create(subscription);

  return {
    subscriptions,
    events,
    onSucceeded: new ActivateSubscriptionOnPaymentSucceeded(subscriptions, events),
    onFailed: new FailSubscriptionOnPaymentFailed(subscriptions),
  };
}

const succeeded = (overrides: Partial<PaymentSucceededPayload> = {}): PaymentSucceededPayload => ({
  paymentId: 'pay-1',
  referenceId: SUBSCRIPTION_ID,
  userId: USER_ID,
  amountCents: 499,
  ...overrides,
});

const failed = (overrides: Partial<PaymentFailedPayload> = {}): PaymentFailedPayload => ({
  paymentId: 'pay-1',
  referenceId: SUBSCRIPTION_ID,
  userId: USER_ID,
  amountCents: 499,
  reason: 'card_declined',
  ...overrides,
});

describe('payment.succeeded', () => {
  it('active un abonnement PENDING', async () => {
    const { subscriptions, events, onSucceeded } = await seed('PENDING');

    const result = await onSucceeded.execute(succeeded(), {
      requestId: 'req-3',
      now: NOW,
    });

    expect(result).toBe('applied');
    const stored = await subscriptions.findById(SUBSCRIPTION_ID);
    expect(stored?.status).toBe('ACTIVE');
    expect(stored?.paymentId).toBe('pay-1');
    expect(stored?.endsAt).toEqual(new Date('2026-12-18T09:00:00.000Z'));
    expect(events.published).toHaveLength(1);
  });

  it('ignore un événement déjà appliqué par la voie synchrone', async () => {
    const { events, onSucceeded } = await seed('ACTIVE');

    await expect(onSucceeded.execute(succeeded(), { now: NOW })).resolves.toBe(
      'already-processed',
    );
    expect(events.published).toHaveLength(0);
  });

  it('ignore un paiement qui arrive sur un abonnement FAILED', async () => {
    const { onSucceeded } = await seed('FAILED');

    await expect(onSucceeded.execute(succeeded(), { now: NOW })).resolves.toBe(
      'already-processed',
    );
  });

  it('ignore une référence inconnue', async () => {
    const { onSucceeded } = await seed('PENDING');

    await expect(
      onSucceeded.execute(succeeded({ referenceId: 'inconnu' }), { now: NOW }),
    ).resolves.toBe('unknown-subscription');
  });

  it('écarte un paiement dont le payeur n’est pas le propriétaire', async () => {
    const { subscriptions, events, onSucceeded } = await seed('PENDING');

    const result = await onSucceeded.execute(
      succeeded({ userId: '99999999-9999-4999-8999-999999999999' }),
      { now: NOW },
    );

    expect(result).toBe('user-mismatch');
    const stored = await subscriptions.findById(SUBSCRIPTION_ID);
    expect(stored?.status).toBe('PENDING');
    expect(events.published).toHaveLength(0);
  });

  it('ne publie qu’une fois sur deux deliveries identiques', async () => {
    const { events, onSucceeded } = await seed('PENDING');

    await expect(onSucceeded.execute(succeeded(), { now: NOW })).resolves.toBe('applied');
    await expect(onSucceeded.execute(succeeded(), { now: NOW })).resolves.toBe(
      'already-processed',
    );
    expect(events.published).toHaveLength(1);
  });
});

describe('payment.failed', () => {
  it('marque FAILED un abonnement PENDING', async () => {
    const { subscriptions, events, onFailed } = await seed('PENDING');

    const result = await onFailed.execute(failed({ reason: 'insufficient_funds' }), { now: NOW });

    expect(result).toBe('applied');
    const stored = await subscriptions.findById(SUBSCRIPTION_ID);
    expect(stored?.status).toBe('FAILED');
    expect(stored?.failureReason).toBe('insufficient_funds');
    expect(events.published).toHaveLength(0);
  });

  it('écarte un échec dont le payeur n’est pas le propriétaire', async () => {
    const { subscriptions, onFailed } = await seed('PENDING');

    const result = await onFailed.execute(
      failed({ userId: '99999999-9999-4999-8999-999999999999' }),
      { now: NOW },
    );

    expect(result).toBe('user-mismatch');
    const stored = await subscriptions.findById(SUBSCRIPTION_ID);
    expect(stored?.status).toBe('PENDING');
    expect(stored?.failureReason).toBeNull();
  });

  it('ignore un échec qui arrive après une activation', async () => {
    const { subscriptions, onFailed } = await seed('ACTIVE');

    await expect(onFailed.execute(failed(), { now: NOW })).resolves.toBe('already-processed');

    const stored = await subscriptions.findById(SUBSCRIPTION_ID);
    expect(stored?.status).toBe('ACTIVE');
  });
});