import { Controller, Get } from '@nestjs/common';

import { config } from '../../config.js';

/**
 * Liveness : le processus répond et son configuration est valide (sinon il ne
 * serait pas démarré, `config.ts` meurt au chargement).
 *
 * Contrôleur racine, hors `/api/v1` : le `HEALTHCHECK` du Dockerfile et le
 * gateway n'ont aucune raison de connaître le versionnement de l'API métier.
 * `/ready` (base et Redis réellement testés) viendra avec le câblage de
 * `PrismaService` : une readiness qui ne vérifie rien serait un mensonge.
 */
@Controller()
export class HealthController {
  @Get('health')
  health(): { status: 'ok'; service: string } {
    return { status: 'ok', service: config.SERVICE_NAME };
  }
}
