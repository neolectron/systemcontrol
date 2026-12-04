import { defineConfig } from 'vite';

/** Hot reload for the Studio: run the engine (`pnpm dev`) and this (`pnpm dev:web`). */
const engine = 'http://127.0.0.1:3900';

// Vite requires its configuration as a default export.
// oxlint-disable-next-line import/no-default-export
export default defineConfig({
  server: {
    host: '127.0.0.1',
    port: 3901,
    strictPort: true,
    proxy: {
      '/api': engine,
      '/mcp': engine,
      '/otlp': engine,
      '/rpc': { target: engine.replace('http', 'ws'), ws: true },
    },
  },
  build: { outDir: '../web-dist', emptyOutDir: true },
});
