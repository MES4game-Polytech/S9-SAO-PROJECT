import { defineConfig } from 'vitest/config';

/**
 * Configuration du scénario de bout en bout (`app-boot.e2e.test.ts`).
 *
 * `BOOT_TEST=1` lève la garde qui saute la suite : passer par ce fichier garde
 * la commande identique sous Windows, PowerShell et bash, sans cross-env.
 *
 * PostgreSQL et Redis doivent tourner, et les migrations Prisma être appliquées.
 */
export default defineConfig({
    test: {
        environment: 'node',
        setupFiles: ['tests/setup/env.ts'],
        include: ['tests/http/app-boot.e2e.test.ts'],
        env: {
            BOOT_TEST: '1',
            // Port et stream à part pour ne pas entrer en conflit avec les autres suites.
            EVENT_URL: 'http://127.0.0.1:39112/api/v1',
            EVENTS_STREAM: 'polybird:boot:events',
        },
        fileParallelism: false,
        testTimeout: 20_000,
    },
});
