const { defineConfig } = require('vite');
const react = require('@vitejs/plugin-react');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const packageInfo = require('./package.json');

function legacyBuildFingerprint() {
  const files = [
    'public/legacy/app.js',
    'public/legacy/proposal-engine.js',
    'public/legacy/proposal-pdf.js',
    'public/legacy/person-identity.js',
    'public/legacy/sync-confirmation.js',
    'public/legacy/crm-ranking.js',
  ];
  const hash = crypto.createHash('sha256');
  hash.update(String(packageInfo.version || '0'));
  for (const relative of files) {
    const absolute = path.resolve(__dirname, relative);
    hash.update(relative);
    if (fs.existsSync(absolute)) hash.update(fs.readFileSync(absolute));
  }
  return `${packageInfo.version}-${hash.digest('hex').slice(0, 12)}`;
}

const LEGACY_BUILD_FINGERPRINT = legacyBuildFingerprint();

function proposalDevRoute() {
  return {
    name: 'lumeris-proposal-dev-route',
    configureServer(server) {
      // Lazy-load proposal modules only in dev — avoids breaking `vite build` on Vercel
      // when server-side PDF/Excel helpers or templates are heavy or path-sensitive.
      let generateProposalWorkbook;
      let generateLevProposalPdf;
      let generateLmnProposalPdf;
      let generateLssProposalPdf;

      function loadProposalModules() {
        if (generateProposalWorkbook) return;
        ({ generateProposalWorkbook } = require('./server/services/proposal-generator'));
        ({ generateLevProposalPdf } = require('./server/services/proposal-pdf'));
        ({ generateLmnProposalPdf, generateLssProposalPdf } = require('./server/services/proposal-pdf-lmn-lss'));
      }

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
        req.on('end', async () => {
          try {
            loadProposalModules();
            const body = raw ? JSON.parse(raw) : {};
            const result = generateProposalWorkbook(body.type, body);
            const wantsPdf = String(body.output || body.format || '').toLowerCase() === 'pdf';
            if (wantsPdf) {
              const pdf = result.type === 'LE'
                ? await generateLevProposalPdf(body)
                : result.type === 'LMN'
                  ? await generateLmnProposalPdf(body)
                  : await generateLssProposalPdf(body);
              const pdfName = result.filename.replace(/\.xlsx$/i, '.pdf');
              res.statusCode = 200;
              res.setHeader('Content-Type', 'application/pdf');
              res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(pdfName)}`);
              res.setHeader('Cache-Control', 'no-store');
              res.end(pdf);
              return;
            }
            res.statusCode = 200;
            res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
            res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(result.filename)}`);
            res.setHeader('Cache-Control', 'no-store');
            res.end(result.buffer);
          } catch (error) {
            console.error('Falha ao gerar proposta Excel no Vite:', error);
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({
              ok: false,
              error: error.code || error.message || 'proposal_generation_failed',
              details: Array.isArray(error.details) ? error.details : [],
            }));
          }
        });
        req.on('error', next);
      });
    },
  };
}

module.exports = defineConfig({
  define: { __LUMERIS_LEGACY_BUILD__: JSON.stringify(LEGACY_BUILD_FINGERPRINT) },
  plugins: [proposalDevRoute(), react()],
  server: {
    port: 5173,
    proxy: {
      '/api/': { target: 'http://localhost:8787', changeOrigin: true },
      '/health': { target: 'http://localhost:8787', changeOrigin: true },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 2000,
  },
  publicDir: 'public',
});
