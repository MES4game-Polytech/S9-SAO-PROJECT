import { EventCallContext, EventGateway, EventSummary } from "../../src/contexts/registration/domain/event-gateway.js";

export class FakeEventGateway implements EventGateway {
    readonly calls: string[] = [];
    /**
     * Contexte tel qu'il est venu du cas d'usage. Sans cette trace, un service
     * qui oublie de relayer le jeton ou le requestId passe tous ses tests.
     */
    readonly contexts: (EventCallContext | undefined)[] = [];
    nextResult: EventSummary | null | Error;

    constructor(nextResult: EventSummary | null | Error) {
        this.nextResult = nextResult;
    }

    async getById(eventId: string, context?: EventCallContext): Promise<EventSummary | null> {
        this.calls.push(eventId);
        this.contexts.push(context);

        if (this.nextResult instanceof Error) {
            throw this.nextResult;
        }

        return this.nextResult;
    }
}