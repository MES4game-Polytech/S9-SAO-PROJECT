import type { PaymentFailedPayload } from '../domain/payment-events.js';
import type { SubscriptionRepository } from '../domain/subscription.repository.js';
import type { HandleEventOptions, HandlingResult } from './handling-result.js';

export class FailSubscriptionOnPaymentFailed {
  constructor(private readonly subscriptions: SubscriptionRepository) {}

  async execute(
    payload: PaymentFailedPayload,
    options: HandleEventOptions = {},
  ): Promise<HandlingResult> {
    const subscription = await this.subscriptions.findById(payload.referenceId);
    if (!subscription) return 'unknown-subscription';
    if (subscription.status !== 'PENDING') return 'already-processed';

    subscription.fail(payload.reason, options.now ?? new Date());

    const applied = await this.subscriptions.save(subscription, 'PENDING');
    return applied ? 'applied' : 'already-processed';
  }
}