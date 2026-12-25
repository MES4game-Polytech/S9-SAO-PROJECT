/** Faits publiés par le service payment que nous consommons (EVENTS.md). */
export const PAYMENT_EVENT_TYPES = {
  SUCCEEDED: 'payment.succeeded',
  FAILED: 'payment.failed',
} as const;

export type PaymentEventType = (typeof PAYMENT_EVENT_TYPES)[keyof typeof PAYMENT_EVENT_TYPES];

/** `referenceId` est l'identifiant de notre abonnement : opaque pour payment. */
export interface PaymentSucceededPayload {
  paymentId: string;
  referenceId: string;
  userId: string;
  amountCents: number;
}

export interface PaymentFailedPayload {
  paymentId: string;
  referenceId: string;
  userId: string;
  amountCents: number;
  reason: string;
}