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
import './styles.css'
import { ligarImpressao } from './lib/impressao'

ligarImpressao()
createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>)
