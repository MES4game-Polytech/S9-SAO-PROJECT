import { randomUUID } from "node:crypto";

import type { DomainEvent } from "../../../shared/domain-event.js";
import { Registration } from "./registration.js";

/** Faits passés que ce service publie (voir docs/domain-model.md). */
export const REGISTRATION_EVENT_TYPES = {
    CREATED: 'registration.created',
    DELETED: 'registration.deleted',
} as const;

export type RegistrationEventType = (typeof REGISTRATION_EVENT_TYPES)[keyof typeof REGISTRATION_EVENT_TYPES];

export type RegistrationEvent = 
    | DomainEvent<RegistrationCreatedPayload>
    | DomainEvent<RegistrationDeletedPayload>;

export interface RegistrationCreatedPayload {
    registrationId: string;
    userId: string;
    eventId: string;
    createdAt: string;
}

export interface RegistrationDeletedPayload {
    registrationId: string;
    userId: string;
    eventId: string;
    deletedAt: string;
}

export interface EventOptions {
    requestId?: string;
    now?: Date;
}

export function registrationCreatedEvent(
    registration: Registration, 
    options: EventOptions = {},
) : DomainEvent<RegistrationCreatedPayload> {

    return {
        id: randomUUID(),
        type: REGISTRATION_EVENT_TYPES.CREATED,
        occurredAt: occurredAt(options),
        ...requestIdField(options),
        payload: {
            registrationId: registration.id,
            userId: registration.userId,
            eventId: registration.eventId,
            createdAt: registration.createdAt.toISOString(),
        },
    };
}

export function registrationDeletedEvent(
    registration: Registration,
    deletedAt: Date,
    options: EventOptions = {},
) : DomainEvent<RegistrationDeletedPayload> {

    return {
        id: randomUUID(),
        type: REGISTRATION_EVENT_TYPES.DELETED,
        occurredAt: occurredAt(options),
        ...requestIdField(options),
        payload: {
            registrationId: registration.id,
            userId: registration.userId,
            eventId: registration.eventId,
            deletedAt: deletedAt.toISOString(),
        }
    }
}

function occurredAt(options: EventOptions): string {
    return (options.now ?? new Date()).toISOString();
}

/** `requestId` est optionnel : on ne l'écrit pas plutôt que d'écrire `undefined`. */
function requestIdField(options: EventOptions): { requestId?: string } {
    return options.requestId ? { requestId: options.requestId } : {};
}