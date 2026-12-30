import { readFileSync } from 'node:fs';
import { defineConfig, transformWithEsbuild } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [
    react(),
    // What a start page does when its script or style file is not there yet, right after an update.
    { name: 'again', transformIndexHtml: async () => [{ tag: 'script', children: (await transformWithEsbuild(readFileSync('src/again.js', 'utf8'), 'again.js', { minify: true })).code.trim(), injectTo: 'head' }] },
  ],
  server: { port: 5173, proxy: { '/api': 'http://localhost:8787' } },
  build: {
    outDir: 'dist', chunkSizeWarningLimit: 1200,
    rollupOptions: {
      // Two pages: the dashboard, and the survey for trainees, which loads only what it needs. The dashboard's file has to
      // be called index-….js: that is how an open page knows there is a new version (src/lib/fresh.ts, worker/index.ts).
      input: { index: 'index.html', survey: 'survey.html' },
      output: { manualChunks: { react: ['react', 'react-dom', 'react/jsx-runtime'] } },
    },
  },
});
