import type { DomainEvent } from "../../../shared/domain-event.js";

export interface EventPublisher {
    publish(event: DomainEvent): Promise<void>;
}