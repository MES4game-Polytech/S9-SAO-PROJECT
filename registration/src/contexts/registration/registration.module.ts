import { Module } from "@nestjs/common";
import { RegistrationController } from "./infrastructure/http/registrations.controller.js";
import { PrismaRegistrationRepository } from "./infrastructure/persistence/prisma-registration.repository.js";
import { HttpEventGateway } from "./infrastructure/event/http-event-gateway.js";
import { EventEventsConsumer } from "../../infrastructure/messaging/event-events.consumer.js";
import { REGISTRATION_REPOSITORY, EVENT_GATEWAY, EVENT_PUBLISHER } from "./infrastructure/injection-tokens.js";
import { CreateRegistration } from "./use-cases/create-registration.js";
import { RegistrationRepository } from "./domain/registration.repository.js";
import { EventGateway } from "./domain/event-gateway.js";
import { EventPublisher } from "./domain/event-publisher.js";
import { DeleteRegistration } from "./use-cases/delete-registration.js";
import { GetRegistration } from "./use-cases/get-registration.js";
import { ListRegistrations } from "./use-cases/list-registrations.js";
import { DeleteRegistrationsOnEventDeleted } from "./use-cases/delete-registrations-on-event-deleted.js";
import { UpdateRegistrationsOnEventUpdated } from "./use-cases/update-registrations-on-event-updated.js";

@Module({
    controllers: [RegistrationController],
    providers: [
        PrismaRegistrationRepository,
        HttpEventGateway,
        EventEventsConsumer,
        { provide: REGISTRATION_REPOSITORY, useExisting: PrismaRegistrationRepository },
        { provide: EVENT_GATEWAY, useExisting: HttpEventGateway },

        {
            provide: CreateRegistration,
            useFactory: (
                registrations: RegistrationRepository,
                eventsService: EventGateway,
                events: EventPublisher, 
            ) => new CreateRegistration(registrations, eventsService, events),
            inject: [REGISTRATION_REPOSITORY, EVENT_GATEWAY, EVENT_PUBLISHER],
        },
        {
            provide: DeleteRegistration,
            useFactory: (
                registrations: RegistrationRepository,
                events: EventPublisher, 
            ) => new DeleteRegistration(registrations, events),
            inject: [REGISTRATION_REPOSITORY, EVENT_PUBLISHER],
        },
        {
            provide: GetRegistration, 
            useFactory: (registrations: RegistrationRepository) => new GetRegistration(registrations),
            inject: [REGISTRATION_REPOSITORY],
        },
        {
            provide: ListRegistrations,
            useFactory: (registrations: RegistrationRepository) => new ListRegistrations(registrations),
            inject: [REGISTRATION_REPOSITORY],
        },
        {
            provide: DeleteRegistrationsOnEventDeleted,
            useFactory: (registrations: RegistrationRepository) => new DeleteRegistrationsOnEventDeleted(registrations),
            inject: [REGISTRATION_REPOSITORY],
        },
        {
            provide: UpdateRegistrationsOnEventUpdated,
            useFactory: (registrations: RegistrationRepository) => new UpdateRegistrationsOnEventUpdated(registrations),
            inject: [REGISTRATION_REPOSITORY],
        },
    ],
})
export class RegistrationModule {}