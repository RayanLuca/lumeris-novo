// Telas da Aplicação 2 dentro do layout da Aplicação 1 (versão unificada).
//
// Como funciona:
// - Cada tela é uma <section className="view v2-app" id="v2-<nome>">, no mesmo
//   padrão das telas da Aplicação 1: quem troca a seção ativa e o título é o
//   legacy (public/legacy/app.js, setView), que captura .nav-item/.view na
//   carga — por isso TODAS as seções nascem no DOM, mesmo vazias.
// - Só a tela ativa é montada (como na Aplicação 2, que montava uma página por
//   vez); sair da tela desmonta e voltar recarrega os dados dela.
// - Um login só: depois do login da Aplicação 1 (evento lumeris:authenticated,
//   ou sessão já restaurada ao abrir), busca /api/v2/sessao e /api/v2/meta uma
//   vez e monta o mesmo contexto (Ctx/useApp) que as páginas esperam.
// - go(pagina) traduz a navegação interna da Aplicação 2 (ex.: go('pagar'),
//   go('fiscal_emitidas')) para a view correspondente do menu unificado.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, cap, Ctx, MESES_LONGOS } from './lib'
import { SCHEMAS } from './schemas'
import CrudPage from './components/CrudPage'
import { ligarImpressao } from './impressao'
import CustosBanner from './components/CustosBanner'
import Agenda from './pages/Agenda'
import { AvisosAgenda } from './components/TratarAgenda'
import Crm from './pages/Crm'
import { Avisos, Obras, Vendas } from './pages/Operacao'
import RankVendas from './pages/RankVendas'
import StatusProjetos from './pages/StatusProjetos'
import Precificacao from './pages/Precificacao'
import KitsProposta from './pages/KitsProposta'
import Instalacoes from './pages/Instalacoes'
import Estoque, { EstoqueRelatorio } from './pages/Estoque'
import Produtos from './pages/Produtos'
import Fornecedores from './pages/Fornecedores'
import VisitasTecnicas from './pages/VisitasTecnicas'
import { AvisosVisita } from './components/VisitaTecnica'
import Entregas from './pages/Entregas'
import Presenca from './pages/Presenca'
import Projeto360 from './pages/Projeto360'
import Conciliacao from './pages/Conciliacao'
import ContasLista from './pages/ContasLista'
import Extrato from './pages/Extrato'
import FluxoCaixa from './pages/FluxoCaixa'
import BancoConfig from './pages/BancoConfig'
import { FiscalConfig, FiscalEmitidas, FiscalPainel, FiscalRecebidas } from './pages/Fiscal'
import Rh from './pages/Rh'
import FolhaPagamento from './pages/FolhaPagamento'
import Relatorios from './pages/RelatoriosAbas'
import ClientesFiscais from './pages/Clientes'
import AcompanhamentoProjeto from './pages/AcompanhamentoProjeto'
import Bonificacao from './pages/Bonificacao'
import Parametros from './pages/Parametros'
// fonte Montserrat embutida no build (mesma da Aplicação 2, funciona offline)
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
import './tema-oficial.css'
import './modulos-oficial.css'
import './tema-escuro.css'
import './v2-extra.css'

ligarImpressao()

// página da Aplicação 2 -> view do menu unificado (ids únicos, prefixo v2-)
export const V2_VIEWS = {
  crm: 'v2-crm',          // 21/12/2026: o CRM do menu é o da Aplicação 2 (página da oportunidade em 6 passos)
  // 21/12/2026: Rank de vendas, Status Vendas e Vendas leem o CRM novo (a ponte já traz o que veio da App 1)
  rankvendas: 'v2-rankvendas',
  statusvendas: 'v2-statusvendas',
  vendas: 'v2-vendas',
  statuskit: 'v2-statuskit',
  visaogeral: 'v2-visaogeral',   // 21/12/2026: Visualização Geral = status dos projetos da v2
  agenda: 'v2-agenda',
  avisos: 'v2-avisos',
  precificacao: 'v2-precificacao',
  kits: 'v2-kits',                 // 28/12/2026: Configurações › Cadastro Kits Proposta
  instalacoes: 'v2-instalacoes',
  estoque: 'v2-estoque',
  produtos: 'v2-produtos',
  fornecedores: 'v2-fornecedores',
  visitas: 'v2-visitas',           // 30/12/2026: pedidos que vêm da coluna Visita técnica do CRM
  entregas: 'v2-entregas',
  presenca: 'v2-presenca',
  projeto360: 'v2-projeto360',
  instalacao: 'v2-instalacao',
  manutencao: 'v2-manutencao',
  seguro: 'v2-seguro',
  monitoramento: 'v2-monitoramento',
  continua: 'v2-preventiva',
  clientes_fiscais: 'v2-clientes-fiscais',
  conciliacao: 'v2-conciliacao',
  pagar: 'v2-pagar',
  receber: 'v2-receber',
  extrato: 'v2-extrato',
  custos: 'v2-custos',
  fluxo: 'v2-fluxo',
  banco_config: 'v2-banco-config',
  fiscal: 'v2-fiscal',
  fiscal_emitidas: 'v2-fiscal-emitidas',
  fiscal_recebidas: 'v2-fiscal-recebidas',
  fiscal_config: 'v2-fiscal-config',
  rh: 'v2-rh',
  folha: 'v2-folha',
  relatorios: 'v2-relatorios',
  bonificacao: 'v2-bonificacao',
  parametros: 'v2-parametros',
  // fora do menu, mas alcançável de dentro das telas (Estoque -> relatório)
  estoque_controle: 'v2-estoque-controle',
}
// páginas que na Aplicação 2 tinham o filtro de visão/ano/fechamento no topo
const COM_FILTRO = new Set(['relatorios', 'projeto360', 'instalacao', 'manutencao', 'seguro', 'monitoramento', 'continua', 'custos', 'pagar', 'receber', 'conciliacao', 'extrato', 'fluxo'])
// telas do bloco Banco: além de Total/Iluminar/Lumeris, têm "Sem empresa"
const BANCO = new Set(['custos', 'pagar', 'receber', 'conciliacao', 'extrato', 'fluxo'])
// aba liberada -> páginas dela (mesmo mapa do App.jsx da Aplicação 2)
const PAGINAS_ABA = { financeiro: ['dre', 'painel', 'relatorio', 'kpis', 'relatorios'], rh: ['rh', 'folha', 'bonus', 'bonificacao'], folha: ['folha', 'bonus', 'bonificacao'], estoque: ['estoque', 'produtos', 'fornecedores'], campo: ['entregas'], parametros: ['parametros'] }
const soVer = (u, pg) => {
  if (!u || u.tipo !== 'operacional' || !(u.abas_ver || []).length) return false
  const donas = (u.abas || []).filter((a) => (PAGINAS_ABA[a] || [a]).includes(pg))
  return donas.length > 0 && donas.every((a) => u.abas_ver.includes(a))
}

export default function V2App() {
  const [sessao, setSessao] = useState(null) // {papel, usuario?} de /api/v2/sessao
  const [meta, setMeta] = useState(null)
  const [erro, setErro] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const [visao, setVisao] = useState(() => { try { return localStorage.getItem('visao') || 'TOTAL' } catch { return 'TOTAL' } })
  const [custosMes, setCustosMes] = useState(true)
  const [ativa, setAtiva] = useState('') // view v2-* aberta agora ('' = nenhuma)
  const [rotaInstalacoes, setRotaInstalacoes] = useState('instalacoes')
  const [rotaCrm, setRotaCrm] = useState('crm')
  const [rotaVisao, setRotaVisao] = useState('obras')
  const [abrirProjeto, setAbrirProjeto] = useState(null) // {pagina, id}: abrir direto dentro do projeto (vindo de Clientes e serviços)
  const [acompanhamento, setAcompanhamento] = useState(null) // {tab, id}: acompanhamento sem financeiro, dentro da view de Clientes
  const carregando = useRef(false)

  const papelRef = useRef(null)
  // as páginas leem meta.papel (na Aplicação 2 ele vinha no meta); aqui vem da sessão
  const reloadMeta = useCallback(() => api('meta').then((m) => setMeta({ ...m, papel: papelRef.current })), [])
  const carregar = useCallback(async () => {
    if (carregando.current) return
    carregando.current = true
    try {
      // Sessão e meta em paralelo: a meta não depende da sessão
      // (o papel é mesclado depois), então não espera uma pela outra.
      const [s, m] = await Promise.all([
        api('sessao'),
        api('meta').catch(() => null),
      ])
      setSessao(s)
      papelRef.current = s?.papel || null
      if (s && s.papel) {
        setErro('')
        if (m) setMeta({ ...m, papel: papelRef.current })
        else await reloadMeta()
      }
    } catch (e) {
      // sem login ainda (401) é o estado normal antes de entrar; o evento
      // lumeris:authenticated chama de novo. Outro erro aparece na tela.
      if (!/401|não autenticado|nao autenticado|sess/i.test(e.message || '')) setErro(e.message)
    } finally { carregando.current = false }
  }, [reloadMeta])

  useEffect(() => {
    carregar() // sessão restaurada ao abrir a página
    if ((document.body.dataset.view || '').startsWith('v2-')) setAtiva(document.body.dataset.view)
    const aoEntrar = () => carregar()
    const aoSair = () => { setSessao(null); setMeta(null); setErro('') }
    const aoTrocarView = (e) => setAtiva(e.detail?.view || '')
    const aoRota = (e) => {
      if (e.detail?.pagina === 'instalacoes') setRotaInstalacoes(e.detail.rota || 'instalacoes')
      if (e.detail?.pagina === 'crm') { setRotaCrm(e.detail.rota || 'crm'); window.scrollTo(0, 0) }
      if (e.detail?.pagina === 'visaogeral') setRotaVisao(e.detail.rota || 'obras')
    }
    window.addEventListener('lumeris:authenticated', aoEntrar)
    window.addEventListener('lumeris:logged-out', aoSair)
    window.addEventListener('lumeris:v2-view', aoTrocarView)
    window.addEventListener('lumeris:v2-rota', aoRota)
    return () => {
      window.removeEventListener('lumeris:authenticated', aoEntrar)
      window.removeEventListener('lumeris:logged-out', aoSair)
      window.removeEventListener('lumeris:v2-view', aoTrocarView)
      window.removeEventListener('lumeris:v2-rota', aoRota)
    }
  }, [carregar])

  const bump = useCallback(() => setRefreshKey((k) => k + 1), [])
  const go = useCallback((p) => {
    let pagina = String(p || '').split('/')[0]
    if (pagina === 'contas') pagina = 'receber'
    if (['dre', 'painel', 'relatorio', 'kpis', 'comercial'].includes(pagina)) pagina = 'relatorios'
    if (pagina === 'bonus') pagina = 'bonificacao'
    if (pagina === 'seguros') pagina = 'seguro'
    if (pagina === 'clientes') pagina = 'clientes_fiscais'   // 21/12/2026: Clientes do menu é o cadastro único da v2
    // telas que continuam sendo as da Aplicação 1
    const app1 = { dashboard: 'dashboard', resumo: 'dashboard' }
    // 'dados' (Dados e backup da App 2) não é tela na unificada: backup é
    // o Exportar/Importar do menu lateral (arquivo completo App 1 + v2,
    // importar só administrador). Aponta para lá com instrução clara.
    if (pagina === 'dados') {
      window.alert('Dados e backup: use "Exportar backup" ou "Importar backup" no menu lateral. O arquivo exportado já inclui os módulos novos; importar backup é só para administradores.')
      const btn = document.querySelector('#exportJson')
      if (btn) { btn.scrollIntoView({ block: 'center' }); btn.focus() }
      return
    }
    // acompanhamento/<tab>/<id>: mora na view de Clientes (mesma permissão
    // de quem selecionou o projeto lá); voltar restaura busca/página.
    if (pagina === 'acompanhamento') {
      const [, tab, id] = String(p).split('/')
      if (tab && /^\d+$/.test(id || '')) {
        setAcompanhamento({ tab, id: Number(id) })
        if (typeof window.LumerisSetView === 'function') window.LumerisSetView('v2-clientes-fiscais')
        window.scrollTo(0, 0)
      }
      return
    }
    if (pagina === 'clientes_fiscais' || pagina === 'clientes') setAcompanhamento(null)
    const view = V2_VIEWS[pagina] || app1[pagina]
    if (!view) return
    if (pagina === 'instalacoes') setRotaInstalacoes('instalacoes')
    if (pagina === 'crm') setRotaCrm(String(p).startsWith('crm/') ? String(p) : 'crm')
    // 'instalacao/123' etc.: a tela de destino abre o registro 123 já dentro dele
    const idProjeto = String(p || '').split('/')[1]
    if (['instalacao', 'manutencao', 'continua', 'seguro', 'monitoramento'].includes(pagina) && /^\d+$/.test(idProjeto || ''))
      setAbrirProjeto({ pagina, id: Number(idProjeto) })
    if (typeof window.LumerisSetView === 'function') window.LumerisSetView(view)
    else document.querySelector(`.nav-item[data-view="${view}"]`)?.click()
  }, [])
  const changeVisao = (v) => { setVisao(v); try { localStorage.setItem('visao', v) } catch { /* ok */ } }
  async function mudarParam(k, v) { await api('params', { method: 'PUT', body: { [k]: v } }); await reloadMeta(); bump() }

  const paginaAtiva = Object.keys(V2_VIEWS).find((k) => V2_VIEWS[k] === ativa) || ''
  const visaoEf = visao === 'SEM' && !BANCO.has(paginaAtiva) ? 'TOTAL' : visao
  const usuario = sessao?.usuario || null
  const ctx = useMemo(() => meta && ({
    meta,
    visao: visaoEf,
    ano: meta.params?.ano,
    mesFech: meta.params?.mes_fechamento,
    refreshKey,
    bump,
    go,
    navegar: go,
    reloadMeta,
    sessao,
    papel: sessao?.papel || null,
    usuario,
    abas: usuario?.abas || [],
    somenteLeitura: soVer(usuario, paginaAtiva),
  }), [meta, visaoEf, refreshKey, bump, go, reloadMeta, sessao, usuario, paginaAtiva])

  const dataCrud = ctx && {
    custos: { ano: ctx.ano, mes: ctx.mesFech, empresa: 'ILUMINAR', status: 'OK' },
    instalacao: { empresa: 'LUMERIS', equipe: 'Terceirizada', status_nf: 'NÃO EMITIDA', status_projeto: 'A INICIAR' },
    manutencao: { empresa: 'LUMERIS', equipe: 'Terceirizada', status_nf: 'NÃO EMITIDA', status_fin: 'EM ANDAMENTO' },
    seguro: { empresa: 'ILUMINAR', status_nf: 'NÃO EMITIDA', numero: 'LSS ', status_fin: 'PROPOSTA' },
    monitoramento: { empresa: 'ILUMINAR', status_nf: 'NÃO EMITIDA', numero: 'IMS ', status_fin: 'PROPOSTA' },
  }
  const crud = (pg) => (
    <CrudPage key={pg} tabela={SCHEMAS[pg].tabela || pg} schema={SCHEMAS[pg]} defaults={dataCrud[pg]}
      abrirId={abrirProjeto && abrirProjeto.pagina === pg ? abrirProjeto.id : null}
      onAbrirConsumido={() => setAbrirProjeto(null)}
      onVoltarOrigem={() => go('clientes')}
      extraBar={pg === 'custos' ? (
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={custosMes} onChange={(e) => setCustosMes(e.target.checked)} /> Só {MESES_LONGOS[ctx.mesFech - 1]}/{ctx.ano}</label>) : null}
      rowsHook={pg === 'custos' && custosMes ? (r) => r.filter((x) => x.ano === ctx.ano && x.mes === ctx.mesFech)
        : SCHEMAS[pg].prefixo ? (r) => r.filter((x) => (SCHEMAS[pg].prefixos || [SCHEMAS[pg].prefixo]).some((pf) => String(x.numero || '').trim().toUpperCase().startsWith(pf))) : undefined} />
  )
  const telas = ctx && {
    crm: <Crm rota={rotaCrm} />,
    rankvendas: <RankVendas />,
    statusvendas: <StatusProjetos consulta />,   // 21/12/2026: espelho só de consulta do Status dos Projetos
    vendas: <Vendas />,
    statuskit: <Obras rota="obras/kit" />,
    visaogeral: <StatusProjetos rota={rotaVisao} />,
    agenda: <Agenda />,
    avisos: <Avisos />,
    precificacao: <Precificacao />,
    kits: <KitsProposta />,
    instalacoes: <Instalacoes rota={rotaInstalacoes} />,
    estoque: <Estoque />,
    produtos: <Produtos />,
    fornecedores: <Fornecedores />,
    visitas: <VisitasTecnicas />,
    entregas: <Entregas />,
    presenca: <Presenca />,
    projeto360: <Projeto360 />,
    instalacao: crud('instalacao'),
    manutencao: crud('manutencao'),
    seguro: crud('seguro'),
    monitoramento: crud('monitoramento'),
    continua: crud('continua'),
    clientes_fiscais: acompanhamento
      ? <AcompanhamentoProjeto tab={acompanhamento.tab} id={acompanhamento.id} onVoltar={() => setAcompanhamento(null)} />
      : <ClientesFiscais />,
    conciliacao: <Conciliacao />,
    pagar: <ContasLista tipo="pagar" />,
    receber: <ContasLista tipo="receber" />,
    extrato: <Extrato />,
    custos: <><CustosBanner />{crud('custos')}</>,
    fluxo: <FluxoCaixa />,
    banco_config: <BancoConfig />,
    fiscal: <FiscalPainel />,
    fiscal_emitidas: <FiscalEmitidas />,
    fiscal_recebidas: <FiscalRecebidas />,
    fiscal_config: <FiscalConfig />,
    rh: <Rh />,
    folha: <FolhaPagamento />,
    relatorios: <Relatorios />,
    bonificacao: <Bonificacao />,
    parametros: <Parametros />,
    estoque_controle: <EstoqueRelatorio />,
  }

  const filtro = (pg) => COM_FILTRO.has(pg) && ctx && (
    <div className="v2-filtro noprint">
      <div className="ctl">
        <span className="seg" role="group" aria-label="Visão">
          {['TOTAL', 'ILUMINAR', 'LUMERIS', ...(BANCO.has(pg) ? ['SEM'] : [])].map((v) => (
            <button key={v} type="button" className={ctx.visao === v ? 'on' : ''} onClick={() => changeVisao(v)}>
              {v === 'TOTAL' ? 'Total' : v === 'SEM' ? 'Sem empresa' : cap(v)}
            </button>
          ))}
        </span>
      </div>
      <div className="ctl">
        <label htmlFor={`v2-ano-${pg}`}>Ano</label>
        <input id={`v2-ano-${pg}`} type="number" style={{ width: 76 }} value={ctx.ano ?? ''}
          onChange={(e) => e.target.value.length === 4 && mudarParam('ano', e.target.value)} />
        <label htmlFor={`v2-mes-${pg}`}>Fechamento</label>
        <select id={`v2-mes-${pg}`} value={ctx.mesFech ?? ''} onChange={(e) => mudarParam('mes_fechamento', e.target.value)}>
          {MESES_LONGOS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
        </select>
      </div>
    </div>
  )

  return (
    <Ctx.Provider value={ctx}>
      {ctx && <AvisosVisita usuario={usuario} go={go} />}
      {ctx && <AvisosAgenda usuario={usuario} go={go} />}
      {Object.entries(V2_VIEWS).map(([pg, view]) => (
        <section key={view} className="view v2-app" id={view}>
          <div className="content">
            {ativa === view && (
              erro ? <div className="err">Não foi possível carregar esta tela: {erro}</div>
                : !ctx ? <div className="empty">Carregando…</div>
                  : <>
                    {soVer(usuario, pg) && <div className="note info" style={{ marginBottom: 12 }}>O seu acesso a esta tela é só para ver. Para mudar alguma coisa, fale com quem libera os acessos.</div>}
                    {filtro(pg)}
                    {telas[pg]}
                  </>
            )}
          </div>
        </section>
      ))}
    </Ctx.Provider>
  )
}
