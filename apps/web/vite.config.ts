import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Base path is deployment-configurable, never hardcoded:
// - Cloudflare Pages: VITE_BASE=/ (default)
// - GitHub Pages project site: VITE_BASE=/<repo-name>/
export default defineConfig({
  plugins: [react()],
  base: process.env.VITE_BASE || '/',
  build: { chunkSizeWarningLimit: 1200 },
});
