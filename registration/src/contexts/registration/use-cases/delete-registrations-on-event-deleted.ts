import { EventDeletedPayload } from "../domain/event-events.js";
import { RegistrationRepository } from "../domain/registration.repository.js";

export class DeleteRegistrationsOnEventDeleted {
    constructor(private readonly registrations: RegistrationRepository) {}

    async execute(payload: EventDeletedPayload): Promise<number> {
        const count = await this.registrations.deleteByEventId(payload.eventId);
        return count;
    }
}