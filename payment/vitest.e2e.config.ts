import { defineConfig } from 'vitest/config';

/**
 * Configuration du scénario de bout en bout.
 *
 * `BOOT_TEST=1` est posé ici plutôt que dans la commande : la ligne reste
 * identique sous bash, PowerShell et cmd, sans dépendre de cross-env.
 *
 * La base et le bus doivent tourner, et les migrations être appliquées — voir
 * l'en-tête de tests/http/app-boot.e2e.test.ts.
 */
export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['tests/setup/env.ts'],
    include: ['tests/http/app-boot.e2e.test.ts'],
    env: {
      BOOT_TEST: '1',
      // Stream à part : ce scénario écrit dans le même Redis que la suite
      // d'intégration, un nom partagé mélangerait les deux.
      EVENTS_STREAM: 'polybird:boot:events',
      // Port à part, pour ne pas entrer en collision avec l'application HTTP de
      // test de la suite principale.
      PORT: '39113',
    },
    // Le scénario partage une base et un stream : un parallélisme le ferait se
    // marcher dessus.
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
