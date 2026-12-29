import { AuthenticatedUser } from "../../../shared/authenticated-user.js";
import { ForbiddenAction, RegistrationNotFound } from "../domain/registration.errors.js";
import { Registration } from "../domain/registration.js";
import { RegistrationRepository } from "../domain/registration.repository.js";

export interface GetRegistrationQuery {
    registrationId: string;
    requester: AuthenticatedUser;
}

export class GetRegistration {
    constructor(private readonly registrations: RegistrationRepository){}

    async execute(query: GetRegistrationQuery): Promise<Registration> {
        const registration = await this.registrations.findById(query.registrationId);
        if(!registration)
            throw new RegistrationNotFound(query.registrationId);

        if(query.requester.role !== 'admin' && query.requester.userId !== registration.userId)
            throw new ForbiddenAction();

        return registration;
    }
}