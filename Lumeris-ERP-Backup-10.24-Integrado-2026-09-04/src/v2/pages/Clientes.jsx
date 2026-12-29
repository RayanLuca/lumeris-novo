// Clientes e serviços (23/12/2026, pedido do Rayan): cada cliente mostra todos os
// projetos/serviços que pertencem a ele. Um cliente pode ter vários projetos; um
// projeto tem no máximo um cliente (cliente_id é coluna única). Cadastro é o mesmo
// da nota fiscal (fiscal_tomadores); projeto sem cliente fica no card de vínculo,
// sem dono inventado. CPF/CNPJ e CEP preenchem o resto ao sair do campo.
import { useEffect, useState } from 'react'
import { api, brl, dateBR, preencherCep, preencherCnpj, useApp } from '../lib'
import { Field, Modal, useToast } from '../components/ui'
import { fmtDoc } from './FiscalEmissor'
import '../relatorios.css'
import './Clientes.css'

const VAZIO = { nome: '', cpf_cnpj: '', ie: '', ind_ie: '9', im: '', email: '', telefone: '', cep: '', logradouro: '', numero: '', complemento: '', bairro: '', municipio: '', cod_municipio: '', uf: '' }
const TELA = { instalacao: 'instalacao', manutencao: 'manutencao', preventiva: 'continua', seguros: 'seguro' }
// Rota do projeto selecionado na janelinha (23/12/2026): leva o id junto para
// a tela de destino abrir direto dentro daquele projeto, não na lista geral.
// Seguro e monitoramento moram na mesma tabela: IMS abre em Monitoramento.
export function rotaProjeto(p) {
  const tela = p.tab === 'seguros' && p.tipo === 'Monitoramento' ? 'monitoramento' : TELA[p.tab]
  return tela && p.id ? `${tela}/${p.id}` : tela
}
// Acompanhamento (29/12/2026): selecionar o projeto na janelinha abre a
// tela de acompanhamento dele (processo inteiro, sem financeiro); o
// cadastro continua alcançável pelo botão dentro dela.
export function rotaAcompanhamento(p) {
  return p.tab && p.id ? `acompanhamento/${p.tab}/${p.id}` : rotaProjeto(p)
}
// Busca/página sobrevivem à ida ao projeto e à volta (a tela desmonta ao trocar).
let buscaGuardada = '', paginaGuardada = 0
// Nome gravado com dupla codificacao (UTF-8 lido como latin1: "AcentuaÃ§Ã£o"):
// corrige SO na exibicao da lista, de forma conservadora; o dado gravado e o
// modal de edicao continuam com o valor original (saneamento e decisao a parte).
export function nomeExibicao(nome) {
  const t = String(nome || '')
  if (!/[ÃÂ][\u0080-\u00bf]/.test(t)) return t
  try {
    const bytes = Uint8Array.from([...t].map((c) => c.charCodeAt(0) & 0xff))
    const dec = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return dec.includes('�') ? t : dec
  } catch { return t }
}

// Cor discreta do selo de status, só apresentação: o texto continua o do cadastro.
export function classeStatus(status) {
  const t = String(status || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  if (/conclu|finaliz|entreg|ativ|vigente|homologad|aprovad/.test(t)) return 'badge ok'
  if (/cancel|vencid|atrasad|inadimpl|suspens|reprovad/.test(t)) return 'badge bad'
  if (/andamento|aguard|pendente|execu|instalando|programad/.test(t)) return 'badge warn'
  return 'badge info'
}
function iniciais(nome) {
  const partes = nomeExibicao(nome).trim().split(/\s+/).filter(Boolean)
  if (!partes.length) return '?'
  return (partes[0][0] + (partes.length > 1 ? partes[partes.length - 1][0] : '')).toUpperCase()
}

function Historico({ id }) {
  const { go } = useApp()
  const [h, setH] = useState(null)
  useEffect(() => { api(`fiscal/tomadores/${id}/projetos`).then(setH).catch(() => setH({ projetos: [], qtd: 0, total: 0 })) }, [id])
  if (!h) return null
  return <div className="fgrp" style={{ marginTop: 14 }}>
    <h4>Histórico de projetos e serviços · {h.qtd} {h.qtd === 1 ? 'registro' : 'registros'} · {brl(h.total)}</h4>
    {h.qtd === 0 ? <div className="muted">Nenhum projeto ligado. Ligue pelo campo “Cliente (cadastro)” dentro do projeto.</div>
      : <div className="tablewrap"><table className="t"><thead><tr><th>Data</th><th>Projeto</th><th>Tipo</th><th>Nome no projeto</th><th>Empresa</th><th className="num">Valor</th></tr></thead><tbody>
        {h.projetos.map((p) => <tr key={p.tab + p.id} className="click" onClick={() => go(rotaAcompanhamento(p))} title="Ver o acompanhamento deste projeto"><td>{dateBR(p.data)}</td><td>{p.codigo || p.cliente}</td><td>{p.tipo}</td><td>{p.cliente}</td><td>{p.empresa}</td><td className="num">{brl(p.valor)}</td></tr>)}
      </tbody></table></div>}
  </div>
}

export function ClienteModal({ c, onClose, onSalvo, semExcluir }) {
  const [ed, setEd] = useState({ ...VAZIO, ...c, cpf_cnpj: fmtDoc(c.cpf_cnpj || '') })
  const [erro, setErro] = useState(''), [info, setInfo] = useState('')
  const u = (k) => (e) => setEd((x) => ({ ...x, [k]: e.target.value }))
  async function aoSairDoc(v) {
    const r = await preencherCnpj({ ...ed, cpf_cnpj: fmtDoc(v) }, v, { razao: 'nome', fantasia: null, cnae: null })
    setEd(r.obj); setErro(r.erro ? 'CNPJ: ' + r.erro : '')
    setInfo(r.dados ? [r.dados.situacao && `Situação: ${r.dados.situacao}`, r.dados.regime, r.dados.cnae_descricao && `CNAE ${r.dados.cnae} ${r.dados.cnae_descricao}`].filter(Boolean).join(' · ') : '')
  }
  async function aoSairCep(v) { const r = await preencherCep(ed, v); setEd(r.obj); setErro(r.erro ? 'CEP: ' + r.erro : '') }
  async function salvar() {
    try {
      const r = await api('fiscal/tomadores', { method: 'POST', body: ed })
      const lig = r.projetos_ligados ? ` ${r.projetos_ligados} projeto(s) com o mesmo nome foram ligados a ele.` : ''
      onSalvo((ed.id ? 'Cliente atualizado.' : `Cliente incluído${r.codigo_lumeris ? ` com o ID ${r.codigo_lumeris}` : ''}.`) + lig, r.id)
    } catch (e) { setErro(e.message) }
  }
  async function excluir() {
    if (!window.confirm(`Excluir o cadastro de ${ed.nome}? As notas já emitidas não mudam e os projetos ficam sem cliente ligado.`)) return
    try { await api(`fiscal/tomadores/${ed.id}`, { method: 'DELETE' }); onSalvo('Cliente excluído.') } catch (e) { setErro(e.message) }
  }
  return (
    <Modal title={ed.id ? `Cliente · ${ed.nome}` : 'Novo cliente'} onClose={onClose} wide
      footer={<>{ed.id && !semExcluir && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={excluir}>Excluir</button>}<button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" onClick={salvar}>Salvar</button></>}>
      {erro && <div className="err">{erro}</div>}
      {info && <div className="note info" style={{ marginBottom: 8 }}>{info}</div>}
      <div className="fields">
        <Field label="ID do cliente (imutável)"><input value={ed.codigo_lumeris || 'Gerado ao salvar'} readOnly disabled title="Gerado na criação e nunca muda, mesmo alterando o nome" /></Field>
        <Field label="CPF ou CNPJ (o CNPJ preenche o resto)"><input autoFocus value={ed.cpf_cnpj} onChange={u('cpf_cnpj')} onBlur={(e) => aoSairDoc(e.target.value)} /></Field>
        <Field label="Nome / razão social *"><input value={ed.nome} onChange={u('nome')} /></Field>
        <Field label="E-mail (recebe a nota)"><input value={ed.email} onChange={u('email')} /></Field>
        <Field label="Telefone"><input value={ed.telefone} onChange={u('telefone')} /></Field>
        <Field label="Inscrição estadual"><input value={ed.ie} onChange={(e) => setEd((x) => ({ ...x, ie: e.target.value, ind_ie: e.target.value.trim() ? '1' : x.ind_ie === '1' ? '9' : x.ind_ie }))} /></Field>
        <Field label="Contribuinte de ICMS?"><select value={ed.ind_ie} onChange={u('ind_ie')}><option value="1">Contribuinte (tem IE)</option><option value="2">Isento de IE</option><option value="9">Não contribuinte / consumidor final</option></select></Field>
        <Field label="Inscrição municipal"><input value={ed.im} onChange={u('im')} /></Field>
        <Field label="CEP (preenche o endereço)"><input value={ed.cep} onChange={u('cep')} onBlur={(e) => aoSairCep(e.target.value)} /></Field>
        <Field label="Endereço"><input value={ed.logradouro} onChange={u('logradouro')} /></Field>
        <Field label="Número"><input value={ed.numero} onChange={u('numero')} placeholder="SN" /></Field>
        <Field label="Complemento"><input value={ed.complemento} onChange={u('complemento')} /></Field>
        <Field label="Bairro"><input value={ed.bairro} onChange={u('bairro')} /></Field>
        <Field label="Município"><input value={ed.municipio} onChange={u('municipio')} /></Field>
        <Field label="Código IBGE do município"><input value={ed.cod_municipio} onChange={u('cod_municipio')} /></Field>
        <Field label="UF"><input value={ed.uf} maxLength={2} onChange={(e) => setEd((x) => ({ ...x, uf: e.target.value.toUpperCase() }))} /></Field>
      </div>
      {ed.id && <Historico id={ed.id} />}
    </Modal>
  )
}

// Ligar cliente (28/12/2026, pedido do Rayan): na seção de projetos sem
// cliente, pesquisar o cliente por nome, ID L001 (l01/001 também) ou
// CPF/CNPJ e confirmar o vínculo projeto ↔ cliente antes de gravar, sem
// sair da tela. A busca é a mesma do cadastro (servidor), não uma lista
// com todos os clientes.
function LigarClienteModal({ projeto, onClose, onLigado }) {
  const [q, setQ] = useState('')
  const [resultados, setResultados] = useState(null)
  const [escolhido, setEscolhido] = useState(null)
  const [erro, setErro] = useState(''), [gravando, setGravando] = useState(false)
  useEffect(() => {
    if (escolhido) return
    const termo = q.trim()
    if (termo.length < 2) { setResultados(null); return }
    let vivo = true
    const t = setTimeout(() => {
      api(`fiscal/tomadores?q=${encodeURIComponent(termo)}`)
        .then((r) => { if (vivo) { setResultados(Array.isArray(r) ? r : []); setErro('') } })
        .catch((e) => { if (vivo) setErro(e.message) })
    }, 250)
    return () => { vivo = false; clearTimeout(t) }
  }, [q, escolhido])
  async function confirmar() {
    setGravando(true); setErro('')
    try {
      const r = await api('fiscal/tomadores/vincular', { method: 'POST', body: { tab: projeto.tab, ref: projeto.id, cliente_id: escolhido.id } })
      const rotulo = `${escolhido.codigo_lumeris ? escolhido.codigo_lumeris + ' · ' : ''}${nomeExibicao(escolhido.nome)}`
      onLigado(r && r.ja_vinculado ? `O projeto já estava ligado a ${rotulo}.` : `Projeto ligado a ${rotulo}.`)
    } catch (e) { setErro(e.message); setGravando(false) }
  }
  const proj = `${projeto.codigo || 'Sem código'} · ${projeto.tipo}${projeto.cliente ? ' · ' + projeto.cliente : ''}`
  return (
    <Modal title="Ligar cliente ao projeto" onClose={onClose} wide
      footer={escolhido
        ? <><button className="btn" style={{ marginRight: 'auto' }} disabled={gravando} onClick={() => { setEscolhido(null); setErro('') }}>← Pesquisar outro</button><button className="btn" disabled={gravando} onClick={onClose}>Cancelar</button><button className="btn pri" disabled={gravando} onClick={confirmar}>{gravando ? 'Ligando…' : 'Confirmar vínculo'}</button></>
        : <button className="btn" onClick={onClose}>Cancelar</button>}>
      <div className="cli-ligar-projeto"><span>Projeto</span><strong>{proj}</strong></div>
      {erro && <div className="err">{erro}</div>}
      {!escolhido && <>
        <label className="cli-ligar-busca"><span>Pesquisar cliente</span>
          <input autoFocus type="search" value={q} onChange={(e) => setQ(e.target.value)}
            aria-label="Pesquisar cliente por nome, ID L001 ou CPF/CNPJ"
            placeholder="Nome, ID L001 ou CPF/CNPJ…" /></label>
        {resultados === null && <p className="sub">Digite pelo menos 2 letras do nome, o ID (ex.: L001) ou o CPF/CNPJ.</p>}
        {resultados && resultados.length === 0 && <div className="cli-vazio"><b>Nenhum cliente encontrado</b>Nada bate com “{q.trim()}”. Confira a pesquisa ou cadastre o cliente pelo botão “+ Cadastrar”.</div>}
        {resultados && resultados.length > 0 && <div className="cli-ligar-resultados">
          {resultados.map((c) => <button key={c.id} type="button" className="cli-ligar-cliente" onClick={() => { setEscolhido(c); setErro('') }}>
            <span className="cli-avatar" aria-hidden="true">{iniciais(c.nome)}</span>
            <span className="cli-ligar-cliente-txt">
              <strong>{nomeExibicao(c.nome)}</strong>
              <small>{[c.codigo_lumeris, fmtDoc(c.cpf_cnpj || ''), c.municipio ? `${c.municipio}${c.uf ? '/' + c.uf : ''}` : ''].filter(Boolean).join(' · ') || 'Sem ID/documento no cadastro'}</small>
            </span>
            <span className="cli-ligar-escolher">Escolher</span>
          </button>)}
        </div>}
      </>}
      {escolhido && <div className="cli-ligar-confirma">
        <p>Confirmar o vínculo?</p>
        <div className="cli-ligar-par">
          <div><span>Projeto</span><strong>{proj}</strong></div>
          <div className="cli-ligar-seta" aria-hidden="true">↔</div>
          <div><span>Cliente</span><strong>{escolhido.codigo_lumeris ? `${escolhido.codigo_lumeris} · ` : ''}{nomeExibicao(escolhido.nome)}</strong>
            {fmtDoc(escolhido.cpf_cnpj || '') && <small>{fmtDoc(escolhido.cpf_cnpj)}</small>}</div>
        </div>
        <p className="sub">O projeto sai da lista de pendentes e passa a aparecer no card deste cliente. Um projeto tem no máximo um cliente.</p>
      </div>}
    </Modal>
  )
}

// projetos ainda sem cliente: pesquisar e ligar (ou cadastrar a partir do nome do projeto)
function SemVinculo({ mudou }) {
  const [lista, setLista] = useState(null), [novo, setNovo] = useState(null), [ligando, setLigando] = useState(null), [erro, setErro] = useState('')
  const load = () => api('fiscal/tomadores/sem-vinculo').then(setLista).catch((e) => setErro(e.message))
  useEffect(() => { load() }, []) // eslint-disable-line
  async function ligarNovo(p, cid) {
    try { await api('fiscal/tomadores/vincular', { method: 'POST', body: { tab: p.tab, ref: p.id, cliente_id: cid } }); load(); mudou() } catch (e) { setErro(e.message) }
  }
  if (!lista) return null
  return <div className="card cli-semvinculo">
    <h2>Projetos sem cliente ligado {lista.length > 0 && <span className="badge warn">{lista.length} para vincular</span>}</h2>
    <div className="sub">Pesquise o cliente pelo nome ou ID L001 e confirme o vínculo, ou cadastre a partir do nome do projeto. Os que tinham o nome igual a um cliente já foram ligados sozinhos.</div>
    {erro && <div className="err">{erro}</div>}
    {lista.length === 0 ? <div className="cli-vazio"><b>Tudo vinculado</b>Todos os projetos estão ligados a um cliente.</div>
      : <div className="cli-linhas">
        {lista.map((p) => <div key={p.tab + p.id} className="cli-linha">
          <span className="cli-codigo" title={p.codigo || ''}>{p.codigo || 'Sem código'}</span>
          <span className="cli-tipo">{p.tipo}{p.data ? ` · ${dateBR(p.data)}` : ''}</span>
          <span className="cli-nome-proj" title={p.cliente || ''}>{p.cliente || 'Sem nome no projeto'}</span>
          <span className="cli-valor num">{brl(p.valor)}</span>
          <span className="cli-ligar">
            <button className="btn sm pri" onClick={() => setLigando(p)}>Ligar cliente</button>
            <button className="btn sm" onClick={() => setNovo(p)}>+ Cadastrar</button></span>
        </div>)}
      </div>}
    {ligando && <LigarClienteModal projeto={ligando} onClose={() => setLigando(null)}
      onLigado={(m) => { setLigando(null); load(); mudou(m) }} />}
    {novo && <ClienteModal c={{ nome: String(novo.cliente || '').replace(/\s*\([^)]*\)\s*$/, '') }} onClose={() => setNovo(null)}
      onSalvo={async (m, id) => { const p = novo; setNovo(null); if (id) await ligarNovo(p, id); mudou(m) }} />}
  </div>
}

function ServicosDoCliente({ c, podeValor, onAbrir }) {
  const { go } = useApp()
  const abrir = (p) => { if (onAbrir) onAbrir(); go(rotaAcompanhamento(p)) }
  if (!c.servicos || c.servicos.length === 0)
    return <div className="cli-sem-servico">Nenhum serviço ou projeto ligado a este cliente ainda.</div>
  return <div className={`cli-servicos${podeValor ? '' : ' sem-valor'}`}>
    <div className="cli-serv-cab" aria-hidden="true"><span>Projeto</span><span>Serviço</span><span>Status</span><span>Data</span><span>Vigência até</span>{podeValor && <span className="num">Valor</span>}</div>
    {c.servicos.map((p) => <div key={p.tab + p.id} className="cli-servico" role="button" tabIndex={0} onClick={() => abrir(p)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); abrir(p) } }} title="Ver o acompanhamento deste projeto">
      <span className="cli-codigo" title={p.codigo || p.cliente || ''}>{p.codigo || p.cliente || 'Sem código'}</span>
      <span className="cli-tipo">{p.tipo}</span>
      <span className={classeStatus(p.status)}>{p.status || 'Sem status'}</span>
      <span className="cli-data">{p.data ? dateBR(p.data) : '—'}</span>
      <span className="cli-data cli-vigencia">{p.proxima_data ? <><span className="cli-ate">até </span>{dateBR(p.proxima_data)}</> : '—'}</span>
      {podeValor && <span className="cli-valor num">{brl(p.valor)}</span>}
    </div>)}
  </div>
}

// Janelinha do cliente (23/12/2026, pedido do Rayan): clicar no card abre os
// projetos dele; selecionar um projeto abre a tela dele para mexer. Fechar
// volta para a grade sem perder busca nem posição.
function JanelaCliente({ c, podeValor, onClose, onEditar }) {
  const meta = [c.codigo_lumeris, c.municipio ? `${c.municipio}${c.uf ? '/' + c.uf : ''}` : '', fmtDoc(c.cpf_cnpj || ''), c.telefone, c.email].filter(Boolean).join(' · ')
  return (
    <Modal title={nomeExibicao(c.nome)} onClose={onClose} wide
      footer={<><button className="btn" style={{ marginRight: 'auto' }} onClick={() => onEditar(c)}>Editar cadastro</button><button className="btn pri" onClick={onClose}>Fechar</button></>}>
      <div className="cli-janela-meta">
        {meta && <span>{meta}</span>}
        <span className="cli-janela-contagem">{c.qtd_servicos} {c.qtd_servicos === 1 ? 'projeto' : 'projetos'}{podeValor && c.qtd_servicos > 0 ? ` · ${brl(c.total_servicos)}` : ''}</span>
      </div>
      <p className="sub cli-janela-ajuda">Selecione o projeto para ver o acompanhamento dele: etapa, agenda, materiais e entrega, sem a parte financeira.</p>
      <ServicosDoCliente c={c} podeValor={podeValor} onAbrir={onClose} />
    </Modal>
  )
}

export default function Clientes() {
  const [dados, setDados] = useState(null), [q, setQState] = useState(buscaGuardada), [ed, setEd] = useState(null), [pagina, setPaginaState] = useState(paginaGuardada), [janela, setJanela] = useState(null), [erro, setErro] = useState('')
  const [toast, setToast] = useToast()
  const setQ = (v) => { if (v !== buscaGuardada) setPagina(0); buscaGuardada = v; setQState(v) }
  const setPagina = (v) => { paginaGuardada = v; setPaginaState(v) }
  const load = () => api(`fiscal/tomadores/servicos?q=${encodeURIComponent(q)}`).then((d) => { setDados(d); setErro('') }).catch((e) => setErro(e.message))
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t) }, [q]) // eslint-disable-line
  // Busca global do topo (29/12/2026): clicar no cliente abre esta tela já
  // filtrada pelo ID L001/nome dele.
  useEffect(() => {
    if (window.__lumerisClienteBusca) { setQ(window.__lumerisClienteBusca); window.__lumerisClienteBusca = '' }
    const aoAbrir = (e) => { if (e.detail?.busca) setQ(e.detail.busca) }
    window.addEventListener('lumeris:abrir-cliente', aoAbrir)
    return () => window.removeEventListener('lumeris:abrir-cliente', aoAbrir)
  }, []) // eslint-disable-line
  const mudou = (m) => { if (m) setToast(m); load() }
  const lista = dados ? dados.clientes : []
  const resumo = dados ? dados.resumo : null
  const podeValor = dados ? dados.pode_ver_valor : false
  const POR_PAGINA = 24
  return (
    <div className="rel-pagina cli-pagina">
      <header className="cli-hero">
        <span className="cli-eyebrow">Clientes e serviços</span>
        <h2>Seus clientes, projeto a projeto</h2>
        <p>Cada cliente tem o card dele. Toque no card para abrir a janelinha com os projetos e selecionar qual você quer mexer.</p>
        <div className="cli-acoes">
          <input className="cli-busca" type="search" aria-label="Buscar cliente, ID L001, CPF/CNPJ ou código do projeto" placeholder="Buscar cliente, ID L001, CPF/CNPJ ou código do projeto…" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="btn gold cli-novo" onClick={() => setEd({})}>+ Novo cliente</button>
        </div>
      </header>
      <div className="card">
        {resumo && <div className="cli-resumo">
          <div className="cli-stat"><b>{resumo.clientes}</b><span>Clientes</span></div>
          <div className="cli-stat"><b>{resumo.servicos}</b><span>Serviços ligados</span></div>
          <div className="cli-stat"><b>{resumo.clientes_sem_servico}</b><span>Sem serviço ainda</span></div>
          <div className={`cli-stat${resumo.sem_cliente > 0 ? ' alerta' : ''}`}><b>{resumo.sem_cliente}</b><span>Projetos sem cliente</span></div>
        </div>}
        {erro && <div className="err">{erro}</div>}
        {!dados && !erro && <div className="cli-carregando"><div className="cli-spinner" aria-hidden="true" />Carregando clientes e serviços…</div>}
        {dados && lista.length === 0 && <div className="cli-vazio">
          <b>{q ? 'Nenhum cliente encontrado' : 'Nenhum cliente cadastrado ainda'}</b>
          {q ? <>Nada bate com “{q}”. Confira a busca ou cadastre um cliente novo.</> : 'Cadastre o primeiro cliente para ligar os projetos e serviços dele.'}
          {q && <div><button className="btn sm" onClick={() => setQ('')}>Limpar busca</button></div>}
        </div>}
        <div className="cli-grade">
          {lista.slice(pagina * POR_PAGINA, pagina * POR_PAGINA + POR_PAGINA).map((c) => {
            const meta = [c.municipio ? `${c.municipio}${c.uf ? '/' + c.uf : ''}` : '', c.telefone || c.email].filter(Boolean).join(' · ')
            const tem = c.qtd_servicos > 0
            return <article key={c.id} className={`cli-card ${tem ? 'com-projetos' : 'sem-projeto'}`}>
              <div className="cli-card-abrir" role="button" tabIndex={0} onClick={() => setJanela(c)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setJanela(c) } }} aria-label={`Ver os projetos de ${nomeExibicao(c.nome)}`}>
                <span className="cli-veu" aria-hidden="true" />
                <span className="cli-avatar" aria-hidden="true">{iniciais(c.nome)}</span>
                <span className="cli-card-conteudo">
                  <span className="cli-kicker">{c.codigo_lumeris ? <b className="cli-id">{c.codigo_lumeris}</b> : null}{c.codigo_lumeris ? ' · ' : ''}{c.qtd_servicos} {c.qtd_servicos === 1 ? 'projeto' : 'projetos'}</span>
                  <strong>{nomeExibicao(c.nome)}</strong>
                  {meta && <span className="cli-card-meta">{meta}</span>}
                  {podeValor && tem && <span className="cli-card-valor">{brl(c.total_servicos)}</span>}
                  <span className="cli-saude"><i aria-hidden="true" />{tem ? 'Toque para ver os projetos' : 'Sem projeto ainda'}</span>
                </span>
              </div>
              <button type="button" className="btn sm cli-card-editar" onClick={() => setEd(c)}>Editar</button>
            </article>
          })}
        </div>
        {lista.length > POR_PAGINA && <div className="cli-paginacao">
          <button className="btn sm" disabled={pagina === 0} onClick={() => setPagina(pagina - 1)}>Anterior</button>
          <span className="muted">{pagina * POR_PAGINA + 1}–{Math.min(lista.length, pagina * POR_PAGINA + POR_PAGINA)} de {lista.length} clientes</span>
          <button className="btn sm" disabled={(pagina + 1) * POR_PAGINA >= lista.length} onClick={() => setPagina(pagina + 1)}>Próxima</button>
        </div>}
      </div>
      <SemVinculo mudou={mudou} />
      {janela && <JanelaCliente c={janela} podeValor={podeValor} onClose={() => setJanela(null)} onEditar={(c) => { setJanela(null); setEd(c) }} />}
      {ed && <ClienteModal c={ed} onClose={() => setEd(null)} onSalvo={(m) => { setEd(null); mudou(m) }} />}
      {toast}
    </div>
  )
}
