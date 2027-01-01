import { EventGateway } from "../domain/event-gateway.js";
import { EventPublisher } from "../domain/event-publisher.js";
import { registrationCreatedEvent } from "../domain/registration-events.js";
import { AlreadyRegistered, EventAlreadyEnded, EventNotFound } from "../domain/registration.errors.js";
import { Registration } from "../domain/registration.js";
import { RegistrationRepository } from "../domain/registration.repository.js";

export interface CreateRegistrationCommand {
    eventId: string;
    userId: string;
    requestId?: string;
    authorization?: string;
    now?: Date;
}

export class CreateRegistration {
    constructor(
        private readonly registrations: RegistrationRepository,
        private readonly eventsService: EventGateway,
        private readonly events: EventPublisher,
    ) {}

    async execute(command: CreateRegistrationCommand): Promise<Registration> {
        /* Vérification locale avant l'appel HTTP vers `event` pour éviter un appel
           réseau inutile sur un doublon évident ; en cas de course concurrente, la
           contrainte unique PostgreSQL tranche à la création. */
        const existing = await this.registrations.findByUserAndEvent(command.userId, command.eventId);
        if(existing){
            throw new AlreadyRegistered(command.userId, command.eventId);
        }

        const event = await this.eventsService.getById(command.eventId, {authorization: command.authorization, requestId: command.requestId});

        if(!event){
            throw new EventNotFound(command.eventId);
        }

        const now = command.now ?? new Date();

        if(event.endsAt <= now){
            throw new EventAlreadyEnded(command.userId, event.id);
        }

        const registration = Registration.create({ 
            userId: command.userId, 
            eventId: event.id, 
            endsAt: event.endsAt, 
            now
        });

        await this.registrations.create(registration);
        await this.events.publish(registrationCreatedEvent(registration, {requestId: command.requestId, now}));

        return registration;
    }
}