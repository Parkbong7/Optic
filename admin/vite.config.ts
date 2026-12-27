/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5180 },
  // One small internal app: a single bundle is fine.
  build: { chunkSizeWarningLimit: 1200 },
  test: {
    environment: 'node',
    // Same as the shop app: the default worker pool fails to start on this Windows setup.
    pool: 'vmForks',
    include: ['src/**/*.test.ts'],
  },
});
