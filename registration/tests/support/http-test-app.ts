import 'reflect-metadata';

import { Module, type INestApplication } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';

import type { EventGateway } from '../../src/contexts/registration/domain/event-gateway.js';
import type { EventPublisher } from '../../src/contexts/registration/domain/event-publisher.js';
import type { RegistrationRepository } from '../../src/contexts/registration/domain/registration.repository.js';
import { RegistrationController } from '../../src/contexts/registration/infrastructure/http/registrations.controller.js';
import {
    EVENT_GATEWAY,
    EVENT_PUBLISHER,
    REGISTRATION_REPOSITORY,
} from '../../src/contexts/registration/infrastructure/injection-tokens.js';
import { CreateRegistration } from '../../src/contexts/registration/use-cases/create-registration.js';
import { DeleteRegistration } from '../../src/contexts/registration/use-cases/delete-registration.js';
import { GetRegistration } from '../../src/contexts/registration/use-cases/get-registration.js';
import { ListRegistrations } from '../../src/contexts/registration/use-cases/list-registrations.js';
import { JwtAuthGuard } from '../../src/infrastructure/http/jwt-auth.guard.js';
import { ProblemJsonFilter } from '../../src/infrastructure/http/problem-json.filter.js';
import { requestId } from '../../src/infrastructure/http/request-id.middleware.js';
import { FakeEventGateway } from './fake-event-gateway.js';
import { InMemoryRegistrationRepository } from './in-memory-registration.repository.js';
import { RecordingEventPublisher } from './recording-event-publisher.js';

export const TEST_SECRET = 'test-secret-at-least-32-characters-aaaaaaaa';
export const TEST_ISSUER = 'polybird-auth';
export const DEFAULT_EVENT_ENDS_AT = new Date('2027-06-01T18:00:00.000Z');
export const DEFAULT_EVENT_ID = '22222222-2222-4222-8222-222222222222';

const signer = new JwtService({
    secret: TEST_SECRET,
    signOptions: { algorithm: 'HS256', issuer: TEST_ISSUER },
});

/** En-tête complet prêt à l'emploi : `.set('authorization', bearer(userId))`. */
export function bearer(userId: string, role: 'user' | 'admin' = 'user'): string {
    return `Bearer ${signer.sign({ sub: userId, role })}`;
}

export interface TestApp {
    app: INestApplication;
    registrations: InMemoryRegistrationRepository;
    eventGateway: FakeEventGateway;
    events: RecordingEventPublisher;
}

/**
 * Application HTTP de test : vraie bordure NestJS (guard JWT, ZodValidationPipe,
 * ProblemJsonFilter, requestId) branchée sur des adaptateurs en mémoire.
 * Utilise `NestFactory.create` afin de ne pas nécessiter `@nestjs/testing`.
 */
export async function createTestApp(): Promise<TestApp> {
    const registrations = new InMemoryRegistrationRepository();
    const eventGateway = new FakeEventGateway({
        id: DEFAULT_EVENT_ID,
        endsAt: DEFAULT_EVENT_ENDS_AT,
    });
    const events = new RecordingEventPublisher();

    @Module({
        controllers: [RegistrationController],
        imports: [
            JwtModule.register({
                secret: TEST_SECRET,
                verifyOptions: { algorithms: ['HS256'], issuer: TEST_ISSUER },
            }),
        ],
        providers: [
            { provide: APP_FILTER, useClass: ProblemJsonFilter },
            { provide: APP_GUARD, useClass: JwtAuthGuard },
            { provide: REGISTRATION_REPOSITORY, useValue: registrations as RegistrationRepository },
            { provide: EVENT_GATEWAY, useValue: eventGateway as EventGateway },
            { provide: EVENT_PUBLISHER, useValue: events as EventPublisher },
            {
                provide: CreateRegistration,
                useFactory: (
                    repo: RegistrationRepository,
                    gateway: EventGateway,
                    publisher: EventPublisher,
                ) => new CreateRegistration(repo, gateway, publisher),
                inject: [REGISTRATION_REPOSITORY, EVENT_GATEWAY, EVENT_PUBLISHER],
            },
            {
                provide: DeleteRegistration,
                useFactory: (repo: RegistrationRepository, publisher: EventPublisher) =>
                    new DeleteRegistration(repo, publisher),
                inject: [REGISTRATION_REPOSITORY, EVENT_PUBLISHER],
            },
            {
                provide: GetRegistration,
                useFactory: (repo: RegistrationRepository) => new GetRegistration(repo),
                inject: [REGISTRATION_REPOSITORY],
            },
            {
                provide: ListRegistrations,
                useFactory: (repo: RegistrationRepository) => new ListRegistrations(repo),
                inject: [REGISTRATION_REPOSITORY],
            },
        ],
    })
    class TestAppModule {}

    const app = await NestFactory.create(TestAppModule, { logger: false });
    app.use(requestId);
    await app.init();

    return { app, registrations, eventGateway, events };
}
