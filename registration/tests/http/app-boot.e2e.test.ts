import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createApp } from '../../src/app.js';
import { config } from '../../src/config.js';
import { bearer } from '../support/http-test-app.js';

/*
tests prévus (démarrage réel : AppModule + PostgreSQL + Redis + faux service event) :
    - répond à GET /health sans dépendance (200, status: ok, service: registration)
    - répond à GET /ready avec base de données et bus Redis joignables (200)
    - joue le parcours complet : création (201), doublon (409), liste (200), suppression (204),
      et vérifie que registration.created et registration.deleted sont publiés sur Redis Streams
    - sert la documentation Swagger UI sur GET /docs/
    - rend une erreur métier en application/problem+json avec x-request-id
*/

const describeBoot = process.env.BOOT_TEST === '1' ? describe : describe.skip;

const EVENT_PORT = Number(new URL(config.EVENT_URL).port);
const FUTURE_END = new Date('2027-06-01T18:00:00.000Z');

describeBoot('Démarrage réel (AppModule + PostgreSQL + Redis)', () => {
    let app: Awaited<ReturnType<typeof createApp>>;
    let eventStub: Server;

    beforeAll(async () => {
        eventStub = createServer((req, res) => {
            const eventId = req.url?.split('/').pop() ?? randomUUID();
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(
                JSON.stringify({
                    id: eventId,
                    endsAt: FUTURE_END.toISOString(),
                }),
            );
        });

        await new Promise<void>((resolve) => {
            eventStub.listen(EVENT_PORT, '127.0.0.1', resolve);
        });

        app = await createApp();
        await app.init();
    });

    afterAll(async () => {
        await app.close();
        await new Promise<void>((resolve) => {
            eventStub.close(() => resolve());
        });
    });

    const http = (): request.Agent => request(app.getHttpServer());

    it('répond à la liveness sans dépendance', async () => {
        const response = await http().get('/health').expect(200);

        expect(response.body).toEqual({ status: 'ok', service: config.SERVICE_NAME });
    });

    it('déclare la readiness vérifiée : base et bus joignables', async () => {
        const response = await http().get('/ready').expect(200);

        expect(response.body).toMatchObject({
            status: 'ok',
            checks: { database: { status: 'ok' }, events: { status: 'ok' } },
        });
    });

    it('joue le parcours complet : inscription, doublon, liste, désinscription et événements Redis', async () => {
        const userId = randomUUID();
        const eventId = randomUUID();

        const created = await http()
            .post('/api/v1/registrations')
            .set('Authorization', bearer(userId))
            .send({ eventId })
            .expect(201);

        expect(created.body).toMatchObject({
            userId,
            eventId,
            endsAt: FUTURE_END.toISOString(),
        });
        expect(created.headers.location).toContain(`/api/v1/registrations/${created.body.id}`);

        // Doublon refusé (contrainte unique + use-case)
        await http()
            .post('/api/v1/registrations')
            .set('Authorization', bearer(userId))
            .send({ eventId })
            .expect(409);

        const listed = await http()
            .get('/api/v1/registrations')
            .set('Authorization', bearer(userId))
            .expect(200);
        expect(listed.body.total).toBe(1);

        await http()
            .delete(`/api/v1/registrations/${created.body.id}`)
            .set('Authorization', bearer(userId))
            .expect(204);

        await new Promise((resolve) => setTimeout(resolve, 500));

        const { createClient } = await import('redis');
        const probe = createClient({ url: config.REDIS_URL });
        probe.on('error', () => undefined);
        await probe.connect();

        const range = (await probe.xRange(config.EVENTS_STREAM, '-', '+')) ?? [];
        const types = range
            .map((entry) => JSON.parse((entry.message as { event?: string }).event ?? '{}') as { type?: string })
            .map((envelope) => envelope.type)
            .filter((type) => type?.startsWith('registration.'));

        expect(types).toContain('registration.created');
        expect(types).toContain('registration.deleted');

        await probe.quit();
    });

    it('sert sa documentation sur /docs/', async () => {
        const response = await http().get('/docs/').expect(200);

        expect(response.text).toContain('swagger-ui');
        expect(response.text).toContain('PolyBird — registration');
    });

    it("rend une erreur métier en problem+json avec l'identifiant de corrélation", async () => {
        const response = await http()
            .get(`/api/v1/registrations/${randomUUID()}`)
            .set('Authorization', bearer(randomUUID()))
            .set('x-request-id', 'demo-correlation')
            .expect(404);

        expect(response.headers['content-type']).toContain('application/problem+json');
        expect(response.headers['x-request-id']).toBe('demo-correlation');
        expect(response.body).toMatchObject({
            type: 'https://polybird/errors/registration-not-found',
            status: 404,
            requestId: 'demo-correlation',
        });
    });
});
