import { Controller, Get, Inject, Req, Res } from "@nestjs/common";
import type { Request, Response } from 'express';

import { PrismaClient } from "../../generated/prisma/client.js";
import { RedisService } from "../messaging/redis.service.js";
import { Public } from "./public.decorator.js";
import { config } from "../../config.js";

interface CheckReport {
    status: 'ok' | 'error';
    detail?: string;
}

interface ReadinessReport {
    status: 'ok' | 'degraded';
    service: string;
    checks: Record<string, CheckReport>;
    requestId?: string;
}

@Controller()
export class HealthController {
    constructor(
        @Inject(PrismaClient) private readonly prisma: PrismaClient,
        @Inject(RedisService) private readonly redis: RedisService,
    ) {}

    @Public()
    @Get('health')
    health(): { status: 'ok', service: string } {
        return { status: 'ok', service: config.SERVICE_NAME };
    }

    @Public()
    @Get('ready')
    async ready(@Req() req: Request, @Res({ passthrough: true }) res: Response): Promise<ReadinessReport>{
        const checks = {
            database: await probe(async () => {
                await this.prisma.$queryRaw`SELECT 1`;
            }),
            events: await probe(async () => {
                await this.redis.client.ping();
            }),
        };

        const degraded = Object.values(checks).some((check) => check.status !== 'ok');
        if (degraded) {
            res.status(503);
        }

        return {
            status: degraded ? 'degraded' : 'ok',
            service: config.SERVICE_NAME,
            checks,
            requestId: req.requestId, 
        }
    }
}

async function probe(check: () => Promise<unknown>): Promise<CheckReport> {
    try{
        await check();

        return { status: 'ok' };
    } catch(error) {
        return {status: 'error', detail: error instanceof Error ? error.message : String(error) };
    }
}