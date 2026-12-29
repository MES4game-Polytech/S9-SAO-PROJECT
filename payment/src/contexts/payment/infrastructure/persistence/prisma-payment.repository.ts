import { Inject, Injectable } from '@nestjs/common';

import { Prisma, PrismaClient, type Payment as PaymentRow } from '../../../../generated/prisma/client.js';

import type { Page } from '../../../../shared/page.js';
import { Payment } from '../../domain/payment.js';
import type {
  PaymentCreation,
  PaymentPageQuery,
  PaymentRepository,
} from '../../domain/payment.repository.js';

/**
 * Adaptateur Prisma du port `PaymentRepository`.
 *
 * Seul fichier du service qui connaisse Prisma et la table `payments`. Le
 * constructeur prend un `PrismaClient` et non `PrismaService`, pour que la suite
 * d'intégration puisse lui passer un client branché sur une base de test.
 */
@Injectable()
export class PrismaPaymentRepository implements PaymentRepository {
  constructor(@Inject(PrismaClient) private readonly prisma: PrismaClient) {}

  /**
   * L'idempotence du contrat est écrite ici, pas au-dessus.
   *
   * Un `SELECT` puis `INSERT` ne suffit pas : deux POST simultains du même
   * couple `(referenceId, userId)` passeraient tous les deux le test « n'existe
   * pas encore ». C'est l'index unique qui tranche, et l'on relit la ligne gagnée
   * pour la rendre avec `created: false` — le cas d'usage en fera un `200` sans
   * seconde publication.
   */
  async create(payment: Payment): Promise<PaymentCreation> {
    const props = payment.toProps();

    try {
      // created_at est laissé à la base (@default(now())) : l'horloge du serveur
      // reste la seule référence de l'ordre des lignes.
      await this.prisma.payment.create({
        data: {
          id: props.id,
          referenceId: props.referenceId,
          userId: props.userId,
          amountCents: props.amountCents,
          currency: props.currency,
          status: props.status,
          failureReason: props.failureReason,
        },
      });

      return { payment, created: true };
    } catch (error) {
      if (isUniqueViolation(error)) {
        const existing = await this.prisma.payment.findUnique({
          where: { userId_referenceId: { userId: props.userId, referenceId: props.referenceId } },
        });

        // Le couple a été trouvé par l'index mais plus par la relecture : une
        // ligne effacée entre-temps. Ce service ne supprime rien, donc si cela
        // arrivait, ce serait un bug — et un bug mérite de rester visible.
        if (!existing) throw error;

        return { payment: toDomain(existing), created: false };
      }

      throw error;
    }
  }

  async findById(id: string): Promise<Payment | null> {
    const row = await this.prisma.payment.findUnique({ where: { id } });

    return row ? toDomain(row) : null;
  }

  async findPage(query: PaymentPageQuery): Promise<Page<Payment>> {
    const where: Prisma.PaymentWhereInput = {
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.referenceId ? { referenceId: query.referenceId } : {}),
    };

    // Une transaction met la page et son total d'accord : deux requêtes libres
    // pourraient compter des lignes apparues entre-temps.
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.payment.findMany({
        where,
        // `id` en second critère : sans lui, deux paiements créés dans la même
        // milliseconde pourraient apparaître sur deux pages ou sur aucune.
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.payment.count({ where }),
    ]);

    return { items: rows.map(toDomain), page: query.page, pageSize: query.pageSize, total };
  }
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/** Ligne -> entité, sans repasser par les règles d'écriture. */
function toDomain(row: PaymentRow): Payment {
  return Payment.fromPersistence({
    id: row.id,
    referenceId: row.referenceId,
    userId: row.userId,
    amountCents: row.amountCents,
    currency: row.currency,
    status: row.status,
    failureReason: row.failureReason,
    createdAt: row.createdAt,
  });
}
