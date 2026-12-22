import { defineConfig } from 'vitest/config';

// Security rule tests. They need the emulators: run `npm run test:rules`.
export default defineConfig({
  test: {
    environment: 'node',
    pool: 'vmForks',
    include: ['rules-tests/**/*.test.ts'],
    testTimeout: 20000,
    hookTimeout: 60000,
    fileParallelism: false,
  },
});
