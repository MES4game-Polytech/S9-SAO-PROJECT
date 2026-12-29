import type { AuthenticatedUser } from '../../../shared/authenticated-user.js';
import type { Page } from '../../../shared/page.js';
import type { Payment } from '../domain/payment.js';
import type { PaymentRepository } from '../domain/payment.repository.js';

export interface ListPaymentsQuery {
  page: number;
  pageSize: number;
  referenceId?: string;
  /**
   * Filtre demandé par l'appelant. Il n'est honoré que pour un admin : un
   * utilisateur simple ne choisit pas de quels paiements il prend connaissance.
   */
  userId?: string;
}

export class ListPayments {
  constructor(private readonly payments: PaymentRepository) {}

  async execute(query: ListPaymentsQuery, user: AuthenticatedUser): Promise<Page<Payment>> {
    return this.payments.findPage({
      page: query.page,
      pageSize: query.pageSize,
      referenceId: query.referenceId,
      // Le contrat : « filtré sur l'utilisateur (tout pour admin) ». C'est le
      // rôle qui décide, pas un paramètre de la requête.
      userId: user.role === 'admin' ? query.userId : user.userId,
    });
  }
}
