import { describe, expect, it } from "vitest";
import { CreateRegistration } from "../../src/contexts/registration/use-cases/create-registration.js";
import {
  AlreadyRegistered,
  EventAlreadyEnded,
  EventNotFound,
} from "../../src/contexts/registration/domain/registration.errors.js";
import { REGISTRATION_EVENT_TYPES } from "../../src/contexts/registration/domain/registration-events.js";
import { Registration } from "../../src/contexts/registration/domain/registration.js";
import { EventServiceUnavailable, type EventSummary } from "../../src/contexts/registration/domain/event-gateway.js";
import { InMemoryRegistrationRepository } from "../support/in-memory-registration.repository.js";
import { FakeEventGateway } from "../support/fake-event-gateway.js";
import { RecordingEventPublisher } from "../support/recording-event-publisher.js";

/*
tests prévus : 
    - l'inscription est créée en base si elle n'existe pas déjà et l'évènement n'est pas terminé
    - remonte une erreur et refuse l'inscription si l'utilisateur est déjà inscrit à l'évènement
    - remonte une erreur et refuse l'inscription si l'évènement est déjà terminé
    - remonte une erreur et refuse l'inscription si l'évènement n'existe pas
*/

const NOW = new Date('2026-12-27T20:00:00.000Z');
const EVENT_ENDS_AT = new Date("2026-12-30T18:00:00.000Z");
const PAST_EVENT_ENDS_AT = new Date("2026-12-20T18:00:00.000Z");
const USER_ID = "11111111-1111-4111-8111-111111111111";
const EVENT_ID = "22222222-2222-4222-8222-222222222222";

function setup(eventResult: EventSummary | null | Error = { id: EVENT_ID, endsAt: EVENT_ENDS_AT }) {
    const registrations = new InMemoryRegistrationRepository();
    const eventsService = new FakeEventGateway(eventResult);
    const events = new RecordingEventPublisher();
    const useCase = new CreateRegistration(registrations, eventsService, events);

    return {useCase, registrations, eventsService, events};
}

describe('CreateRegistration', () => {
    it("crée l'inscription et la persiste en base si l'événement n'est pas terminé", async () => {
        const { useCase, registrations, eventsService, events } = setup();

        const created = await useCase.execute({
            userId: USER_ID,
            eventId: EVENT_ID,
            now: NOW,
        });

        expect(created.id).toBeTruthy();
        expect(created.userId).toBe(USER_ID);
        expect(created.eventId).toBe(EVENT_ID);
        expect(created.endsAt).toEqual(EVENT_ENDS_AT);
        expect(created.createdAt).toEqual(NOW);

        const stored = await registrations.findByUserAndEvent(USER_ID, EVENT_ID);
        expect(stored?.id).toBe(created.id);
        expect(eventsService.calls).toEqual([EVENT_ID]);
        expect(events.published).toHaveLength(1);
    });

    it("propage authorization et requestId au gateway lors de la consultation de l'événement", async () => {
        const { useCase, eventsService } = setup();

        await useCase.execute({
            userId: USER_ID,
            eventId: EVENT_ID,
            requestId: "req-123",
            authorization: "Bearer token-test",
            now: NOW,
        });

        expect(eventsService.calls).toEqual([EVENT_ID]);
        expect(eventsService.contexts).toEqual([
            { authorization: "Bearer token-test", requestId: "req-123" },
        ]);
    });

    it("publie l'événement registration.created avec l'enveloppe et le payload attendus", async () => {
        const { useCase, events } = setup();

        const created = await useCase.execute({
            userId: USER_ID,
            eventId: EVENT_ID,
            requestId: "req-123",
            now: NOW,
        });

        expect(events.published).toHaveLength(1);
        const publishedEvent = events.published[0];
        expect(publishedEvent.id).toBeTruthy();
        expect(publishedEvent).toMatchObject({
            type: REGISTRATION_EVENT_TYPES.CREATED,
            requestId: "req-123",
            occurredAt: NOW.toISOString(),
            payload: {
                registrationId: created.id,
                userId: USER_ID,
                eventId: EVENT_ID,
                createdAt: NOW.toISOString(),
            },
        });
    });

    it("omet requestId dans l'événement publié quand il n'est pas fourni", async () => {
        const { useCase, events } = setup();

        await useCase.execute({
            userId: USER_ID,
            eventId: EVENT_ID,
            now: NOW,
        });

        expect(events.published).toHaveLength(1);
        expect("requestId" in events.published[0]).toBe(false);
    });

    it("remonte AlreadyRegistered et n'appelle ni le gateway ni le publisher si déjà inscrit", async () => {
        const { useCase, registrations, eventsService, events } = setup();

        const existing = Registration.create({
            userId: USER_ID,
            eventId: EVENT_ID,
            endsAt: EVENT_ENDS_AT,
            now: NOW,
        });
        await registrations.create(existing);

        await expect(
            useCase.execute({
                userId: USER_ID,
                eventId: EVENT_ID,
                now: NOW,
            }),
        ).rejects.toBeInstanceOf(AlreadyRegistered);

        const stored = await registrations.findByUserAndEvent(USER_ID, EVENT_ID);
        expect(stored?.id).toBe(existing.id);
        expect(eventsService.calls).toHaveLength(0);
        expect(events.published).toHaveLength(0);
    });

    it("remonte EventAlreadyEnded si endsAt est égal à now (borne exacte)", async () => {
        const { useCase, registrations, eventsService, events } = setup({
            id: EVENT_ID,
            endsAt: NOW, // borne exacte : endsAt <= now est refusé
        });

        await expect(
            useCase.execute({
                userId: USER_ID,
                eventId: EVENT_ID,
                now: NOW,
            }),
        ).rejects.toBeInstanceOf(EventAlreadyEnded);

        expect(eventsService.calls).toEqual([EVENT_ID]);
        expect(await registrations.findByUserAndEvent(USER_ID, EVENT_ID)).toBeNull();
        expect(events.published).toHaveLength(0);
    });

    it("remonte EventAlreadyEnded si endsAt est antérieur à now", async () => {
        const { useCase, registrations, eventsService, events } = setup({
            id: EVENT_ID,
            endsAt: PAST_EVENT_ENDS_AT,
        });

        await expect(
            useCase.execute({
                userId: USER_ID,
                eventId: EVENT_ID,
                now: NOW,
            }),
        ).rejects.toBeInstanceOf(EventAlreadyEnded);

        expect(eventsService.calls).toEqual([EVENT_ID]);
        expect(await registrations.findByUserAndEvent(USER_ID, EVENT_ID)).toBeNull();
        expect(events.published).toHaveLength(0);
    });

    it("remonte EventNotFound si le service event renvoie null", async () => {
        const { useCase, registrations, eventsService, events } = setup(null);

        await expect(
            useCase.execute({
                userId: USER_ID,
                eventId: EVENT_ID,
                now: NOW,
            }),
        ).rejects.toBeInstanceOf(EventNotFound);

        expect(eventsService.calls).toEqual([EVENT_ID]);
        expect(await registrations.findByUserAndEvent(USER_ID, EVENT_ID)).toBeNull();
        expect(events.published).toHaveLength(0);
    });

    it("remonte EventServiceUnavailable sans créer d'inscription ni publier d'événement", async () => {
        const upstreamError = new EventServiceUnavailable(EVENT_ID);
        const { useCase, registrations, eventsService, events } = setup(upstreamError);

        await expect(
            useCase.execute({
                userId: USER_ID,
                eventId: EVENT_ID,
                now: NOW,
            }),
        ).rejects.toBeInstanceOf(EventServiceUnavailable);

        expect(eventsService.calls).toEqual([EVENT_ID]);
        expect(await registrations.findByUserAndEvent(USER_ID, EVENT_ID)).toBeNull();
        expect(events.published).toHaveLength(0);
    });
})