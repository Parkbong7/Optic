import { defineConfig } from 'vitest/config';

// End-to-end flows against the emulators: run `npm run test:flow`.
export default defineConfig({
  test: {
    environment: 'node',
    pool: 'vmForks',
    include: ['emulator-tests/**/*.test.ts'],
    testTimeout: 60000,
    hookTimeout: 60000,
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});
