import { Injectable, Logger } from "@nestjs/common";
import { z } from "zod";
import { EventServiceUnavailable, EventSummary, type EventCallContext, type EventGateway } from "../../domain/event-gateway.js";
import { config } from "../../../../config.js";
import { DomainError } from "../../../../shared/domain-error.js";

const EventResourceSchema = z.object({
    id: z.string().min(1).optional(),
    endsAt: z.iso.datetime({ offset: true }),
});

const RETRY_BACKOFF_MS = 200;

@Injectable()
export class HttpEventGateway implements EventGateway {
    private readonly logger = new Logger(HttpEventGateway.name);

    async getById(eventId: string, context: EventCallContext = {}): Promise<EventSummary | null> {
        const attempts = config.EVENT_RETRIES + 1;

        for (let attempt = 1; attempt <= attempts; attempt +=1 ) {
            try {
                return await this.attempt(eventId, context);
            } catch (error) {
                /* Un rejet explicite (4xx ou payload invalide) n'est pas une panne transitoire :
                   réessayer ne ferait que répéter la même erreur. */
                if (error instanceof EventRejected) {
                    throw error;
                }

                if (attempt === attempts) break;

                this.logger.warn(
                    {
                        eventId,
                        attempt,
                        attempts,
                        requestId: context.requestId,
                        cause: error instanceof Error ? error.message : String(error),
                    }, 'appel event interrompu, nouvelle tentative'
                );

                await sleep(RETRY_BACKOFF_MS * attempt);
            }
        }

        this.logger.error( { eventId, requestId: context.requestId, attempts }, 'service event injoignable après retries',);

        throw new EventServiceUnavailable(eventId);
    }

    //TODO: à vérifier quand le service event est terminé
    private async attempt(
        eventId: string,
        context: EventCallContext, 
    ): Promise<EventSummary | null> {
        const response = await fetch(`${config.EVENT_URL}/events/${encodeURIComponent(eventId)}`, {
            method: 'GET',
            headers: {
                ...(context.authorization ? { authorization: context.authorization } : {}),
                ...(context.requestId ? { 'x-request-id': context.requestId } : {}),
            },
            signal: AbortSignal.timeout(config.EVENT_TIMEOUT_MS),
        });

        if (response.status === 404) {
            return null;
        }

        if (response.status !== 200) {
            const detail = await safeBody(response);

            if (response.status >= 500) {
                throw new Error(`event replied ${response.status}`);
            }

            throw new EventRejected(`event rejected the request (${response.status}) : ${detail}`);
        }

        const rawBody: unknown = await response.json().catch(() => undefined);
        const parsed = EventResourceSchema.safeParse(rawBody);

        if (!parsed.success) {
            throw new EventRejected(`event returned an invalid payload for ${eventId}`);
        }

        return {
            id: eventId,
            endsAt: new Date(parsed.data.endsAt),
        };
    }
}

export class EventRejected extends DomainError {
    constructor(detail: string) {
        super(detail, 502, 'EVENT_REJECTED', 'Event Rejected');
    }
}

function safeBody(response: Response): Promise<string> {
    return response.text().then((body) => body.slice(0, 200)).catch(() => '<sans corps>');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}