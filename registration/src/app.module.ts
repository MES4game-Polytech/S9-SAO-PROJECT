import { Module } from "@nestjs/common";
import { DatabaseModule } from "./infrastructure/database/database.module.js";
import { MessagingModule } from "./infrastructure/messaging/messaging.module.js";
import { RegistrationModule } from "./contexts/registration/registration.module.js";
import { JwtModule } from "@nestjs/jwt";
import { config } from "./config.js";
import { HealthController } from "./infrastructure/http/health.controller.js";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { ProblemJsonFilter } from "./infrastructure/http/problem-json.filter.js";
import { JwtAuthGuard } from "./infrastructure/http/jwt-auth.guard.js";

@Module({
    imports: [
        DatabaseModule,
        MessagingModule,
        RegistrationModule,
        JwtModule.register({
            global: true,
            secret: config.JWT_SECRET,
            verifyOptions: { algorithms: ['HS256'], issuer: config.JWT_ISSUER},
        }),
    ],
    controllers: [HealthController],
    providers: [
        { provide: APP_FILTER, useClass: ProblemJsonFilter },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
    ],
})
export class AppModule {}