import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import { devData } from './dev-data';

// Rutas relativas: la app vive en /spasso-remoto/ y también debe abrir en un servidor local.
export default defineConfig({
  base: './',
  plugins: [devData(process.env.DATOS ?? resolve(__dirname, '../almacen/data'))],
  build: {
    target: 'es2020',
    assetsInlineLimit: 2048,
    chunkSizeWarningLimit: 1200,
    rollupOptions: { output: { manualChunks: { mapa: ['maplibre-gl'] } } },
  },
});
