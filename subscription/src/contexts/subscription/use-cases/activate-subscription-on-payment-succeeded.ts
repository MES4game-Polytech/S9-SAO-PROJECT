import type { EventPublisher } from '../domain/event-publisher.js';
import type { PaymentSucceededPayload } from '../domain/payment-events.js';
import type { SubscriptionRepository } from '../domain/subscription.repository.js';
import { subscriptionActivatedEvent } from '../domain/subscription-events.js';
import type { HandleEventOptions, HandlingResult } from './handling-result.js';

export class ActivateSubscriptionOnPaymentSucceeded {
  constructor(
    private readonly subscriptions: SubscriptionRepository,
    private readonly events: EventPublisher,
  ) {}

  async execute(
    payload: PaymentSucceededPayload,
    options: HandleEventOptions = {},
  ): Promise<HandlingResult> {
    const subscription = await this.subscriptions.findById(payload.referenceId);
    if (!subscription) return 'unknown-subscription';

    // Le contrat lie un paiement à un payeur. Si les deux ne désignent pas le même
    // utilisateur, l'un des deux ment, et aucun abonnement ne doit passer en ACTIVE
    // là-dessus : l'identifiant de l'abonnement est un UUID v7, donc trouvable.
    if (subscription.userId !== payload.userId) return 'user-mismatch';

    // La voie synchrone a déjà activé la plupart des abonnements : un événement
    // en double est un fait déjà connu, pas une erreur à faire remonter.
    if (subscription.status !== 'PENDING') return 'already-processed';

    const now = options.now ?? new Date();
    subscription.activate(payload.paymentId, now);

    // Deux deliveries simultanés passent tous les deux le garde précédent :
    // seul celui dont l'UPDATE touche une ligne publie l'événement.
    const applied = await this.subscriptions.save(subscription, 'PENDING');
    if (!applied) return 'already-processed';

    await this.events.publish(
      subscriptionActivatedEvent(subscription, { requestId: options.requestId, now }),
    );

    return 'applied';
  }
}