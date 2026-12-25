import { Inject, Injectable } from '@nestjs/common';

import {
  Prisma,
  PrismaClient,
  type Subscription as SubscriptionRow,
} from '../../../../generated/prisma/client.js';

import type { Page } from '../../../../shared/page.js';
import { SubscriptionAlreadyPendingOrActive } from '../../domain/subscription.errors.js';
import type {
  SubscriptionQuery,
  SubscriptionRepository,
  SubscriptionSort,
} from '../../domain/subscription.repository.js';
import type { SubscriptionStatus } from '../../domain/subscription-status.js';
import { Subscription } from '../../domain/subscription.js';

/**
 * Adaptateur Prisma du port `SubscriptionRepository`.
 *
 * Seul fichier du service qui connaisse Prisma et la table `subscriptions` :
 * les cas d'usage ignorent l'ORM, et leurs tests unitaires tournent sans base
 * grâce au repository en mémoire. Le constructeur prend un `PrismaClient` et non
 * `PrismaService` pour que la suite d'intégration puisse lui passer un client
 * branché sur une base de test.
 */
@Injectable()
export class PrismaSubscriptionRepository implements SubscriptionRepository {
  //Injection explicite du client : c'est le jeton enregistré par DatabaseModule.
  constructor(@Inject(PrismaClient) private readonly prisma: PrismaClient) {}

  async create(subscription: Subscription): Promise<void> {
    const props = subscription.toProps();

    try {
      // createdAt / updatedAt sont laissés à la base (@default(now()), @updatedAt) :
      // l'horloge du serveur reste la seule référence de l'ordre des lignes.
      await this.prisma.subscription.create({
        data: {
          id: props.id,
          userId: props.userId,
          plan: props.plan,
          status: props.status,
          priceCents: props.priceCents,
          currency: props.currency,
          paymentId: props.paymentId,
          failureReason: props.failureReason,
          startsAt: props.startsAt,
          endsAt: props.endsAt,
          cancelledAt: props.cancelledAt,
        },
      });
    } catch (error) {
      // L'index unique partiel `subscriptions_one_live_per_user` ferme la fenêtre
      // que laisse la vérification applicative entre deux POST simultanés. Sans ce
      // renvoi, la course sortirait en 500 au lieu du 409 du contrat.
      if (isUniqueViolation(error)) {
        const competing = await this.findPendingOrActiveByUserId(props.userId);

        throw new SubscriptionAlreadyPendingOrActive(props.userId, competing?.status ?? 'PENDING');
      }

      throw error;
    }
  }

  /**
   * Compare-and-set : l'écriture n'a lieu que si la ligne est encore dans
   * `expectedStatus`. `count === 0` veut dire « un autre traitement a gagné »,
   * et le cas d'usage le traduit en no-op plutôt qu'en erreur — c'est ce qui rend
   * idempotents les consommateurs d'événements `payment.*`.
   */
  async save(subscription: Subscription, expectedStatus: SubscriptionStatus): Promise<boolean> {
    const props = subscription.toProps();

    const updated = await this.prisma.subscription.updateMany({
      where: { id: props.id, status: expectedStatus },
      data: {
        status: props.status,
        paymentId: props.paymentId,
        failureReason: props.failureReason,
        startsAt: props.startsAt,
        endsAt: props.endsAt,
        cancelledAt: props.cancelledAt,
      },
    });

    return updated.count === 1;
  }

  async findById(id: string): Promise<Subscription | null> {
    const row = await this.prisma.subscription.findUnique({ where: { id } });

    return row ? toDomain(row) : null;
  }

  async findPendingOrActiveByUserId(userId: string): Promise<Subscription | null> {
    const row = await this.prisma.subscription.findFirst({
      where: { userId, status: { in: ['PENDING', 'ACTIVE'] } },
      orderBy: { createdAt: 'desc' },
    });

    return row ? toDomain(row) : null;
  }

  async findPage(query: SubscriptionQuery): Promise<Page<Subscription>> {
    const where: Prisma.SubscriptionWhereInput = {
      ...(query.userId ? { userId: query.userId } : {}),
      ...(query.status ? { status: query.status } : {}),
    };

    // Une transaction met la page et son total d'accord : deux requêtes libres
    // pourraient compter des lignes apparues entre-temps.
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.subscription.findMany({
        where,
        orderBy: orderByOf(query.sort),
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.prisma.subscription.count({ where }),
    ]);

    return { items: rows.map(toDomain), page: query.page, pageSize: query.pageSize, total };
  }
}

/**
 * `sort` vient de l'extérieur, donc la correspondance est fermée : une valeur
 * non prévue retombe sur l'ordre par défaut plutôt que d'aller chercher un
 * nom de colonne inventé.
 */
function orderByOf(sort: SubscriptionSort = '-createdAt'): Prisma.SubscriptionOrderByWithRelationInput[] {
  const direction = sort.startsWith('-') ? 'desc' : 'asc';
  const field = sort.replace(/^-/, '') as 'createdAt' | 'startsAt';

  // startsAt est nullable : sans second critère, l'ordre des lignes PENDING
  // (toutes à NULL) dépendrait de l'humeur de PostgreSQL.
  return field === 'startsAt'
    ? [{ startsAt: direction }, { createdAt: 'desc' }]
    : [{ createdAt: direction }];
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

/**
 * Ligne -> entité. `rehydrate` contourne le constructeur privé : la ligne a déjà
 * satisfait les invariants à l'écriture, une erreur métier n'a rien à faire au
 * milieu d'une lecture.
 */
function toDomain(row: SubscriptionRow): Subscription {
  return Subscription.rehydrate({
    id: row.id,
    userId: row.userId,
    plan: row.plan,
    status: row.status,
    priceCents: row.priceCents,
    currency: row.currency,
    paymentId: row.paymentId,
    failureReason: row.failureReason,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    cancelledAt: row.cancelledAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  });
}
