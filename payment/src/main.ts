import { Logger } from '@nestjs/common';

import { createApp } from './app.js';
import { config } from './config.js';

/**
 * Point d'entrée : composer, écouter, s'arrêter. La composition est dans
 * `app.ts`, partagée avec les tests d'intégration.
 */
async function bootstrap(): Promise<void> {
  const app = await createApp();

  await app.listen(config.PORT);
  Logger.log(`${config.SERVICE_NAME} listening on http://localhost:${config.PORT}`, 'Bootstrap');
}

bootstrap().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
