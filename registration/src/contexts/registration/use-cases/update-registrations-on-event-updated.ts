import { EventUpdatedPayload } from "../domain/event-events.js";
import { RegistrationRepository } from "../domain/registration.repository.js";

export class UpdateRegistrationsOnEventUpdated {
    constructor(private readonly registrations: RegistrationRepository) {}

    async execute(payload: EventUpdatedPayload): Promise<number>{
        const count = await this.registrations.updateEndsAtByEventId(payload.eventId, new Date(payload.endsAt));
        return count;
    }
}