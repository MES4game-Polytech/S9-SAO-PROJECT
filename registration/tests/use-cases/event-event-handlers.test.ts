import { describe, expect, it } from "vitest";
import { DeleteRegistrationsOnEventDeleted } from "../../src/contexts/registration/use-cases/delete-registrations-on-event-deleted.js";
import { UpdateRegistrationsOnEventUpdated } from "../../src/contexts/registration/use-cases/update-registrations-on-event-updated.js";
import { Registration } from "../../src/contexts/registration/domain/registration.js";
import { InMemoryRegistrationRepository } from "../support/in-memory-registration.repository.js";

/*
test prévus pour suppression d'un évévnement : 
    - à la récpetion d'un événement annonçant la suppression d'un événement : 
        - les inscriptions correspondantes sont supprimées
        - rien ne se passe s'il n'y a aucune inscription correspondante

test prévus pour mise à jour d'un événement : 
    - à la récpetion d'un évènement annonçant la mise à jour d'un évènement : 
        - la date de fin des inscriptions correspondantes sont mise-à-jour
        - rien ne se passe s'il n'y a aucune inscription correspondante
*/

const CREATED_AT = new Date("2026-12-20T10:00:00.000Z");
const INITIAL_ENDS_AT = new Date("2026-12-30T18:00:00.000Z");
const UPDATED_ENDS_AT = new Date("2027-01-15T20:00:00.000Z");

const USER_1_ID = "11111111-1111-4111-8111-111111111111";
const USER_2_ID = "33333333-3333-4333-8333-333333333333";
const EVENT_ID = "22222222-2222-4222-8222-222222222222";
const OTHER_EVENT_ID = "55555555-5555-4555-8555-555555555555";
const UNKNOWN_EVENT_ID = "99999999-9999-4999-8999-999999999999";

function setup() {
    const registrations = new InMemoryRegistrationRepository();
    const deleteUseCase = new DeleteRegistrationsOnEventDeleted(registrations);
    const updateUseCase = new UpdateRegistrationsOnEventUpdated(registrations);

    return { registrations, deleteUseCase, updateUseCase };
}

async function seedRegistration(
    registrations: InMemoryRegistrationRepository,
    userId: string,
    eventId: string,
    endsAt: Date = INITIAL_ENDS_AT,
): Promise<Registration> {
    const registration = Registration.create({
        userId,
        eventId,
        endsAt,
        now: CREATED_AT,
    });
    await registrations.create(registration);
    return registration;
}

describe("DeleteRegistrationsOnEventDeleted", () => {
    it("supprime les inscriptions liées à l'événement et laisse les autres intactes", async () => {
        const { registrations, deleteUseCase } = setup();
        const target1 = await seedRegistration(registrations, USER_1_ID, EVENT_ID);
        const target2 = await seedRegistration(registrations, USER_2_ID, EVENT_ID);
        const other = await seedRegistration(registrations, USER_1_ID, OTHER_EVENT_ID);

        const deletedCount = await deleteUseCase.execute({ eventId: EVENT_ID });

        expect(deletedCount).toBe(2);
        expect(await registrations.findById(target1.id)).toBeNull();
        expect(await registrations.findById(target2.id)).toBeNull();
        expect(await registrations.findById(other.id)).not.toBeNull();
    });

    it("ne fait rien et retourne 0 s'il n'y a aucune inscription correspondante", async () => {
        const { registrations, deleteUseCase } = setup();
        const other = await seedRegistration(registrations, USER_1_ID, OTHER_EVENT_ID);

        const deletedCount = await deleteUseCase.execute({ eventId: UNKNOWN_EVENT_ID });

        expect(deletedCount).toBe(0);
        expect(await registrations.findById(other.id)).not.toBeNull();
    });

    it("est idempotent si le même événement est rejoué", async () => {
        const { registrations, deleteUseCase } = setup();
        await seedRegistration(registrations, USER_1_ID, EVENT_ID);

        expect(await deleteUseCase.execute({ eventId: EVENT_ID })).toBe(1);
        expect(await deleteUseCase.execute({ eventId: EVENT_ID })).toBe(0);
    });
});

describe("UpdateRegistrationsOnEventUpdated", () => {
    it("met à jour la date de fin des inscriptions liées à l'événement et laisse les autres intactes", async () => {
        const { registrations, updateUseCase } = setup();
        const target1 = await seedRegistration(registrations, USER_1_ID, EVENT_ID);
        const target2 = await seedRegistration(registrations, USER_2_ID, EVENT_ID);
        const other = await seedRegistration(registrations, USER_1_ID, OTHER_EVENT_ID);

        const updatedCount = await updateUseCase.execute({
            eventId: EVENT_ID,
            endsAt: UPDATED_ENDS_AT.toISOString(),
        });

        expect(updatedCount).toBe(2);
        expect((await registrations.findById(target1.id))?.endsAt).toEqual(UPDATED_ENDS_AT);
        expect((await registrations.findById(target2.id))?.endsAt).toEqual(UPDATED_ENDS_AT);
        expect((await registrations.findById(other.id))?.endsAt).toEqual(INITIAL_ENDS_AT);
    });

    it("ne fait rien et retourne 0 s'il n'y a aucune inscription correspondante", async () => {
        const { registrations, updateUseCase } = setup();
        const other = await seedRegistration(registrations, USER_1_ID, OTHER_EVENT_ID);

        const updatedCount = await updateUseCase.execute({
            eventId: UNKNOWN_EVENT_ID,
            endsAt: UPDATED_ENDS_AT.toISOString(),
        });

        expect(updatedCount).toBe(0);
        expect((await registrations.findById(other.id))?.endsAt).toEqual(INITIAL_ENDS_AT);
    });

    it("est idempotent si le même événement est rejoué", async () => {
        const { registrations, updateUseCase } = setup();
        const target = await seedRegistration(registrations, USER_1_ID, EVENT_ID);

        const payload = { eventId: EVENT_ID, endsAt: UPDATED_ENDS_AT.toISOString() };

        expect(await updateUseCase.execute(payload)).toBe(1);
        expect(await updateUseCase.execute(payload)).toBe(1);
        expect((await registrations.findById(target.id))?.endsAt).toEqual(UPDATED_ENDS_AT);
    });
});