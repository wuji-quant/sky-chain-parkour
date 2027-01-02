import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import manifest from './public/assets/manifest_v11.json';

// Static assets have immutable one-year cache headers. Only rebaked assets
// need a fresh URL, including for returning players with an older deck mesh.
// Keys are normalized without a leading slash so relative-base builds (`base: './'`)
// emit zero hardcoded `"/assets/` literals in compiled JS chunks.
const scenicRevisions = Object.fromEntries(
  [...Object.values(manifest.models), ...manifest.textures].map(({file, sha256}) => [
    file.replace(/^\/+/, ''),
    sha256.slice(0, 12),
  ])
);

export default defineConfig({
  base: process.env.VITE_RELATIVE_BASE === '1' ? './' : '/',
  plugins: [react()],
  define: { __SCENIC_REVISIONS__: JSON.stringify(scenicRevisions) },
  server: {
    port: 5173,
    strictPort: false,
    proxy: {
      '/ws': { target: 'ws://127.0.0.1:8787', ws: true },
      '/api': { target: 'http://127.0.0.1:8787', changeOrigin: true },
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
