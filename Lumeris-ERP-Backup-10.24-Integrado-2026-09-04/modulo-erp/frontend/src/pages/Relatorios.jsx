// Relatórios de entrega mensal (26/11/2026): quatro relatórios em abas. O DRE Financeiro tem, dentro dele, a DRE gerencial,
// o Painel executivo, o Relatório semanal/mensal e os KPIs (cada um continua sendo uma página: painel, relatorio, dre, kpis).
import { useContext } from 'react'
import { Ctx } from '../lib'
import { Icon, Tabs } from '../components/ui'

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
  ['controller', 'Análise Controller'],          // 30/11/2026: só o administrador vê (pages/Controller.jsx)
]
export const FINANCEIRO = [
  ['dre', 'DRE'],
  ['painel', 'Painel executivo'],
  ['relatorio', 'Relatório semanal / mensal'],
  ['kpis', 'KPIs'],
]
const EH_FIN = new Set(FINANCEIRO.map((r) => r[0]))
export const EH_RELATORIO = new Set(['comercial', 'dre_contabil', 'planejamento', 'estoque_controle', 'controller', ...EH_FIN])

// permitidas: páginas liberadas ao funcionário (acesso por funcionário, 27/11/2026); sem ela, todas.
// admin: a Análise Controller só aparece para o administrador (o servidor também recusa os outros).
export function AbasRelatorios({ atual, permitidas, admin }) {
  const { go } = useContext(Ctx)
  const grupo = EH_FIN.has(atual) ? 'financeiro' : atual
  const tabs = (permitidas ? RELATORIOS.filter(([k]) => permitidas.has(k === 'financeiro' ? 'dre' : k)) : RELATORIOS)
    .filter(([k]) => k !== 'controller' || admin)
  return <div className="rel-abas">
    <Tabs tabs={tabs} value={grupo} onChange={(k) => go(k === 'financeiro' ? 'dre' : k)} />
    {grupo === 'financeiro' && <div style={{ marginTop: 6 }}><Tabs tabs={FINANCEIRO} value={atual} onChange={go} /></div>}
  </div>
}
