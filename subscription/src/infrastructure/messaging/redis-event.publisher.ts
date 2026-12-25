import { Injectable, Logger } from '@nestjs/common';

import type { DomainEvent } from '../../shared/domain-event.js';
import type { EventPublisher } from '../../contexts/subscription/domain/event-publisher.js';
import { RedisService } from './redis.service.js';

/**
 * Adaptateur Redis Streams du port `EventPublisher`.
 *
 * Le domaine ignore jusqu'à l'existence de Redis : il fabrique un fait, ce
 * fichier décide qu'un fait est une entrée de stream.
 */
@Injectable()
export class RedisEventPublisher implements EventPublisher {
  private readonly logger = new Logger(RedisEventPublisher.name);

  constructor(private readonly redis: RedisService) {}

  async publish(event: DomainEvent): Promise<void> {
    const id = await this.redis.client.xAdd(this.redis.stream, '*', {
      type: event.type,
      event: JSON.stringify(event),
    });

    this.logger.log(
      { eventType: event.type, eventId: event.id, streamId: id, requestId: event.requestId },
      `publié sur ${this.redis.stream}`,
    );
  }
}
