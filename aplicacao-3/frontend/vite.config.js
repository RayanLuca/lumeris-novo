import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Aplicação 3: o painel compilado vai para os recursos do servidor Java (servido em /).
// Em desenvolvimento (npm run dev), /api vai para o servidor Java na porta 8790.
export default defineConfig({
  plugins: [react()],
  base: './',
  build: { outDir: '../backend/src/main/resources/static', emptyOutDir: true, chunkSizeWarningLimit: 1500 },
  server: { port: 5173, proxy: { '/api': 'http://localhost:8790' } },
})
