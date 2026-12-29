import type { EventPublisher } from '../domain/event-publisher.js';
import { paymentEvent } from '../domain/payment-events.js';
import { Payment, type SimulatedOutcome } from '../domain/payment.js';
import type { PaymentCreation, PaymentRepository } from '../domain/payment.repository.js';

export interface CreatePaymentCommand {
  referenceId: string;
  /** Vient du jeton (`sub`), jamais du corps : c'est ce que dit le contrat. */
  userId: string;
  amountCents: number;
  currency?: string;
  simulate?: SimulatedOutcome;
  requestId?: string;
  now?: Date;
}

export class CreatePayment {
  constructor(
    private readonly payments: PaymentRepository,
    private readonly events: EventPublisher,
  ) {}

  async execute(command: CreatePaymentCommand): Promise<PaymentCreation> {
    // Le payeur vient du jeton. Accepter un `userId` dans le corps reviendrait à
    // laisser un client payer « au nom de » n'importe qui.
    const requested = Payment.create({
      referenceId: command.referenceId,
      userId: command.userId,
      amountCents: command.amountCents,
      currency: command.currency,
      simulate: command.simulate,
      now: command.now,
    });

    const outcome = await this.payments.create(requested);

    if (!outcome.created) {
      // Rejeu idempotent : le contrat veut le même paiement, et surtout pas un
      // second fait. Tout scénario en aval — activation d'abonnement, email —
      // serait déclenché deux fois par une simple double clic.
      return outcome;
    }

    await this.events.publish(
      paymentEvent(outcome.payment, { requestId: command.requestId, now: command.now }),
    );

    return outcome;
  }
}
