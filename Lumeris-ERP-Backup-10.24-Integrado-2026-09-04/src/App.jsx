import React, { useEffect, useRef, useState } from 'react';
import { readSheet } from 'read-excel-file/browser';
import { readStockXlsxFile } from './utils/stockXlsxReader';
import LoginScreen from './components/auth/LoginScreen';
import MaintenanceScreen from './components/auth/MaintenanceScreen';
import AppLayout from './components/layout/AppLayout';
import LegacyOverlays from './components/overlays/LegacyOverlays';
//teste
const APP_BUILD = typeof __LUMERIS_LEGACY_BUILD__ !== 'undefined' ? __LUMERIS_LEGACY_BUILD__ : '2026-12-10-global-client-project-search-v1';
const LEGACY_SCRIPTS = ['/assets/vendor/pdf-lib.min.js','/legacy/proposal-engine.js','/legacy/proposal-pdf.js','/legacy/person-identity.js','/legacy/sync-confirmation.js','/legacy/crm-ranking.js','/legacy/lss-insurance.js','/legacy/app.js'].map((src)=>`${src}?v=${encodeURIComponent(APP_BUILD)}`);
function loadScript(src) { return new Promise((resolve,reject)=>{ if(document.querySelector(`script[data-lumeris-src="${src}"]`)) return resolve(); const script=document.createElement('script'); script.src=src; script.async=false; script.dataset.lumerisSrc=src; script.onload=resolve; script.onerror=()=>reject(new Error(`Falha ao carregar ${src}`)); document.body.appendChild(script); }); }
export default function App() {
  const loaded=useRef(false); const [error,setError]=useState('');
  useEffect(()=>{ if(loaded.current) return; loaded.current=true; window.LumerisReadXlsxFile=(file, options={})=>{ const { sheet, ...readOptions }=options||{}; return readSheet(file, sheet, readOptions); }; window.LumerisParseStockXlsxFile=readStockXlsxFile;
    (async()=>{ try {
      for(const src of LEGACY_SCRIPTS) await loadScript(src);
    } catch(e){ console.error(e); setError(e.message||'Falha ao iniciar a aplicação.'); }})();
    return()=>{}; },[]);
  if(error) return <div className="react-bootstrap-error"><h1>Lumeris ERP</h1><p>{error}</p></div>;
  return <><LoginScreen/><MaintenanceScreen/><AppLayout/><LegacyOverlays/></>;
}
