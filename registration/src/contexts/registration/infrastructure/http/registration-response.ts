import { Registration } from "../../domain/registration.js";

export interface RegistrationResponse {
    id: string;
    userId: string;
    eventId: string;
    endsAt: string;
    createdAt: string;
}

export function toRegistrationResponse(registration: Registration): RegistrationResponse {
    const props = registration.toProps();

    return {
        id: props.id,
        userId: props.userId,
        eventId: props.eventId,
        endsAt: props.endsAt.toISOString(),
        createdAt: props.createdAt.toISOString()
    }
}