// 21/12/2026: janela da TV do escritório (Rank de vendas › TV mês / TV ano).
// Abre em #tv/mes/AAAA-MM ou #tv/ano/AAAA, em tela cheia, sem o menu da App 1,
// e lê o ranking do CRM novo (crm/rank/tv). Usa o mesmo login (cookie) da janela principal.
import { useEffect, useState } from 'react'
import '@fontsource/montserrat/latin-400.css'
import '@fontsource/montserrat/latin-700.css'
import '@fontsource/montserrat/latin-800.css'
import '@fontsource/montserrat/latin-900.css'
import './styles.css'
import './tema-oficial.css'
import './modulos-oficial.css'
import './v2-extra.css'
import TvRanking from './pages/TvRanking'

export default function TvJanela() {
  const [rota, setRota] = useState(window.location.hash.slice(1))
  useEffect(() => {
    const mudou = () => setRota(window.location.hash.slice(1))
    window.addEventListener('hashchange', mudou)
    return () => window.removeEventListener('hashchange', mudou)
  }, [])
  return <div className="v2-app">{rota.startsWith('tv/') && <TvRanking rota={rota} />}</div>
}
