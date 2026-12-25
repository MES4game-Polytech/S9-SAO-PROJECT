import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';

import { SubscriptionModule } from './contexts/subscription/subscription.module.js';
import { DatabaseModule } from './infrastructure/database/database.module.js';
import { HealthController } from './infrastructure/http/health.controller.js';
import { MessagingModule } from './infrastructure/messaging/messaging.module.js';
import { JwtAuthGuard } from './infrastructure/http/jwt-auth.guard.js';
import { ProblemJsonFilter } from './infrastructure/http/problem-json.filter.js';
import { config } from './config.js';

/**
 * Composition root racine du service.
 *
 * Équivalent Nest du `app.ts` du workbook : il assemble les modules du service
 * sans contenir de logique métier.
 */
@Module({
  imports: [
    DatabaseModule,
    MessagingModule,
    SubscriptionModule,
    // register() et non registerAsync() : config.ts a déjà validé l'environnement
    // à l'import, il n'y a rien à charger. `global` parce que le guard est réutilisé
    // par les contrôleurs de chaque contexte.
    JwtModule.register({
      global: true,
      secret: config.JWT_SECRET,
      // HS256 only : la liste interdit le `alg: none` et la confusion de clé
      // où une clé secrète serait interprétée comme une clé publique RSA.
      verifyOptions: { algorithms: ['HS256'], issuer: config.JWT_ISSUER },
    }),
  ],
  controllers: [HealthController],
  providers: [
    // APP_FILTER plutôt qu'app.useGlobalFilters() : le filtre reste injectable
    // donc testable dans un contexte Nest.
    { provide: APP_FILTER, useClass: ProblemJsonFilter },
    // APP_GUARD : protection par défaut. Une route publique se déclare (@Public()),
    // une route oubliée est protégée au lieu d'être ouverte.
    { provide: APP_GUARD, useClass: JwtAuthGuard },
  ],
})
export class AppModule {}
