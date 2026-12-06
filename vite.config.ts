import { defineConfig } from 'vite';

// Relative base so the built game works from any folder, including the Hugging Face Space root.
export default defineConfig({
  base: './',
  build: { outDir: 'dist', chunkSizeWarningLimit: 1500 },
  server: { port: 8123 },
});
