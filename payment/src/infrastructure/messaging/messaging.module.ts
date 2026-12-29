import { Global, Module } from '@nestjs/common';

import { EVENT_PUBLISHER } from '../../contexts/payment/infrastructure/injection-tokens.js';
import { RedisEventPublisher } from './redis-event.publisher.js';
import { RedisService } from './redis.service.js';

/**
 * Transport des événements : la connexion Redis et la publication.
 *
 * Pas de consommateur ici, et c'est le sujet qui le dit : un service sous
 * contrat est « pull only », il ne lit que ses propres types. Ce module ne fait
 * qu'écrire.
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
