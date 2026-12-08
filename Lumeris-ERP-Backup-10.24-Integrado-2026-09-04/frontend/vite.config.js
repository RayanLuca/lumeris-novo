import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// O painel compilado vai para ../web (servido pelo Python). Em desenvolvimento, /api vai para a porta 8765.
export default defineConfig({
  plugins: [react()],
  base: './',
  build: { outDir: '../web', emptyOutDir: true, chunkSizeWarningLimit: 1500 },
  server: { port: 5173, proxy: { '/api': 'http://localhost:8765' } },
})
