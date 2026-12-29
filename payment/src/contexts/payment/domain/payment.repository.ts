import type { Page } from '../../../shared/page.js';
import type { Payment } from './payment.js';

export interface PaymentPageQuery {
  page: number;
  pageSize: number;
  /** Absent côté admin : la liste porte alors tous les paiements. */
  userId?: string;
  referenceId?: string;
}

/**
 * Résultat d'une création : soit le paiement vient d'être écrit, soit le couple
 * `(referenceId, userId)` existait déjà et l'on rend celui en place.
 *
 * La distinction n'est pas un confort : elle décide du code HTTP (`201` contre
 * `200`) et surtout de la publication. Un paiement rejoué ne doit jamais émettre
 * un second `payment.succeeded` — l'hôte, lui, déclencherait deux fois la suite
 * de son scénario.
 */
export interface PaymentCreation {
  payment: Payment;
  created: boolean;
}

/**
 * PORT de persistance. Le domaine ne connaît ni Prisma ni SQL : il sait qu'un
 * paiement se range, se relit par identifiant et se page.
 */
export interface PaymentRepository {
  create(payment: Payment): Promise<PaymentCreation>;
  findById(id: string): Promise<Payment | null>;
  findPage(query: PaymentPageQuery): Promise<Page<Payment>>;
}
