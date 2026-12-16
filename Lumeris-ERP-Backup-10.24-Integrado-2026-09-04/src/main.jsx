import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './modern.css';
import './lumeris-reference.css';
import './layout-fixes.css';
import './dark-theme.css';
import './components/overlays/LegacyOverlays.css';

createRoot(document.getElementById('root')).render(<App />);
