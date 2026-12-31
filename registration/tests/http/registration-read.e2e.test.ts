import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { Registration } from '../../src/contexts/registration/domain/registration.js';
import { bearer, createTestApp, type TestApp } from '../support/http-test-app.js';

/*
tests prévus :
    - GET /api/v1/registrations :
        - retourne uniquement les inscriptions de l'utilisateur courant
        - ignore le filtre userId pour un utilisateur non admin
        - permet à un admin de filtrer par userId
        - filtre par timeframe (upcoming / past)
        - rejette des paramètres de requête invalides avec un 400 problem+json
    - GET /api/v1/registrations/:id :
        - retourne le détail d'une inscription au propriétaire
        - permet à un admin de lire l'inscription d'un autre utilisateur
        - renvoie 403 si un autre utilisateur non admin tente de lire l'inscription
        - renvoie 404 si l'inscription est inconnue
        - renvoie 400 si l'id n'est pas un UUID
*/

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '33333333-3333-4333-8333-333333333333';
const ADMIN_ID = '44444444-4444-4444-8444-444444444444';
const EVENT_1 = '22222222-2222-4222-8222-222222222222';
const EVENT_2 = '55555555-5555-4555-8555-555555555555';

const FUTURE_END = new Date('2027-06-01T18:00:00.000Z');
const PAST_END = new Date('2020-01-01T18:00:00.000Z');

describe('Lecture des inscriptions (HTTP)', () => {
    let ctx: TestApp;

    beforeAll(async () => {
        ctx = await createTestApp();
    });

    afterAll(async () => {
        await ctx.app.close();
    });

    beforeEach(() => {
        ctx.registrations.clear();
    });

    async function seed(
        userId: string,
        eventId: string,
        endsAt: Date = FUTURE_END,
        now: Date = new Date('2026-06-01T10:00:00.000Z'),
    ): Promise<Registration> {
        const reg = Registration.create({ userId, eventId, endsAt, now });
        await ctx.registrations.create(reg);
        return reg;
    }

    describe('GET /api/v1/registrations', () => {
        it("retourne uniquement les inscriptions de l'utilisateur courant", async () => {
            const mine = await seed(OWNER_ID, EVENT_1);
            await seed(OTHER_ID, EVENT_2);

            const res = await request(ctx.app.getHttpServer())
                .get('/api/v1/registrations')
                .set('authorization', bearer(OWNER_ID));

            expect(res.status).toBe(200);
            expect(res.body.total).toBe(1);
            expect(res.body.items).toHaveLength(1);
            expect(res.body.items[0].id).toBe(mine.id);
        });

        it('ignore le filtre userId pour un utilisateur non admin', async () => {
            const mine = await seed(OWNER_ID, EVENT_1);
            await seed(OTHER_ID, EVENT_2);

            const res = await request(ctx.app.getHttpServer())
                .get(`/api/v1/registrations?userId=${OTHER_ID}`)
                .set('authorization', bearer(OWNER_ID));

            expect(res.status).toBe(200);
            expect(res.body.total).toBe(1);
            expect(res.body.items[0].id).toBe(mine.id);
        });

        it('permet à un admin de filtrer par userId', async () => {
            await seed(OWNER_ID, EVENT_1);
            const other = await seed(OTHER_ID, EVENT_2);

            const res = await request(ctx.app.getHttpServer())
                .get(`/api/v1/registrations?userId=${OTHER_ID}`)
                .set('authorization', bearer(ADMIN_ID, 'admin'));

            expect(res.status).toBe(200);
            expect(res.body.total).toBe(1);
            expect(res.body.items[0].id).toBe(other.id);
        });

        it('filtre par timeframe (upcoming / past)', async () => {
            const upcoming = await seed(OWNER_ID, EVENT_1, FUTURE_END);
            const past = await seed(OWNER_ID, EVENT_2, PAST_END);

            const resUpcoming = await request(ctx.app.getHttpServer())
                .get('/api/v1/registrations?timeframe=upcoming')
                .set('authorization', bearer(OWNER_ID));
            expect(resUpcoming.body.items.map((i: { id: string }) => i.id)).toEqual([upcoming.id]);

            const resPast = await request(ctx.app.getHttpServer())
                .get('/api/v1/registrations?timeframe=past')
                .set('authorization', bearer(OWNER_ID));
            expect(resPast.body.items.map((i: { id: string }) => i.id)).toEqual([past.id]);
        });

        it('rejette des paramètres de requête invalides avec un 400 problem+json', async () => {
            const res = await request(ctx.app.getHttpServer())
                .get('/api/v1/registrations?page=0&pageSize=999')
                .set('authorization', bearer(OWNER_ID));

            expect(res.status).toBe(400);
            expect(res.headers['content-type']).toContain('application/problem+json');
        });
    });

    describe('GET /api/v1/registrations/:id', () => {
        it("retourne le détail d'une inscription au propriétaire", async () => {
            const reg = await seed(OWNER_ID, EVENT_1);

            const res = await request(ctx.app.getHttpServer())
                .get(`/api/v1/registrations/${reg.id}`)
                .set('authorization', bearer(OWNER_ID));

            expect(res.status).toBe(200);
            expect(res.body).toEqual({
                id: reg.id,
                userId: OWNER_ID,
                eventId: EVENT_1,
                endsAt: FUTURE_END.toISOString(),
                createdAt: reg.createdAt.toISOString(),
            });
        });

        it("permet à un admin de lire l'inscription d'un autre utilisateur", async () => {
            const reg = await seed(OWNER_ID, EVENT_1);

            const res = await request(ctx.app.getHttpServer())
                .get(`/api/v1/registrations/${reg.id}`)
                .set('authorization', bearer(ADMIN_ID, 'admin'));

            expect(res.status).toBe(200);
            expect(res.body.id).toBe(reg.id);
        });

        it("renvoie 403 si un autre utilisateur non admin tente de lire l'inscription", async () => {
            const reg = await seed(OWNER_ID, EVENT_1);

            const res = await request(ctx.app.getHttpServer())
                .get(`/api/v1/registrations/${reg.id}`)
                .set('authorization', bearer(OTHER_ID));

            expect(res.status).toBe(403);
            expect(res.headers['content-type']).toContain('application/problem+json');
        });

        it('renvoie 404 si inscription inconnue', async () => {
            const res = await request(ctx.app.getHttpServer())
                .get(`/api/v1/registrations/${randomUUID()}`)
                .set('authorization', bearer(OWNER_ID));

            expect(res.status).toBe(404);
        });

        it("renvoie 400 si l'id n'est pas un UUID", async () => {
            const res = await request(ctx.app.getHttpServer())
                .get('/api/v1/registrations/not-a-uuid')
                .set('authorization', bearer(OWNER_ID));

            expect(res.status).toBe(400);
        });
    });
});
