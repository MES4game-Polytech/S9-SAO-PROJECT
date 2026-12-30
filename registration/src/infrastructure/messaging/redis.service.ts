import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { createClient, type RedisClientType } from 'redis';

import { config } from '../../config.js'

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(RedisService.name);
    readonly client: RedisClientType = createClient({ url: config.REDIS_URL });

    readonly stream = config.EVENTS_STREAM;
    readonly consumerGroup = config.SERVICE_NAME;

    constructor() {
        this.client.on('error', (error: Error) => {
            this.logger.error({ err: error }, 'redis connection error');
        });
    }

    async onModuleInit(): Promise<void> {
        await this.client.connect();
        this.logger.log(`redis connecté sur ${this.stream}`);
    }

    async onModuleDestroy(): Promise<void> {
        if (this.client.isOpen) {
            await this.client.quit();
        }
    }
}