/**
 * Environnement de test.
 *
 * `config.ts` valide le processus entier à l'import et refuse de tourner sans
 * `DATABASE_URL`, `JWT_SECRET` et `PAYMENT_URL`. Ce fichier pose des valeurs
 * factices pour que la couche HTTP et les adaptateurs soient importables dans les
 * tests. Aucune n'est un vrai secret ; `PAYMENT_URL` désigne le faux serveur que
 * les tests d'adaptateur démarrent eux-mêmes sur ce port.
 *
 * Les suites qui exigent une infrastructure réelle (PostgreSQL, Redis) restent
 * conditionnées à une vérification explicite et se déclarent sautées sinon.
 */
import { Logger } from '@nestjs/common';

process.env.NODE_ENV ??= 'test';
process.env.SERVICE_NAME ??= 'subscription';
process.env.LOG_LEVEL ??= 'silent';
process.env.DATABASE_URL ??= 'postgresql://polybird:polybird@localhost:55999/subscriptions';
process.env.JWT_SECRET ??= 'test-secret-at-least-32-characters-aaaaaaaa';
process.env.JWT_ISSUER ??= 'polybird-auth';
process.env.REDIS_URL ??= 'redis://localhost:6379';
process.env.EVENTS_STREAM ??= 'polybird:tests:events';

// Port fixe : config.ts est figé à l'import, un port éphémère ne pourrait pas
// lui être annoncé après coup.
process.env.PAYMENT_URL ??= 'http://127.0.0.1:39111/api/v1';
// Timeout court : attendre le délai de production (2 s × 3 essais) ne prouverait
// rien de plus, cela ralentirait seulement la suite.
process.env.PAYMENT_TIMEOUT_MS ??= '150';
process.env.PAYMENT_RETRIES ??= '1';

// Les tests d'adaptateurs provoquent volontairement des pannes : leurs logs
// d'erreur n'ont rien à faire dans la sortie de la suite.
Logger.overrideLogger(false);
