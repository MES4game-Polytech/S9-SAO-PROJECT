import { Module } from '@nestjs/common';

import { PaymentEventsConsumer } from '../../infrastructure/messaging/payment-events.consumer.js';
import { SubscriptionController } from './infrastructure/http/subscription.controller.js';
import { HttpPaymentGateway } from './infrastructure/payment/http-payment-gateway.js';
import { PrismaSubscriptionRepository } from './infrastructure/persistence/prisma-subscription.repository.js';
import {
  EVENT_PUBLISHER,
  PAYMENT_GATEWAY,
  SUBSCRIPTION_REPOSITORY,
} from './infrastructure/injection-tokens.js';
import type { EventPublisher } from './domain/event-publisher.js';
import type { PaymentGateway } from './domain/payment-gateway.js';
import type { SubscriptionRepository } from './domain/subscription.repository.js';
import { ActivateSubscriptionOnPaymentSucceeded } from './use-cases/activate-subscription-on-payment-succeeded.js';
import { CancelSubscription } from './use-cases/cancel-subscription.js';
import { CreateSubscription } from './use-cases/create-subscription.js';
import { FailSubscriptionOnPaymentFailed } from './use-cases/fail-subscription-on-payment-failed.js';
import { GetSubscription } from './use-cases/get-subscription.js';
import { ListSubscriptions } from './use-cases/list-subscriptions.js';

/**
 * Composition root du contexte `subscription`.
 *
 * Les cas d'usage sont des classes ordinaires, sans décorateur : ils sont construits
 * par des `useFactory`, ce qui garde le métier ignorer qu'il tourne sous Nest.
 * Changer d'adaptateur — PostgreSQL contre memory, Redis contre un journal — se fait
 * ici et nulle part ailleurs.
 */
@Module({
  controllers: [SubscriptionController],
  providers: [
    PrismaSubscriptionRepository,
    HttpPaymentGateway,
    PaymentEventsConsumer,
    { provide: SUBSCRIPTION_REPOSITORY, useExisting: PrismaSubscriptionRepository },
    { provide: PAYMENT_GATEWAY, useExisting: HttpPaymentGateway },

    {
      provide: CreateSubscription,
      useFactory: (
        subscriptions: SubscriptionRepository,
        payments: PaymentGateway,
        events: EventPublisher,
      ) => new CreateSubscription(subscriptions, payments, events),
      inject: [SUBSCRIPTION_REPOSITORY, PAYMENT_GATEWAY, EVENT_PUBLISHER],
    },
    {
      provide: CancelSubscription,
      useFactory: (subscriptions: SubscriptionRepository, events: EventPublisher) =>
        new CancelSubscription(subscriptions, events),
      inject: [SUBSCRIPTION_REPOSITORY, EVENT_PUBLISHER],
    },
    {
      provide: GetSubscription,
      useFactory: (subscriptions: SubscriptionRepository) => new GetSubscription(subscriptions),
      inject: [SUBSCRIPTION_REPOSITORY],
    },
    {
      provide: ListSubscriptions,
      useFactory: (subscriptions: SubscriptionRepository) => new ListSubscriptions(subscriptions),
      inject: [SUBSCRIPTION_REPOSITORY],
    },

    // Les deux gestionnaires d'événements sont consommés par le consumer Redis,
    // et jamais par HTTP : ce sont les deux seules voies où un tiers déclenche
    // une transition d'état sans jeton d'utilisateur.
    {
      provide: ActivateSubscriptionOnPaymentSucceeded,
      useFactory: (subscriptions: SubscriptionRepository, events: EventPublisher) =>
        new ActivateSubscriptionOnPaymentSucceeded(subscriptions, events),
      inject: [SUBSCRIPTION_REPOSITORY, EVENT_PUBLISHER],
    },
    {
      // Pas de publisher : un échec de paiement ne publie rien en v1, c'est un
      // état terminal qui se consulte, pas un fait que d'autres consomment.
      provide: FailSubscriptionOnPaymentFailed,
      useFactory: (subscriptions: SubscriptionRepository) =>
        new FailSubscriptionOnPaymentFailed(subscriptions),
      inject: [SUBSCRIPTION_REPOSITORY],
    },
  ],
})
export class SubscriptionModule {}
