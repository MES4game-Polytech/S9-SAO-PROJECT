import { describe, expect, it } from "vitest";
import { ListRegistrations } from "../../src/contexts/registration/use-cases/list-registrations.js";
import { Registration } from "../../src/contexts/registration/domain/registration.js";
import type { RegistrationSort } from "../../src/contexts/registration/domain/registration.repository.js";
import type { AuthenticatedUser } from "../../src/shared/authenticated-user.js";
import { InMemoryRegistrationRepository } from "../support/in-memory-registration.repository.js";

/* 
tests prévus : 
    - Si l'utilisateur n'est pas admin, une requête sans filtre ni tri spécifié renvoie la liste des ses inscriptions dans l'ordre décroissant de création
    - Si l'utilisateur est admin, une requête sans filtre ni tri renvoie la totalité des inscriptions réalisées dans l'ordre décroissant de création
    - Pour chaque rôle, un test pour chaque filtre et combinaison de filtres : 
        - id de l'inscrit (admin seulement),
        - id de l'évènement,
        - temps (upcoming ou past)
    - Pour chaque rôle, un test pour chaque tri : 
        - date de création croissante
        - date de création décroissante
        - date de fin croissante
        - date de fin décroissante
    - Des tests pour la combinaison tri + filtres
*/

const NOW = new Date("2026-12-27T12:00:00.000Z");

const USER_1_ID = "11111111-1111-4111-8111-111111111111";
const USER_2_ID = "22222222-2222-4222-8222-222222222222";
const ADMIN_ID = "44444444-4444-4444-8444-444444444444";

const EVENT_A_ID = "aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const EVENT_B_ID = "bbbbbbb2-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

const USER_1: AuthenticatedUser = { userId: USER_1_ID, role: "user" };
const ADMIN: AuthenticatedUser = { userId: ADMIN_ID, role: "admin" };

// Jeu de données couvrant 2 utilisateurs, 2 événements, past / upcoming / borne exacte endsAt === NOW
const SEED = [
    {
        id: "r1",
        userId: USER_1_ID,
        eventId: EVENT_A_ID,
        createdAt: new Date("2026-12-01T10:00:00.000Z"),
        endsAt: new Date("2026-12-20T18:00:00.000Z"), // past
    },
    {
        id: "r2",
        userId: USER_1_ID,
        eventId: EVENT_B_ID,
        createdAt: new Date("2026-12-03T10:00:00.000Z"),
        endsAt: NOW, // past (borne exacte : endsAt <= now)
    },
    {
        id: "r3",
        userId: USER_1_ID,
        eventId: EVENT_A_ID,
        createdAt: new Date("2026-12-05T10:00:00.000Z"),
        endsAt: new Date("2027-01-15T18:00:00.000Z"), // upcoming
    },
    {
        id: "r4",
        userId: USER_1_ID,
        eventId: EVENT_B_ID,
        createdAt: new Date("2026-12-02T10:00:00.000Z"),
        endsAt: new Date("2027-01-05T18:00:00.000Z"), // upcoming
    },
    {
        id: "r5",
        userId: USER_2_ID,
        eventId: EVENT_A_ID,
        createdAt: new Date("2026-12-04T10:00:00.000Z"),
        endsAt: new Date("2026-12-25T18:00:00.000Z"), // past
    },
    {
        id: "r6",
        userId: USER_2_ID,
        eventId: EVENT_B_ID,
        createdAt: new Date("2026-12-06T10:00:00.000Z"),
        endsAt: new Date("2027-01-10T18:00:00.000Z"), // upcoming
    },
] as const;

async function setup() {
    const registrations = new InMemoryRegistrationRepository(() => NOW);
    for (const row of SEED) {
        await registrations.create(
            Registration.create({
                id: row.id,
                userId: row.userId,
                eventId: row.eventId,
                now: row.createdAt,
                endsAt: row.endsAt,
            }),
        );
    }
    const useCase = new ListRegistrations(registrations);

    return { useCase, registrations };
}

function idsOf(items: Registration[]): string[] {
    return items.map((item) => item.id);
}

describe("ListRegistrations", () => {
    describe("sans filtre ni tri spécifié", () => {
        it("renvoie uniquement les inscriptions de l'utilisateur triées par createdAt décroissant", async () => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: USER_1,
                page: 1,
                pageSize: 20,
            });

            expect(page.total).toBe(4);
            expect(page.page).toBe(1);
            expect(page.pageSize).toBe(20);
            expect(idsOf(page.items)).toEqual(["r3", "r2", "r4", "r1"]);
        });

        it("renvoie toutes les inscriptions pour un admin triées par createdAt décroissant", async () => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: ADMIN,
                page: 1,
                pageSize: 20,
            });

            expect(page.total).toBe(6);
            expect(idsOf(page.items)).toEqual(["r6", "r3", "r5", "r2", "r4", "r1"]);
        });
    });

    describe("filtres (utilisateur non admin)", () => {
        it("ignore registeredFilter et ne renvoie que les inscriptions de l'utilisateur", async () => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: USER_1,
                registeredFilter: USER_2_ID,
                page: 1,
                pageSize: 20,
            });

            expect(page.total).toBe(4);
            expect(idsOf(page.items)).toEqual(["r3", "r2", "r4", "r1"]);
        });

        it("filtre par événement", async () => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: USER_1,
                eventFilter: EVENT_A_ID,
                page: 1,
                pageSize: 20,
            });

            expect(page.total).toBe(2);
            expect(idsOf(page.items)).toEqual(["r3", "r1"]);
        });

        it("filtre par timeframe upcoming", async () => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: USER_1,
                timeframe: "upcoming",
                page: 1,
                pageSize: 20,
            });

            expect(page.total).toBe(2);
            expect(idsOf(page.items)).toEqual(["r3", "r4"]);
        });

        it("filtre par timeframe past (inclut la borne exacte endsAt === now)", async () => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: USER_1,
                timeframe: "past",
                page: 1,
                pageSize: 20,
            });

            expect(page.total).toBe(2);
            expect(idsOf(page.items)).toEqual(["r2", "r1"]);
        });

        it("combine eventFilter et timeframe", async () => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: USER_1,
                eventFilter: EVENT_A_ID,
                timeframe: "upcoming",
                page: 1,
                pageSize: 20,
            });

            expect(page.total).toBe(1);
            expect(idsOf(page.items)).toEqual(["r3"]);
        });
    });

    describe("filtres (admin)", () => {
        it("filtre par utilisateur inscrit (registeredFilter)", async () => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: ADMIN,
                registeredFilter: USER_2_ID,
                page: 1,
                pageSize: 20,
            });

            expect(page.total).toBe(2);
            expect(idsOf(page.items)).toEqual(["r6", "r5"]);
        });

        it("filtre par événement", async () => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: ADMIN,
                eventFilter: EVENT_A_ID,
                page: 1,
                pageSize: 20,
            });

            expect(page.total).toBe(3);
            expect(idsOf(page.items)).toEqual(["r3", "r5", "r1"]);
        });

        it("filtre par timeframe upcoming", async () => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: ADMIN,
                timeframe: "upcoming",
                page: 1,
                pageSize: 20,
            });

            expect(page.total).toBe(3);
            expect(idsOf(page.items)).toEqual(["r6", "r3", "r4"]);
        });

        it("filtre par timeframe past (inclut la borne exacte endsAt === now)", async () => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: ADMIN,
                timeframe: "past",
                page: 1,
                pageSize: 20,
            });

            expect(page.total).toBe(3);
            expect(idsOf(page.items)).toEqual(["r5", "r2", "r1"]);
        });

        it("combine registeredFilter et eventFilter", async () => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: ADMIN,
                registeredFilter: USER_2_ID,
                eventFilter: EVENT_B_ID,
                page: 1,
                pageSize: 20,
            });

            expect(page.total).toBe(1);
            expect(idsOf(page.items)).toEqual(["r6"]);
        });

        it("combine registeredFilter et timeframe", async () => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: ADMIN,
                registeredFilter: USER_2_ID,
                timeframe: "past",
                page: 1,
                pageSize: 20,
            });

            expect(page.total).toBe(1);
            expect(idsOf(page.items)).toEqual(["r5"]);
        });

        it("combine eventFilter et timeframe", async () => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: ADMIN,
                eventFilter: EVENT_A_ID,
                timeframe: "past",
                page: 1,
                pageSize: 20,
            });

            expect(page.total).toBe(2);
            expect(idsOf(page.items)).toEqual(["r5", "r1"]);
        });

        it("combine registeredFilter, eventFilter et timeframe", async () => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: ADMIN,
                registeredFilter: USER_1_ID,
                eventFilter: EVENT_B_ID,
                timeframe: "past",
                page: 1,
                pageSize: 20,
            });

            expect(page.total).toBe(1);
            expect(idsOf(page.items)).toEqual(["r2"]);
        });
    });

    describe("tris", () => {
        const userCases: Array<[RegistrationSort, string[]]> = [
            ["createdAt", ["r1", "r4", "r2", "r3"]],
            ["-createdAt", ["r3", "r2", "r4", "r1"]],
            ["endsAt", ["r1", "r2", "r4", "r3"]],
            ["-endsAt", ["r3", "r4", "r2", "r1"]],
        ];

        it.each(userCases)("utilisateur non admin : trie par %s", async (sort, expected) => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: USER_1,
                sort,
                page: 1,
                pageSize: 20,
            });

            expect(idsOf(page.items)).toEqual(expected);
        });

        const adminCases: Array<[RegistrationSort, string[]]> = [
            ["createdAt", ["r1", "r4", "r2", "r5", "r3", "r6"]],
            ["-createdAt", ["r6", "r3", "r5", "r2", "r4", "r1"]],
            ["endsAt", ["r1", "r5", "r2", "r4", "r6", "r3"]],
            ["-endsAt", ["r3", "r6", "r4", "r2", "r5", "r1"]],
        ];

        it.each(adminCases)("admin : trie par %s", async (sort, expected) => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: ADMIN,
                sort,
                page: 1,
                pageSize: 20,
            });

            expect(idsOf(page.items)).toEqual(expected);
        });
    });

    describe("combinaison tri + filtres + pagination", () => {
        it("combine timeframe upcoming et tri par endsAt croissant pour un utilisateur", async () => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: USER_1,
                timeframe: "upcoming",
                sort: "endsAt",
                page: 1,
                pageSize: 20,
            });

            expect(page.total).toBe(2);
            expect(idsOf(page.items)).toEqual(["r4", "r3"]);
        });

        it("combine registeredFilter, timeframe past et tri par createdAt croissant pour un admin", async () => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: ADMIN,
                registeredFilter: USER_1_ID,
                timeframe: "past",
                sort: "createdAt",
                page: 1,
                pageSize: 20,
            });

            expect(page.total).toBe(2);
            expect(idsOf(page.items)).toEqual(["r1", "r2"]);
        });

        it("combine eventFilter et tri par endsAt décroissant pour un admin", async () => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: ADMIN,
                eventFilter: EVENT_A_ID,
                sort: "-endsAt",
                page: 1,
                pageSize: 20,
            });

            expect(page.total).toBe(3);
            expect(idsOf(page.items)).toEqual(["r3", "r5", "r1"]);
        });

        it("pagine correctement les résultats filtrés et triés", async () => {
            const { useCase } = await setup();

            const page = await useCase.execute({
                requester: ADMIN,
                sort: "createdAt",
                page: 2,
                pageSize: 2,
            });

            expect(page.total).toBe(6);
            expect(page.page).toBe(2);
            expect(page.pageSize).toBe(2);
            expect(idsOf(page.items)).toEqual(["r2", "r5"]);
        });
    });
});