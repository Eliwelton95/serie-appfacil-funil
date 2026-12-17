import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    // React em chunk próprio (cache longo); Admin, Biblioteca e prévias
    // já são lazy e não pesam na primeira abertura da loja.
    rollupOptions: {
      output: {
        manualChunks: { react: ['react', 'react-dom'] },
      },
    },
  },
});
