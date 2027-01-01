import { Inject, Injectable, Logger } from "@nestjs/common";
import { RedisService } from "./redis.service.js";
import { EventPublisher } from "../../contexts/registration/domain/event-publisher.js";
import { DomainEvent } from "../../shared/domain-event.js";

@Injectable()
export class RedisEventPublisher implements EventPublisher {
    private readonly logger = new Logger(RedisEventPublisher.name);

    constructor(@Inject(RedisService) private readonly redis: RedisService) {}

    async publish(event: DomainEvent): Promise<void> {
        try{
            const id = await this.redis.client.xAdd(this.redis.stream, '*', {
                type: event.type,
                event: JSON.stringify(event),
            });

            this.logger.log(
                { eventType: event.type, eventId: event.id, streamId: id, requestId: event.requestId },
                `publié sur ${this.redis.stream}`,
            );
        } catch (error) {
            /* publish() est appelé après l'écriture en base. Propager l'erreur
               transformerait un succès en 500 : le client relancerait et recevrait
               409 sans savoir si l'inscription existe. Sans outbox, l'événement est
               journalisé et perdu mais la base reste la source de vérité. */
            this.logger.error(
                { err: error, eventType: event.type, eventId: event.id, requestId: event.requestId },
                "publication échouée : la transition est écrite, le fait n'a pas été émis",
            );
        }
    }
}