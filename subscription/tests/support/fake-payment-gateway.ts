import type {
  PaymentCallContext,
  PaymentGateway,
  PaymentOutcome,
  PaymentRequest,
} from '../../src/contexts/subscription/domain/payment-gateway.js';

export class FakePaymentGateway implements PaymentGateway {
  readonly calls: PaymentRequest[] = [];
  /**
   * Le contexte tel qu'il est venu du cas d'usage. Sans cette trace, un service
   * qui oublie de relayer le jeton de l'appelant passe tous ses tests : le faux
   * serveur, lui, n'exige aucune authentification.
   */
  readonly contexts: (PaymentCallContext | undefined)[] = [];
  nextOutcome: PaymentOutcome | Error;

  constructor(nextOutcome: PaymentOutcome | Error) {
    this.nextOutcome = nextOutcome;
  }

  async pay(request: PaymentRequest, context?: PaymentCallContext): Promise<PaymentOutcome> {
    this.calls.push(request);
    this.contexts.push(context);

    if (this.nextOutcome instanceof Error) throw this.nextOutcome;
    return this.nextOutcome;
  }
}
