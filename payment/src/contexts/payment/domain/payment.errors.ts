import { DomainError } from '../../../shared/domain-error.js';

/** Le paiement demandé n'existe pas sous cet identifiant. */
export class PaymentNotFound extends DomainError {
  constructor(paymentId: string) {
    super(
      `Payment with id ${paymentId} not found`,
      404,
      'PAYMENT_NOT_FOUND',
      'Payment Not Found',
    );
  }
}

/**
 * Un paiement appartient à celui dont le jeton a payé. Le contrat rend le
 * paiement lisible par son propriétaire, et par un admin — jamais par un tiers,
 * même s'il connaît l'identifiant (qui est un UUID, donc trouvable).
 */
export class NotPaymentOwner extends DomainError {
  constructor(paymentId: string, userId: string) {
    super(
      `User with id ${userId} is not the owner of payment with id ${paymentId}`,
      403,
      'NOT_PAYMENT_OWNER',
      'Not Payment Owner',
    );
  }
}

/** `amountCents` est entier et positif (contrat : integer, minimum 0). */
export class InvalidPaymentAmount extends DomainError {
  constructor(amountCents: number) {
    super(
      `amountCents must be a non-negative integer, got ${amountCents}`,
      400,
      'INVALID_PAYMENT_AMOUNT',
      'Invalid Payment Amount',
    );
  }
}

/** Devise ISO à trois lettres ; la bordure HTTP valide déjà, le domaine aussi. */
export class InvalidPaymentCurrency extends DomainError {
  constructor(currency: string) {
    super(
      `currency must be a three-letter ISO code, got "${currency}"`,
      400,
      'INVALID_PAYMENT_CURRENCY',
      'Invalid Payment Currency',
    );
  }
}
