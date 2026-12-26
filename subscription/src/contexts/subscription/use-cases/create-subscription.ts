import type { EventPublisher } from '../domain/event-publisher.js';
import type { PaymentGateway } from '../domain/payment-gateway.js';
import { planDetails } from '../domain/subscription-plan.js';
import type { SubscriptionRepository } from '../domain/subscription.repository.js';
import { Subscription } from '../domain/subscription.js';
import { SubscriptionAlreadyPendingOrActive } from '../domain/subscription.errors.js';
import { subscriptionActivatedEvent } from '../domain/subscription-events.js';

export interface CreateSubscriptionCommand {
  userId: string;
  plan: string;
  requestId?: string;
  /**
   * Bearer token de l'appelant, relayé à `payment` : le service sous contrat
   * identifie le payeur d'après le JWT présenté, pas d'après un champ du corps.
   */
  authorization?: string;
  now?: Date;
}

export class CreateSubscription {
  constructor(
    private readonly subscriptions: SubscriptionRepository,
    private readonly payments: PaymentGateway,
    private readonly events: EventPublisher,
  ) {}

  async execute(command: CreateSubscriptionCommand): Promise<Subscription> {
    const existing = await this.subscriptions.findPendingOrActiveByUserId(command.userId);
    if (existing) {
      throw new SubscriptionAlreadyPendingOrActive(command.userId, existing.status);
    }

    const { plan } = planDetails(command.plan);
    const now = command.now ?? new Date();
    const subscription = Subscription.create({ userId: command.userId, plan, now });

    await this.subscriptions.create(subscription);

    // Le contexte n'est pas optionnel en pratique : le contrat `payment`
    // (payment.openapi.yaml, security: bearerAuth) identifie le payeur dans le
    // JWT présenté et n'accepte aucun userId dans le corps. Sans relais, chaque
    // appel synchrone reçoit un 401.
    const outcome = await this.payments.pay(
      {
        referenceId: subscription.id,
        userId: subscription.userId,
        amountCents: subscription.priceCents,
        currency: subscription.currency,
      },
      { authorization: command.authorization, requestId: command.requestId },
    );

    if (outcome.status === 'FAILED') {
      subscription.fail(outcome.reason, now);
    } else {
      subscription.activate(outcome.paymentId, now);
    }

    // Le CAS peut être perdu : entre l'appel HTTP à payment et ici, un
    // `payment.*` déjà consommé a pu faire la transition. La ligne en base a
    // donc raison contre notre mémoire, et la réponse doit décrire la base —
    // sinon le POST annoncerait FAILED pendant que le GET annonce ACTIVE.
    const applied = await this.subscriptions.save(subscription, 'PENDING');
    if (!applied) {
      const persisted = await this.subscriptions.findById(subscription.id);
      if (persisted) return persisted;
    }

    if (outcome.status !== 'FAILED') {
      await this.events.publish(
        subscriptionActivatedEvent(subscription, { requestId: command.requestId, now }),
      );
    }

    return subscription;
  }
}
