import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    fs: { allow: ['..'] },
    proxy: {
      '/api': 'http://127.0.0.1:4000',
      '/ws': { target: 'ws://127.0.0.1:4000', ws: true },
    },
  },
  // caminhos relativos: o mesmo build roda em http (servidor) e em file:// (Electron)
  base: './',
  build: { outDir: 'dist', emptyOutDir: true },
});
