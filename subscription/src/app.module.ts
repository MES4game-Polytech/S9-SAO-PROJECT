import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';

import { SubscriptionModule } from './contexts/subscription/subscription.module.js';
import { HealthController } from './infrastructure/http/health.controller.js';
import { ProblemJsonFilter } from './infrastructure/http/problem-json.filter.js';

/**
 * Composition root racine du service.
 *
 * Équivalent Nest du `app.ts` du workbook : il assemble les modules du service
 * sans contenir de logique métier.
 */
@Module({
  imports: [SubscriptionModule],
  controllers: [HealthController],
  providers: [
    // APP_FILTER plutôt qu'app.useGlobalFilters() : le filtre reste injectable
    // donc testable dans un contexte Nest.
    { provide: APP_FILTER, useClass: ProblemJsonFilter },
  ],
})
export class AppModule {}
