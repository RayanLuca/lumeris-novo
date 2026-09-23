import React, { useEffect, useRef, useState } from 'react';
import readXlsxFile from 'read-excel-file/browser';
import LoginScreen from './components/auth/LoginScreen';
import MaintenanceScreen from './components/auth/MaintenanceScreen';
import AppLayout from './components/layout/AppLayout';
import LegacyOverlays from './components/overlays/LegacyOverlays';
//teste
const APP_BUILD = '3.4.0-project-overview-finance-unified';
const LEGACY_SCRIPTS = ['/api-service.js','/assets/vendor/pdf-lib.min.js','/legacy/proposal-engine.js','/legacy/proposal-pdf.js','/legacy/person-identity.js','/legacy/sync-confirmation.js','/legacy/crm-ranking.js','/legacy/app.js'].map((src)=>`${src}?v=${encodeURIComponent(APP_BUILD)}`);
function loadScript(src) { return new Promise((resolve,reject)=>{ if(document.querySelector(`script[data-lumeris-src="${src}"]`)) return resolve(); const script=document.createElement('script'); script.src=src; script.async=false; script.dataset.lumerisSrc=src; script.onload=resolve; script.onerror=()=>reject(new Error(`Falha ao carregar ${src}`)); document.body.appendChild(script); }); }
export default function App() {
  const loaded=useRef(false); const [error,setError]=useState('');
  useEffect(()=>{ if(loaded.current) return; loaded.current=true; window.LumerisReadXlsxFile=readXlsxFile;
    (async()=>{ try {
      const nativeFetch = window.fetch.bind(window);
      window.fetch = (input, init = {}) => {
        const url = typeof input === 'string' ? input : input?.url || '';
        const sameOriginApi = url.startsWith('/api/') || url.startsWith(window.location.origin + '/api/');
        const token = localStorage.getItem('lumeris-access-token') || sessionStorage.getItem('lumeris-access-token') || '';
        // Mantém compatibilidade com rotinas legadas que ainda consultam sessionStorage.
        if (token && !sessionStorage.getItem('lumeris-access-token')) {
          try { sessionStorage.setItem('lumeris-access-token', token); } catch (_) {}
        }
        if (!sameOriginApi || !token) return nativeFetch(input, init);
        const headers = new Headers(init.headers || (typeof input !== 'string' ? input.headers : undefined) || {});
        headers.set('Authorization', `Bearer ${token}`);
        return nativeFetch(input, { ...init, headers });
      };
      for(const src of LEGACY_SCRIPTS) await loadScript(src);
    } catch(e){ console.error(e); setError(e.message||'Falha ao iniciar a aplicação.'); }})();
    return()=>{}; },[]);
  if(error) return <div className="react-bootstrap-error"><h1>Lumeris ERP</h1><p>{error}</p></div>;
  return <><LoginScreen/><MaintenanceScreen/><AppLayout/><LegacyOverlays/></>;
}
