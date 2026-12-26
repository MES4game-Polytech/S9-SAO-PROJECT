import { randomUUID } from 'node:crypto';

import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';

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
  // Le pid ne suffit pas à distinguer deux exemplaires du même service : dans un
  // conteneur, le processus principal est presque toujours le pid 1. Deux
  // répliques portant le même nom de consommateur, les entrées en attente de
  // l'une deviennent revendiquables par l'autre et le `delivery-count` ne veut
  // plus rien dire. Le suffixe aléatoire rend chaque exemplaire identifiable.
  private readonly consumerName = `${config.SERVICE_NAME}-${process.pid}-${randomUUID().slice(0, 8)}`;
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

    const payload = verifierPayload(envelope.type, envelope.payload);

    if (!payload.ok) {
      // Un payload sans ses clefs ne sera jamais traitable, et le faire passer
      // au cas d'usage ne produirait qu'une erreur de base, confondue avec une
      // panne : sans acquittement le message repasserait à l'infini. Ce qui est
      // mal formé part au dead-letter, comme une enveloppe abîmée.
      await this.deadLetter(message.id, fields, `payload invalide : ${payload.motif}`);
      return;
    }

    const { referenceId, userId } = payload.data as { referenceId: string; userId: string };

    if (!estUnIdentifiantNousPouvantAppartenir(referenceId) || !estUnIdentifiantNousPouvantAppartenir(userId)) {
      // Le stream est partagé : `payment` publie aussi pour d'autres hôtes, dont
      // les références ne sont pas des UUID (`ref-123` chez le script du cours).
      // Ces événements sont conformes, seulement pas pour nous — un acquittement
      // silencieux, pas un dead-letter qui grossirait à chaque paiement de la
      // plateforme. C'est aussi ce qui protège la base d'un `findById('')`.
      this.logger.debug({ streamId: message.id, referenceId }, 'payment.* ne nous concernant pas');
      await this.ack(message.id);
      return;
    }

    try {
      const result = await this.dispatch(envelope.type, payload.data, envelope.requestId);

      const log = { streamId: message.id, eventType: envelope.type, eventId: envelope.id, result };

      if (result === 'user-mismatch') {
        this.logger.warn(log, 'événement écarté : le payeur n’est pas le propriétaire');
      } else {
        this.logger.log(log, 'événement traité');
      }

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

  private async dispatch(
    type: string,
    payload: unknown,
    requestId?: string,
  ): Promise<HandlingResult> {
    const options = { requestId };

    if (type === PAYMENT_EVENT_TYPES.SUCCEEDED) {
      return this.onPaymentSucceeded.execute(payload as PaymentSucceededPayload, options);
    }

    return this.onPaymentFailed.execute(payload as PaymentFailedPayload, options);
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

/**
 * Forme attendue des payloads du contrat : `paymentId` et `referenceId` présents,
 * `reason` pour l'échec. On ne vérifie que ce dont le traitement a besoin —
 * `amountCents` est informatif ici, le prix d'un abonnement se lit dans le
 * catalogue.
 *
 * Les identifiants sont validés comme chaînes non vides, pas comme UUID : le
 * contrat déclare `referenceId` opaque (EVENTS.md) et ne fixe aucun format à
 * `userId`. Exiger un UUID ici enverrait au dead-letter des événements conformes
 * destinés à un autre hôte du stream partagé. La forme UUID est vérifiée plus
 * loin, comme question « est-ce pour nous ? », et non comme faute.
 */
const PAYLOADS_ATTENDUS: Record<string, z.ZodType> = {
  [PAYMENT_EVENT_TYPES.SUCCEEDED]: z.object({
    paymentId: z.string().min(1),
    referenceId: z.string().min(1),
    userId: z.string().min(1),
  }),
  [PAYMENT_EVENT_TYPES.FAILED]: z.object({
    paymentId: z.string().min(1),
    referenceId: z.string().min(1),
    userId: z.string().min(1),
    reason: z.string().min(1),
  }),
};

const UUID = z.uuid();

/**
 * Nos propres identifiants sont des UUID (clef de `subscriptions`, `sub` du JWT).
 * Un `referenceId` qui n'en est pas un ne peut donc pas désigner un abonnement
 * à nous : c'est un `payment.*` publié pour un autre hôte du stream.
 */
const estUnIdentifiantNousPouvantAppartenir = (value: string): boolean =>
  UUID.safeParse(value).success;

function verifierPayload(
  type: string,
  payload: unknown,
): { ok: true; data: unknown } | { ok: false; motif: string } {
  const schema = PAYLOADS_ATTENDUS[type];
  if (!schema) return { ok: false, motif: `type non pris en charge : ${type}` };

  const parsed = schema.safeParse(payload);
  if (parsed.success) return { ok: true, data: parsed.data };

  const issue = parsed.error.issues[0];

  return { ok: false, motif: `${issue?.path.join('.') ?? 'payload'} (${issue?.message ?? 'inconnu'})` };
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
