import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [tailwindcss()],
  oxc: {
    jsx: {
      runtime: 'automatic',
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/healthz': 'http://127.0.0.1:3000',
      '/auth': 'http://127.0.0.1:3000',
      '/api': 'http://127.0.0.1:3000',
    },
  },
});
