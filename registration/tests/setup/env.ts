/**
 * Environnement de test.
 *
 * `config.ts` valide les variables d'environnement dès son import et refuse de
 * démarrer sans `DATABASE_URL`, `JWT_SECRET` et `EVENT_URL`. Ce fichier pose des
 * valeurs factices pour que les modules, contrôleurs et adaptateurs puissent être
 * importés dans les tests sans dépendre d'un vrai `.env`.
 *
 * Aucune de ces valeurs n'est un vrai secret. Les suites d'intégration
 * (PostgreSQL, Redis) restent conditionnées à une vraie infrastructure et sont
 * sautées si celle-ci n'est pas disponible.
 */
import { Logger } from '@nestjs/common';

process.env.NODE_ENV ??= 'test';
process.env.SERVICE_NAME ??= 'registration';
process.env.LOG_LEVEL ??= 'silent';
process.env.DATABASE_URL ??= 'postgresql://polybird:polybird@localhost:55999/registration';
process.env.JWT_SECRET ??= 'test-secret-at-least-32-characters-aaaaaaaa';
process.env.JWT_ISSUER ??= 'polybird-auth';
process.env.REDIS_URL ??= 'redis://localhost:6379';
process.env.EVENTS_STREAM ??= 'polybird:tests:events';
process.env.EVENT_URL ??= 'http://127.0.0.1:39111/api/v1';
process.env.EVENT_TIMEOUT_MS ??= '200';
process.env.EVENT_RETRIES ??= '1';

// Les tests d'adaptateurs provoquent volontairement des pannes (5xx, timeouts) :
// couper le logger évite de polluer la sortie de la suite.
Logger.overrideLogger(false);
