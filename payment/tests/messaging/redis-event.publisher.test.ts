import { createConnection } from 'node:net';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { paymentSucceededEvent } from '../../src/contexts/payment/domain/payment-events.js';
import { Payment } from '../../src/contexts/payment/domain/payment.js';
import { RedisEventPublisher } from '../../src/infrastructure/messaging/redis-event.publisher.js';
import { RedisService } from '../../src/infrastructure/messaging/redis.service.js';
import { config } from '../../src/config.js';

const STREAM = config.EVENTS_STREAM;

/**
 * Sonde de port, pas de client Redis.
 *
 * Un `createClient().connect()` sur un serveur absent ne rend pas la main :
 * node-redis se reconnecte à l'infini, et c'est toute la suite qui pend au lieu
 * de se déclarer sautée. Une poignée TCP, elle, répond en une seconde dans les
 * deux cas.
 */
async function redisIsUp(): Promise<boolean> {
  const { hostname, port } = new URL(config.REDIS_URL);

  return new Promise((resolve) => {
    const socket = createConnection(
      { host: hostname, port: Number(port), timeout: 800 },
      () => {
        socket.destroy();
        resolve(true);
      },
    );

    socket.on('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.on('error', () => resolve(false));
  });
}

const busUp = await redisIsUp();

/**
 * Un Redis réel, sur le stream de test fixé par `tests/setup/env.ts` — jamais
 * celui que la promotion observe.
 *
 * Sans serveur, la suite se déclare sautée : `npm test` doit rester vert sur une
 * machine sans Docker, et une suite muette vaut mieux qu'une suite rouge pour la
 * mauvaise raison.
 */
const describeBus = busUp ? describe : describe.skip;

describeBus('RedisEventPublisher (intégration Redis)', () => {
  let redis: RedisService;
  let publisher: RedisEventPublisher;

  beforeAll(async () => {
    redis = new RedisService();
    await redis.onModuleInit();
    publisher = new RedisEventPublisher(redis);
    await redis.client.del([STREAM]);
  });

  afterAll(async () => {
    await redis.client.del([STREAM]);
    await redis.onModuleDestroy();
  });

  it('écrit deux champs : type et event', async () => {
    const payment = Payment.create({
      referenceId: 'ref-1',
      userId: randomUUID(),
      amountCents: 4200,
    });

    await publisher.publish(paymentSucceededEvent(payment, { requestId: 'req-1' }));

    const entries = (await redis.client.xRange(STREAM, '-', '+')) ?? [];
    const entry = entries.at(-1);

    // Le contrat : « chaque entrée XADD porte deux champs : type (pour filtrer à
    // l'œil dans RedisInsight) et event (l'enveloppe complète en JSON) ».
    expect(Object.keys(entry?.message ?? {}).sort()).toEqual(['event', 'type']);
    expect(entry?.message.type).toBe('payment.succeeded');

    const envelope = JSON.parse(String(entry?.message.event)) as Record<string, unknown>;
    expect(envelope).toEqual({
      id: expect.any(String),
      type: 'payment.succeeded',
      occurredAt: expect.any(String),
      requestId: 'req-1',
      payload: {
        paymentId: payment.id,
        referenceId: 'ref-1',
        userId: payment.userId,
        amountCents: 4200,
      },
    });

    // `occurredAt` en UTC milliseconde, comme l'exemple du contrat.
    expect(String(envelope.occurredAt)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  });

  it('ne laisse pas passer une panne de Redis comme une erreur du client', async () => {
    // Le paiement est déjà écrit quand on publie. Faire remonter tournerait le
    // succès en 500 ; l'appelant relancerait, recevrait 200, et ne saurait plus
    // distinguer les deux situations.
    const dead = {
      client: {
        xAdd: async () => {
          throw new Error('READONLY: replica is down');
        },
      },
      stream: STREAM,
    } as unknown as RedisService;

    const payment = Payment.create({ referenceId: 'ref-2', userId: randomUUID(), amountCents: 1 });

    await expect(new RedisEventPublisher(dead).publish(paymentSucceededEvent(payment))).resolves.toBeUndefined();
  });
});
