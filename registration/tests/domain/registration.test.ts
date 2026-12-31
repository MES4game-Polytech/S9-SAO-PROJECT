import { describe, expect, it } from "vitest";
import { Registration } from "../../src/contexts/registration/domain/registration.js";

/*
tests prévus :
    - création d'une inscription (Registration.create) :
        - crée une inscription avec :
            - l'id de l'utilisateur spécifié,
            - l'id de l'évènement spécifié,
            - la date de fin de l'évènement
            - la date de création de l'inscription
        - si l'identifiant de l'inscription n'est pas fourni, le génère
        - conserve l'identifiant s'il est fourni
    - rehydrate : reconstruit une inscription sans modifier ses propriétés
    - isPast / canBeCancelled : vérifie le comportement avant, après et à la borne exacte
    - copies défensives des dates (getters et toProps)
*/

const USER_ID = "11111111-1111-4111-8111-111111111111";
const EVENT_ID = "22222222-2222-4222-8222-222222222222";
const REGISTRATION_ID = "33333333-3333-4333-8333-333333333333";
const CREATED_AT = new Date("2026-12-20T10:00:00.000Z");
const ENDS_AT = new Date("2026-12-30T18:00:00.000Z");

describe("Registration", () => {
    describe("create", () => {
        it("crée une inscription avec les identifiants et dates spécifiés", () => {
            const registration = Registration.create({
                id: REGISTRATION_ID,
                userId: USER_ID,
                eventId: EVENT_ID,
                endsAt: ENDS_AT,
                now: CREATED_AT,
            });

            expect(registration.id).toBe(REGISTRATION_ID);
            expect(registration.userId).toBe(USER_ID);
            expect(registration.eventId).toBe(EVENT_ID);
            expect(registration.endsAt).toEqual(ENDS_AT);
            expect(registration.createdAt).toEqual(CREATED_AT);
        });

        it("génère un identifiant UUID si aucun id n'est fourni", () => {
            const registration = Registration.create({
                userId: USER_ID,
                eventId: EVENT_ID,
                endsAt: ENDS_AT,
                now: CREATED_AT,
            });

            expect(registration.id).toMatch(
                /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
            );
        });

        it("protège les dates internes contre les mutations externes", () => {
            const inputEndsAt = new Date(ENDS_AT);
            const registration = Registration.create({
                userId: USER_ID,
                eventId: EVENT_ID,
                endsAt: inputEndsAt,
                now: CREATED_AT,
            });

            inputEndsAt.setFullYear(2099);
            const readEndsAt = registration.endsAt;
            readEndsAt.setFullYear(2050);
            const props = registration.toProps();
            props.endsAt.setFullYear(2040);

            expect(registration.endsAt).toEqual(ENDS_AT);
        });
    });

    describe("rehydrate", () => {
        it("reconstruit une inscription depuis ses propriétés persistées", () => {
            const registration = Registration.rehydrate({
                id: REGISTRATION_ID,
                userId: USER_ID,
                eventId: EVENT_ID,
                createdAt: CREATED_AT,
                endsAt: ENDS_AT,
            });

            expect(registration.toProps()).toEqual({
                id: REGISTRATION_ID,
                userId: USER_ID,
                eventId: EVENT_ID,
                createdAt: CREATED_AT,
                endsAt: ENDS_AT,
            });
        });
    });

    describe("isPast et canBeCancelled", () => {
        const registration = Registration.create({
            id: REGISTRATION_ID,
            userId: USER_ID,
            eventId: EVENT_ID,
            endsAt: ENDS_AT,
            now: CREATED_AT,
        });

        it("considère l'inscription annulable tant que endsAt est dans le futur", () => {
            const before = new Date("2026-12-30T17:59:59.999Z");

            expect(registration.isPast(before)).toBe(false);
            expect(registration.canBeCancelled(before)).toBe(true);
        });

        it("considère l'inscription passée et non annulable à la borne exacte (endsAt === now)", () => {
            expect(registration.isPast(ENDS_AT)).toBe(true);
            expect(registration.canBeCancelled(ENDS_AT)).toBe(false);
        });

        it("considère l'inscription passée et non annulable après endsAt", () => {
            const after = new Date("2026-12-30T18:00:00.001Z");

            expect(registration.isPast(after)).toBe(true);
            expect(registration.canBeCancelled(after)).toBe(false);
        });
    });
});