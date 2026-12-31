import { randomUUID } from "node:crypto";
import { createClient, type RedisClientType } from "redis";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { EVENT_EVENT_TYPES } from "../../src/contexts/registration/domain/event-events.js";
import { REGISTRATION_EVENT_TYPES } from "../../src/contexts/registration/domain/registration-events.js";
import { Registration } from "../../src/contexts/registration/domain/registration.js";
import { DeleteRegistrationsOnEventDeleted } from "../../src/contexts/registration/use-cases/delete-registrations-on-event-deleted.js";
import { UpdateRegistrationsOnEventUpdated } from "../../src/contexts/registration/use-cases/update-registrations-on-event-updated.js";
import { EventEventsConsumer } from "../../src/infrastructure/messaging/event-events.consumer.js";
import { RedisEventPublisher } from "../../src/infrastructure/messaging/redis-event.publisher.js";
import { RedisService } from "../../src/infrastructure/messaging/redis.service.js";
import { InMemoryRegistrationRepository } from "../support/in-memory-registration.repository.js";

/*
tests prévus (intégration Redis Streams, sautés si aucun serveur Redis ne répond) :
    - écrit l'enveloppe du contrat : champs `type` et `event` (RedisEventPublisher)
    - supprime les inscriptions correspondantes à la lecture de `event.deleted`
    - met à jour endsAt des inscriptions correspondantes à la lecture de `event.updated`
    - ignore et acquitte un événement qui ne concerne pas registration (ex: `post.created`)
    - envoie au dead-letter une enveloppe JSON illisible et acquitte l'entrée
    - écarte en silence un `event.*` dont l'eventId n'est pas un UUID (stream partagé)
    - envoie au dead-letter un payload invalide (champ manquant ou date invalide)
*/

const mockedConfig = vi.hoisted(() => ({
    REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379",
    EVENTS_STREAM: process.env.EVENTS_STREAM ?? "polybird:events:test:registration",
    SERVICE_NAME: process.env.SERVICE_NAME ?? "registration-test",
}));

vi.mock("../../src/config.js", () => ({ config: mockedConfig }));

const STREAM = mockedConfig.EVENTS_STREAM;
const DEAD_STREAM = `${STREAM}:dead`;
const GROUP = mockedConfig.SERVICE_NAME;

const INITIAL_ENDS_AT = new Date("2026-12-30T18:00:00.000Z");
const UPDATED_ENDS_AT = new Date("2027-01-15T20:00:00.000Z");

async function redisIsUp(): Promise<boolean> {
    try {
        const probe: RedisClientType = createClient({
            url: mockedConfig.REDIS_URL,
            socket: { reconnectStrategy: false, connectTimeout: 1_000 },
        });
        probe.on("error", () => undefined);
        await probe.connect();
        await probe.ping();
        await probe.quit();

        return true;
    } catch {
        return false;
    }
}

const describeRedis = (await redisIsUp()) ? describe : describe.skip;

async function waitFor(check: () => Promise<boolean>, timeoutMs = 4_000): Promise<void> {
    const deadline = Date.now() + timeoutMs;

    while (Date.now() < deadline) {
        if (await check()) return;
        await new Promise((resolve) => setTimeout(resolve, 50));
    }

    throw new Error("condition non atteinte dans le délai");
}

describeRedis("Redis Streams : publisher et consommateur (intégration)", () => {
    let redis: RedisService;
    let publisher: RedisEventPublisher;
    let consumer: EventEventsConsumer;
    let registrations: InMemoryRegistrationRepository;

    async function streamEntries(
        stream: string,
    ): Promise<{ id: string; type?: string; event?: string; reason?: string }[]> {
        const range = (await redis.client.xRange(stream, "-", "+")) ?? [];

        return range.map((entry) => ({
            id: entry.id,
            ...(entry.message as { type?: string; event?: string; reason?: string }),
        }));
    }

    async function publishRaw(type: string | undefined, envelope: unknown): Promise<void> {
        await redis.client.xAdd(STREAM, "*", {
            ...(type ? { type } : {}),
            event: typeof envelope === "string" ? envelope : JSON.stringify(envelope),
        });
    }

    async function resetStreams(): Promise<void> {
        await redis.client.del([STREAM, DEAD_STREAM]);
        await redis.client.xGroupCreate(STREAM, GROUP, "0", { MKSTREAM: true });
    }

    beforeAll(async () => {
        redis = new RedisService();
        await redis.onModuleInit();

        registrations = new InMemoryRegistrationRepository();
        publisher = new RedisEventPublisher(redis);
        consumer = new EventEventsConsumer(
            redis,
            new DeleteRegistrationsOnEventDeleted(registrations),
            new UpdateRegistrationsOnEventUpdated(registrations),
        );
        await consumer.onModuleInit();
    });

    afterAll(async () => {
        await consumer.onModuleDestroy();
        await redis.client.del([STREAM, DEAD_STREAM]);
        await redis.onModuleDestroy();
    });

    beforeEach(async () => {
        registrations.clear();
        await resetStreams();
    });

    it("écrit l'enveloppe du contrat : champs `type` et `event`", async () => {
        const registration = Registration.create({
            userId: randomUUID(),
            eventId: randomUUID(),
            endsAt: INITIAL_ENDS_AT,
        });

        await publisher.publish({
            id: randomUUID(),
            type: REGISTRATION_EVENT_TYPES.CREATED,
            occurredAt: new Date().toISOString(),
            requestId: "demo-42",
            payload: {
                registrationId: registration.id,
                userId: registration.userId,
                eventId: registration.eventId,
                createdAt: registration.createdAt.toISOString(),
            },
        });

        const [entry] = await streamEntries(STREAM);
        expect(entry?.type).toBe(REGISTRATION_EVENT_TYPES.CREATED);

        const envelope = JSON.parse(entry?.event ?? "{}") as Record<string, unknown>;
        expect(envelope).toMatchObject({
            type: REGISTRATION_EVENT_TYPES.CREATED,
            requestId: "demo-42",
            payload: {
                registrationId: registration.id,
                userId: registration.userId,
                eventId: registration.eventId,
            },
        });
        expect(typeof envelope["occurredAt"]).toBe("string");
    });

    it("supprime les inscriptions correspondantes à la lecture de event.deleted", async () => {
        const eventId = randomUUID();
        const otherEventId = randomUUID();
        const target = Registration.create({
            userId: randomUUID(),
            eventId,
            endsAt: INITIAL_ENDS_AT,
        });
        const other = Registration.create({
            userId: randomUUID(),
            eventId: otherEventId,
            endsAt: INITIAL_ENDS_AT,
        });
        await registrations.create(target);
        await registrations.create(other);

        await publishRaw(EVENT_EVENT_TYPES.DELETED, {
            id: randomUUID(),
            type: EVENT_EVENT_TYPES.DELETED,
            occurredAt: new Date().toISOString(),
            payload: { eventId },
        });

        await waitFor(async () => (await registrations.findById(target.id)) === null);
        await waitFor(async () => (await redis.client.xPending(STREAM, GROUP)).pending === 0);

        expect(await registrations.findById(other.id)).not.toBeNull();
        expect(await streamEntries(DEAD_STREAM)).toHaveLength(0);
    });

    it("met à jour endsAt des inscriptions correspondantes à la lecture de event.updated", async () => {
        const eventId = randomUUID();
        const registration = Registration.create({
            userId: randomUUID(),
            eventId,
            endsAt: INITIAL_ENDS_AT,
        });
        await registrations.create(registration);

        await publishRaw(EVENT_EVENT_TYPES.UPDATED, {
            id: randomUUID(),
            type: EVENT_EVENT_TYPES.UPDATED,
            occurredAt: new Date().toISOString(),
            payload: { eventId, endsAt: UPDATED_ENDS_AT.toISOString() },
        });

        await waitFor(async () => {
            const loaded = await registrations.findById(registration.id);
            return loaded?.endsAt.getTime() === UPDATED_ENDS_AT.getTime();
        });
        await waitFor(async () => (await redis.client.xPending(STREAM, GROUP)).pending === 0);
        expect(await streamEntries(DEAD_STREAM)).toHaveLength(0);
    });

    it("ignore et acquitte un événement qui ne concerne pas registration", async () => {
        await publishRaw("post.created", {
            id: randomUUID(),
            type: "post.created",
            occurredAt: new Date().toISOString(),
            payload: {},
        });

        await waitFor(async () => (await redis.client.xPending(STREAM, GROUP)).pending === 0);
        expect(await streamEntries(DEAD_STREAM)).toHaveLength(0);
    });

    it("envoie au dead-letter une enveloppe illisible et l'acquitte", async () => {
        await publishRaw(EVENT_EVENT_TYPES.DELETED, "{ ce n'est pas du json");

        await waitFor(async () => (await streamEntries(DEAD_STREAM)).length === 1);
        await waitFor(async () => (await redis.client.xPending(STREAM, GROUP)).pending === 0);

        const [dead] = await streamEntries(DEAD_STREAM);
        expect(dead?.type).toBe(EVENT_EVENT_TYPES.DELETED);
    });

    it("écarte en silence un event.* dont l'eventId n'est pas un UUID", async () => {
        await publishRaw(EVENT_EVENT_TYPES.DELETED, {
            id: randomUUID(),
            type: EVENT_EVENT_TYPES.DELETED,
            occurredAt: new Date().toISOString(),
            payload: { eventId: "evt-not-a-uuid" },
        });

        await waitFor(async () => (await redis.client.xPending(STREAM, GROUP)).pending === 0);
        expect(await streamEntries(DEAD_STREAM)).toHaveLength(0);
    });

    it("envoie au dead-letter un payload invalide et l'acquitte", async () => {
        await publishRaw(EVENT_EVENT_TYPES.UPDATED, {
            id: randomUUID(),
            type: EVENT_EVENT_TYPES.UPDATED,
            occurredAt: new Date().toISOString(),
            payload: { eventId: randomUUID(), endsAt: "not-a-date" },
        });

        await waitFor(async () => (await streamEntries(DEAD_STREAM)).length === 1);
        await waitFor(async () => (await redis.client.xPending(STREAM, GROUP)).pending === 0);

        const [dead] = await streamEntries(DEAD_STREAM);
        expect(dead?.reason).toContain("endsAt");
    });
});
