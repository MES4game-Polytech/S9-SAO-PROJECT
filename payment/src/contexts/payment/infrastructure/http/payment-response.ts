import type { Payment } from '../../domain/payment.js';

/**
 * Représentation publique d'un paiement : exactement le schéma `Payment` du
 * contrat, ni plus ni moins.
 *
 * `failureReason` reste à l'intérieur. Le contrat ne le expose pas, et un champ
 * de trop est une dépendance : un groupe qui s'y accrocherait demain nous
 * rendrait responsable d'un détail de notre simulation.
 */
export interface PaymentResponse {
  id: string;
  referenceId: string;
  userId: string;
  amountCents: number;
  currency: string;
  status: 'SUCCEEDED' | 'FAILED';
  createdAt: string;
}

export function toPaymentResponse(payment: Payment): PaymentResponse {
  return {
    id: payment.id,
    referenceId: payment.referenceId,
    userId: payment.userId,
    amountCents: payment.amountCents,
    currency: payment.currency,
    status: payment.status,
    createdAt: payment.createdAt.toISOString(),
  };
}
