import 'reflect-metadata';

import { type INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';

import { SubscriptionController } from '../../src/contexts/subscription/infrastructure/http/subscription.controller.js';
import {
  EVENT_PUBLISHER,
  PAYMENT_GATEWAY,
  SUBSCRIPTION_REPOSITORY,
} from '../../src/contexts/subscription/infrastructure/injection-tokens.js';
import type { EventPublisher } from '../../src/contexts/subscription/domain/event-publisher.js';
import type { PaymentGateway } from '../../src/contexts/subscription/domain/payment-gateway.js';
import type { SubscriptionRepository } from '../../src/contexts/subscription/domain/subscription.repository.js';
import { CancelSubscription } from '../../src/contexts/subscription/use-cases/cancel-subscription.js';
import { CreateSubscription } from '../../src/contexts/subscription/use-cases/create-subscription.js';
import { GetSubscription } from '../../src/contexts/subscription/use-cases/get-subscription.js';
import { ListSubscriptions } from '../../src/contexts/subscription/use-cases/list-subscriptions.js';
import { JwtAuthGuard } from '../../src/infrastructure/http/jwt-auth.guard.js';
import { ProblemJsonFilter } from '../../src/infrastructure/http/problem-json.filter.js';
import { requestId } from '../../src/infrastructure/http/request-id.middleware.js';
import { FakePaymentGateway } from './fake-payment-gateway.js';
import { InMemorySubscriptionRepository } from './in-memory-subscription.repository.js';
import { RecordingEventPublisher } from './recording-event-publisher.js';

export const TEST_SECRET = 'test-secret-at-least-32-characters-aaaaaaaa';
export const TEST_ISSUER = 'polybird-auth';

const signer = new JwtService({
  secret: TEST_SECRET,
  signOptions: { algorithm: 'HS256', issuer: TEST_ISSUER },
});

/** En-tête complet prêt à l'emploi : `Authorization: bearer(...)`. */
export function bearer(userId: string, role: 'user' | 'admin' = 'user'): string {
  return `Bearer ${signer.sign({ sub: userId, role })}`;
}


export interface TestApp {
  app: INestApplication;
  subscriptions: InMemorySubscriptionRepository;
  payments: FakePaymentGateway;
  events: RecordingEventPublisher;
}

/**
 * Application HTTP de test : la vraie bordure (garde, validation, filtre
 * `problem+json`, contrôle de propriété) sur des adaptateurs faux.
 *
 * Le module reproduit le câblage de `SubscriptionModule`, ports remplacés par les
 * fakes de `tests/support`. Ces tests valident donc la bordure et les cas d'usage ;
 * SQL a sa suite d'intégration, Redis la sienne.
 */
export async function createTestApp(): Promise<TestApp> {
  const subscriptions = new InMemorySubscriptionRepository();
  const payments = new FakePaymentGateway({ status: 'SUCCEEDED', paymentId: 'pay-test-1' });
  const events = new RecordingEventPublisher();

  // Contrôleur et providers dans le même module : Nest résout les dépendances
  // d'un contrôleur dans le module qui le déclare, pas dans le module racine.
  const moduleRef = await Test.createTestingModule({
    controllers: [SubscriptionController],
    imports: [
      JwtModule.register({
        secret: TEST_SECRET,
        verifyOptions: { algorithms: ['HS256'], issuer: TEST_ISSUER },
      }),
    ],
    providers: [
      { provide: APP_FILTER, useClass: ProblemJsonFilter },
      { provide: APP_GUARD, useClass: JwtAuthGuard },
      { provide: SUBSCRIPTION_REPOSITORY, useValue: subscriptions as SubscriptionRepository },
      { provide: PAYMENT_GATEWAY, useValue: payments as PaymentGateway },
      { provide: EVENT_PUBLISHER, useValue: events as EventPublisher },
      {
        provide: CreateSubscription,
        useFactory: (
          repo: SubscriptionRepository,
          gateway: PaymentGateway,
          publisher: EventPublisher,
        ) => new CreateSubscription(repo, gateway, publisher),
        inject: [SUBSCRIPTION_REPOSITORY, PAYMENT_GATEWAY, EVENT_PUBLISHER],
      },
      {
        provide: CancelSubscription,
        useFactory: (repo: SubscriptionRepository, publisher: EventPublisher) =>
          new CancelSubscription(repo, publisher),
        inject: [SUBSCRIPTION_REPOSITORY, EVENT_PUBLISHER],
      },
      {
        provide: GetSubscription,
        useFactory: (repo: SubscriptionRepository) => new GetSubscription(repo),
        inject: [SUBSCRIPTION_REPOSITORY],
      },
      {
        provide: ListSubscriptions,
        useFactory: (repo: SubscriptionRepository) => new ListSubscriptions(repo),
        inject: [SUBSCRIPTION_REPOSITORY],
      },
    ],
  }).compile();

  const app = moduleRef.createNestApplication();
  app.use(requestId);
  await app.init();

  return { app, subscriptions, payments, events };
}
