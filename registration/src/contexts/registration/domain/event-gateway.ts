import { DomainError } from "../../../shared/domain-error.js";

export interface EventSummary {
    id: string;
    endsAt: Date;
}

export interface EventCallContext {
    authorization?: string;
    requestId?: string;
}

export interface EventGateway {
    getById(eventId: string, context?: EventCallContext): Promise<EventSummary | null>;
}

export class EventServiceUnavailable extends DomainError {
    constructor(eventId: string){
        super(
            `The Event service is unavailable for reference ${eventId}`,
            503,
            'EVENT_SERVICE_UNAVAILABLE',
            'Event Service Unavailable'
        )
    }
}