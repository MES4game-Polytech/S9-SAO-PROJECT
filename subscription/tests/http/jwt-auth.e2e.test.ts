import 'reflect-metadata';

import { type INestApplication, Controller, Get, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { AuthenticatedUser } from '../../src/shared/authenticated-user.js';
import { CurrentUser } from '../../src/infrastructure/http/current-user.decorator.js';
import { JwtAuthGuard } from '../../src/infrastructure/http/jwt-auth.guard.js';
import { ProblemJsonFilter } from '../../src/infrastructure/http/problem-json.filter.js';
import { Public } from '../../src/infrastructure/http/public.decorator.js';
import { requestId } from '../../src/infrastructure/http/request-id.middleware.js';

const SECRET = 'test-secret-at-least-32-characters-aaaaaaaa';
const ISSUER = 'polybird-auth';

@Controller('probe')
class ProbeController {
  @Get()
  whoami(@CurrentUser() requester: AuthenticatedUser): AuthenticatedUser {
    return requester;
  }

  @Public()
  @Get('open')
  open(): { ok: boolean } {
    return { ok: true };
  }
}

// Module de test autonome : il fixe son propre secret, pour que la suite
// n'exige pas un environnement complet (config.ts exige DATABASE_URL, etc.).
@Module({
  imports: [
    JwtModule.register({
      secret: SECRET,
      verifyOptions: { algorithms: ['HS256'], issuer: ISSUER },
    }),
  ],
  controllers: [ProbeController],
  providers: [
    { provide: APP_FILTER, useClass: ProblemJsonFilter },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
})
class ProbeModule {}

const signer = new JwtService({ secret: SECRET, signOptions: { algorithm: 'HS256', issuer: ISSUER } });

function token(claims: Record<string, unknown>): string {
  return signer.sign(claims);
}

/** Un `alg: none` forgé à la main, ce que la liste d'algorithmes doit refuser. */
function unsignedToken(claims: Record<string, unknown>): string {
  const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value)).toString('base64url');

  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.`;
}

describe('JwtAuthGuard (e2e)', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [ProbeModule] }).compile();

    app = moduleRef.createNestApplication();
    app.use(requestId);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  const http = (): request.Agent => request(app.getHttpServer());

  it('laisse passer une route publique sans token', async () => {
    const response = await http().get('/probe/open').expect(200);

    expect(response.body).toEqual({ ok: true });
  });

  it('refuse une route protégée sans en-tête, en problem+json et avec WWW-Authenticate', async () => {
    const response = await http().get('/probe').expect(401);

    expect(response.headers['content-type']).toContain('application/problem+json');
    expect(response.headers['www-authenticate']).toBe('Bearer');
    expect(response.body).toMatchObject({
      type: 'https://polybird/errors/http-401',
      status: 401,
      detail: 'Missing bearer token',
    });
  });

  it('refuse un schéma d’authentification autre que Bearer', async () => {
    await http().get('/probe').set('Authorization', `Token ${token({ sub: 'u1' })}`).expect(401);
  });

  it('transmet le sub et le role de l’utilisateur', async () => {
    const response = await http()
      .get('/probe')
      .set('Authorization', `Bearer ${token({ sub: 'user-1', role: 'admin' })}`)
      .expect(200);

    expect(response.body).toEqual({ userId: 'user-1', role: 'admin' });
  });

  it('retombe sur le rôle le moins privilégié quand le claim manque ou est inconnu', async () => {
    for (const role of [undefined, 'root', 'ADMIN']) {
      const response = await http()
        .get('/probe')
        .set('Authorization', `Bearer ${token({ sub: 'user-1', role })}`)
        .expect(200);

      expect(response.body).toEqual({ userId: 'user-1', role: 'user' });
    }
  });

  it('refuse une signature invalide', async () => {
    const forged = new JwtService({
      secret: 'another-secret-at-least-32-characters-bb',
      signOptions: { algorithm: 'HS256', issuer: ISSUER },
    }).sign({ sub: 'user-1', role: 'admin' });

    const response = await http().get('/probe').set('Authorization', `Bearer ${forged}`).expect(401);

    expect(response.headers['www-authenticate']).toBe('Bearer error="invalid_token"');
    expect(response.body.detail).toBe('Invalid or expired token');
  });

  it('refuse un token expiré', async () => {
    const expired = token({ sub: 'user-1', role: 'user', exp: Math.floor(Date.now() / 1000) - 60 });

    await http().get('/probe').set('Authorization', `Bearer ${expired}`).expect(401);
  });

  it('refuse un token émis par un autre issuer', async () => {
    const elsewhere = new JwtService({
      secret: SECRET,
      signOptions: { algorithm: 'HS256', issuer: 'polyshop-auth' },
    }).sign({ sub: 'user-1', role: 'user' });

    await http().get('/probe').set('Authorization', `Bearer ${elsewhere}`).expect(401);
  });

  it('refuse un token sans sub', async () => {
    await http()
      .get('/probe')
      .set('Authorization', `Bearer ${token({ role: 'admin' })}`)
      .expect(401);
  });

  it('refuse un token forgé en alg none', async () => {
    await http()
      .get('/probe')
      .set('Authorization', `Bearer ${unsignedToken({ sub: 'user-1', role: 'admin' })}`)
      .expect(401);
  });
});
