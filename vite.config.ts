/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  test: {
    environment: 'node',
    // The default worker pool fails to start on this Windows setup (vitest 5.1.2); vmForks runs correctly.
    pool: 'vmForks',
    include: ['src/**/*.test.ts'],
  },
});
