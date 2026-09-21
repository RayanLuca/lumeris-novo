const { defineConfig } = require('vite');
const react = require('@vitejs/plugin-react');
const { generateProposalWorkbook } = require('./server/services/proposal-generator');

function proposalDevRoute() {
  return {
    name: 'lumeris-proposal-dev-route',
    configureServer(server) {
      server.middlewares.use('/api/proposals/generate', (req, res, next) => {
        if (req.method !== 'POST') {
          if (req.method === 'GET') {
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: true, route: '/api/proposals/generate', methods: ['POST'], types: ['IE', 'IEP', 'IEV', 'MN'] }));
            return;
          }
          res.statusCode = 405;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ ok: false, error: 'method_not_allowed' }));
          return;
        }

        let raw = '';
        req.setEncoding('utf8');
        req.on('data', (chunk) => {
          raw += chunk;
          if (raw.length > 5 * 1024 * 1024) req.destroy();
        });
        req.on('end', () => {
          try {
            const body = raw ? JSON.parse(raw) : {};
            const result = generateProposalWorkbook(body.type, body);
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`);
            res.setHeader('Cache-Control', 'no-store');
            res.end(result.buffer);
          } catch (error) {
            console.error('Falha ao gerar proposta Excel no Vite:', error);
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ ok: false, error: error.message || 'proposal_generation_failed' }));
          }
        });
        req.on('error', next);
      });
    }
  };
}

module.exports = defineConfig({
  plugins: [proposalDevRoute(), react()],
  server: {
    port: 5173,
    proxy: {
      '/api/': { target: 'http://localhost:8787', changeOrigin: true },
      '/health': { target: 'http://localhost:8787', changeOrigin: true },
      '/realtime': { target: 'http://localhost:8787', ws: true, changeOrigin: true }
    }
  },
  build: { outDir: 'dist' }
});
