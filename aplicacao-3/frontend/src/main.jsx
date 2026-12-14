import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
// fonte Montserrat embutida no build (funciona offline): só latin + latin-ext, pesos usados no sistema
import '@fontsource/montserrat/latin-400.css'
import '@fontsource/montserrat/latin-ext-400.css'
import '@fontsource/montserrat/latin-500.css'
import '@fontsource/montserrat/latin-ext-500.css'
import '@fontsource/montserrat/latin-600.css'
import '@fontsource/montserrat/latin-ext-600.css'
import '@fontsource/montserrat/latin-700.css'
import '@fontsource/montserrat/latin-ext-700.css'
import '@fontsource/montserrat/latin-800.css'
import '@fontsource/montserrat/latin-ext-800.css'
import '@fontsource/montserrat/latin-900.css'
import '@fontsource/montserrat/latin-ext-900.css'
import './styles.css'
// visual do ERP oficial (Lumeris ERP Integrado): carregado por último, só aparência; apagando esta linha volta o visual antigo
import './tema-oficial.css'
import './modulos-oficial.css'
// tema escuro do ERP oficial (botão lua/sol no topo): só vale com <html data-theme="dark">
import './tema-escuro.css'
import { ligarImpressao } from './lib/impressao'

// aplica o tema escolhido antes da primeira pintura (sem piscar branco ao abrir)
try { document.documentElement.dataset.theme = localStorage.getItem('lumeris-theme') === 'dark' ? 'dark' : 'light' } catch { /* ok */ }
ligarImpressao()
createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>)
