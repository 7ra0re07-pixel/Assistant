import { defineConfig } from 'vite';

export default defineConfig({
  server: { host: true, port: 5173 },
  optimizeDeps: { exclude: ['@dimforge/rapier3d-compat'] },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
});
