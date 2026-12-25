import { Global, Module } from '@nestjs/common';

import { EVENT_PUBLISHER } from '../../contexts/subscription/infrastructure/injection-tokens.js';
import { RedisEventPublisher } from './redis-event.publisher.js';
import { RedisService } from './redis.service.js';

/**
 * Transport des événements : la connexion Redis et la publication.
 *
 * Le port `EventPublisher` du contexte est lié ici à l'adaptateur Redis. Changer
 * de bus — Kafka, un simple journal en test — ne touche ni les cas d'usage ni le
 * domaine, seulement ce fichier.
 *
 * Le consommateur, lui, vit dans `SubscriptionModule` : il dépend des cas d'usage
 * du contexte, et un module global ne doit pas dépendre d'un contexte.
 */
@Global()
@Module({
  providers: [
    RedisService,
    RedisEventPublisher,
    { provide: EVENT_PUBLISHER, useExisting: RedisEventPublisher },
  ],
  exports: [RedisService, EVENT_PUBLISHER],
})
export class MessagingModule {}
