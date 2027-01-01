import { Inject, Injectable } from "@nestjs/common";

import { Prisma, PrismaClient, type Registration as RegistrationRow } from "../../../../generated/prisma/client.js";

import { RegistrationQuery, RegistrationRepository, RegistrationSort } from "../../domain/registration.repository.js";
import { Registration } from "../../domain/registration.js";
import { AlreadyRegistered } from "../../domain/registration.errors.js";
import { Page } from "../../../../shared/page.js";

@Injectable()
export class PrismaRegistrationRepository implements RegistrationRepository {
    constructor(@Inject(PrismaClient) private readonly prisma: PrismaClient) {}

    async create(registration: Registration): Promise<void> {
        const props = registration.toProps();

        try {
            await this.prisma.registration.create({
                data: {
                    id: props.id,
                    userId: props.userId,
                    eventId: props.eventId,
                    createdAt: props.createdAt,
                    endsAt: props.endsAt,
                },
            });
        } catch (error) {
            // Filet contre les requêtes concurrentes entre findByUserAndEvent et create.
            if (isUniqueViolation(error)){
                throw new AlreadyRegistered(props.userId, props.eventId);
            }
            throw error;
        }
    }

    async deleteById(id: string): Promise<boolean> {
        try {
            await this.prisma.registration.delete({ where: { id } })
            return true;
        } catch(error) {
            if (isRecordNotFound(error)){ 
                return false
            }
            throw error;
        }
    }

    async deleteByEventId(eventId: string): Promise<number> {
        const { count } = await this.prisma.registration.deleteMany({ where: { eventId } })
        return count;
    }

    async updateEndsAtByEventId(eventId: string, endsAt: Date): Promise<number> {
        const { count } = await this.prisma.registration.updateMany({
            where: { eventId }, 
            data: { endsAt },
        })
        return count;
    }

    async findById(id: string): Promise<Registration | null> {
        const row = await this.prisma.registration.findUnique({ where: {id} });

        return row ? toDomain(row) : null;
    }

    async findByUserAndEvent(userId: string, eventId: string): Promise<Registration | null> {
        const row = await this.prisma.registration.findUnique({ where: { userId_eventId : { userId, eventId } } });

        return row ? toDomain(row) : null;
    }

    async findPage(query: RegistrationQuery): Promise<Page<Registration>> {
        const now = new Date();

        const where: Prisma.RegistrationWhereInput = {
            ...(query.userId ? { userId: query.userId } : {}),
            ...(query.eventId ? { eventId: query.eventId} : {}),
            ...(query.timeframe ? 
                { endsAt: query.timeframe === 'past' ? { lte: now } 
                : {gt: now}} : {}
            ),
        };

        // Même transaction pour garantir la cohérence entre les éléments retournés et `total`.
        const [rows, total] = await this.prisma.$transaction([
            this.prisma.registration.findMany({
                where: where,
                orderBy: orderByOf(query.sort),
                skip: (query.page - 1) * query.pageSize,
                take: query.pageSize,
            }),
            this.prisma.registration.count({ where }),
        ]);

        return { items: rows.map(toDomain), page: query.page, pageSize: query.pageSize, total}
    }
}

function orderByOf(sort: RegistrationSort = '-createdAt'): Prisma.RegistrationOrderByWithRelationInput[] {
    const direction = sort.startsWith('-') ? 'desc' : 'asc';
    const field = sort.replace(/^-/, '') as 'createdAt' | 'endsAt';

    return field === 'endsAt' ? [ {endsAt: direction}, { createdAt: 'desc'} ] : [{ createdAt: direction }];
}

function isUniqueViolation(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

function isRecordNotFound(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025';
}

function toDomain(row: RegistrationRow): Registration {
    return Registration.rehydrate({
        id: row.id,
        userId: row.userId,
        eventId: row.eventId,
        createdAt: row.createdAt,
        endsAt: row.endsAt,
    })
}