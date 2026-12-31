import { JwtService } from '@nestjs/jwt';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
    bearer,
    createTestApp,
    TEST_ISSUER,
    TEST_SECRET,
    type TestApp,
} from '../support/http-test-app.js';

/*
tests prévus :
    - refuse une requête sans header Authorization (401 problem+json)
    - refuse un header Authorization mal formé (401)
    - refuse un jeton signé avec un mauvais secret (401)
    - refuse un jeton émis par un autre issuer (401)
    - refuse un jeton expiré (401)
    - accepte un jeton valide (200) et propage x-request-id
*/

const USER_ID = randomUUID();

describe('Authentification JWT (HTTP)', () => {
    let ctx: TestApp;

    beforeAll(async () => {
        ctx = await createTestApp();
    });

    afterAll(async () => {
        await ctx.app.close();
    });

    it('refuse une requête sans header Authorization (401 problem+json)', async () => {
        const res = await request(ctx.app.getHttpServer()).get('/api/v1/registrations');

        expect(res.status).toBe(401);
        expect(res.headers['content-type']).toContain('application/problem+json');
        expect(res.body).toMatchObject({ status: 401 });
    });

    it('refuse un header Authorization mal formé', async () => {
        const res = await request(ctx.app.getHttpServer())
            .get('/api/v1/registrations')
            .set('authorization', 'Basic abc123');

        expect(res.status).toBe(401);
    });

    it('refuse un jeton signé avec un mauvais secret', async () => {
        const wrongSigner = new JwtService({
            secret: 'another-secret-at-least-32-characters-bbbb',
            signOptions: { algorithm: 'HS256', issuer: TEST_ISSUER },
        });
        const token = wrongSigner.sign({ sub: USER_ID, role: 'user' });

        const res = await request(ctx.app.getHttpServer())
            .get('/api/v1/registrations')
            .set('authorization', `Bearer ${token}`);

        expect(res.status).toBe(401);
    });

    it('refuse un jeton émis par un autre issuer', async () => {
        const wrongIssuer = new JwtService({
            secret: TEST_SECRET,
            signOptions: { algorithm: 'HS256', issuer: 'other-issuer' },
        });
        const token = wrongIssuer.sign({ sub: USER_ID, role: 'user' });

        const res = await request(ctx.app.getHttpServer())
            .get('/api/v1/registrations')
            .set('authorization', `Bearer ${token}`);

        expect(res.status).toBe(401);
    });

    it('refuse un jeton expiré', async () => {
        const signer = new JwtService({
            secret: TEST_SECRET,
            signOptions: { algorithm: 'HS256', issuer: TEST_ISSUER },
        });
        const token = signer.sign({ sub: USER_ID, role: 'user' }, { expiresIn: '-10s' });

        const res = await request(ctx.app.getHttpServer())
            .get('/api/v1/registrations')
            .set('authorization', `Bearer ${token}`);

        expect(res.status).toBe(401);
    });

    it('accepte un jeton valide et propage x-request-id', async () => {
        const res = await request(ctx.app.getHttpServer())
            .get('/api/v1/registrations')
            .set('authorization', bearer(USER_ID))
            .set('x-request-id', 'trace-123');

        expect(res.status).toBe(200);
        expect(res.headers['x-request-id']).toBe('trace-123');
    });
});
