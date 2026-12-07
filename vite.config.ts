import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  envPrefix: ['VITE_', 'TAURI_ENV_*'],
  server: {
    port: 5173,
    strictPort: true
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/');
          if (!norm.includes('/node_modules/')) return undefined;
          if (
            norm.includes('/node_modules/react/') ||
            norm.includes('/node_modules/react-dom/') ||
            norm.includes('/node_modules/scheduler/') ||
            norm.includes('/node_modules/zustand/')
          ) {
            return 'react-vendor';
          }
          if (norm.includes('/node_modules/@tiptap/') || norm.includes('/node_modules/prosemirror')) {
            return 'editor-vendor';
          }
          if (norm.includes('/node_modules/lunar-typescript/')) {
            return 'lunar-vendor';
          }
          return undefined;
        }
      }
    }
  },
  test: {
    environment: 'node'
  }
});
