import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Estrutura alinhada à Aplicação 1 (raiz).
// Em desenvolvimento (npm run dev), /api vai para o servidor Java na porta 8790.
// No build para Vercel, gera a pasta dist/.
export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1500
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8790'
    }
  },
})
