import { describe, expect, it, vi } from "vitest";
import { DeleteRegistration } from "../../src/contexts/registration/use-cases/delete-registration.js";
import {
    EventAlreadyEnded,
    ForbiddenAction,
    RegistrationNotFound,
} from "../../src/contexts/registration/domain/registration.errors.js";
import { REGISTRATION_EVENT_TYPES } from "../../src/contexts/registration/domain/registration-events.js";
import { Registration } from "../../src/contexts/registration/domain/registration.js";
import type { AuthenticatedUser } from "../../src/shared/authenticated-user.js";
import { InMemoryRegistrationRepository } from "../support/in-memory-registration.repository.js";
import { RecordingEventPublisher } from "../support/recording-event-publisher.js";

/*
tests prévus : 
    - un utilisateur non admin participant à un évènement non terminé peut se désinscrire
    - un utilisateur admin peut désinscrire un autre utilisateur inscrit à un évènement non terminé
    - un utilisateur ne peut pas désinscrire un autre utilisateur d'un évènement (remontée d'erreur)
    - un utilisateur ne peut pas se désinscrire d'un évènement terminé (remontée d'erreur)
    - un admin ne peut désinscrire personne d'un évènement terminé (remontée d'erreur)
    - une tentive de désinscription à un évènement inexistant renvoie une erreur
    - la suppression d'une inscription mène à une publication d'évènement
    - les autres cas ne mènent pas à une publication d'évènement
*/

const NOW = new Date("2026-12-27T20:00:00.000Z");
const EVENT_ENDS_AT = new Date("2026-12-30T18:00:00.000Z");
const PAST_EVENT_ENDS_AT = new Date("2026-12-20T18:00:00.000Z");
const CREATED_AT = new Date("2026-12-20T10:00:00.000Z");

const OWNER_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_USER_ID = "33333333-3333-4333-8333-333333333333";
const ADMIN_ID = "44444444-4444-4444-8444-444444444444";
const EVENT_ID = "22222222-2222-4222-8222-222222222222";
const UNKNOWN_REGISTRATION_ID = "99999999-9999-4999-8999-999999999999";

const OWNER: AuthenticatedUser = { userId: OWNER_ID, role: "user" };
const OTHER_USER: AuthenticatedUser = { userId: OTHER_USER_ID, role: "user" };
const ADMIN: AuthenticatedUser = { userId: ADMIN_ID, role: "admin" };

function setup() {
    const registrations = new InMemoryRegistrationRepository();
    const events = new RecordingEventPublisher();
    const useCase = new DeleteRegistration(registrations, events);

    return { useCase, registrations, events };
}

async function seedRegistration(
    registrations: InMemoryRegistrationRepository,
    endsAt: Date = EVENT_ENDS_AT,
    userId: string = OWNER_ID,
): Promise<Registration> {
    const registration = Registration.create({
        userId,
        eventId: EVENT_ID,
        endsAt,
        now: CREATED_AT,
    });
    await registrations.create(registration);
    return registration;
}

describe("DeleteRegistration", () => {
    it("permet à un utilisateur non admin de se désinscrire d'un événement non terminé", async () => {
        const { useCase, registrations, events } = setup();
        const registration = await seedRegistration(registrations);

        await useCase.execute({
            registrationId: registration.id,
            requester: OWNER,
            now: NOW,
        });

        expect(await registrations.findById(registration.id)).toBeNull();
        expect(events.published).toHaveLength(1);
    });

    it("permet à un admin de désinscrire un autre utilisateur d'un événement non terminé", async () => {
        const { useCase, registrations, events } = setup();
        const registration = await seedRegistration(registrations);

        await useCase.execute({
            registrationId: registration.id,
            requester: ADMIN,
            now: NOW,
        });

        expect(await registrations.findById(registration.id)).toBeNull();
        expect(events.published).toHaveLength(1);
    });

    it("publie l'événement registration.deleted avec l'enveloppe et le payload attendus", async () => {
        const { useCase, registrations, events } = setup();
        const registration = await seedRegistration(registrations);

        await useCase.execute({
            registrationId: registration.id,
            requester: OWNER,
            requestId: "req-123",
            now: NOW,
        });

        expect(events.published).toHaveLength(1);
        const publishedEvent = events.published[0];
        expect(publishedEvent.id).toBeTruthy();
        expect(publishedEvent).toMatchObject({
            type: REGISTRATION_EVENT_TYPES.DELETED,
            requestId: "req-123",
            occurredAt: NOW.toISOString(),
            payload: {
                registrationId: registration.id,
                userId: OWNER_ID,
                eventId: EVENT_ID,
                deletedAt: NOW.toISOString(),
            },
        });
    });

    it("omet requestId dans l'événement publié quand il n'est pas fourni", async () => {
        const { useCase, registrations, events } = setup();
        const registration = await seedRegistration(registrations);

        await useCase.execute({
            registrationId: registration.id,
            requester: OWNER,
            now: NOW,
        });

        expect(events.published).toHaveLength(1);
        expect("requestId" in events.published[0]).toBe(false);
    });

    it("refuse qu'un utilisateur non admin désinscrive un autre utilisateur et ne publie pas d'événement", async () => {
        const { useCase, registrations, events } = setup();
        const registration = await seedRegistration(registrations);

        await expect(
            useCase.execute({
                registrationId: registration.id,
                requester: OTHER_USER,
                now: NOW,
            }),
        ).rejects.toBeInstanceOf(ForbiddenAction);

        expect(await registrations.findById(registration.id)).not.toBeNull();
        expect(events.published).toHaveLength(0);
    });

    it("refuse la désinscription d'un utilisateur si l'événement est déjà terminé et ne publie pas d'événement", async () => {
        const { useCase, registrations, events } = setup();
        const registration = await seedRegistration(registrations, PAST_EVENT_ENDS_AT);

        await expect(
            useCase.execute({
                registrationId: registration.id,
                requester: OWNER,
                now: NOW,
            }),
        ).rejects.toBeInstanceOf(EventAlreadyEnded);

        expect(await registrations.findById(registration.id)).not.toBeNull();
        expect(events.published).toHaveLength(0);
    });

    it("refuse la désinscription si endsAt est égal à now (borne exacte) et ne publie pas d'événement", async () => {
        const { useCase, registrations, events } = setup();
        const registration = await seedRegistration(registrations, NOW);

        await expect(
            useCase.execute({
                registrationId: registration.id,
                requester: OWNER,
                now: NOW,
            }),
        ).rejects.toBeInstanceOf(EventAlreadyEnded);

        expect(await registrations.findById(registration.id)).not.toBeNull();
        expect(events.published).toHaveLength(0);
    });

    it("refuse qu'un admin désinscrive un utilisateur d'un événement terminé et ne publie pas d'événement", async () => {
        const { useCase, registrations, events } = setup();
        const registration = await seedRegistration(registrations, PAST_EVENT_ENDS_AT);

        await expect(
            useCase.execute({
                registrationId: registration.id,
                requester: ADMIN,
                now: NOW,
            }),
        ).rejects.toBeInstanceOf(EventAlreadyEnded);

        expect(await registrations.findById(registration.id)).not.toBeNull();
        expect(events.published).toHaveLength(0);
    });

    it("remonte RegistrationNotFound si l'inscription n'existe pas et ne publie pas d'événement", async () => {
        const { useCase, events } = setup();

        await expect(
            useCase.execute({
                registrationId: UNKNOWN_REGISTRATION_ID,
                requester: OWNER,
                now: NOW,
            }),
        ).rejects.toBeInstanceOf(RegistrationNotFound);

        expect(events.published).toHaveLength(0);
    });

    it("remonte RegistrationNotFound et ne publie pas d'événement si deleteById renvoie false (suppression concurrente)", async () => {
        const { useCase, registrations, events } = setup();
        const registration = await seedRegistration(registrations);
        vi.spyOn(registrations, "deleteById").mockResolvedValueOnce(false);

        await expect(
            useCase.execute({
                registrationId: registration.id,
                requester: OWNER,
                now: NOW,
            }),
        ).rejects.toBeInstanceOf(RegistrationNotFound);

        expect(events.published).toHaveLength(0);
    });
});