import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      '/ws': { target: 'ws://127.0.0.1:8787', ws: true },
    },
  },
  optimizeDeps: {
    exclude: ['@dimforge/rapier3d-compat'],
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 2400,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('@dimforge/rapier3d-compat') || id.includes('@react-three/rapier')) {
            return 'vendor-rapier';
          }
          if (id.includes('@react-three/drei') || id.includes('@react-three/fiber') || id.includes('@react-three/postprocessing')) {
            return 'vendor-r3f';
          }
          if (id.includes('postprocessing') || id.includes('n8ao')) {
            return 'vendor-postfx';
          }
          if (id.includes('node_modules/three')) {
            return 'vendor-three';
          }
          if (id.includes('react-dom') || id.includes('node_modules/react') || id.includes('zustand')) {
            return 'vendor-react';
          }
          return undefined;
        },
      },
    },
  },
});
