import React, { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import readXlsxFile from 'read-excel-file/browser';
import LoginScreen from './components/auth/LoginScreen';
import MaintenanceScreen from './components/auth/MaintenanceScreen';
import AppLayout from './components/layout/AppLayout';
import LegacyOverlays from './components/overlays/LegacyOverlays';

const APP_BUILD = '4.0.0-stable-node';
const API_ORIGIN = String(import.meta.env.VITE_API_ORIGIN || '').replace(/\/$/, '');
const LEGACY_SCRIPTS = ['/api-service.js','/assets/vendor/pdf-lib.min.js','/legacy/proposal-engine.js','/legacy/proposal-pdf.js','/legacy/person-identity.js','/legacy/sync-confirmation.js','/legacy/crm-ranking.js','/legacy/app.js'].map((src)=>`${src}?v=${encodeURIComponent(APP_BUILD)}`);
function loadScript(src) { return new Promise((resolve,reject)=>{ if(document.querySelector(`script[data-lumeris-src="${src}"]`)) return resolve(); const script=document.createElement('script'); script.src=src; script.async=false; script.dataset.lumerisSrc=src; script.onload=resolve; script.onerror=()=>reject(new Error(`Falha ao carregar ${src}`)); document.body.appendChild(script); }); }
export default function App() {
  const loaded=useRef(false); const [error,setError]=useState('');
  useEffect(()=>{ if(loaded.current) return; loaded.current=true; window.LumerisReadXlsxFile=readXlsxFile; let socket;
    (async()=>{ try {
      const nativeFetch = window.fetch.bind(window);
      window.fetch = (input, init = {}) => {
        const url = typeof input === 'string' ? input : input?.url || '';
        const sameOriginApi = url.startsWith('/api/') || url.startsWith(window.location.origin + '/api/') || (API_ORIGIN && url.startsWith(API_ORIGIN + '/api/'));
        const requestInput = API_ORIGIN && url.startsWith('/api/') ? API_ORIGIN + url : input;
        const token = sessionStorage.getItem('lumeris-access-token') || '';
        if (!sameOriginApi || !token) return nativeFetch(requestInput, init);
        const headers = new Headers(init.headers || (typeof input !== 'string' ? input.headers : undefined) || {});
        headers.set('Authorization', `Bearer ${token}`);
        return nativeFetch(requestInput, { ...init, headers });
      };
      for(const src of LEGACY_SCRIPTS) await loadScript(src); socket=io(API_ORIGIN || undefined,{path:'/realtime',transports:['websocket','polling'],auth:{token:sessionStorage.getItem('lumeris-access-token')||''},reconnection:true,reconnectionDelay:1000,reconnectionDelayMax:10000,timeout:10000});
      socket.on('connect',()=>window.dispatchEvent(new CustomEvent('lumeris:realtime-status',{detail:{connected:true,socketId:socket.id}})));
      socket.on('disconnect',(reason)=>window.dispatchEvent(new CustomEvent('lumeris:realtime-status',{detail:{connected:false,reason}})));
      socket.on('connect_error',(error)=>window.dispatchEvent(new CustomEvent('lumeris:realtime-status',{detail:{connected:false,error:error?.message||'connection_error'}})));
      socket.io.on('reconnect',()=>window.dispatchEvent(new CustomEvent('lumeris:realtime-status',{detail:{connected:true,socketId:socket.id,reconnected:true}})));
      socket.on('state:changed',(detail)=>window.dispatchEvent(new CustomEvent('lumeris:remote-update',{detail})));
      socket.on('state:heartbeat',(detail)=>window.dispatchEvent(new CustomEvent('lumeris:remote-update',{detail:{...detail,heartbeat:true}})));
      socket.on('realtime:ready',(detail)=>window.dispatchEvent(new CustomEvent('lumeris:realtime-ready',{detail})));
      socket.on('activity:event',(detail)=>window.dispatchEvent(new CustomEvent('lumeris:activity',{detail})));
      socket.on('presence:changed',(detail)=>window.dispatchEvent(new CustomEvent('lumeris:presence',{detail})));
      socket.on('record:locked',(detail)=>window.dispatchEvent(new CustomEvent('lumeris:record-lock',{detail})));
      socket.on('record:unlocked',(detail)=>window.dispatchEvent(new CustomEvent('lumeris:record-unlock',{detail})));
      const onAuthenticated = (event) => { socket.auth = { token: event.detail?.token || sessionStorage.getItem('lumeris-access-token') || '' }; socket.disconnect().connect(); };
      const onLoggedOut = () => socket.disconnect();
      window.addEventListener('lumeris:authenticated', onAuthenticated);
      window.addEventListener('lumeris:logged-out', onLoggedOut);
      const emitAck = (event, payload) => new Promise((resolve) => socket.emit(event, payload, resolve));
      window.LumerisCollaboration = {
        acquire: (resourceType, resourceId, actor = {}) => emitAck('lock:acquire', { resourceType, resourceId, ...actor }),
        release: (resourceType, resourceId) => emitAck('lock:release', { resourceType, resourceId }),
        presence: (actor = {}) => emitAck('presence:update', actor),
      };
    } catch(e){ console.error(e); setError(e.message||'Falha ao iniciar a aplicação.'); }})();
    return()=>{ delete window.LumerisCollaboration; socket?.disconnect(); }; },[]);
  if(error) return <div className="react-bootstrap-error"><h1>Lumeris ERP</h1><p>{error}</p></div>;
  return <><LoginScreen/><MaintenanceScreen/><AppLayout/><LegacyOverlays/></>;
}
