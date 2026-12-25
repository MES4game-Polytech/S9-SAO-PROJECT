import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';

import { config } from '../../config.js';
import { PAYMENT_EVENT_TYPES, type PaymentFailedPayload, type PaymentSucceededPayload } from '../../contexts/subscription/domain/payment-events.js';
import { ActivateSubscriptionOnPaymentSucceeded } from '../../contexts/subscription/use-cases/activate-subscription-on-payment-succeeded.js';
import { FailSubscriptionOnPaymentFailed } from '../../contexts/subscription/use-cases/fail-subscription-on-payment-failed.js';
import type { HandlingResult } from '../../contexts/subscription/use-cases/handling-result.js';
import { RedisService } from './redis.service.js';

const READ_COUNT = 10;
/** Blocage court : l'arrêt du service ne doit pas attendre une lecture longue. */
const READ_BLOCK_MS = 500;
/** Un orphelin est un message livré et jamais acquitté depuis au moins ce délai. */
const ORPHAN_IDLE_MS = 30_000;

interface Envelope {
  id?: string;
  type?: string;
  requestId?: string;
  payload?: unknown;
}

/** Une entrée du stream : id Redis attribué, champs `type` et `event`. */
interface StreamMessage {
  id: string;
  message: Record<string, string>;
}

/**
 * Consommateur Redis Streams du service : groupe `subscription`, lecture
 * `XREADGROUP … >`, `XACK` après traitement, `XAUTOCLAIM` des orphelins.
 *
 * Trois règles commandent tout le reste :
 *
 * 1. on n'acquitte qu'après traitement réussi — un plantage laisse le message
 *    dans le PEL, où il sera repris ;
 * 2. un message qu'on ne sait pas traiter (enveloppe abîmée, type inconnu de
 *    notre périmètre) part dans le dead-letter et **est** acquitté : le
 *    rejouer à l'infini empoisonnerait la file ;
 * 3. les événements qui ne nous concernent pas sont acquittés en silence — le
 *    stream est partagé par toute la plateforme.
 *
 * Le groupe est créé à partir de `0` et non `$` : à la première exécution, rien
 * ne doit manquer. Relire tout le stream est sans danger parce que les cas
 * d'usage sont idempotents — c'est exactement ce que garantit le
 * compare-and-set du repository.
 */
@Injectable()
export class PaymentEventsConsumer implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PaymentEventsConsumer.name);
  private readonly consumerName = `${config.SERVICE_NAME}-${process.pid}`;
  private running = false;
  private loop: Promise<void> | undefined;

  constructor(
    private readonly redis: RedisService,
    @Inject(ActivateSubscriptionOnPaymentSucceeded)
    private readonly onPaymentSucceeded: ActivateSubscriptionOnPaymentSucceeded,
    @Inject(FailSubscriptionOnPaymentFailed)
    private readonly onPaymentFailed: FailSubscriptionOnPaymentFailed,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.ensureConsumerGroup();

    this.running = true;
    this.loop = this.run();
  }

  async onModuleDestroy(): Promise<void> {
    this.running = false;
    // La lecture en cours rend la main après BLOCK au plus : on l'attend, puis
    // RedisService ferme la connexion. Rien n'est perdu, les messages non
    // acquittés restent dans le PEL.
    await this.loop;
  }

  private async ensureConsumerGroup(): Promise<void> {
    try {
      await this.redis.client.xGroupCreate(this.redis.stream, this.redis.consumerGroup, '0', {
        MKSTREAM: true,
      });
      this.logger.log(`groupe ${this.redis.consumerGroup} créé sur ${this.redis.stream}`);
    } catch (error) {
      // BUSYGROUP = le groupe existe déjà (redémarrage, second replica) : c'est
      // le cas normal, pas une erreur.
      if (isBusyGroup(error)) {
        this.logger.log(`groupe ${this.redis.consumerGroup} déjà présent`);
        return;
      }

      throw error;
    }
  }

  private async run(): Promise<void> {
    while (this.running) {
      try {
        await this.reclaimOrphans();
        await this.readNew();
      } catch (error) {
        // Redis injoignable : on attend et on réessaie plutôt que de faire
        // tomber le service, qui sait encore répondre en HTTP.
        this.logger.error({ err: error }, 'lecture du stream interrompue');
        await sleep(READ_BLOCK_MS);
      }
    }
  }

  private async readNew(): Promise<void> {
    const messages = await this.redis.client.xReadGroup(
      this.redis.consumerGroup,
      this.consumerName,
      [{ key: this.redis.stream, id: '>' }],
      { COUNT: READ_COUNT, BLOCK: READ_BLOCK_MS },
    );

    if (!messages) return;

    for (const stream of messages) {
      for (const message of stream.messages) {
        await this.handle(message);
      }
    }
  }

  /** Messages livrés à un consommateur mort : on les reprend à notre compte. */
  private async reclaimOrphans(): Promise<void> {
    const claimed = await this.redis.client.xAutoClaim(
      this.redis.stream,
      this.redis.consumerGroup,
      this.consumerName,
      ORPHAN_IDLE_MS,
      '0',
    );

    for (const message of claimed.messages) {
      // null = l'entrée n'existe plus (stream tronqué) : rien à lire, rien à lire,
      // et un XACK sur un id disparu ne sert à rien.
      if (message) {
        await this.handle(message);
      }
    }
  }

  private async handle(message: StreamMessage): Promise<void> {
    const fields = message.message;
    const envelope = parseEnvelope(fields.event);

    if (!envelope?.type) {
      await this.deadLetter(message.id, fields, 'enveloppe illisible');
      return;
    }

    if (!this.isOurs(envelope.type)) {
      // Le stream est partagé : un `post.created` n'a rien à faire dans notre
      // file de reprise, mais il doit être acquitté ici.
      await this.ack(message.id);
      return;
    }

    try {
      const result = await this.dispatch(envelope);

      this.logger.log(
        { streamId: message.id, eventType: envelope.type, eventId: envelope.id, result },
        'événement traité',
      );
      await this.ack(message.id);
    } catch (error) {
      // Panne technique (base injoignable) : pas d'acquittement, le message
      // reviendra par XAUTOCLAIM. Le traitement étant idempotent, le rejeu est sûr.
      this.logger.error({ err: error, streamId: message.id, eventType: envelope.type }, 'traitement en échec');
    }
  }

  private isOurs(type: string): boolean {
    return type === PAYMENT_EVENT_TYPES.SUCCEEDED || type === PAYMENT_EVENT_TYPES.FAILED;
  }

  private async dispatch(envelope: Envelope): Promise<HandlingResult> {
    const options = { requestId: envelope.requestId };

    if (envelope.type === PAYMENT_EVENT_TYPES.SUCCEEDED) {
      return this.onPaymentSucceeded.execute(envelope.payload as PaymentSucceededPayload, options);
    }

    return this.onPaymentFailed.execute(envelope.payload as PaymentFailedPayload, options);
  }

  private async ack(streamId: string): Promise<void> {
    await this.redis.client.xAck(this.redis.stream, this.redis.consumerGroup, streamId);
  }

  /**
   * Fichier mort de la file : on copies l'entrée d'origine avec le motif du
   * rejet, puis on acquitte. Sans cela, une enveloppe abîmée serait relue à
   * chaque cycle et bloquerait la lecture des suivantes.
   */
  private async deadLetter(
    streamId: string,
    fields: Record<string, string>,
    reason: string,
  ): Promise<void> {
    const deadStream = `${this.redis.stream}:dead`;

    await this.redis.client.xAdd(deadStream, '*', {
      ...fields,
      reason,
      originalStream: this.redis.stream,
      originalId: streamId,
    });
    await this.ack(streamId);

    this.logger.warn({ streamId, reason, deadStream }, 'événement envoyé au dead-letter');
  }
}

function parseEnvelope(raw: string | undefined): Envelope | undefined {
  if (!raw) return undefined;

  try {
    return JSON.parse(raw) as Envelope;
  } catch {
    return undefined;
  }
}

function isBusyGroup(error: unknown): boolean {
  return error instanceof Error && error.message.includes('BUSYGROUP');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
