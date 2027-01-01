import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    setupFiles: ['tests/setup/env.ts'],
    passWithNoTests: true,
    // Exclu d'ici : `npm run test:e2e` le lance seul avec son propre port et son propre stream.
    exclude: ['**/node_modules/**', '**/dist/**', 'tests/http/app-boot.e2e.test.ts'],
  },
});