import { DomainError } from "../../../shared/domain-error.js";

/** La ressource demandée n'existe pas (ou appartient à quelqu'un d'autre). */
export class EventNotFound extends DomainError {
    constructor(eventId : string){
        super(
            `Event with id ${eventId} not found`,
            404,
            'EVENT_NOT_FOUND',
            'Event Not Found'
        )
    }
}

/** La ressource demandée n'existe pas (ou appartient à quelqu'un d'autre). */
export class RegistrationNotFound extends DomainError {
    constructor(registrationId : string){
        super(
            `Registration with id ${registrationId} not found`,
            404,
            'REGISTRATION_NOT_FOUND',
            'Registration Not Found'
        )
    }
}

/** Action non autorisée réalisée */
export class ForbiddenAction extends DomainError {
    constructor(){
        super(
            'An unauthorised action has been attempted',
            403,
            'FORBIDDEN',
            'Forbidden Action'
        )
    }
}

/** L'utilisateur est déjà inscrit à l'évènement */
export class AlreadyRegistered extends DomainError {
    constructor(userId: string, eventId: string){
        super(
            `User with id ${userId} is already registered to the event with id ${eventId}`,
            409,
            'ALREADY_REGISTERED',
            'Already Registered'
        )
    }
}

/** Un utilisateur ne peut pas de désinscrire d'un évènement auquel il n'est pas inscrit */
export class NotRegistered extends DomainError {
    constructor(userId: string, eventId: string){
        super(
            `User with id ${userId} is not registered to the event with id ${eventId}`,
            409,
            'NOT_REGISTERED',
            'Not Registered'
        )
    }
}

/**  Un utilisateur ne peut pas se désinscrire ou s'inscrire à un évènement déjà terminé */
export class EventAlreadyEnded extends DomainError {
    constructor(userId: string, eventId: string){
        super(
            `User with id ${userId} cannot cancel their registration for the event with id ${eventId} as it has already ended`,
            409,
            'EVENT_ALREADY_ENDED',
            'Event Already Ended'
        )
    }
}

export class EventServiceUnavailable extends DomainError {
    constructor(){
        super(
            'The Event service is unavailable',
            503,
            'UPSTREAM_UNAVAILABLE',
            'Event Service Unavailable'
        )
    }
}