import type { AuthenticatedUser } from '../../../shared/authenticated-user.js';
import { NotPaymentOwner, PaymentNotFound } from '../domain/payment.errors.js';
import type { Payment } from '../domain/payment.js';
import type { PaymentRepository } from '../domain/payment.repository.js';

export class GetPayment {
  constructor(private readonly payments: PaymentRepository) {}

  async execute(paymentId: string, user: AuthenticatedUser): Promise<Payment> {
    const payment = await this.payments.findById(paymentId);

    if (!payment) throw new PaymentNotFound(paymentId);

    // L'admin est un rôle, pas une étiquette d'affichage : il lit les paiements
    // de la plateforme (support, rapprochement comptable). Le tiers, lui, reçoit
    // un 403 — pas un 404 qui ferait deviner l'existence de la ressource.
    if (payment.userId !== user.userId && user.role !== 'admin') {
      throw new NotPaymentOwner(paymentId, user.userId);
    }

    return payment;
  }
}
