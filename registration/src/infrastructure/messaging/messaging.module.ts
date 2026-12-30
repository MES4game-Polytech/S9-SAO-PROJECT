import { Global, Module } from "@nestjs/common";
import { RedisService } from "./redis.service.js";
import { RedisEventPublisher } from "./redis-event.publisher.js";
import { EVENT_PUBLISHER } from "../../contexts/registration/infrastructure/injection-tokens.js";

@Global()
@Module({
    providers: [
        RedisService,
        RedisEventPublisher,
        { provide: EVENT_PUBLISHER, useExisting: RedisEventPublisher },
    ],
    exports: [RedisService, EVENT_PUBLISHER],
})
export class MessagingModule {}