import 'reflect-metadata';

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
import type { Request } from 'express';
import { pinoHttp } from 'pino-http';
import swaggerUi from 'swagger-ui-express';
import { parse } from 'yaml';

import { AppModule } from './app.module.js';
import { config } from './config.js';
import { requestId } from './infrastructure/http/request-id.middleware.js';


export async function createApp(): Promise<INestApplication> {
    const app = await NestFactory.create(AppModule);

    app.use(helmet());

    app.use(requestId);
    app.use(
        pinoHttp({
            level: config.LOG_LEVEL,
            genReqId: (req) => (req as Request).requestId,
            autoLogging: { ignore: (req) => (req as Request).url === '/health' },
            redact: ['req.headers.authorization'],
        }),
    );

    app.enableCors({ origin: config.CORS_ORIGINS });
    app.enableShutdownHooks();
    mountDocs(app);

    return app;
}

function mountDocs(app: INestApplication): void {
    const specPath = path.resolve(process.cwd(), 'docs', 'openapi.yaml');
    const spec = parse(readFileSync(specPath, 'utf8')) as object;

    app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: 'PolyBird — registration'}));
}