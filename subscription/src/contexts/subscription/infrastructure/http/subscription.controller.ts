import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import { z } from 'zod';
import type { Request, Response } from 'express';

import { CurrentUser } from '../../../../infrastructure/http/current-user.decorator.js';
import { ZodValidationPipe } from '../../../../infrastructure/http/zod-validation.pipe.js';
import type { AuthenticatedUser } from '../../../../shared/authenticated-user.js';
import type { Page } from '../../../../shared/page.js';
import { SUBSCRIPTION_SORTS } from '../../domain/subscription.repository.js';
import { SUBSCRIPTION_PLANS, type SubscriptionPlan } from '../../domain/subscription-plan.js';
import type { Subscription } from '../../domain/subscription.js';
import { CancelSubscription } from '../../use-cases/cancel-subscription.js';
import { CreateSubscription } from '../../use-cases/create-subscription.js';
import { GetSubscription } from '../../use-cases/get-subscription.js';
import { ListSubscriptions } from '../../use-cases/list-subscriptions.js';
import { toSubscriptionResponse, type SubscriptionResponse } from './subscription-response.js';

/**
 * `page`/`pageSize` arrivent en chaînes : la coercition est du ressort de la
 * bordure HTTP, jamais du cas d'usage. `pageSize` est borné à 100 comme ailleurs
 * dans la plateforme, pour qu'une liste ne puisse pas demander toute la table.
 * `page` est borné à 100 000 : sans plafond, `?page=9e306` donnera un `skip`
 * infini rejeté par Prisma (donc un 500), et un offset de quelques milliards
 * ferait scaner la table entière sur une seule requête.
 * `.strict()` refuse en plus tout champ inconnu : un `priceCents` envoyé par un
 * client curieux ne doit pas voyager jusqu'au domaine, et un `?utm_source=` collé
 * par un navigateur sur une URL d'API est une erreur, pas un filtrage implicite.
 */
const ListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    status: z.enum(['PENDING', 'ACTIVE', 'FAILED', 'CANCELLED']).optional(),
    sort: z.enum(SUBSCRIPTION_SORTS).default('-createdAt'),
    userId: z.uuid().optional(),
  })
  .strict();

interface ListQuery {
  page: number;
  pageSize: number;
  status?: 'PENDING' | 'ACTIVE' | 'FAILED' | 'CANCELLED';
  sort: (typeof SUBSCRIPTION_SORTS)[number];
  userId?: string;
}

/**
 * Le corps d'une création ne porte qu'un plan. Ni prix, ni statut, ni
 * utilisateur : le premier vient du catalogue, le second de la machine à états,
 * le troisième du jeton (règles 2 et 3 du modèle).
 */
const CreateBodySchema = z.object({ plan: z.enum(SUBSCRIPTION_PLANS) }).strict();

const SubscriptionIdSchema = z.uuid('id must be a UUID');

/**
 * Bordure HTTP du contexte. Ni logique métier, ni accès à la base : lire
 * l'appelant, valider, déléguer au cas d'usage, mettre en forme.
 */
@Controller('api/v1/subscriptions')
export class SubscriptionController {
  constructor(
    @Inject(CreateSubscription) private readonly createSubscription: CreateSubscription,
    @Inject(CancelSubscription) private readonly cancelSubscription: CancelSubscription,
    @Inject(GetSubscription) private readonly getSubscription: GetSubscription,
    @Inject(ListSubscriptions) private readonly listSubscriptions: ListSubscriptions,
  ) {}

  @Post()
  @HttpCode(201)
  async create(
    @CurrentUser() requester: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateBodySchema)) body: { plan: SubscriptionPlan },
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SubscriptionResponse> {
    const subscription = await this.createSubscription.execute({
      userId: requester.userId,
      plan: body.plan,
      requestId: req.requestId,
      // Relayé tel quel : payment identifie le payeur d'après ce jeton.
      authorization: req.header('authorization'),
    });

    // 201 + Location : la ressource existe, y compris quand le paiement a échoué
    // (elle est alors FAILED, et le corps le dit).
    res.location(`/api/v1/subscriptions/${subscription.id}`);

    return toSubscriptionResponse(subscription);
  }

  @Get()
  async list(
    @CurrentUser() requester: AuthenticatedUser,
    @Query(new ZodValidationPipe(ListQuerySchema)) query: ListQuery,
  ): Promise<Page<SubscriptionResponse>> {
    const page: Page<Subscription> = await this.listSubscriptions.execute({
      requester,
      status: query.status,
      page: query.page,
      pageSize: query.pageSize,
      sort: query.sort,
      // Un utilisateur normal ne choisit pas qui il liste : le cas d'usage
      // forcera son propre identifiant.
      ownerFilter: requester.role === 'admin' ? query.userId : undefined,
    });

    return {
      items: page.items.map(toSubscriptionResponse),
      page: page.page,
      pageSize: page.pageSize,
      total: page.total,
    };
  }

  @Get(':id')
  async one(
    @CurrentUser() requester: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(SubscriptionIdSchema)) id: string,
  ): Promise<SubscriptionResponse> {
    const subscription = await this.getSubscription.execute({ subscriptionId: id, requester });

    return toSubscriptionResponse(subscription);
  }

  /**
   * Changement d'état explicite plutôt qu'un `PATCH` fourre-tout : c'est
   * l'action du modèle, pas la modification d'un champ.
   */
  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(
    @CurrentUser() requester: AuthenticatedUser,
    @Param('id', new ZodValidationPipe(SubscriptionIdSchema)) id: string,
    @Req() req: Request,
  ): Promise<SubscriptionResponse> {
    const subscription = await this.cancelSubscription.execute({
      subscriptionId: id,
      requester,
      requestId: req.requestId,
    });

    return toSubscriptionResponse(subscription);
  }
}
