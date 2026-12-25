import { defineConfig } from 'vitest/config';

/**
 * Configuration du scénario de bout en bout.
 *
 * `BOOT_TEST=1` lève la garde qui saute la suite : passer par un fichier de
 * configuration plutôt que par `VAR=1 vitest …` garde la commande identique sous
 * Windows, PowerShell et bash, sans dépendance à cross-env.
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
      // Port et stream à part : la vraie application lance son propre
      // consommateur, qui volerait les messages de la suite d'intégration Redis
      // s'ils partageaient le même groupe sur le même stream.
      PAYMENT_URL: 'http://127.0.0.1:39112',
      EVENTS_STREAM: 'polybird:boot:events',
    },
    // Le scénario partage une base et un stream : un parallélisme le ferait se
    // marcher dessus.
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
