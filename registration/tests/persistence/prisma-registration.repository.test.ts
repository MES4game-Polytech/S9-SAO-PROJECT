import { PrismaPg } from "@prisma/adapter-pg";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { PrismaRegistrationRepository } from "../../src/contexts/registration/infrastructure/persistence/prisma-registration.repository.js";
import { AlreadyRegistered } from "../../src/contexts/registration/domain/registration.errors.js";
import { Registration } from "../../src/contexts/registration/domain/registration.js";
import { PrismaClient } from "../../src/generated/prisma/client.js";

/*
tests prévus (intégration PostgreSQL, activés quand TEST_DATABASE_URL est défini) :
    - écrit et relit une inscription à l'identique (findById)
    - retrouve une inscription par couple (userId, eventId) (findByUserAndEvent)
    - rejette un doublon (userId, eventId) avec AlreadyRegistered (contrainte @@unique)
    - met à jour endsAt pour toutes les inscriptions d'un événement (updateEndsAtByEventId)
    - supprime une inscription par id (deleteById) et renvoie false si absente
    - supprime toutes les inscriptions d'un événement (deleteByEventId) sans toucher aux autres
    - pagination : filtres (userId, eventId, timeframe), tri et total (findPage)
*/

const connectionString = process.env.TEST_DATABASE_URL;
const describeDb = connectionString ? describe : describe.skip;

const FUTURE_END = new Date("2027-06-01T18:00:00.000Z");
const UPDATED_END = new Date("2027-07-01T20:00:00.000Z");
const PAST_END = new Date("2020-01-01T18:00:00.000Z");

describeDb("PrismaRegistrationRepository (intégration PostgreSQL)", () => {
    let prisma: PrismaClient;
    let repository: PrismaRegistrationRepository;

    beforeAll(async () => {
        prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
        await prisma.$connect();
        repository = new PrismaRegistrationRepository(prisma);
    });

    beforeEach(async () => {
        await prisma.registration.deleteMany();
    });

    afterAll(async () => {
        await prisma.registration.deleteMany();
        await prisma.$disconnect();
    });

    function buildRegistration(
        overrides: Partial<{ userId: string; eventId: string; endsAt: Date; now: Date }> = {},
    ): Registration {
        return Registration.create({
            userId: overrides.userId ?? randomUUID(),
            eventId: overrides.eventId ?? randomUUID(),
            endsAt: overrides.endsAt ?? FUTURE_END,
            now: overrides.now,
        });
    }

    it("écrit et relit une inscription à l'identique", async () => {
        const registration = buildRegistration();
        await repository.create(registration);

        const loaded = await repository.findById(registration.id);

        expect(loaded?.toProps()).toEqual({
            id: registration.id,
            userId: registration.userId,
            eventId: registration.eventId,
            createdAt: registration.createdAt,
            endsAt: registration.endsAt,
        });
    });

    it("retrouve une inscription par (userId, eventId)", async () => {
        const registration = buildRegistration();
        await repository.create(registration);

        const loaded = await repository.findByUserAndEvent(
            registration.userId,
            registration.eventId,
        );

        expect(loaded?.id).toBe(registration.id);
        expect(
            await repository.findByUserAndEvent(randomUUID(), registration.eventId),
        ).toBeNull();
    });

    it("laisse la contrainte unique trancher un doublon et lève AlreadyRegistered", async () => {
        const userId = randomUUID();
        const eventId = randomUUID();

        await repository.create(buildRegistration({ userId, eventId }));

        await expect(
            repository.create(buildRegistration({ userId, eventId })),
        ).rejects.toBeInstanceOf(AlreadyRegistered);
    });

    it("met à jour endsAt pour toutes les inscriptions d'un événement", async () => {
        const eventId = randomUUID();
        const otherEventId = randomUUID();

        const target1 = buildRegistration({ eventId });
        const target2 = buildRegistration({ eventId });
        const other = buildRegistration({ eventId: otherEventId });

        await repository.create(target1);
        await repository.create(target2);
        await repository.create(other);

        const updatedCount = await repository.updateEndsAtByEventId(eventId, UPDATED_END);

        expect(updatedCount).toBe(2);
        expect((await repository.findById(target1.id))?.endsAt).toEqual(UPDATED_END);
        expect((await repository.findById(target2.id))?.endsAt).toEqual(UPDATED_END);
        expect((await repository.findById(other.id))?.endsAt).toEqual(FUTURE_END);
    });

    it("supprime une inscription par id et retourne false si absente", async () => {
        const registration = buildRegistration();
        await repository.create(registration);

        expect(await repository.deleteById(registration.id)).toBe(true);
        expect(await repository.findById(registration.id)).toBeNull();
        expect(await repository.deleteById(registration.id)).toBe(false);
    });

    it("supprime toutes les inscriptions d'un événement sans toucher aux autres", async () => {
        const eventId = randomUUID();
        const otherEventId = randomUUID();

        const target1 = buildRegistration({ eventId });
        const target2 = buildRegistration({ eventId });
        const other = buildRegistration({ eventId: otherEventId });

        await repository.create(target1);
        await repository.create(target2);
        await repository.create(other);

        const deletedCount = await repository.deleteByEventId(eventId);

        expect(deletedCount).toBe(2);
        expect(await repository.findById(target1.id)).toBeNull();
        expect(await repository.findById(target2.id)).toBeNull();
        expect(await repository.findById(other.id)).not.toBeNull();
    });

    it("gère la pagination : filtres, timeframe, tri et total", async () => {
        const userId = randomUUID();
        const otherUserId = randomUUID();

        const oldest = buildRegistration({
            userId,
            endsAt: PAST_END,
            now: new Date("2020-01-01T10:00:00.000Z"),
        });
        const middle = buildRegistration({
            userId,
            endsAt: FUTURE_END,
            now: new Date("2026-01-01T10:00:00.000Z"),
        });
        const newest = buildRegistration({
            userId,
            endsAt: UPDATED_END,
            now: new Date("2026-06-01T10:00:00.000Z"),
        });

        await repository.create(oldest);
        await repository.create(middle);
        await repository.create(newest);
        await repository.create(buildRegistration({ userId: otherUserId }));

        const firstPage = await repository.findPage({ userId, page: 1, pageSize: 2 });
        expect(firstPage).toMatchObject({ page: 1, pageSize: 2, total: 3 });
        expect(firstPage.items.map((item) => item.id)).toEqual([newest.id, middle.id]);

        const secondPage = await repository.findPage({ userId, page: 2, pageSize: 2 });
        expect(secondPage.items.map((item) => item.id)).toEqual([oldest.id]);

        const upcoming = await repository.findPage({
            userId,
            timeframe: "upcoming",
            sort: "endsAt",
            page: 1,
            pageSize: 10,
        });
        expect(upcoming.items.map((item) => item.id)).toEqual([middle.id, newest.id]);

        const past = await repository.findPage({
            userId,
            timeframe: "past",
            page: 1,
            pageSize: 10,
        });
        expect(past.items.map((item) => item.id)).toEqual([oldest.id]);

        const others = await repository.findPage({ userId: otherUserId, page: 1, pageSize: 10 });
        expect(others.total).toBe(1);
    });
});
