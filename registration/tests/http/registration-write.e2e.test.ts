import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { EventServiceUnavailable } from '../../src/contexts/registration/domain/event-gateway.js';
import { REGISTRATION_EVENT_TYPES } from '../../src/contexts/registration/domain/registration-events.js';
import { Registration } from '../../src/contexts/registration/domain/registration.js';
import {
    bearer,
    createTestApp,
    DEFAULT_EVENT_ENDS_AT,
    DEFAULT_EVENT_ID,
    type TestApp,
} from '../support/http-test-app.js';

/*
tests prévus :
    - POST /api/v1/registrations :
        - crée une inscription (201 + Location), relaie auth/x-request-id et publie registration.created
        - rejette un corps invalide ou avec un champ inconnu (400 problem+json)
        - renvoie 404 si l'événement n'existe pas
        - renvoie 409 si l'utilisateur est déjà inscrit
        - renvoie 409 si l'événement est déjà terminé
        - renvoie 503 si le service event est indisponible
    - DELETE /api/v1/registrations/:id :
        - supprime l'inscription (204) et publie registration.deleted
        - permet à un admin de supprimer l'inscription d'un autre utilisateur
        - renvoie 403 si un non-propriétaire non admin tente de supprimer
        - renvoie 409 si l'événement est déjà terminé
        - renvoie 404 si l'inscription est inconnue
        - renvoie 400 si l'id n'est pas un UUID
*/

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '33333333-3333-4333-8333-333333333333';
const ADMIN_ID = '44444444-4444-4444-8444-444444444444';
const PAST_END = new Date('2020-01-01T18:00:00.000Z');

describe('Écriture des inscriptions (HTTP)', () => {
    let ctx: TestApp;

    beforeAll(async () => {
        ctx = await createTestApp();
    });

    afterAll(async () => {
        await ctx.app.close();
    });

    beforeEach(() => {
        ctx.registrations.clear();
        ctx.events.published.length = 0;
        ctx.eventGateway.calls.length = 0;
        ctx.eventGateway.contexts.length = 0;
        ctx.eventGateway.nextResult = {
            id: DEFAULT_EVENT_ID,
            endsAt: DEFAULT_EVENT_ENDS_AT,
        };
    });

    describe('POST /api/v1/registrations', () => {
        it("crée une inscription (201 + Location), relaie auth/x-request-id et publie registration.created", async () => {
            const auth = bearer(OWNER_ID);

            const res = await request(ctx.app.getHttpServer())
                .post('/api/v1/registrations')
                .set('authorization', auth)
                .set('x-request-id', 'req-create-1')
                .send({ eventId: DEFAULT_EVENT_ID });

            expect(res.status).toBe(201);
            expect(res.headers['location']).toBe(`/api/v1/registrations/${res.body.id}`);
            expect(res.body).toMatchObject({
                userId: OWNER_ID,
                eventId: DEFAULT_EVENT_ID,
                endsAt: DEFAULT_EVENT_ENDS_AT.toISOString(),
            });

            expect(ctx.eventGateway.contexts[0]).toEqual({
                authorization: auth,
                requestId: 'req-create-1',
            });

            expect(ctx.events.published).toHaveLength(1);
            expect(ctx.events.published[0]).toMatchObject({
                type: REGISTRATION_EVENT_TYPES.CREATED,
                requestId: 'req-create-1',
            });
        });

        it('rejette un corps invalide ou avec un champ inconnu (400)', async () => {
            const res = await request(ctx.app.getHttpServer())
                .post('/api/v1/registrations')
                .set('authorization', bearer(OWNER_ID))
                .send({ eventId: DEFAULT_EVENT_ID, userId: OTHER_ID });

            expect(res.status).toBe(400);
            expect(res.headers['content-type']).toContain('application/problem+json');
            expect(ctx.events.published).toHaveLength(0);
        });

        it("renvoie 404 si l'événement n'existe pas", async () => {
            ctx.eventGateway.nextResult = null;

            const res = await request(ctx.app.getHttpServer())
                .post('/api/v1/registrations')
                .set('authorization', bearer(OWNER_ID))
                .send({ eventId: DEFAULT_EVENT_ID });

            expect(res.status).toBe(404);
            expect(ctx.events.published).toHaveLength(0);
        });

        it('renvoie 409 si déjà inscrit', async () => {
            await ctx.registrations.create(
                Registration.create({
                    userId: OWNER_ID,
                    eventId: DEFAULT_EVENT_ID,
                    endsAt: DEFAULT_EVENT_ENDS_AT,
                }),
            );

            const res = await request(ctx.app.getHttpServer())
                .post('/api/v1/registrations')
                .set('authorization', bearer(OWNER_ID))
                .send({ eventId: DEFAULT_EVENT_ID });

            expect(res.status).toBe(409);
            expect(ctx.events.published).toHaveLength(0);
        });

        it("renvoie 409 si l'événement est déjà terminé", async () => {
            ctx.eventGateway.nextResult = { id: DEFAULT_EVENT_ID, endsAt: PAST_END };

            const res = await request(ctx.app.getHttpServer())
                .post('/api/v1/registrations')
                .set('authorization', bearer(OWNER_ID))
                .send({ eventId: DEFAULT_EVENT_ID });

            expect(res.status).toBe(409);
            expect(ctx.events.published).toHaveLength(0);
        });

        it('renvoie 503 si le service event est indisponible', async () => {
            ctx.eventGateway.nextResult = new EventServiceUnavailable(DEFAULT_EVENT_ID);

            const res = await request(ctx.app.getHttpServer())
                .post('/api/v1/registrations')
                .set('authorization', bearer(OWNER_ID))
                .send({ eventId: DEFAULT_EVENT_ID });

            expect(res.status).toBe(503);
            expect(ctx.events.published).toHaveLength(0);
        });
    });

    describe('DELETE /api/v1/registrations/:id', () => {
        it("supprime l'inscription (204) et publie registration.deleted", async () => {
            const reg = Registration.create({
                userId: OWNER_ID,
                eventId: DEFAULT_EVENT_ID,
                endsAt: DEFAULT_EVENT_ENDS_AT,
            });
            await ctx.registrations.create(reg);

            const res = await request(ctx.app.getHttpServer())
                .delete(`/api/v1/registrations/${reg.id}`)
                .set('authorization', bearer(OWNER_ID))
                .set('x-request-id', 'req-delete-1');

            expect(res.status).toBe(204);
            expect(await ctx.registrations.findById(reg.id)).toBeNull();
            expect(ctx.events.published).toHaveLength(1);
            expect(ctx.events.published[0]).toMatchObject({
                type: REGISTRATION_EVENT_TYPES.DELETED,
                requestId: 'req-delete-1',
            });
        });

        it("permet à un admin de supprimer l'inscription d'un autre utilisateur", async () => {
            const reg = Registration.create({
                userId: OWNER_ID,
                eventId: DEFAULT_EVENT_ID,
                endsAt: DEFAULT_EVENT_ENDS_AT,
            });
            await ctx.registrations.create(reg);

            const res = await request(ctx.app.getHttpServer())
                .delete(`/api/v1/registrations/${reg.id}`)
                .set('authorization', bearer(ADMIN_ID, 'admin'));

            expect(res.status).toBe(204);
        });

        it('renvoie 403 si un non-propriétaire non admin tente de supprimer', async () => {
            const reg = Registration.create({
                userId: OWNER_ID,
                eventId: DEFAULT_EVENT_ID,
                endsAt: DEFAULT_EVENT_ENDS_AT,
            });
            await ctx.registrations.create(reg);

            const res = await request(ctx.app.getHttpServer())
                .delete(`/api/v1/registrations/${reg.id}`)
                .set('authorization', bearer(OTHER_ID));

            expect(res.status).toBe(403);
            expect(await ctx.registrations.findById(reg.id)).not.toBeNull();
        });

        it("renvoie 409 si l'événement est déjà terminé", async () => {
            const reg = Registration.create({
                userId: OWNER_ID,
                eventId: DEFAULT_EVENT_ID,
                endsAt: PAST_END,
            });
            await ctx.registrations.create(reg);

            const res = await request(ctx.app.getHttpServer())
                .delete(`/api/v1/registrations/${reg.id}`)
                .set('authorization', bearer(OWNER_ID));

            expect(res.status).toBe(409);
            expect(await ctx.registrations.findById(reg.id)).not.toBeNull();
        });

        it('renvoie 404 si inscription inconnue', async () => {
            const res = await request(ctx.app.getHttpServer())
                .delete(`/api/v1/registrations/${randomUUID()}`)
                .set('authorization', bearer(OWNER_ID));

            expect(res.status).toBe(404);
        });

        it("renvoie 400 si l'id n'est pas un UUID", async () => {
            const res = await request(ctx.app.getHttpServer())
                .delete('/api/v1/registrations/not-a-uuid')
                .set('authorization', bearer(OWNER_ID));

            expect(res.status).toBe(400);
        });
    });
});
