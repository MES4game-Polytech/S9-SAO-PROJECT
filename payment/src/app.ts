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

/**
 * Composition de l'application : tout ce qui précède l'écoute, et rien d'autre.
 *
 * `main.ts` ne fait que lancer ; un test d'intégration peut obtenir exactement le
 * même empilement (garde global, filtre, corrélation, logs) que la production.
 * Sans ce partage, le scénario de bout en bout testait un module orphelin de ses
 * middlewares — et il l'a montré en recevant `requestId: undefined`.
 */
export async function createApp(): Promise<INestApplication> {
  const app = await NestFactory.create(AppModule);

  app.use(helmet());

  // Ordre voulu : la corrélation avant le logger, sinon la première ligne de log
  // d'une requête n'a pas encore d'identifiant.
  app.use(requestId);
  app.use(
    pinoHttp({
      level: config.LOG_LEVEL,
      genReqId: (req) => (req as Request).requestId,
      // /health est sondé toutes les 10 s par Docker : il noierait les journaux.
      autoLogging: { ignore: (req) => (req as Request).url === '/health' },
      // Le Bearer token n'a rien à faire dans un journal.
      redact: ['req.headers.authorization'],
    }),
  );

  app.enableCors({ origin: config.CORS_ORIGINS });
  app.enableShutdownHooks();
  mountDocs(app);

  return app;
}

/**
 * Documentation servie par le service lui-même, à partir de `docs/openapi.yaml` :
 * une seule source de vérité, lue au démarrage. Le gateway de l'hôte n'a qu'à
 * exposer `/docs/payment/` sur ce routeur pour la remonter dans sa doc agrégée.
 *
 * Le fichier est lu au démarrage et non compilé dans le binaire : le Dockerfile
 * copie `docs/` à côté de `dist/`, donc corriger la doc ne demande pas de
 * recompiler TypeScript.
 */
function mountDocs(app: INestApplication): void {
  const specPath = path.resolve(process.cwd(), 'docs', 'openapi.yaml');
  const spec = parse(readFileSync(specPath, 'utf8')) as object;

  app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: 'PolyBird — payment' }));
}
