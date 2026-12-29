/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Every opening starts at the sign-in screen and, on Firebase, needs the Firebase code. Naming both in
 * index.html lets the browser fetch them together with the main file instead of one after the other.
 */
function preloadStart(): Plugin {
  let live = false;
  return {
    name: 'preload-start',
    apply: 'build',
    configResolved(config) {
      live = !!(config.env.VITE_FIREBASE_API_KEY && config.env.VITE_FIREBASE_PROJECT_ID);
    },
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle }) {
        const files = new Set<string>();
        const add = (file: string) => {
          const chunk = bundle?.[file];
          if (chunk?.type !== 'chunk' || files.has(file) || html.includes(file)) return;
          files.add(file);
          chunk.imports.forEach(add);
        };
        const wanted = ['/src/pages/LoginPage.tsx', ...(live ? ['/src/data/live.ts'] : [])];
        for (const chunk of Object.values(bundle ?? {})) {
          if (chunk.type === 'chunk' && wanted.some((w) => chunk.facadeModuleId?.endsWith(w))) add(chunk.fileName);
        }
        return [...files].map((file) => ({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: `/${file}` }, injectTo: 'head' as const }));
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), preloadStart()],
  test: {
    environment: 'node',
    // The default worker pool fails to start on this Windows setup (vitest 5.1.2); vmForks runs correctly.
    pool: 'vmForks',
    include: ['src/**/*.test.ts'],
    // Tests always run the browser-only demo, even when .env.local points at a Firebase project.
    env: { VITE_FIREBASE_API_KEY: '', VITE_FIREBASE_PROJECT_ID: '' },
  },
});
