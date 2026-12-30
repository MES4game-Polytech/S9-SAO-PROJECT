import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import z from "zod";
import type { Request, Response } from 'express';

import { REGISTRATION_SORTS, RegistrationSort, TIMEFRAME_FILTER, TimeframeFilter } from "../../domain/registration.repository.js";
import { CreateRegistration } from '../../use-cases/create-registration.js';
import { DeleteRegistration } from '../../use-cases/delete-registration.js';
import { GetRegistration } from '../../use-cases/get-registration.js';
import { ListRegistrations } from '../../use-cases/list-registrations.js';
import { AuthenticatedUser } from '../../../../shared/authenticated-user.js';
import { RegistrationResponse, toRegistrationResponse } from './registration-response.js';
import { ZodValidationPipe } from '../../../../infrastructure/http/zod-validation.pipe.js';
import { CurrentUser } from '../../../../infrastructure/http/current-user.decorator.js';
import { Registration } from '../../domain/registration.js';
import { Page } from '../../../../shared/page.js';

const ListQuerySchema = z.object({
    page: z.coerce.number().int().min(1).max(100_000).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),
    sort: z.enum(REGISTRATION_SORTS).default('-createdAt'),
    userId: z.uuid().optional(),
    eventId: z.uuid().optional(),
    timeframe: z.enum(TIMEFRAME_FILTER).optional(),
}).strict();

interface ListQuery {
    page: number;
    pageSize: number;
    sort: RegistrationSort;
    userId?: string;
    eventId?: string;
    timeframe?: TimeframeFilter;
}

const CreateBodySchema = z.object({eventId: z.uuid()}).strict();

const RegistrationIdSchema = z.uuid('id must be a UUID');

@Controller('api/v1/registrations')
export class RegistrationController {
    constructor(
        @Inject(CreateRegistration) private readonly createRegistration: CreateRegistration,
        @Inject(DeleteRegistration) private readonly deleteRegistration: DeleteRegistration,
        @Inject(GetRegistration) private readonly getRegistration: GetRegistration,
        @Inject(ListRegistrations) private readonly listRegistrations: ListRegistrations,  
    ) {}

    @Post()
    @HttpCode(201)
    async create(
        @CurrentUser() requester: AuthenticatedUser,
        @Body(new ZodValidationPipe(CreateBodySchema)) body: { eventId: string },
        @Req() req: Request,
        @Res({ passthrough: true }) res: Response,
    ): Promise<RegistrationResponse> {
        const registration = await this.createRegistration.execute({
            userId: requester.userId,
            eventId: body.eventId,
            requestId: req.requestId,
            authorization: req.header('authorization'),
        });

        res.location(`/api/v1/registrations/${registration.id}`);

        return toRegistrationResponse(registration);
    }

    @Get()
    async list(
        @CurrentUser() requester: AuthenticatedUser,
        @Query(new ZodValidationPipe(ListQuerySchema)) query: ListQuery,
    ): Promise<Page<RegistrationResponse>> {
        const page: Page<Registration> = await this.listRegistrations.execute({
            requester,
            page: query.page,
            pageSize: query.pageSize,
            sort: query.sort,
            registeredFilter: requester.role === 'admin' ? query.userId : undefined,
            eventFilter: query.eventId,
            timeframe: query.timeframe,
        });

        return {
            items: page.items.map(toRegistrationResponse),
            page: page.page,
            pageSize: page.pageSize,
            total: page.total,
        };
    }

    @Get(':id')
    async one(
        @CurrentUser() requester: AuthenticatedUser,
        @Param('id', new ZodValidationPipe(RegistrationIdSchema)) id: string,
    ): Promise<RegistrationResponse> {
        const registration = await this.getRegistration.execute({ registrationId: id, requester });

        return toRegistrationResponse(registration);
    }

    @Delete(':id')
    @HttpCode(204)
    async delete(
        @CurrentUser() requester: AuthenticatedUser,
        @Param('id', new ZodValidationPipe(RegistrationIdSchema)) id: string, 
        @Req() req: Request,
    ): Promise<void> {
        await this.deleteRegistration.execute({
            registrationId: id,
            requester,
            requestId: req.requestId,
        });
    }
}