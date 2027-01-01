import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { config } from "../../config.js";
import { randomUUID } from "node:crypto";
import { RedisService } from "./redis.service.js";
import { DeleteRegistrationsOnEventDeleted } from "../../contexts/registration/use-cases/delete-registrations-on-event-deleted.js";
import { UpdateRegistrationsOnEventUpdated } from "../../contexts/registration/use-cases/update-registrations-on-event-updated.js";
import { EVENT_EVENT_TYPES, EventDeletedPayload, EventUpdatedPayload } from "../../contexts/registration/domain/event-events.js";
import z from "zod";

const READ_COUNT = 10;
const READ_BLOCK_MS = 500;
const ORPHAN_IDLE_MS = 30_000;

interface Envelope {
    id?: string;
    type?: string;
    requestId?: string;
    payload?: unknown;
}

interface StreamMessage {
    id: string;
    message: Record<string, string>;
}

@Injectable()
export class EventEventsConsumer implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(EventEventsConsumer.name);
    /* Dans un conteneur, le PID est presque toujours 1 : le suffixe aléatoire
       évite que deux répliques partagent le même nom de consommateur dans le PEL. */
    private readonly consumerName = `${config.SERVICE_NAME}-${process.pid}-${randomUUID().slice(0, 8)}`; 
    private running = false;
    private loop: Promise<void> | undefined;

    constructor(
        @Inject(RedisService) private readonly redis: RedisService,
        @Inject(DeleteRegistrationsOnEventDeleted) private readonly onEventDeleted: DeleteRegistrationsOnEventDeleted,
        @Inject(UpdateRegistrationsOnEventUpdated) private readonly onEventUpdated: UpdateRegistrationsOnEventUpdated,
    ) {}

    async onModuleInit(): Promise<void> {
        await this.ensureConsumerGroup();
        this.running = true;
        this.loop = this.run();
    }

    async onModuleDestroy(): Promise<void> {
        this.running = false;
        // La lecture bloquante rend la main après READ_BLOCK_MS au plus.
        await this.loop;
    }

    private async ensureConsumerGroup(): Promise<void> {
        try {
            /* Offset '0' (et non '$') pour ne rien manquer au premier démarrage ;
               le rejeu est sûr car les gestionnaires sont idempotents. */
            await this.redis.client.xGroupCreate(this.redis.stream, this.redis.consumerGroup, '0', {
                MKSTREAM: true,
            });
            this.logger.log(`groupe ${this.redis.consumerGroup} créé sur ${this.redis.stream}`);
        }catch (error) {
            // BUSYGROUP est normal lors d'un redémarrage ou d'une seconde réplique.
            if(isBusyGroup(error)){
                this.logger.log(`groupe ${this.redis.consumerGroup} déjà présent`);
                return;
            }
            throw error;
        }
    }

    private async run(): Promise<void> {
        while (this.running) {
            try {
                await this.reclaimsOrphans();
                await this.readNew();
            } catch(error) {
                // Redis indisponible : on patiente et on réessaie sans faire tomber le serveur HTTP.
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

    private async reclaimsOrphans(): Promise<void> {
        const claimed = await this.redis.client.xAutoClaim(
            this.redis.stream,
            this.redis.consumerGroup,
            this.consumerName,
            ORPHAN_IDLE_MS,
            '0',
        );

        for (const message of claimed.messages) {
            if (message) {
                await this.handle(message);
            }
        }
    }

    private async handle(message: StreamMessage): Promise<void> {
        const fields = message.message;
        const envelope = parseEnvelope(fields.event);

        if(!envelope?.type) {
            /* Enveloppe illisible : on l'écarte en dead-letter et on acquitte pour éviter
               qu'elle ne bloque ou n'empoisonne la lecture des messages suivants. */
            await this.deadLetter(message.id, fields, 'enveloppe illisible');
            return;
        }

        if (!this.isOurs(envelope.type)) {
            await this.ack(message.id);
            return;
        }

        const payload = verifierPayload(envelope.type, envelope.payload);

        if (!payload.ok) {
            await this.deadLetter(message.id, fields, `payload invalide : ${payload.motif}`);
            return;
        }

        const { eventId } = payload.data as { eventId: string };

        if (!estUnIdentifiantPouvantNousAppartenir(eventId)) {
            /* Stream partagé : un `event.*` non-UUID ne nous concerne pas ; acquittement
               silencieux plutôt qu'un dead-letter inutile. */
            this.logger.debug({ streamId: message.id, eventId }, 'event.* ne nous concernant pas');
            await this.ack(message.id);
            return;
        }

        try {
            const result = await this.dispatch(envelope.type, payload.data);

            const log = { streamId: message.id, eventType: envelope.type, eventId: envelope.id, result };

            if (result === 0){
                this.logger.log(log, 'événement traité : aucun changement effectué');
            } else {
                this.logger.log(log, 'événement traité')
            }

            await this.ack(message.id)
        }catch(error) {
            /* Panne technique : pas de XACK, le message reste dans le PEL et sera
               repris par XAUTOCLAIM (traitement idempotent). */
            this.logger.error({ err: error, streamId: message.id, eventType: envelope.type }, 'traitement en échec');
        }
    }

    private isOurs(type: string): boolean {
        return type === EVENT_EVENT_TYPES.DELETED || type === EVENT_EVENT_TYPES.UPDATED;
    }

    private async dispatch(
        type: string,
        payload: unknown,
    ): Promise<number> {
        if (type === EVENT_EVENT_TYPES.DELETED) {
            return this.onEventDeleted.execute(payload as EventDeletedPayload);
        }

        return this.onEventUpdated.execute(payload as EventUpdatedPayload);
    }

    private async ack(streamId: string): Promise<void> {
        await this.redis.client.xAck(this.redis.stream, this.redis.consumerGroup, streamId);
    }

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

/* `eventId` est validé comme chaîne non vide (et non UUID) : le stream étant partagé,
   le test UUID plus haut distingue « pas pour nous » d'un payload malformé. */
const PAYLOADS_ATTENDUS: Record<string, z.ZodType> = {
    [EVENT_EVENT_TYPES.DELETED]: z.object({
        eventId: z.string().min(1),
    }),
    [EVENT_EVENT_TYPES.UPDATED]: z.object({
        eventId: z.string().min(1),
        endsAt: z.iso.datetime({ offset: true }), //décalage horaire permis
    }),
};

const UUID = z.uuid();

const estUnIdentifiantPouvantNousAppartenir = (value: string): boolean => UUID.safeParse(value).success;

function verifierPayload(
    type: string,
    payload: unknown,
): { ok: true; data: unknown }| { ok: false; motif: string } {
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

async function sleep(ms:number): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, ms);
    });
}