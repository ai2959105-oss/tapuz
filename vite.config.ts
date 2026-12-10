import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // Relative paths so the built index.html loads via file:// inside Electron
  base: './',
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    // Not "dist": that's electron-builder's output folder (the installer lands in dist/)
    outDir: 'dist-renderer',
    emptyOutDir: true,
  },
});
