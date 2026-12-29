import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';

import type { AuthenticatedUser } from '../../../../shared/authenticated-user.js';
import type { Page } from '../../../../shared/page.js';
import { CreatePayment } from '../../use-cases/create-payment.js';
import { GetPayment } from '../../use-cases/get-payment.js';
import { ListPayments } from '../../use-cases/list-payments.js';
import type { Payment } from '../../domain/payment.js';
import { CurrentUser } from '../../../../infrastructure/http/current-user.decorator.js';
import { ZodValidationPipe } from '../../../../infrastructure/http/zod-validation.pipe.js';
import { toPaymentResponse, type PaymentResponse } from './payment-response.js';

/**
 * Corps attendu par le contrat (annexe B.2). `.strict()` ferme la porte aux
 * inventions : un hôte qui enverrait `userId` dans le corps — le contrat ne le
 * prévoit pas, le payeur se lit dans le jeton — doit le savoir maintenant, en
 * 400, plutôt que voir son champ silencieusement ignoré.
 */
const CreateBodySchema = z
  .object({
    referenceId: z.string().min(1).max(512),
    amountCents: z.coerce.number().int().min(0),
    currency: z
      .string()
      .length(3)
      .optional()
      .default('EUR'),
    simulate: z.enum(['succeed', 'fail']).optional(),
  })
  .strict();

interface CreateBody {
  referenceId: string;
  amountCents: number;
  currency: string;
  simulate?: 'succeed' | 'fail';
}

/**
 * `page` est borné : sans plafond, `?page=9e306` deviendrait un `skip` infini
 * rejeté par la base (donc un 500), et un offset de quelques milliards ferait
 * scaner la table sur une seule requête authentifiée.
 */
const ListQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    referenceId: z.string().min(1).max(512).optional(),
  })
  .strict();

interface ListQuery {
  page: number;
  pageSize: number;
  referenceId?: string;
}

/**
 * Bordure HTTP du service : lire l'appelant, valider, déléguer, mettre en forme.
 * Aucune règle métier ici — pas même la règle d'idempotence, qui est une
 * question de persistance.
 */
@Controller('api/v1/payments')
export class PaymentController {
  constructor(
    @Inject(CreatePayment) private readonly createPayment: CreatePayment,
    @Inject(GetPayment) private readonly getPayment: GetPayment,
    @Inject(ListPayments) private readonly listPayments: ListPayments,
  ) {}

  /**
   * `201` à la création, `200` au rejeu — le contrat distingue les deux, et le
   * `Location` est demandé sur la création.
   */
  @Post()
  async create(
    @CurrentUser() requester: AuthenticatedUser,
    @Body(new ZodValidationPipe(CreateBodySchema)) body: CreateBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PaymentResponse> {
    const { payment, created } = await this.createPayment.execute({
      referenceId: body.referenceId,
      // Le payeur est celui du jeton. Rien dans le corps ne peut le remplacer.
      userId: requester.userId,
      amountCents: body.amountCents,
      currency: body.currency,
      simulate: body.simulate,
      requestId: req.requestId,
    });

    res.status(created ? 201 : 200);
    res.location(`/api/v1/payments/${payment.id}`);

    return toPaymentResponse(payment);
  }

  @Get()
  async list(
    @CurrentUser() requester: AuthenticatedUser,
    @Query(new ZodValidationPipe(ListQuerySchema)) query: ListQuery,
  ): Promise<Page<PaymentResponse>> {
    const page: Page<Payment> = await this.listPayments.execute(query, requester);

    return {
      items: page.items.map(toPaymentResponse),
      page: page.page,
      pageSize: page.pageSize,
      total: page.total,
    };
  }

  @Get(':id')
  async one(
    @CurrentUser() requester: AuthenticatedUser,
    // L'identifiant d'un paiement est un UUID (contrat : `format: uuid`) ; un
    // autre forme est une erreur de requête, pas une ressource inconnue.
    @Param('id', new ZodValidationPipe(z.uuid('id must be a UUID'))) id: string,
  ): Promise<PaymentResponse> {
    return toPaymentResponse(await this.getPayment.execute(id, requester));
  }
}
