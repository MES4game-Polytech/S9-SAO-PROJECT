import { Payment, type PaymentProps } from '../../src/contexts/payment/domain/payment.js';
import type {
  PaymentCreation,
  PaymentPageQuery,
  PaymentRepository,
} from '../../src/contexts/payment/domain/payment.repository.js';
import type { Page } from '../../src/shared/page.js';

/**
 * Faux dépôt : stocke des copies (comme une base) et rend des entités
 * reconstruites. Il reproduit surtout l'**index unique** `(userId, referenceId)` :
 * sans lui, un test ne pourrait jamais vérifier qu'un rejeu ne publie rien, et
 * c'est précisément la règle que le contrat nous impose.
 */
export class InMemoryPaymentRepository implements PaymentRepository {
  private readonly rows = new Map<string, PaymentProps>();

  clear(): void {
    this.rows.clear();
  }

  async create(payment: Payment): Promise<PaymentCreation> {
    const existing = [...this.rows.values()].find(
      (row) => row.userId === payment.userId && row.referenceId === payment.referenceId,
    );

    if (existing) {
      return { payment: Payment.fromPersistence(existing), created: false };
    }

    this.rows.set(payment.id, payment.toProps());

    return { payment, created: true };
  }

  async findById(id: string): Promise<Payment | null> {
    const props = this.rows.get(id);

    return props ? Payment.fromPersistence(props) : null;
  }

  async findPage(query: PaymentPageQuery): Promise<Page<Payment>> {
    const filtered = [...this.rows.values()]
      .filter((row) => query.userId === undefined || row.userId === query.userId)
      .filter((row) => query.referenceId === undefined || row.referenceId === query.referenceId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));

    const start = (query.page - 1) * query.pageSize;

    return {
      items: filtered
        .slice(start, start + query.pageSize)
        .map((row) => Payment.fromPersistence(row)),
      page: query.page,
      pageSize: query.pageSize,
      total: filtered.length,
    };
  }
}
