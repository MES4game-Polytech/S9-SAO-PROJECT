import { EventPublisher } from "../../src/contexts/registration/domain/event-publisher.js";
import { DomainEvent } from "../../src/shared/domain-event.js";

export class RecordingEventPublisher implements EventPublisher {
    readonly published: DomainEvent[] = [];

    async publish(event: DomainEvent): Promise<void> {
        this.published.push(event);
    }
}