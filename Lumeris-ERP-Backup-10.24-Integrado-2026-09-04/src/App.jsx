import React, { useEffect, useRef, useState } from 'react';
import { readSheet } from 'read-excel-file/browser';
import { readStockXlsxFile } from './utils/stockXlsxReader';
import LoginScreen from './components/auth/LoginScreen';
import MaintenanceScreen from './components/auth/MaintenanceScreen';
import AppLayout from './components/layout/AppLayout';
import LegacyOverlays from './components/overlays/LegacyOverlays';

const APP_BUILD = typeof __LUMERIS_LEGACY_BUILD__ !== 'undefined'
  ? __LUMERIS_LEGACY_BUILD__
  : '2026-12-16-perf-parallel-scripts-v1';

// Scripts que o app.js captura no topo (window.Lumeris*) — precisam existir antes.
const CORE_SCRIPTS = [
  '/legacy/proposal-engine.js',
  '/legacy/person-identity.js',
  '/legacy/sync-confirmation.js',
  '/legacy/crm-ranking.js',
  '/legacy/lss-insurance.js',
].map((src) => `${src}?v=${encodeURIComponent(APP_BUILD)}`);

// Só necessários para geração de propostas/PDF — carregados sob demanda.
const DEFERRED_SCRIPTS = [
  '/assets/vendor/pdf-lib.min.js',
  '/legacy/proposal-pdf.js',
].map((src) => `${src}?v=${encodeURIComponent(APP_BUILD)}`);

const APP_SCRIPT = `/legacy/app.js?v=${encodeURIComponent(APP_BUILD)}`;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[data-lumeris-src="${src}"]`)) return resolve();
    const script = document.createElement('script');
    script.src = src;
    // async=true permite paralelismo; ordem de dependência é garantida pelo await em etapas
    script.async = true;
    script.dataset.lumerisSrc = src;
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Falha ao carregar ${src}`));
    document.body.appendChild(script);
  });
}

function loadScriptsParallel(list) {
  return Promise.all(list.map((src) => loadScript(src)));
}

/** Carrega pdf-lib + proposal-pdf na primeira vez que uma proposta for gerada. */
async function ensureProposalPdfReady() {
  if (window.__lumerisProposalPdfReady) return;
  if (!window.__lumerisProposalPdfPromise) {
    window.__lumerisProposalPdfPromise = loadScriptsParallel(DEFERRED_SCRIPTS)
      .then(() => { window.__lumerisProposalPdfReady = true; })
      .catch((err) => {
        window.__lumerisProposalPdfPromise = null;
        throw err;
      });
  }
  return window.__lumerisProposalPdfPromise;
}

export default function App() {
  const loaded = useRef(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;

    window.LumerisReadXlsxFile = (file, options = {}) => {
      const { sheet, ...readOptions } = options || {};
      return readSheet(file, sheet, readOptions);
    };
    window.LumerisParseStockXlsxFile = readStockXlsxFile;
    window.LumerisEnsureProposalPdf = ensureProposalPdfReady;

    (async () => {
      try {
        // 1) Núcleo em paralelo (sem pdf-lib de 525KB bloqueando)
        await loadScriptsParallel(CORE_SCRIPTS);
        // 2) app.js depende dos globals acima
        await loadScript(APP_SCRIPT);
        // 3) PDF em background (não bloqueia a UI)
        loadScriptsParallel(DEFERRED_SCRIPTS)
          .then(() => { window.__lumerisProposalPdfReady = true; })
          .catch((e) => console.warn('Scripts de PDF adiados falharam (serão retentados sob demanda):', e));
      } catch (e) {
        console.error(e);
        setError(e.message || 'Falha ao iniciar a aplicação.');
      }
    })();

    return () => {};
  }, []);

  if (error) {
    return (
      <div className="react-bootstrap-error">
        <h1>Lumeris ERP</h1>
        <p>{error}</p>
      </div>
    );
  }

  return (
    <>
      <LoginScreen />
      <MaintenanceScreen />
      <AppLayout />
      <LegacyOverlays />
    </>
  );
}
