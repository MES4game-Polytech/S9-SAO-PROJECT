import { Module } from '@nestjs/common';

import { EVENT_PUBLISHER, PAYMENT_REPOSITORY } from './infrastructure/injection-tokens.js';
import { PaymentController } from './infrastructure/http/payment.controller.js';
import { PrismaPaymentRepository } from './infrastructure/persistence/prisma-payment.repository.js';
import type { EventPublisher } from './domain/event-publisher.js';
import type { PaymentRepository } from './domain/payment.repository.js';
import { CreatePayment } from './use-cases/create-payment.js';
import { GetPayment } from './use-cases/get-payment.js';
import { ListPayments } from './use-cases/list-payments.js';

/**
 * Composition du contexte.
 *
 * Les cas d'usage sont construits par `useFactory` à partir des jetons des ports,
 * jamais importés comme services Nest : c'est ce qui permet d'écrire
 * `new CreatePayment(unRepositoryEnMemoire, unPublisherEnregistreur)` dans un test
 * et de le faire tourner sans framework.
 */
@Module({
  controllers: [PaymentController],
  providers: [
    PrismaPaymentRepository,
    { provide: PAYMENT_REPOSITORY, useExisting: PrismaPaymentRepository },

    {
      provide: CreatePayment,
      useFactory: (payments: PaymentRepository, events: EventPublisher) =>
        new CreatePayment(payments, events),
      inject: [PAYMENT_REPOSITORY, EVENT_PUBLISHER],
    },
    {
      provide: GetPayment,
      useFactory: (payments: PaymentRepository) => new GetPayment(payments),
      inject: [PAYMENT_REPOSITORY],
    },
    {
      provide: ListPayments,
      useFactory: (payments: PaymentRepository) => new ListPayments(payments),
      inject: [PAYMENT_REPOSITORY],
    },
  ],
})
export class PaymentModule {}
