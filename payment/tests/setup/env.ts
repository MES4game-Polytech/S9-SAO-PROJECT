/**
 * Environnement de test.
 *
 * `config.ts` valide le processus entier à l'import et refuse de tourner sans
 * `DATABASE_URL` ni `JWT_SECRET`. Ce fichier pose des valeurs factices pour que
 * la couche HTTP et les adaptateurs soient importables dans les tests. Aucune
 * n'est un vrai secret.
 *
 * Les valeurs sont **fixes**, délibérément : les suites d'intégration ne lisent
 * pas le `.env` du poste, sinon un `EVENTS_STREAM` différent suivant la machine
 * publieraient les événements d'un test dans le stream que tout le monde observe.
 *
 * Les suites qui exigent une infrastructure réelle (PostgreSQL, Redis) restent
 * conditionnées à une vérification explicite et se déclarent sautées sinon.
 */
import { Logger } from '@nestjs/common';

process.env.NODE_ENV ??= 'test';
process.env.SERVICE_NAME ??= 'payment';
process.env.LOG_LEVEL ??= 'silent';
// Port volontement fermé : sans `TEST_DATABASE_URL`, la suite PostgreSQL se
// déclare sautée, et une URL qui ne répond pas garantit qu'aucune ligne ne sera
// écrite par accident dans la base de développement.
process.env.DATABASE_URL ??= 'postgresql://polybird:polybird@localhost:55999/payments';
process.env.JWT_SECRET ??= 'test-secret-at-least-32-characters-aaaaaaaa';
process.env.JWT_ISSUER ??= 'polybird-auth';
process.env.REDIS_URL ??= 'redis://localhost:6380';
process.env.EVENTS_STREAM ??= 'polybird:tests:events';

// Port fixe pour le serveur HTTP des tests de bout en bout : config.ts est figé
// à l'import, un port éphémère ne pourrait pas lui être annoncé après coup.
process.env.PORT ??= '39112';

// Les tests d'adaptateurs provoquent volontairement des pannes : leurs logs
// d'erreur n'ont rien à faire dans la sortie de la suite.
Logger.overrideLogger(false);
