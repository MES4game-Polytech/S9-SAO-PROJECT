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
    try {
      const id = await this.redis.client.xAdd(this.redis.stream, '*', {
        type: event.type,
        event: JSON.stringify(event),
      });

      this.logger.log(
        { eventType: event.type, eventId: event.id, streamId: id, requestId: event.requestId },
        `publié sur ${this.redis.stream}`,
      );
    } catch (error) {
      // publish() est appelé après la transition, déjà validée en base. Faire
      // remonter l'erreur tournerait le succès en 500 : l'appelant relancerait,
      // recevrait 409, et ne pourrait plus distinguer « rien n'est fait » de
      // « tout est fait, rien que l'événement manque ». Redis en panne est un
      // incident d'exploitation (log ERROR + /ready en 503), pas une erreur du
      // client. Contrepartie assumée, sans table d'émission : cet événement-là
      // est perdu, la base reste la seule vérité.
      this.logger.error(
        { err: error, eventType: event.type, eventId: event.id, requestId: event.requestId },
        "publication échouée : la transition est écrite, le fait n'a pas été émis",
      );
    }
  }
}
