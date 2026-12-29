import { describe, expect, it } from "vitest";
import { GetRegistration } from "../../src/contexts/registration/use-cases/get-registration.js";
import {
    ForbiddenAction,
    RegistrationNotFound,
} from "../../src/contexts/registration/domain/registration.errors.js";
import { Registration } from "../../src/contexts/registration/domain/registration.js";
import type { AuthenticatedUser } from "../../src/shared/authenticated-user.js";
import { InMemoryRegistrationRepository } from "../support/in-memory-registration.repository.js";

/*
tests prévus : 
    - Si l'inscription existe et est demandée par un admin, elle est renvoyée
    - Si l'inscription exste et est demandée par l'utilisateur inscrit (non admin), elle est renvoyée
    - Si l'inscription n'existe pas, une erreur est remontée
    - Si l'inscription existe mais est demandée par un autre utilisateur que l'inscrit, qui n'est pas admin, une erreur est remontée
*/

const CREATED_AT = new Date("2026-12-20T10:00:00.000Z");
const EVENT_ENDS_AT = new Date("2026-12-30T18:00:00.000Z");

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
    const useCase = new GetRegistration(registrations);

    return { useCase, registrations };
}

async function seedRegistration(registrations: InMemoryRegistrationRepository): Promise<Registration> {
    const registration = Registration.create({
        userId: OWNER_ID,
        eventId: EVENT_ID,
        endsAt: EVENT_ENDS_AT,
        now: CREATED_AT,
    });
    await registrations.create(registration);
    return registration;
}

describe("GetRegistration", () => {
    it("renvoie l'inscription quand elle existe et est demandée par un admin", async () => {
        const { useCase, registrations } = setup();
        const seeded = await seedRegistration(registrations);

        const result = await useCase.execute({
            registrationId: seeded.id,
            requester: ADMIN,
        });

        expect(result.id).toBe(seeded.id);
        expect(result.userId).toBe(OWNER_ID);
        expect(result.eventId).toBe(EVENT_ID);
        expect(result.createdAt).toEqual(CREATED_AT);
        expect(result.endsAt).toEqual(EVENT_ENDS_AT);
    });

    it("renvoie l'inscription quand elle existe et est demandée par le propriétaire (non admin)", async () => {
        const { useCase, registrations } = setup();
        const seeded = await seedRegistration(registrations);

        const result = await useCase.execute({
            registrationId: seeded.id,
            requester: OWNER,
        });

        expect(result.id).toBe(seeded.id);
        expect(result.userId).toBe(OWNER_ID);
        expect(result.eventId).toBe(EVENT_ID);
    });

    it("remonte RegistrationNotFound quand l'inscription n'existe pas", async () => {
        const { useCase } = setup();

        await expect(
            useCase.execute({
                registrationId: UNKNOWN_REGISTRATION_ID,
                requester: OWNER,
            }),
        ).rejects.toBeInstanceOf(RegistrationNotFound);
    });

    it("remonte ForbiddenAction quand un autre utilisateur non admin demande l'inscription", async () => {
        const { useCase, registrations } = setup();
        const seeded = await seedRegistration(registrations);

        await expect(
            useCase.execute({
                registrationId: seeded.id,
                requester: OTHER_USER,
            }),
        ).rejects.toBeInstanceOf(ForbiddenAction);
    });
});