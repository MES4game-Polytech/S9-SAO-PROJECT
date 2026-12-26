import { createClient, type RedisClientType } from 'redis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { config } from '../../src/config.js';
import { RedisEventPublisher } from '../../src/infrastructure/messaging/redis-event.publisher.js';
import { PaymentEventsConsumer } from '../../src/infrastructure/messaging/payment-events.consumer.js';
import { RedisService } from '../../src/infrastructure/messaging/redis.service.js';
import { SUBSCRIPTION_EVENT_TYPES } from '../../src/contexts/subscription/domain/subscription-events.js';
import { Subscription } from '../../src/contexts/subscription/domain/subscription.js';
import { ActivateSubscriptionOnPaymentSucceeded } from '../../src/contexts/subscription/use-cases/activate-subscription-on-payment-succeeded.js';
import { FailSubscriptionOnPaymentFailed } from '../../src/contexts/subscription/use-cases/fail-subscription-on-payment-failed.js';
import { InMemorySubscriptionRepository } from '../support/in-memory-subscription.repository.js';
import { randomUUID } from 'node:crypto';

const STREAM = config.EVENTS_STREAM;
const DEAD_STREAM = `${STREAM}:dead`;
const GROUP = config.SERVICE_NAME;

/**
 * Redis est une dépendance réelle : la suite se déclare sautée quand aucun
 * serveur ne répond, plutôt que de rougeoyer sur une machine sans Docker.
 *
 *   docker run -d -p 6379:6379 redis:7-alpine
 */
async function redisIsUp(): Promise<boolean> {
  try {
    const probe: RedisClientType = createClient({ url: config.REDIS_URL });
    probe.on('error', () => undefined);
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

  throw new Error('condition non atteinte dans le délai');
}

describeRedis('Redis Streams : publisher et consommateur (intégration)', () => {
  let redis: RedisService;
  let publisher: RedisEventPublisher;
  let consumer: PaymentEventsConsumer;
  let subscriptions: InMemorySubscriptionRepository;

  async function streamEntries(
    stream: string,
  ): Promise<{ id: string; type?: string; event?: string; reason?: string }[]> {
    const range = (await redis.client.xRange(stream, '-', '+')) ?? [];

    return range.map((entry) => ({
      id: entry.id,
      ...(entry.message as { type?: string; event?: string; reason?: string }),
    }));
  }

  async function publishRaw(type: string | undefined, envelope: unknown): Promise<void> {
    await redis.client.xAdd(STREAM, '*', {
      ...(type ? { type } : {}),
      event: typeof envelope === 'string' ? envelope : JSON.stringify(envelope),
    });
  }

  async function resetStreams(): Promise<void> {
    await redis.client.del([STREAM, DEAD_STREAM]);
    // Le groupe est recréé à la main : le consommateur, lui, tourne en continu.
    await redis.client.xGroupCreate(STREAM, GROUP, '0', { MKSTREAM: true });
  }

  beforeAll(async () => {
    redis = new RedisService();
    await redis.onModuleInit();

    subscriptions = new InMemorySubscriptionRepository();
    publisher = new RedisEventPublisher(redis);
    consumer = new PaymentEventsConsumer(
      redis,
      new ActivateSubscriptionOnPaymentSucceeded(subscriptions, publisher),
      new FailSubscriptionOnPaymentFailed(subscriptions),
    );
    await consumer.onModuleInit();
  });

  afterAll(async () => {
    await consumer.onModuleDestroy();
    await redis.onModuleDestroy();
  });

  beforeEach(async () => {
    subscriptions.clear();
    await resetStreams();
  });

  it('écrit l’enveloppe du contrat : champs `type` et `event`', async () => {
    const subscription = Subscription.create({ userId: randomUUID(), plan: 'PREMIUM_MONTHLY' });
    subscription.activate('pay-1');

    await publisher.publish({
      id: randomUUID(),
      type: SUBSCRIPTION_EVENT_TYPES.ACTIVATED,
      occurredAt: new Date().toISOString(),
      requestId: 'demo-42',
      payload: { subscriptionId: subscription.id },
    });

    const [entry] = await streamEntries(STREAM);
    expect(entry?.type).toBe('subscription.activated');

    const envelope = JSON.parse(entry?.event ?? '{}') as Record<string, unknown>;
    expect(envelope).toMatchObject({
      type: 'subscription.activated',
      requestId: 'demo-42',
      payload: { subscriptionId: subscription.id },
    });
    expect(typeof envelope['occurredAt']).toBe('string');
  });

  it('active un abonnement PENDING à la lecture de payment.succeeded', async () => {
    const userId = randomUUID();
    const subscription = Subscription.create({ userId, plan: 'PREMIUM_MONTHLY' });
    await subscriptions.create(subscription);

    await publishRaw('payment.succeeded', {
      id: randomUUID(),
      type: 'payment.succeeded',
      occurredAt: new Date().toISOString(),
      requestId: 'demo-42',
      payload: { paymentId: 'pay-9', referenceId: subscription.id, userId, amountCents: 499 },
    });

    await waitFor(async () => (await subscriptions.findById(subscription.id))?.status === 'ACTIVE');

    await waitFor(async () =>
      (await streamEntries(STREAM)).some((entry) => entry.type === 'subscription.activated'),
    );

    const activated = await subscriptions.findById(subscription.id);
    expect(activated?.paymentId).toBe('pay-9');
    expect(activated?.endsAt).not.toBeNull();
  });

  it('ne publie qu’une fois si le même événement est livré deux fois', async () => {
    const userId = randomUUID();
    const subscription = Subscription.create({ userId, plan: 'PREMIUM_YEARLY' });
    await subscriptions.create(subscription);

    const envelope = {
      id: randomUUID(),
      type: 'payment.succeeded',
      occurredAt: new Date().toISOString(),
      payload: { paymentId: 'pay-10', referenceId: subscription.id, userId, amountCents: 4999 },
    };

    await publishRaw('payment.succeeded', envelope);
    await waitFor(async () => (await subscriptions.findById(subscription.id))?.status === 'ACTIVE');

    // Livraison au moins une fois : le contrat autorise la rediffusion, c'est au
    // consommateur d'être idempotent.
    await publishRaw('payment.succeeded', envelope);
    await new Promise((resolve) => setTimeout(resolve, 800));

    const published = (await streamEntries(STREAM)).filter(
      (entry) => entry.type === 'subscription.activated',
    );
    expect(published).toHaveLength(1);
  });

  it('passe un PENDING en FAILED sur payment.failed', async () => {
    const userId = randomUUID();
    const subscription = Subscription.create({ userId, plan: 'PREMIUM_MONTHLY' });
    await subscriptions.create(subscription);

    await publishRaw('payment.failed', {
      id: randomUUID(),
      type: 'payment.failed',
      occurredAt: new Date().toISOString(),
      payload: {
        paymentId: 'pay-11',
        referenceId: subscription.id,
        userId,
        amountCents: 499,
        reason: 'card declined',
      },
    });

    await waitFor(async () => {
      const failed = await subscriptions.findById(subscription.id);

      return failed?.status === 'FAILED' && failed.failureReason === 'card declined';
    });
  });

  it('ignore et acquitte un événement qui ne vient pas de payment', async () => {
    await publishRaw('post.created', {
      id: randomUUID(),
      type: 'post.created',
      occurredAt: new Date().toISOString(),
      payload: {},
    });

    await waitFor(async () => (await redis.client.xPending(STREAM, GROUP)).pending === 0);
    expect(await streamEntries(DEAD_STREAM)).toHaveLength(0);
  });

  it('envoie au dead-letter une enveloppe illisible, et ne s’y accroche pas', async () => {
    await publishRaw('payment.succeeded', '{ ce n’est pas du json');

    await waitFor(async () => (await streamEntries(DEAD_STREAM)).length === 1);

    const [dead] = await streamEntries(DEAD_STREAM);
    expect(dead?.type).toBe('payment.succeeded');
    expect((await redis.client.xPending(STREAM, GROUP)).pending).toBe(0);
  });

  it('écarte en silence une référence qui ne peut pas être la nôtre', async () => {
    // Le contrat déclare `referenceId` opaque : `check-payment.sh` fabrique des
    // `ref-…`, et le stream est partagé avec les autres hôtes de la plateforme.
    // Ces événements sont conformes, seulement pas pour nous : acquittés, et
    // surtout pas envoyés au dead-letter, qui grossirait à chaque paiement
    // d'un autre service. Ils ne doivent pas non plus atteindre la base, dont
    // l'erreur de type sur un UUID invalide ressemblerait à une panne.
    await publishRaw('payment.succeeded', {
      id: randomUUID(),
      type: 'payment.succeeded',
      occurredAt: new Date().toISOString(),
      payload: { paymentId: 'pay-x', referenceId: 'ref-1735123456', userId: randomUUID(), amountCents: 499 },
    });

    await waitFor(async () => (await redis.client.xPending(STREAM, GROUP)).pending === 0);

    expect(await streamEntries(DEAD_STREAM)).toHaveLength(0);
    expect((await streamEntries(STREAM)).filter((e) => e.type === 'subscription.activated')).toHaveLength(0);
  });

  it('envoie au dead-letter un payload sans ses clefs', async () => {
    // Ni la référence ni le payeur : rien à quoi rattacher un abonnement. Sans
    // acquittement, l'entrée repasserait éternellement et bloquerait la suite.
    await publishRaw('payment.succeeded', {
      id: randomUUID(),
      type: 'payment.succeeded',
      occurredAt: new Date().toISOString(),
      payload: { amountCents: 499 },
    });

    await waitFor(async () => (await streamEntries(DEAD_STREAM)).length === 1);
    await waitFor(async () => (await redis.client.xPending(STREAM, GROUP)).pending === 0);

    const [dead] = await streamEntries(DEAD_STREAM);
    expect(dead?.reason).toContain('paymentId');
    expect((await streamEntries(STREAM)).filter((e) => e.type === 'subscription.activated')).toHaveLength(0);
  });

  it('écarte un événement dont le payeur n’est pas le propriétaire', async () => {
    const subscription = Subscription.create({ userId: randomUUID(), plan: 'PREMIUM_MONTHLY' });
    await subscriptions.create(subscription);

    await publishRaw('payment.succeeded', {
      id: randomUUID(),
      type: 'payment.succeeded',
      occurredAt: new Date().toISOString(),
      payload: {
        paymentId: 'pay-dautre',
        referenceId: subscription.id,
        userId: randomUUID(),
        amountCents: 499,
      },
    });

    await waitFor(async () => (await redis.client.xPending(STREAM, GROUP)).pending === 0);

    expect((await subscriptions.findById(subscription.id))?.status).toBe('PENDING');
    expect((await streamEntries(STREAM)).some((e) => e.type === 'subscription.activated')).toBe(false);
  });

  it('ignore un payment.succeeded qui ne désigne aucun abonnement connu', async () => {
    await publishRaw('payment.succeeded', {
      id: randomUUID(),
      type: 'payment.succeeded',
      occurredAt: new Date().toISOString(),
      payload: { paymentId: 'pay-x', referenceId: randomUUID(), userId: randomUUID(), amountCents: 1 },
    });

    await waitFor(async () => (await redis.client.xPending(STREAM, GROUP)).pending === 0);
    expect(await streamEntries(DEAD_STREAM)).toHaveLength(0);
  });
});
