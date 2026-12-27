import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    // Same as the app: the default worker pool fails to start on this Windows setup.
    pool: 'vmForks',
    include: ['src/**/*.test.ts'],
  },
});
