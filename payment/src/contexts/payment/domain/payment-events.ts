import { randomUUID } from 'node:crypto';

import type { DomainEvent } from '../../../shared/domain-event.js';
import type { Payment } from './payment.js';

/**
 * Les deux seuls faits que ce service publie — et ils sont imposés par le
 * contrat (annexe B.2). Un service sous contrat n'invente pas ses propres
 * événements : tout ce qu'il publie d'autre devient une dépendance que personne
 * n'a signée.
 */
export const PAYMENT_EVENT_TYPES = {
  SUCCEEDED: 'payment.succeeded',
  FAILED: 'payment.failed',
} as const;

export type PaymentEventType = (typeof PAYMENT_EVENT_TYPES)[keyof typeof PAYMENT_EVENT_TYPES];

/** Payload du contrat : `{ paymentId, referenceId, userId, amountCents }`. */
export interface PaymentSucceededPayload {
  paymentId: string;
  referenceId: string;
  userId: string;
  amountCents: number;
}

/** Le contrat y ajoute `reason` pour l'échec. */
export interface PaymentFailedPayload extends PaymentSucceededPayload {
  reason: string;
}

export interface EventOptions {
  requestId?: string;
  now?: Date;
}

/**
 * Enveloppe du contrat : `id`, `type`, `occurredAt`, `requestId?`, `payload`.
 * `requestId` est **omis** plutôt que posé à `undefined` : un JSON ne connaît
 * pas undefined, et une clé portant la valeur null n'a pas le même sens qu'une
 * clé absente.
 */
function envelope<T>(type: PaymentEventType, payload: T, options: EventOptions): DomainEvent<T> {
  return {
    id: randomUUID(),
    type,
    occurredAt: (options.now ?? new Date()).toISOString(),
    ...(options.requestId ? { requestId: options.requestId } : {}),
    payload,
  };
}

function payloadOf(payment: Payment): PaymentSucceededPayload {
  return {
    paymentId: payment.id,
    referenceId: payment.referenceId,
    userId: payment.userId,
    amountCents: payment.amountCents,
  };
}

export function paymentSucceededEvent(
  payment: Payment,
  options: EventOptions = {},
): DomainEvent<PaymentSucceededPayload> {
  return envelope(PAYMENT_EVENT_TYPES.SUCCEEDED, payloadOf(payment), options);
}

export function paymentFailedEvent(
  payment: Payment,
  options: EventOptions = {},
): DomainEvent<PaymentFailedPayload> {
  return envelope(
    PAYMENT_EVENT_TYPES.FAILED,
    { ...payloadOf(payment), reason: payment.failureReason ?? 'declined' },
    options,
  );
}

/** Le fait correspondant au résultat d'un paiement. */
export function paymentEvent(
  payment: Payment,
  options: EventOptions = {},
): DomainEvent<PaymentSucceededPayload | PaymentFailedPayload> {
  return payment.succeeded ? paymentSucceededEvent(payment, options) : paymentFailedEvent(payment, options);
}
