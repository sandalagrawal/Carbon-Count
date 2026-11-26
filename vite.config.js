import { defineConfig } from 'vite';

export default defineConfig({
  // Our own (empty) CSS config, so Vite stops looking in parent folders
  css: { postcss: {} },
});
