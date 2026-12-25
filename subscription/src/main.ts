import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';
// Import nommé : pino-http est un module CommonJS, et en ESM l'import par défaut
// lie l'objet module entier, que TypeScript ne déclare pas callable.
import { pinoHttp } from 'pino-http';
import type { Request } from 'express';

import { AppModule } from './app.module.js';
import { config } from './config.js';
import { requestId } from './infrastructure/http/request-id.middleware.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);

  app.use(helmet());
  // L'ordre compte : le corrélateur passe avant le logger, sinon la première
  // ligne de log de chaque requête n'a pas encore d'identifiant.
  app.use(requestId);
  app.use(
    pinoHttp({
      level: config.LOG_LEVEL,
      genReqId: (req) => (req as Request).requestId,
      // /health est sondé toutes les 10 s par Docker : il noierait les logs.
      autoLogging: { ignore: (req) => (req as Request).url === '/health' },
      // Le Bearer token n'a rien à faire dans un journal.
      redact: ['req.headers.authorization'],
    }),
  );
  app.enableCors({ origin: config.CORS_ORIGINS });
  app.enableShutdownHooks();

  await app.listen(config.PORT);
  Logger.log(`${config.SERVICE_NAME} listening on http://localhost:${config.PORT}`, 'Bootstrap');
}

bootstrap().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
