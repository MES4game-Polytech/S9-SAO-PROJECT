import { Injectable, Logger } from '@nestjs/common';

import type { EventPublisher } from '../../contexts/payment/domain/event-publisher.js';
import type { DomainEvent } from '../../shared/domain-event.js';
import { RedisService } from './redis.service.js';

/**
 * Adaptateur Redis Streams du port `EventPublisher`.
 *
 * Le domaine ignore jusqu'à l'existence de Redis : il fabrique un fait, ce
 * fichier décide qu'un fait est une entrée de stream — deux champs par entrée,
 * `type` et `event`, comme l'impose le contrat.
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
      // Le paiement est déjà écrit : faire remonter échouerait à faire croire que
      // le paiement n'a pas eu lieu, alors qu'il a eu lieu. L'hôte verrait une
      // erreur, relancerait, recevrait l'idempotent 200 — et comprendrait mal.
      // Redis en panne est un incident d'exploitation (log ERROR + /ready en 503).
      //
      // Contrepartie assumée et écrite : sans table d'émission, cet événement-là
      // est perdu. Pour `payment`, la conséquence est bornée — l'hôte garde la
      // réponse HTTP synchrone, qui dit la même chose que l'événement.
      this.logger.error(
        { err: error, eventType: event.type, eventId: event.id, requestId: event.requestId },
        "publication échouée : le paiement est écrit, le fait n'a pas été émis",
      );
    }
  }
}
