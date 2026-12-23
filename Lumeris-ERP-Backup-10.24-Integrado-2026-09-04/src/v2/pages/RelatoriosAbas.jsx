// Relatórios de entrega mensal (26/11/2026): quatro relatórios em abas. O DRE Financeiro tem, dentro dele, a DRE gerencial,
// o Painel executivo, o Relatório semanal/mensal e os KPIs (cada um continua sendo uma página: painel, relatorio, dre, kpis).
import { useCallback, useContext, useMemo, useState } from 'react'
import { Ctx } from '../lib'
import { Icon, Tabs } from '../components/ui'
import Comercial from './Comercial'
import Dre from './Dre'
import DreContabil from './DreContabil'
import { EstoqueRelatorio } from './Estoque'
import Kpis from './Kpis'
import Painel from './Painel'
import Planejamento from './Planejamento'
import RelatorioPeriodo from './RelatorioPeriodo'
import '../relatorios.css'

// 30/11/2026: impressão em todos os relatórios. O botão some no papel; o título só aparece no papel.
export function BotaoImprimir() {
  return <button className="btn" onClick={() => window.print()}><Icon n="print" /> Imprimir / PDF</button>
}
export function TituloImpressao({ children }) {
  return <h1 className="so-impressao">{children}</h1>
}

export const RELATORIOS = [
  ['comercial', 'Comercial'],
  ['financeiro', 'DRE Financeiro'],
  ['dre_contabil', 'DRE Contábil'],
  ['planejamento', 'Fluxo de Planejamento'],
  ['estoque_controle', 'Estoque'],                // 4/12/2026: o controle financeiro do estoque (saiu das Análises do Estoque)
]
export const FINANCEIRO = [
  ['dre', 'DRE'],
  ['painel', 'Painel executivo'],
  ['relatorio', 'Relatório semanal / mensal'],
  ['kpis', 'KPIs'],
]
const EH_FIN = new Set(FINANCEIRO.map((r) => r[0]))
export const EH_RELATORIO = new Set(['comercial', 'dre_contabil', 'planejamento', 'estoque_controle', ...EH_FIN])

export function AbasRelatorios({ atual }) {
  const { go } = useContext(Ctx)
  const grupo = EH_FIN.has(atual) ? 'financeiro' : atual
  return <div className="rel-abas">
    <Tabs tabs={RELATORIOS} value={grupo} onChange={(k) => go(k === 'financeiro' ? 'dre' : k)} />
    {grupo === 'financeiro' && <div style={{ marginTop: 6 }}><Tabs tabs={FINANCEIRO} value={atual} onChange={go} /></div>}
  </div>
}

const TELAS = {
  comercial: Comercial, dre: Dre, painel: Painel, relatorio: RelatorioPeriodo, kpis: Kpis,
  dre_contabil: DreContabil, planejamento: Planejamento, estoque_controle: EstoqueRelatorio,
}

// No menu do site é uma tela só: a aba fica guardada aqui e as telas continuam navegando com go('dre'), go('relatorio')…
export default function RelatoriosAbas() {
  const app = useContext(Ctx)
  const [pg, setPg] = useState(() => { try { const k = sessionStorage.getItem('aba_relatorios'); return TELAS[k] ? k : 'comercial' } catch { return 'comercial' } })
  const { go: sair } = app
  const go = useCallback((k, ...resto) => {
    if (!TELAS[k]) return sair(k, ...resto)
    try { sessionStorage.setItem('aba_relatorios', k) } catch { /* sem armazenamento: só não lembra a aba */ }
    setPg(k)
  }, [sair])
  const ctx = useMemo(() => ({ ...app, go, navegar: go }), [app, go])
  const Tela = TELAS[pg]
  return <Ctx.Provider value={ctx}><AbasRelatorios atual={pg} /><Tela /></Ctx.Provider>
}
