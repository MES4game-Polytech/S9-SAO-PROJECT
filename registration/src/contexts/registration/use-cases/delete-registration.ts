import { EventAlreadyEnded, ForbiddenAction, RegistrationNotFound } from "../domain/registration.errors.js";
import { AuthenticatedUser } from "../../../shared/authenticated-user.js";
import { RegistrationRepository } from "../domain/registration.repository.js";
import { EventPublisher } from "../domain/event-publisher.js";
import { registrationDeletedEvent } from "../domain/registration-events.js";

export interface DeleteRegistrationCommand {
    registrationId: string;
    requester : AuthenticatedUser;
    requestId?: string;
    now?: Date;
}

export class DeleteRegistration {
    constructor(
        private readonly registrations: RegistrationRepository,
        private readonly events: EventPublisher,
    ) {}

    async execute(command: DeleteRegistrationCommand): Promise<void>{
        const registration = await this.registrations.findById(command.registrationId);

        if(!registration) 
            throw new RegistrationNotFound(command.registrationId);

        if(command.requester.role !== 'admin' && command.requester.userId !== registration.userId)
            throw new ForbiddenAction();

        const now = command.now ?? new Date();

        if(!registration.canBeCancelled(now)) 
            throw new EventAlreadyEnded(registration.userId, registration.eventId);

        /* Si une autre requête (ou `event.deleted`) a déjà supprimé la ligne entre
           findById et deleteById, on s'arrête ici pour ne pas émettre deux événements. */
        const deleted = await this.registrations.deleteById(registration.id)
        if(!deleted){
            throw new RegistrationNotFound(registration.id);
        }
        await this.events.publish(registrationDeletedEvent(registration, now, {requestId: command.requestId, now}));
    }
}