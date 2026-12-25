import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { createClient, type RedisClientType } from 'redis';

import { config } from '../../config.js';

/**
 * Client Redis Streams partagé par le publisher et le consommateur.
 *
 * Une seule connexion : Redis est monoposte sur ce projet, et deux pools
 * séparés compliqueraient l'arrêt propre pour aucun gain. `@Global()` côté
 * module évite de le re-importer partout.
 *
 * Forme des messages, imposée par le contrat inter-groupes : deux champs par
 * entrée XADD, `type` (pour filtrer à l'œil dans RedisInsight) et `event`
 * (l'enveloppe complète en JSON).
 */
@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);
  readonly client: RedisClientType = createClient({ url: config.REDIS_URL });

  readonly stream = config.EVENTS_STREAM;
  readonly consumerGroup = config.SERVICE_NAME;

  constructor() {
    // Sans ce listener, une coupure réseau fait tomber le processus en unhandled error.
    this.client.on('error', (error: Error) => {
      this.logger.error({ err: error }, 'redis connection error');
    });
  }

  async onModuleInit(): Promise<void> {
    await this.client.connect();
    this.logger.log(`redis connecté sur ${this.stream}`);
  }

  async onModuleDestroy(): Promise<void> {
    // Arrêt propre : la connexion se ferme, les messages non acquittés restent
    // dans le PEL et seront repris par XAUTOCLAIM au prochain démarrage.
    if (this.client.isOpen) {
      await this.client.quit();
    }
  }
}
