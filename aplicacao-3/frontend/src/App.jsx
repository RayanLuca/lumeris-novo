import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, cap, Ctx, MESES_LONGOS } from './lib'
import { Icon } from './components/ui'
import CrudPage from './components/CrudPage'
import { SCHEMAS } from './schemas'
import Painel from './pages/Painel'
import Projeto360 from './pages/Projeto360'
import Precificacao from './pages/Precificacao'
import Agenda from './pages/Agenda'
import Relatorio from './pages/Relatorio'
import Dre from './pages/Dre'
import Kpis from './pages/Kpis'
import FluxoCaixa from './pages/FluxoCaixa'
import Extrato from './pages/Extrato'
import CustosBanner from './components/CustosBanner'
import Conciliacao from './pages/Conciliacao'
import BancoConfig from './pages/BancoConfig'
import ContasLista from './pages/ContasLista'
import Parametros from './pages/Parametros'
import Dados from './pages/Dados'
import Estoque, { EstoqueRelatorio } from './pages/Estoque'
import Produtos from './pages/Produtos'
import Fornecedores from './pages/Fornecedores'
import Presenca from './pages/Presenca'
import Rh from './pages/Rh'
import FolhaPagamento from './pages/FolhaPagamento'
import BonusOperacional from './pages/BonusOperacional'
import Clientes from './pages/Clientes'
import Entregas from './pages/Entregas'
import Comercial from './pages/Comercial'
import DreContabil from './pages/DreContabil'
import Planejamento from './pages/Planejamento'
import Controller from './pages/Controller'
import { FiscalConfig, FiscalEmitidas, FiscalPainel, FiscalRecebidas } from './pages/Fiscal'
import { AbasRelatorios, EH_RELATORIO } from './pages/Relatorios'
import { CriarAdmin, Login, TrocarSenha } from './components/Entrada'
import Crm from './pages/Crm'
import { Avisos, Obras, Vendas } from './pages/Operacao'
import Protocolos from './pages/Protocolos'
import StatusProjetos from './pages/StatusProjetos'
import Instalacoes from './pages/Instalacoes'
import RankVendas from './pages/RankVendas'
import TvRanking from './pages/TvRanking'
import Sino from './components/Sino'
import Dashboard from './pages/Dashboard'

const NAV = [
  // "Relatórios" (26/11/2026): Comercial, DRE Financeiro (DRE, Painel, Relatório semanal/mensal, KPIs), DRE Contábil e Fluxo de Planejamento: ver pages/Relatorios.jsx
  // 14/12/2026: Dashboard da Aplicação 1 (separado dos Relatórios); cada área só aparece com acesso à tela de origem
  ['Visão geral', [['dashboard', 'Dashboard', 'kpi'], ['comercial', 'Relatórios', 'kpi']]],
  ['Rotina', [['agenda', 'Agenda e cronograma', 'cal'], ['avisos', 'Comunicação', 'nota']]],
  // ERP único, menu pedido pelo usuário em 7/12/2026: Comercial vende -> Projetos acompanha a obra -> Financeiro cuida do
  // dinheiro do projeto -> Banco paga e recebe. A venda registrada no CRM cai direto em Financeiro e Contas a receber.
  // 8/12/2026: blocos Vendas e Projetos no padrão do ERP oficial. Os status de cada setor e o Rank de vendas são
  // sub-rotas (obras/kit, vendas/ranking...): o acesso por funcionário continua pela aba de cima (obras, vendas, protocolos).
  ['Vendas', [['clientes', 'Clientes', 'users'], ['crm', 'CRM', 'users'], ['vendas/ranking', 'Rank Vendas', 'kpi'], ['vendas', 'Vendas', 'kpi'], ['obras/vendas', 'Status Vendas', 'proj'], ['precificacao', 'Precificação', 'custo']]],
  // 8/12/2026 (organização): Projetos = protocolos (tabela e quadro numa tela), Status dos projetos (kit, instalação e
  // homologação num quadro só, com ficha clicável) e bonificação; Instalação = campo, estoque e presença.
  ['Projetos', [['protocolos', 'Central de Protocolos', 'nota'], ['obras', 'Status dos projetos', 'proj'], ['bonus', 'Bonificação operacional', 'custo']]],
  ['Instalação', [['instalacoes', 'Instalações', 'cal'], ['estoque', 'Estoque', 'box'], ['produtos', 'Produtos', 'box'], ['fornecedores', 'Fornecedores', 'users'],
    ['entregas', 'Entrega técnica', 'nota'], ['presenca', 'Controle de presença', 'cal']]],
  ['Financeiro', [['projeto360', 'Visualizar custos do projeto', 'kpi'], ['instalacao', 'Projetos instalação', 'proj'], ['manutencao', 'Projetos manutenção', 'manut'], ['continua', 'Manutenção Preventiva', 'cont'], ['seguro', 'Seguro', 'seg'], ['monitoramento', 'Monitoramento', 'kpi']]],
  // 2/12/2026: ordem pedida pelo usuário; Configurações (centros de custo, subcategorias, plano, de-para, modelo do mês) só admin/master
  ['Banco', [['conciliacao', 'Conciliação bancária', 'conc'], ['pagar', 'Contas a pagar', 'dre'], ['receber', 'Contas a receber', 'resumo'], ['extrato', 'Extrato de movimentações', 'dados'], ['custos', 'Contas fixas', 'custo'], ['fluxo', 'Fluxo de caixa', 'caixa'], ['banco_config', 'Configurações', 'param']]],
  ['Fiscal', [['fiscal', 'Painel fiscal', 'nota'], ['fiscal_emitidas', 'Notas emitidas', 'nota'], ['fiscal_recebidas', 'Notas recebidas', 'dados'], ['fiscal_config', 'Configuração fiscal', 'param']]],
  // 3/12/2026: Entrega técnica saiu de dentro do Estoque e virou item do menu (aba própria no acesso por funcionário)
  // 4/12/2026: ordem pedida pelo usuário; Produtos e Fornecedores andam junto com o Estoque no acesso por funcionário
  // 4/12/2026: a folha saiu de RH e Pessoas e virou item próprio
  ['Pessoas', [['rh', 'RH e Pessoas', 'users'], ['folha', 'Folha de pagamento', 'custo']]],
  ['Sistema', [['parametros', 'Parâmetros', 'param'], ['dados', 'Dados e backup', 'dados']]],
]
// títulos das sub-rotas do menu (8/12/2026)
const SUBTITULOS = { 'vendas/ranking': 'Rank de vendas', 'obras/vendas': 'Status Vendas', 'protocolos/novo': 'Novo protocolo', 'instalacoes/novo': 'Novo serviço / instalação' }
const TITULOS = { dashboard: 'Dashboard', crm: 'CRM · oportunidades', vendas: 'Vendas e ranking', obras: 'Status dos projetos', protocolos: 'Central de Protocolos', instalacoes: 'Instalações', avisos: 'Comunicação', clientes: 'Cadastro de clientes', comercial: 'Relatório comercial', dre_contabil: 'DRE contábil', planejamento: 'Fluxo de caixa de planejamento', controller: 'Análise Controller',fiscal: 'Painel fiscal', fiscal_emitidas: 'Notas fiscais emitidas', fiscal_recebidas: 'Notas fiscais recebidas', fiscal_config: 'Configuração fiscal', agenda: 'Agenda e cronograma', projeto360: 'Projeto 360°', precificacao: 'Precificação de instalação', painel: 'Painel executivo', relatorio: 'Relatório semanal / mensal', estoque: 'Estoque e Requisições', produtos: 'Produtos', fornecedores: 'Fornecedores', estoque_controle: 'Controle financeiro do estoque', entregas: 'Entrega técnica', presenca: 'Controle de presença', rh: 'RH e Pessoas', folha: 'Folha de pagamento', bonus: 'Bonificação operacional', dre: 'DRE gerencial', kpis: 'KPIs gerenciais', conciliacao: 'Conciliação bancária', banco_config: 'Banco · Configurações', pagar: 'Contas a pagar', receber: 'Contas a receber', extrato: 'Extrato de movimentações', fluxo: 'Fluxo de caixa', parametros: 'Parâmetros', dados: 'Dados e backup', ...Object.fromEntries(Object.entries(SCHEMAS).map(([k, v]) => [k, v.titulo])) }
// versão da tela: se o servidor (janela preta) estiver com outra versão, ele foi aberto antes da atualização
const VERSAO_TELA = '5.0.0'
// acesso pela rede (senha): Estoque, Controle de presença
const NAV_OPERADOR = [['Operação', [['entregas', 'Entrega técnica', 'nota'], ['estoque', 'Estoque e Requisições', 'box'], ['produtos', 'Produtos', 'box'], ['fornecedores', 'Fornecedores', 'users'], ['presenca', 'Controle de presença', 'cal']]]]

// acesso por funcionário (27/11/2026): aba liberada -> páginas da tela. "DRE Financeiro" abre as quatro páginas dele.
// quem tinha RH segue vendo a folha; a bonificação operacional (4/12/2026) anda junto com a folha
// 4/12/2026: Estoque abre Produtos e Fornecedores; Relatórios › Estoque (controle financeiro) é de quem tem Estoque e Contas a pagar
// 8/12/2026: todo login tem agenda; "Vendas e ranking de toda a equipe" abre a tela de Vendas
const PAGINAS_ABA = { financeiro: ['dre', 'painel', 'relatorio', 'kpis'], rh: ['rh', 'folha', 'bonus'], folha: ['folha', 'bonus'], estoque: ['estoque', 'produtos', 'fornecedores'], campo: ['entregas'] }
// aba liberada só para ver (quadro de acessos, 8/12/2026): a página mostra o aviso; o servidor recusa a gravação
const soVer = (u, pg) => {
  if (!u || u.tipo !== 'operacional' || !(u.abas_ver || []).length) return false
  const donas = (u.abas || []).filter((a) => (PAGINAS_ABA[a] || [a]).includes(pg))
  return donas.length > 0 && donas.every((a) => u.abas_ver.includes(a))
}
const paginasLiberadas = (abas) => new Set(abas.flatMap((a) => PAGINAS_ABA[a] || [a]).concat(abas.includes('estoque') && abas.includes('pagar') ? ['estoque_controle'] : [], ['agenda']))

const COM_FILTRO =new Set(['projeto360', 'comercial', 'planejamento', 'controller','painel', 'relatorio', 'dre', 'kpis', 'instalacao', 'manutencao', 'continua', 'seguro', 'monitoramento', 'custos', 'pagar', 'receber', 'conciliacao', 'extrato', 'fluxo'])
// telas do bloco Banco: além de Total/Iluminar/Lumeris, têm a opção "Sem empresa" (lançamentos sem empresa definida)
const BANCO = new Set(['custos', 'pagar', 'receber', 'conciliacao', 'extrato', 'fluxo'])

export default function App() {
  const [page, setPage] = useState(() => { const h = (window.location.hash || '#painel').slice(1); return h === 'contas' ? 'receber' : h })
  const [visao, setVisao] = useState(() => { try { return localStorage.getItem('visao') || 'TOTAL' } catch { return 'TOTAL' } })
  const [meta, setMeta] = useState(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [erro, setErro] = useState('')
  const [custosMes, setCustosMes] = useState(true)
  // barra lateral recolhida (só ícones): lembrada neste computador
  const [mini, setMini] = useState(() => { try { return localStorage.getItem('menuRecolhido') === '1' } catch { return false } })
  const alternaMenu = () => setMini((m) => { try { localStorage.setItem('menuRecolhido', m ? '0' : '1') } catch { /* ok */ } return !m })
  // tema escuro igual ao do ERP oficial (botão lua/sol no topo), lembrado neste computador; main.jsx já aplica antes de abrir
  const [escuro, setEscuro] = useState(() => document.documentElement.dataset.theme === 'dark')
  useEffect(() => {
    document.documentElement.dataset.theme = escuro ? 'dark' : 'light'
    try { localStorage.setItem('lumeris-theme', escuro ? 'dark' : 'light') } catch { /* ok */ }
  }, [escuro])

  const [sessao, setSessao] = useState(undefined)     // {papel: 'admin' | 'master' | 'operador' | 'usuario' | null, local, usuario?}
  const [trocandoSenha, setTrocandoSenha] = useState(false)
  const reloadMeta = useCallback(() => api('meta').then(setMeta), [])
  const verSessao = useCallback(() => api('sessao').then((s) => { setSessao(s); if (s.papel) return reloadMeta() }).catch((e) => setErro(e.message)), [reloadMeta])
  useEffect(() => { verSessao() }, [verSessao])
  useEffect(() => { const h = () => setPage((window.location.hash || '#painel').slice(1)); window.addEventListener('hashchange', h); return () => window.removeEventListener('hashchange', h) }, [])
  const go = useCallback((p) => { if (p === 'contas') p = 'receber'; if (p === 'resumo') p = 'painel'; window.location.hash = p; setPage(p) }, [])
  const bump = useCallback(() => setRefreshKey((k) => k + 1), [])
  const changeVisao = (v) => { setVisao(v); try { localStorage.setItem('visao', v) } catch { /* ok */ } }

  // "Sem empresa" só existe no bloco Banco; nas outras telas vale como Total
  const visaoEf = visao === 'SEM' && !BANCO.has(page) ? 'TOTAL' : visao
  const ctx = useMemo(() => meta && ({ meta, visao: visaoEf, ano: meta.params.ano, mesFech: meta.params.mes_fechamento, refreshKey, bump, go, reloadMeta }), [meta, visaoEf, refreshKey, bump, go, reloadMeta])
  async function sair() { await api('logout', { method: 'POST', body: {} }); setMeta(null); setTrocandoSenha(false); verSessao() }
  if (sessao && !sessao.papel && sessao.criar_admin) return <CriarAdmin onOk={verSessao} />
  if (sessao && !sessao.papel) return <Login onOk={verSessao} />
  if (sessao?.usuario && (sessao.usuario.trocar_senha || trocandoSenha))
    return <TrocarSenha usuario={sessao.usuario} obrigatoria={sessao.usuario.trocar_senha} onSair={sessao.usuario.trocar_senha ? sair : () => setTrocandoSenha(false)}
      onOk={() => { setTrocandoSenha(false); verSessao() }} />
  if (erro) return <div style={{ padding: 40 }}><div className="err">Não foi possível falar com o servidor local: {erro}<br />Verifique se a janela preta do Lumeris Financeiro continua aberta.</div></div>
  if (!ctx) return <div className="empty" style={{ marginTop: 80 }}>Carregando…</div>

  async function mudarParam(k, v) { await api('params', { method: 'PUT', body: { [k]: v } }); await reloadMeta(); bump() }
  const operador = sessao?.papel === 'operador'
  const usuario = sessao?.usuario || null
  const pelaRede = sessao?.papel === 'operador' || sessao?.papel === 'master' || !!usuario
  // operacional: só as abas liberadas pelo master (o servidor recusa o resto); master por usuário: tudo
  const liberadas = usuario && usuario.tipo === 'operacional' ? paginasLiberadas(usuario.abas) : null
  const relLiberados = liberadas ? [...EH_RELATORIO].filter((p) => liberadas.has(p)) : null
  const pgBase = page.split('/')[0]                                    // #crm/op/12/conversas: página crm, OP 12 (8/12/2026)
  const pgPedida = pgBase === 'seguros' ? 'seguro' : pgBase            // ISS/IMS virou Seguro + Monitoramento (19/11/2026)
  const pg = operador ? (['estoque', 'produtos', 'fornecedores', 'entregas', 'presenca'].includes(pgPedida) ? pgPedida : 'estoque')
    : liberadas ? (liberadas.has(pgPedida) || pgPedida === 'dashboard' ? pgPedida : NAV.flatMap(([, it]) => it.map(([k]) => k.split('/')[0])).concat([...EH_RELATORIO]).find((k) => liberadas.has(k)) || '')
    : pgPedida in TITULOS && pgPedida !== 'seguros' ? pgPedida : 'painel'
  const navTela = operador ? NAV_OPERADOR : liberadas
    ? NAV.map(([g, items]) => [g, items.filter(([k]) => (k === 'dashboard' ? true : k === 'comercial' ? relLiberados.length > 0 : liberadas.has(k.split('/')[0])))
      .map((it) => (it[0] === 'comercial' ? [relLiberados.includes('comercial') ? 'comercial' : relLiberados[0], it[1], it[2]] : it))]).filter(([, items]) => items.length)
    : NAV
  // topo e rodapé do menu (visual do ERP oficial): bloco do menu da tela aberta, nome e nível de quem está logado
  // item do menu aceso: a sub-rota (obras/kit, vendas/ranking) quando existe no menu; senão a página (crm/op/12 acende CRM)
  const pg2 = page.split('/').slice(0, 2).join('/')
  const ativo = pg2 !== pg && pg2.startsWith(pg + '/') && navTela.some(([, it]) => it.some(([k]) => k === pg2)) ? pg2 : pg
  const grupoAtual = EH_RELATORIO.has(pg) ? 'Visão geral' : (navTela.find(([, it]) => it.some(([k]) => k === ativo)) || [''])[0]
  const nomeConta = usuario?.nome || (sessao?.papel === 'admin' ? 'Administrador' : sessao?.papel === 'master' ? 'Master' : operador ? 'Operação' : 'Lumeris')
  const papelConta = usuario ? (usuario.tipo === 'admin' ? 'Administrador' : usuario.tipo === 'master' ? 'Acesso total' : usuario.gestor ? 'Gestor de área' : 'Colaborador')
    : sessao?.papel === 'admin' ? 'Administrador' : sessao?.papel === 'master' ? 'Acesso pela rede (master)' : operador ? 'Acesso pela rede' : 'Este computador'
  // painel da TV do escritório (Rank Vendas › TV mês / TV ano): tela cheia, sem menu nem topo (8/12/2026)
  if (pgBase === 'tv') return <Ctx.Provider value={ctx}><TvRanking rota={page} /></Ctx.Provider>
  const iniciais = nomeConta.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || 'LU'
  const dataCrud = { custos: { ano: ctx.ano, mes: ctx.mesFech, empresa: 'ILUMINAR', status: 'OK' }, operacional: { ano: ctx.ano, mes: ctx.mesFech },
    instalacao: { empresa: 'LUMERIS', equipe: 'Terceirizada', status_nf: 'NÃO EMITIDA', status_projeto: 'A INICIAR' },
    manutencao: { empresa: 'LUMERIS', equipe: 'Terceirizada', status_nf: 'NÃO EMITIDA', status_fin: 'EM ANDAMENTO' },
    continua: { empresa: 'ILUMINAR', equipe: 'Terceirizada', status_fin: 'PROPOSTA', parcelas: 12 },
    seguro: { empresa: 'ILUMINAR', status_nf: 'NÃO EMITIDA', numero: 'ISS ', status_fin: 'PROPOSTA' }, monitoramento: { empresa: 'ILUMINAR', status_nf: 'NÃO EMITIDA', numero: 'IMS ', status_fin: 'PROPOSTA' } }

  return (
    <Ctx.Provider value={ctx}>
      <div className={'app' + (mini ? ' mini' : '')}>
        <aside className="side">
          <div className="brand">
            <img src="./tema/ENGENHARIAbg.png" alt="Lumeris Engenharia" />
            <div className="erp">ERP INTEGRADO</div>
            <div className="gest">GESTÃO OPERACIONAL</div>
            <div className="gest">VERSÃO {meta.versao}</div>
          </div>
          <nav aria-label="Menu principal">
            {navTela.map(([g, items]) => (
              <div key={g} className="bloco"><div className="grp">{g}</div>
                {items.map(([k, l, ic]) => { const on = ativo === k || (EH_RELATORIO.has(k) && EH_RELATORIO.has(pg)); return <a key={k} className={on ? 'on' : ''} href={'#' + k} title={mini ? l : undefined} aria-label={mini ? l : undefined} onClick={(e) => { e.preventDefault(); go(k) }} aria-current={on ? 'page' : undefined}><Icon n={ic} /><span>{l}</span></a> })}
              </div>
            ))}
          </nav>
          {/* rodapé do menu no padrão do ERP oficial: quem está logado + ações da conta */}
          <div className="sessao">
            <div className="sessao-info"><strong>{nomeConta}</strong><small>{pelaRede || usuario ? papelConta : 'Funciona offline neste computador'}</small></div>
            <div className="sessao-acoes">
              {usuario && <button type="button" className="sessao-btn" onClick={() => setTrocandoSenha(true)}>Trocar senha</button>}
              {(usuario || pelaRede) && <button type="button" className="sessao-btn" onClick={sair}>Sair</button>}
            </div>
          </div>
        </aside>
        <div className="main">
          {/* topo no padrão do ERP oficial: faixa escura com foto, período em amarelo e título grande em branco */}
          <header className="top">
            <div className="top-titulo">
              <button type="button" className="top-recolher" onClick={alternaMenu} aria-expanded={!mini} title={mini ? 'Expandir menu' : 'Recolher menu'} aria-label={mini ? 'Expandir menu' : 'Recolher menu'}>{mini ? '›' : '‹'}</button>
              <div>
                <p className="top-periodo">{[grupoAtual, operador ? null : `${MESES_LONGOS[ctx.mesFech - 1]} de ${ctx.ano}`].filter(Boolean).join(' · ')}</p>
                <h1>{EH_RELATORIO.has(pg) ? 'Relatórios' : SUBTITULOS[ativo] || TITULOS[pg]}</h1>
              </div>
            </div>
            {!operador && <div className="top-filtros">
              {COM_FILTRO.has(pg) && (
                <div className="ctl">
                  <span className="seg" role="group" aria-label="Visão">
                    {['TOTAL', 'ILUMINAR', 'LUMERIS', ...(BANCO.has(pg) ? ['SEM'] : [])].map((v) => <button key={v} className={ctx.visao === v ? 'on' : ''} onClick={() => changeVisao(v)}>{v === 'TOTAL' ? 'Total' : v === 'SEM' ? 'Sem empresa' : cap(v)}</button>)}
                  </span>
                </div>
              )}
              <div className="ctl">
                <label htmlFor="ano">Ano</label>
                <input id="ano" type="number" style={{ width: 76 }} value={ctx.ano} onChange={(e) => e.target.value.length === 4 && mudarParam('ano', e.target.value)} />
                <label htmlFor="mes">Fechamento</label>
                <select id="mes" value={ctx.mesFech} onChange={(e) => mudarParam('mes_fechamento', e.target.value)}>{MESES_LONGOS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
              </div>
            </div>}
            <div className="top-acoes">
              {usuario && !operador && <Sino usuario={usuario} />}
              <button type="button" className="top-icone top-tema" onClick={() => setEscuro((e) => !e)} title={escuro ? 'Tema claro' : 'Tema escuro'} aria-label={escuro ? 'Ativar tema claro' : 'Ativar tema escuro'}>{escuro ? '☀' : '☾'}</button>
              <button type="button" className="top-icone" onClick={() => window.print()} title="Imprimir" aria-label="Imprimir"><Icon n="print" /></button>
              <div className="top-conta" title={papelConta}>
                <span className="top-avatar" aria-hidden="true">{iniciais}</span>
                <span className="top-conta-txt"><strong>{nomeConta}</strong><small>{papelConta}</small></span>
              </div>
              {(usuario || pelaRede) && <button type="button" className="top-sair" onClick={sair}>Sair</button>}
            </div>
          </header>
          <main className="content">
            {soVer(usuario, pg) && <div className="note info" style={{ marginBottom: 12 }}>O seu acesso a esta tela é só para ver. Para mudar alguma coisa, fale com quem libera os acessos.</div>}
            {meta.versao !== VERSAO_TELA && (
              <div className="err" role="alert" style={{ marginBottom: 14 }}>
                <b>O sistema foi atualizado, mas a janela preta ainda está com a versão antiga ({meta.versao}).</b> Alguns campos novos não vão ser gravados.
                Feche a janela preta do Lumeris Financeiro, abra o INICIAR.bat de novo e aperte Ctrl+F5.
              </div>)}
            {!pg && <div className="empty">Nenhuma tela foi liberada para o seu usuário. Fale com o responsável.</div>}
            {EH_RELATORIO.has(pg) && <AbasRelatorios atual={pg} permitidas={liberadas} admin={sessao?.papel === 'admin'} />}
            {pg === 'dashboard' && <Dashboard />}{pg === 'crm' && <Crm podePrecificar={!liberadas || liberadas.has('precificacao')} rota={page} />}{pg === 'vendas' && (pg2 === 'vendas/ranking' ? <RankVendas /> : <Vendas podeCrm={!liberadas || liberadas.has('crm')} />)}{pg === 'obras' && (pg2 === 'obras/vendas' ? <Obras rota={page} /> : <StatusProjetos rota={page} />)}{pg === 'instalacoes' && <Instalacoes rota={page} />}{pg === 'protocolos' && <Protocolos rota={page} />}{pg === 'avisos' && <Avisos />}{pg === 'agenda' && <Agenda />}{pg === 'projeto360' && <Projeto360 />}{pg === 'precificacao' && <Precificacao />}{pg === 'painel' && <Painel />}{pg === 'relatorio' && <Relatorio />}{pg === 'dre' && <Dre />}{pg === 'kpis' && <Kpis />}{pg === 'fluxo' && <FluxoCaixa />}
            {pg === 'pagar' && <ContasLista tipo="pagar" />}{pg === 'receber' && <ContasLista tipo="receber" />}{pg === 'extrato' && <Extrato />}{pg === 'conciliacao' && <Conciliacao />}{pg === 'banco_config' && <BancoConfig />}{pg === 'parametros' && <Parametros />}{pg === 'entregas' && <Entregas />}{pg === 'estoque' && <Estoque />}{pg === 'produtos' && <Produtos />}{pg === 'fornecedores' && <Fornecedores />}{pg === 'estoque_controle' && <EstoqueRelatorio />}{pg === 'presenca' && <Presenca />}{pg === 'rh' && <Rh />}{pg === 'folha' && <FolhaPagamento />}{pg === 'bonus' && <BonusOperacional />}{pg === 'fiscal' && <FiscalPainel />}{pg === 'fiscal_emitidas' && <FiscalEmitidas />}{pg === 'fiscal_recebidas' && <FiscalRecebidas />}{pg === 'fiscal_config' && <FiscalConfig />}{pg === 'dados' && <Dados />}{pg === 'clientes' && <Clientes />}{pg === 'comercial' && <Comercial />}{pg === 'dre_contabil' && <DreContabil />}{pg === 'planejamento' && <Planejamento />}{pg === 'controller' && (sessao?.papel === 'admin' ? <Controller /> : <div className="err">A Análise Controller só pode ser usada pelo administrador.</div>)}
            {pg === 'custos' && <CustosBanner />}
            {SCHEMAS[pg] && pg !== 'lancamentos' && <CrudPage key={pg} tabela={SCHEMAS[pg].tabela || pg} schema={SCHEMAS[pg]} defaults={dataCrud[pg]} extraBar={pg === 'custos' ? (
              <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={custosMes} onChange={(e) => setCustosMes(e.target.checked)} /> Só {MESES_LONGOS[ctx.mesFech - 1]}/{ctx.ano}</label>) : null}
              rowsHook={pg === 'custos' && custosMes ? (r) => r.filter((x) => x.ano === ctx.ano && x.mes === ctx.mesFech)
                : SCHEMAS[pg].prefixo ? (r) => r.filter((x) => String(x.numero || '').trim().toUpperCase().startsWith(SCHEMAS[pg].prefixo)) : undefined} />}
          </main>
        </div>
      </div>
    </Ctx.Provider>
  )
}
