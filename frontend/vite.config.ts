import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    fs: { allow: ['..'] },
  },
  // caminhos relativos: o build é servido pelo Wails (WebView2)
  base: './',
  build: { outDir: 'dist', emptyOutDir: true },
});
