import { defineConfig } from 'vite';

// Клиент лежит в client/, собирается в dist/, который раздаёт server.js.
// В режиме разработки (npm run dev) запросы к игровому серверу проксируются на :3000.
export default defineConfig({
  root: 'client',
  base: './',
  build: { outDir: '../dist', emptyOutDir: true, target: 'es2020', chunkSizeWarningLimit: 1500, assetsInlineLimit: 0 },
  server: { proxy: { '/socket.io': { target: 'http://localhost:3000', ws: true }, '/shared': 'http://localhost:3000' } },
});
