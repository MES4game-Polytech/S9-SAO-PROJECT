import { Global, Module } from '@nestjs/common';

import { PrismaClient } from '../../generated/prisma/client.js';
import { PrismaService } from './prisma.service.js';

/**
 * Un seul client Prisma pour tout le service.
 *
 * Le jeton est `PrismaClient`, pas `PrismaService` : les adaptateurs déclarent
 * dépendre du client, et `PrismaService` n'est que l'implémentation qui connaît
 * le cycle de vie Nest (connexion au démarrage, déconnexion à l'arrêt). Un test
 * d'intégration peut ainsi injecter un client branché ailleurs.
 *
 * `@Global()` parce qu'un seul adaptateur de persistance existe : le reste du
 * service ne voit que le port du domaine.
 */
@Global()
@Module({
  providers: [{ provide: PrismaClient, useClass: PrismaService }],
  exports: [PrismaClient],
})
export class DatabaseModule {}
