import 'reflect-metadata';

import { type INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';

import { PaymentController } from '../../src/contexts/payment/infrastructure/http/payment.controller.js';
import {
  EVENT_PUBLISHER,
  PAYMENT_REPOSITORY,
} from '../../src/contexts/payment/infrastructure/injection-tokens.js';
import type { EventPublisher } from '../../src/contexts/payment/domain/event-publisher.js';
import type { PaymentRepository } from '../../src/contexts/payment/domain/payment.repository.js';
import { CreatePayment } from '../../src/contexts/payment/use-cases/create-payment.js';
import { GetPayment } from '../../src/contexts/payment/use-cases/get-payment.js';
import { ListPayments } from '../../src/contexts/payment/use-cases/list-payments.js';
import { JwtAuthGuard } from '../../src/infrastructure/http/jwt-auth.guard.js';
import { ProblemJsonFilter } from '../../src/infrastructure/http/problem-json.filter.js';
import { requestId } from '../../src/infrastructure/http/request-id.middleware.js';
import { InMemoryPaymentRepository } from './in-memory-payment.repository.js';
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

/**
 * Un `sub` en forme d'UUID, comme en produit l'`auth` d'un hôte.
 *
 * `payment`, lui, n'exige pas cette forme : le contrat laisse `userId` sans
 * format. C'est vérifié ailleurs, justement pour que personne ne soit tenté
 * d'ajouter un `z.uuid()` qui casserait un hôte moins bien pourvu.
 */
export const alice = (): string => '11111111-1111-4111-8111-111111111111';
export const bob = (): string => '22222222-2222-4222-8222-222222222222';

export interface TestApp {
  app: INestApplication;
  payments: InMemoryPaymentRepository;
  events: RecordingEventPublisher;
}

/**
 * Application HTTP de test : la vraie bordure (garde JWT, validation Zod,
 * filtre `problem+json`, contrôle de propriété) sur des adaptateurs faux.
 *
 * Elle ne remplace pas la suite d'intégration : l'index unique qui porte
 * l'idempotence est un objet de base de données, et la publication a sa suite
 * Redis à elle.
 */
export async function createTestApp(): Promise<TestApp> {
  const payments = new InMemoryPaymentRepository();
  const events = new RecordingEventPublisher();

  const moduleRef = await Test.createTestingModule({
    controllers: [PaymentController],
    imports: [
      JwtModule.register({
        secret: TEST_SECRET,
        verifyOptions: { algorithms: ['HS256'], issuer: TEST_ISSUER },
      }),
    ],
    providers: [
      { provide: APP_FILTER, useClass: ProblemJsonFilter },
      { provide: APP_GUARD, useClass: JwtAuthGuard },
      { provide: PAYMENT_REPOSITORY, useValue: payments as PaymentRepository },
      { provide: EVENT_PUBLISHER, useValue: events as EventPublisher },
      {
        provide: CreatePayment,
        useFactory: (repo: PaymentRepository, publisher: EventPublisher) =>
          new CreatePayment(repo, publisher),
        inject: [PAYMENT_REPOSITORY, EVENT_PUBLISHER],
      },
      {
        provide: GetPayment,
        useFactory: (repo: PaymentRepository) => new GetPayment(repo),
        inject: [PAYMENT_REPOSITORY],
      },
      {
        provide: ListPayments,
        useFactory: (repo: PaymentRepository) => new ListPayments(repo),
        inject: [PAYMENT_REPOSITORY],
      },
    ],
  }).compile();

  const app = moduleRef.createNestApplication();
  app.use(requestId);
  await app.init();

  return { app, payments, events };
}
