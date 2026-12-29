import React, { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './modern.css';
import './lumeris-reference.css';
import './layout-fixes.css';
import './dark-theme.css';
import './components/overlays/LegacyOverlays.css';
import './remodelacao-visual.css';
import './campos-legiveis.css';
import './lumerinho-contexto.js';
import './acessos.js';
import './v2/lib/busca.js';   // busca inteligente também para as telas antigas (window.LumerisBusca)

// 21/12/2026: #tv/... abre só a TV de vendas (tela cheia), sem carregar a App 1.
const TvJanela = lazy(() => import('./v2/TvJanela'));
const ehTv = window.location.hash.startsWith('#tv/');
createRoot(document.getElementById('root')).render(ehTv ? <Suspense fallback={null}><TvJanela /></Suspense> : <App />);
