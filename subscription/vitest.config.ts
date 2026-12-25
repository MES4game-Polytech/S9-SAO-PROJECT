import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    passWithNoTests: true,
    // Pose l'environnement factice avant l'import de config.ts (voir tests/setup).
    setupFiles: ['tests/setup/env.ts'],
    // Le scénario de bout en bout a son propre processus et son propre port :
    // `npm run test:e2e`. Exclu d'ici, il ne peut pas se retrouver lancé en même
    // temps que la suite d'intégration Redis, dont il volerait les messages —
    // même stream, même consumer group, deux consommateurs : chacun n'en voit
    // qu'une partie.
    exclude: ['**/node_modules/**', '**/dist/**', 'tests/http/app-boot.e2e.test.ts'],
  },
});
