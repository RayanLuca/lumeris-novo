import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api, cacheTela, dateBR, isNum, MESES_LONGOS, money, nomePorCnpj, pct, useApp } from '../lib'
import { Badge, Empty, Field, Icon, Modal, statusTone, Tabs, useToast } from './ui'
import ProjetoDre from './ProjetoDre'
import Kanban from './Kanban'
import FormaPagamento, { resumoForma, totaisForma } from './FormaPagamento'
import EstoqueProjeto from './EstoqueProjeto'
import ParcelasPreventiva, { salvarParcelas } from './ParcelasPreventiva'
import { bateEmpresa } from '../lib/empresa'
import { ClienteModal } from '../pages/Clientes'
import { casaCodigoCliente } from '../lib/codigoCliente'
import { filtraBusca } from '../lib/busca'
import { extrairCodigoProjeto, identificacaoProjeto } from '../lib/codigoProjeto'

const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const lerLS = (k, def) => { try { return localStorage.getItem(k) || def } catch { return def } }
const gravarLS = (k, v) => { try { localStorage.setItem(k, v) } catch { /* ok */ } }

const TOM_ETAPA = { PROPOSTA: 'warn', VIGENTE: 'info', RENOVACAO: 'warn', FINALIZADO: 'ok', RENOVADO: 'ok', PROXIMO: 'info' }
const umDiaDepois = (iso) => { if (!iso) return ''; const d = new Date(iso + 'T12:00:00'); d.setDate(d.getDate() + 1); return d.toISOString().slice(0, 10) }
let CONTAS_FIN = []          // contas financeiras (coluna do tipo 'conta'), carregadas pela página que usa
let CLIENTES = []            // cadastro de clientes (coluna do tipo 'cliente', 26/11/2026)
const nomeCliente = (v) => { const c = CLIENTES.find((x) => x.id === v); return c ? c.nome : '' }
let VENDEDORES = []          // vendedores do RH + fora do RH (coluna do tipo 'vendedor', 27/11/2026)
// vendedor vale para o projeto se estava trabalhando na data de início dele (entre a admissão e o desligamento)
const vendedorNaData = (x, d) => (!x.admissao || !d || x.admissao <= d) && (!x.desligamento || !d || d <= x.desligamento) && (d || !x.desligado)
// comissão automática (2/12/2026): mesma conta do servidor (comercial_regras.aliquota) para a instalação
const chaveNome = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toUpperCase().split(/\s+/).filter(Boolean).join(' ')
function aliquotaComissao(params, vendedor, data) {
  const regras = params._regras_com || []
  const d = String(data || '').slice(0, 10)
  let r = null
  if (d) for (const x of regras) { if (x.inicio <= d) r = x; else break }
  if (!r) return Number(params.comissao_aliquota) || 0
  const p = (r.pessoas || []).find((x) => chaveNome(x.nome) === chaveNome(vendedor))
  return Number(p ? p.comissao : r.comissao_padrao) || 0
}

function renderCell(col, v, meta) {
  const t = col.t
  if (t === 'conta') { const c = CONTAS_FIN.find((x) => x.id === v); return c ? c.nome : (v ?? '') }
  if (t === 'cliente') return v ? nomeCliente(v) : ''
  if (t === 'money' || t === 'calc-money' || t === 'comissao' || t === 'estoque' || t === 'nf') return <span className={isNum(v) && v < 0 ? 'neg' : ''}>{money(v)}</span>
  if (t === 'calc-pct') return isNum(v) ? <span className={v < 0 ? 'neg' : ''}>{pct(v)}</span> : ''
  if (t === 'date' || t === 'calc-date') return dateBR(v)
  if (t === 'calc-etapa') return v ? <Badge tone={TOM_ETAPA[v] || ''}>{col.rot?.[v] || v}</Badge> : ''
  if (t === 'select' && col.rot) return v ? <Badge tone={TOM_ETAPA[v] || ''}>{col.rot[v] || v}</Badge> : ''
  if (t === 'calc-badge' || (t === 'select' && (col.k === 'status' || col.k.startsWith('status')))) return v ? <Badge tone={statusTone(v)}>{v}</Badge> : ''
  if (t === 'dre') { const c = meta.plano.find((p) => p.codigo === v); return v ? `${v} · ${c ? c.nome : ''}` : '' }
  if (t === 'impostos') return Number(v) === 1 ? 'simulação ligada' : ''
  return v ?? ''
}

const ETAPAS = ['A INICIAR', 'EM ANDAMENTO', 'EXECUTADO', 'FINALIZADO']
function txt(col, v, meta) {
  if (v === null || v === undefined || v === '') return '(vazio)'
  const t = col.t
  if (t === 'money' || t === 'calc-money' || t === 'comissao' || t === 'estoque' || t === 'nf') return money(v)
  if (t === 'calc-pct') return pct(v)
  if (t === 'date' || t === 'calc-date') return dateBR(v)
  if (col.rot) return col.rot[v] || String(v)
  if (t === 'dre') { const c = meta.plano.find((p) => p.codigo === v); return `${v} · ${c ? c.nome : ''}` }
  if (t === 'conta') { const c = CONTAS_FIN.find((x) => x.id === v); return c ? c.nome : String(v) }
  if (t === 'cliente') return nomeCliente(v) || String(v)
  return String(v)
}
function cmp(a, b) {
  const va = a === null || a === undefined || a === '', vb = b === null || b === undefined || b === ''
  if (va || vb) return va === vb ? 0 : va ? 1 : -1
  if (typeof a === 'number' && typeof b === 'number') return a - b
  return String(a).localeCompare(String(b), 'pt-BR', { numeric: true, sensitivity: 'base' })
}

function FiltroCol({ col, valores, sel, onSel, sort, onSort, onClose }) {
  const [busca, setBusca] = useState('')
  const lista = filtraBusca(valores, busca, (v) => v)
  const marcado = (v) => (sel ? sel.has(v) : true)
  function alternar(v) {
    const n = new Set(sel || valores)
    n.has(v) ? n.delete(v) : n.add(v)
    onSel(n.size === valores.length ? null : n)
  }
  return (
    <>
      <div className="fpop-bg" onClick={onClose} />
      <div className="fpop" onClick={(e) => e.stopPropagation()}>
        <div className="fpop-sort">
          <button className={'btn sm' + (sort === 'asc' ? ' on' : '')} onClick={() => onSort('asc')}>↑ Crescente</button>
          <button className={'btn sm' + (sort === 'desc' ? ' on' : '')} onClick={() => onSort('desc')}>↓ Decrescente</button>
        </div>
        <input type="search" placeholder="Buscar valor…" value={busca} onChange={(e) => setBusca(e.target.value)} autoFocus />
        <div className="fpop-act">
          <button className="link" onClick={() => onSel(busca ? new Set(lista) : null)}>{busca ? 'Só os encontrados' : 'Selecionar tudo'}</button>
          <button className="link" onClick={() => onSel(new Set())}>Limpar</button>
        </div>
        <div className="fpop-list">
          {lista.slice(0, 400).map((v) => <label key={v}><input type="checkbox" checked={marcado(v)} onChange={() => alternar(v)} />{v}</label>)}
          {lista.length === 0 && <div style={{ color: 'var(--muted)', padding: 6 }}>Nada encontrado</div>}
        </div>
        <div className="fpop-act"><button className="btn sm pri" onClick={onClose}>OK</button></div>
      </div>
    </>
  )
}

const isCalc = (t) => t.startsWith('calc')
const isNumeric = (t) => ['money', 'calc-money', 'int', 'num', 'calc-pct', 'comissao', 'estoque', 'nf'].includes(t)
// valor exibido na lista: comissão / valor NF vazios = automáticos (o servidor devolve comissao_calc / valor_nf_calc)
const semValor = (x) => x === null || x === undefined || x === ''
const valorCol = (c, r) => {
  // Identificação do projeto é o código comercial (MN/LE/LSS...), nunca APP1
  if (c.k === 'id_projeto' || c.k === 'id_contrato') { const e = extrairCodigoProjeto(r[c.k], r.cliente); return e.codigo || e.nome || r[c.k] }
  if (c.k === 'cliente' && (r.id_projeto !== undefined || r.id_contrato !== undefined))
    return extrairCodigoProjeto(r.id_projeto ?? r.id_contrato, r.cliente).nome
  return !semValor(r[c.k]) ? r[c.k] : c.t === 'comissao' ? r.comissao_calc : c.t === 'nf' ? r.valor_nf_calc : r[c.k]
}

export default function CrudPage({ tabela, schema, defaults, novoInicial, onNovoConsumido, abrirId, onAbrirConsumido, onVoltarOrigem, extraFilter, extraBar, rowsHook, nomeBotao, podeNovo = true }) {
  const { visao, meta, refreshKey, bump, ano } = useApp()
  const [rows, setRows] = useState(() => cacheTela.get('crud:' + tabela))
  const [erro, setErro] = useState('')
  const [q, setQ] = useState('')
  const [soAlerta, setSoAlerta] = useState(false)
  const [hidden, setHidden] = useState(() => new Set(schema.cols.filter((c) => (schema.lista ? !schema.lista.includes(c.k) : c.hide)).map((c) => c.k)))
  const [modo, setModo] = useState(() => (schema.kanban ? lerLS('modo_' + tabela, 'lista') : 'lista'))
  const trocarModo = (m) => { setModo(m); gravarLS('modo_' + tabela, m) }
  const [aba, setAba] = useState(schema.grupos[0])
  const [fp, setFp] = useState(null)       // forma de pagamento em edição: {parcelas, forma, conta_id, dirty}
  const [fpOpc, setFpOpc] = useState({})   // contas, formas, recebido nos campos antigos
  const [modEditado, setModEditado] = useState(false)
  const temFp = !!(schema.parcelas || schema.formaSimples)
  const [colPick, setColPick] = useState(false)
  const [full, setFull] = useState(false)
  // etapas do kanban: projetos (A iniciar … Finalizado) ou contratos com vigência (Proposta … Finalizado, coluna calculada)
  const etapasL = schema.etapas || ETAPAS
  const rank = (v) => { const i = etapasL.indexOf(String(v || '').toUpperCase()); return i < 0 ? 0 : i }
  const rotEtapa = (e) => schema.vigencia?.rot[e] || e.charAt(0) + e.slice(1).toLowerCase()
  const encerrado = (v) => (schema.etapas ? ['FINALIZADO', 'RENOVADO'] : ['FINALIZADO']).includes(String(v || '').toUpperCase())
  const etapaCol = schema.cols.find((c) => (schema.etapas ? c.k === 'etapa' : ['status_projeto', 'status_fin'].includes(c.k)))
  const [ren, setRen] = useState(null)     // renovação em edição: {r, valor, vig_inicio, vig_fim, …}
  const [pp, setPp] = useState(null)       // parcelas da Preventiva em edição
  const [colF, setColF] = useState({})
  const [sort, setSort] = useState(null)
  const [fimNoFim, setFimNoFim] = useState(true)
  const [etapa, setEtapa] = useState('')
  const [abertoF, setAbertoF] = useState(null)
  // filtro por mês de uma data do cadastro (ex.: projetos concluídos em cada mês do ano selecionado no topo)
  const mf = schema.mesFiltro, [mesF, setMesF] = useState('')
  const semDataMf = (x) => !x[mf.k] && !!etapaCol && rank(x[etapaCol.k]) >= 2
  const noMesF = (x) => (mesF === 'sem' ? semDataMf(x) : String(x[mf.k] || '').slice(0, 7) === `${ano}-${mesF}`)
  useEffect(() => { const h = (e) => { if (e.key === 'Escape') setFull(false) }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h) }, [])
  const [edit, setEdit] = useState(null) // {id?, values}
  const [dreId, setDreId] = useState(null)
  const comDre = ['instalacao', 'manutencao', 'continua'].includes(tabela)
  const [toast, setToast] = useToast()

  const [, setContasOk] = useState(0)
  useEffect(() => {
    if (schema.cols.some((c) => c.t === 'conta')) api('banco/opcoes').then((o) => { CONTAS_FIN = o.contas || []; setContasOk((n) => n + 1) }).catch(() => {})
  }, [schema])
  const temCliente = schema.cols.some((c) => c.t === 'cliente')
  const carregarClientes = useCallback(() => api('fiscal/tomadores?todos=1').then((l) => { CLIENTES = l || []; setContasOk((n) => n + 1) }).catch(() => {}), [])
  useEffect(() => { if (temCliente) carregarClientes() }, [temCliente, carregarClientes, refreshKey])
  const [novoCli, setNovoCli] = useState(null)     // { campo, nome } do 'Cadastrar cliente' aberto de dentro do projeto
  const temVendedor = schema.cols.some((c) => c.t === 'vendedor')
  useEffect(() => { if (temVendedor) api('comercial?vendedores=1').then((l) => { VENDEDORES = l || []; setContasOk((n) => n + 1) }).catch(() => {}) }, [temVendedor, refreshKey])
  const loadSeq = useRef(0)
  const load = useCallback(() => {
    const seq = ++loadSeq.current
    api(tabela).then((r) => { if (seq !== loadSeq.current) return; cacheTela.set('crud:' + tabela, r); setRows(r); setErro('') })
      .catch((e) => { if (seq === loadSeq.current) setErro(e.message) })
  }, [tabela])
  useEffect(load, [load, refreshKey])
  function abrir(values, id) {
    setEdit({ id, values }); setAba(schema.grupos[0]); setModEditado(false); setErro(''); setPp(null)
    if (!temFp) return
    setFp(null)
    const vazio = (o) => { setFpOpc({ contas: (o.contas || []).filter((c) => c.ativa !== 0), formas: o.formas, recebido_antigo: 0 }); setFp({ parcelas: [], forma: null, conta_id: null, dirty: false }) }
    if (!id) { api('banco/opcoes').then(vazio).catch((e) => setErro(e.message)); return }
    api(`forma-pagamento/${tabela}/${id}`).then((r) => {
      setFpOpc({ contas: r.contas, formas: r.formas, recebido_antigo: r.recebido_antigo || 0 })
      setFp({ parcelas: r.parcelas || [], forma: r.forma || null, conta_id: r.conta_id || null, dirty: false })
    }).catch((e) => setErro(e.message))
  }
  const fechar = () => { setEdit(null); setErro(''); setFp(null) }
  useEffect(() => { if (novoInicial) { abrir({ ...defaults, ...novoInicial }); onNovoConsumido && onNovoConsumido() } }, [novoInicial]) // eslint-disable-line
  // Vindo de Clientes e serviços: abre direto dentro do projeto selecionado
  // assim que a lista carrega; fechar oferece voltar para a grade de clientes.
  const [veioDeOrigem, setVeioDeOrigem] = useState(false)
  useEffect(() => {
    if (!abrirId || !rows) return
    const r = rows.find((x) => Number(x.id) === Number(abrirId))
    if (r) { abrir({ ...r }, r.id); setVeioDeOrigem(true) }
    else setErro('O projeto selecionado não foi encontrado nesta tela. Ele pode ter sido excluído ou estar em outra empresa/visão.')
    onAbrirConsumido && onAbrirConsumido()
  }, [abrirId, rows]) // eslint-disable-line

  const hasAlert = schema.cols.some((c) => c.k === 'alerta')
  const cols = schema.cols.filter((c) => !hidden.has(c.k))
  const shown = useMemo(() => {
    let r = rows || []
    if (rowsHook) r = rowsHook(r)
    if (visao !== 'TOTAL' && schema.cols.some((c) => c.k === 'empresa')) r = r.filter((x) => bateEmpresa(x.empresa, visao))
    if (extraFilter) r = r.filter(extraFilter)
    if (soAlerta) r = r.filter((x) => x.alerta === 'NEGATIVO')
    r = filtraBusca(r, q, (x) => [identificacaoProjeto(x.id_projeto ?? x.id_contrato ?? x.numero, x.cliente), ...schema.busca.map((k) => x[k])], (x) => casaCodigoCliente(q, x))
    if (mf && mesF) r = r.filter(noMesF)
    if (etapaCol && etapa) r = r.filter((x) => rank(x[etapaCol.k]) === etapasL.indexOf(etapa) && (x[etapaCol.k] || etapa === etapasL[0]))
    for (const [k, selSet] of Object.entries(colF)) {
      const c = schema.cols.find((x) => x.k === k)
      if (selSet && c) r = r.filter((x) => selSet.has(txt(c, valorCol(c, x), meta)))
    }
    if (sort) {
      const dir = sort.dir === 'asc' ? 1 : -1
      const sc = schema.cols.find((x) => x.k === sort.k) || { k: sort.k, t: '' }
      r = [...r].sort((a, b) => dir * cmp(valorCol(sc, a), valorCol(sc, b)))
    } else if (etapaCol && fimNoFim) {
      r = [...r].sort((a, b) => rank(a[etapaCol.k]) - rank(b[etapaCol.k]))
    }
    return r
  }, [rows, visao, q, soAlerta, extraFilter, rowsHook, schema, colF, sort, fimNoFim, etapa, etapaCol, meta, mesF, ano])
  const filtrosAtivos = Object.values(colF).filter(Boolean).length + (etapa ? 1 : 0) + (sort ? 1 : 0) + (mesF ? 1 : 0)
  const valorMf = schema.cols.some((c) => c.k === 'venda_valor') ? 'venda_valor' : 'valor'
  const porMes = useMemo(() => {
    if (!mf) return null
    let base = rows || []
    if (rowsHook) base = rowsHook(base)
    if (visao !== 'TOTAL' && schema.cols.some((c) => c.k === 'empresa')) base = base.filter((x) => bateEmpresa(x.empresa, visao))
    const meses = MESES_LONGOS.map(() => ({ n: 0, v: 0 })), sem = { n: 0, v: 0 }
    for (const x of base) {
      const d = String(x[mf.k] || ''), alvo = d.slice(0, 4) === String(ano) ? meses[Number(d.slice(5, 7)) - 1] : mf.semData && semDataMf(x) ? sem : null
      if (alvo) { alvo.n++; alvo.v += Number(x[valorMf]) || 0 }
    }
    return { meses, sem }
  }, [rows, rowsHook, visao, schema, ano, mf, etapaCol])   // eslint-disable-line
  const somaMf = (k) => shown.reduce((a, x) => a + (Number(x[k]) || 0), 0)
  const contEtapa = useMemo(() => { const n = {}; if (etapaCol) (rowsHook ? rowsHook(rows || []) : rows || []).forEach((x) => { const e = etapasL[rank(x[etapaCol.k])]; n[e] = (n[e] || 0) + 1 }); return n }, [rows, etapaCol]) // eslint-disable-line
  const valoresDe = (c) => {
    const base = rowsHook ? rowsHook(rows || []) : rows || []
    const set = new Set(base.map((x) => txt(c, valorCol(c, x), meta)))
    return [...set].sort((a, b) => cmp(a, b))
  }

  const groups = []
  cols.forEach((c) => { const last = groups[groups.length - 1]; if (last && last.g === c.g) last.n++; else groups.push({ g: c.g, n: 1 }) })
  const sums = {}
  cols.forEach((c) => { if (c.sum) sums[c.k] = shown.reduce((a, r) => a + (isNum(valorCol(c, r)) ? valorCol(c, r) : 0), 0) })

  const vendaK = schema.cols.some((c) => c.k === 'venda_valor') ? 'venda_valor' : 'valor'
  async function save() {
    const v = edit.values
    for (const c of schema.cols) if (c.req && (v[c.k] === undefined || v[c.k] === null || v[c.k] === '')) { setErro(`Preencha: ${c.l}`); setAba(c.g); return }
    if (schema.parcelasPrev && pp?.dirty)
      for (const [i, b] of pp.lista.entries()) if (!(Number(b.venda_valor) > 0) || !b.vencimento) { setErro(`Parcela ${i + 1}: informe vencimento e valor.`); setAba('Parcelas'); return }
    const fpMudou = temFp && fp && fp.dirty
    if (fpMudou && schema.parcelas) {
      for (const [i, x] of fp.parcelas.entries()) {
        const nome = x.tipo === 'entrada' ? 'Entrada' : `Parcela ${i + 1}`
        if (!(Number(x.valor) > 0)) { setErro(`${nome}: informe o valor.`); setAba('Forma de pagamento'); return }
        if (!x.data_prevista) { setErro(`${nome}: informe o vencimento.`); setAba('Forma de pagamento'); return }
      }
      const t = totaisForma(fp.parcelas, v[vendaK], fpOpc.recebido_antigo)
      if (t.falta < -0.005) { setErro('A soma da entrada e das parcelas passa do valor da venda. Ajuste antes de salvar.'); setAba('Forma de pagamento'); return }
    }
    try {
      const body = {}
      schema.cols.forEach((c) => { if (!isCalc(c.t) && c.t !== 'estoque') body[c.k] = v[c.k] === '' ? (c.t === 'comissao' ? 0 : null) : v[c.k] })
      // Seguro (LSS, antigo ISS) / Monitoramento (IMS): o número tem de começar com o prefixo da tela (é ele que separa na DRE)
      if (schema.prefixo && body.numero && !/^(LSS|ISS|IMS)/i.test(String(body.numero).trim())) body.numero = `${schema.prefixo} ${String(body.numero).trim()}`
      // Estoque: só é gravado quando foi digitado à mão (1) ou devolvido ao automático (0) neste formulário
      if (schema.cols.some((c) => c.t === 'estoque') && (v.estoque_manual === 1 || v.estoque_manual === 0)) {
        body.estoque_manual = v.estoque_manual
        body.material = v.material === '' || v.material === undefined ? 0 : v.material
      }
      // Mod. pagamento vazio é preenchido com o resumo da forma de pagamento (o que já foi digitado é mantido)
      if (fpMudou && schema.parcelas && fp.parcelas.length && !modEditado && !String(v.mod_pagto || '').trim()) body.mod_pagto = resumoForma(fp.parcelas)
      let id = edit.id
      if (id) await api(`${tabela}/${id}`, { method: 'PUT', body })
      else {
        id = (await api(tabela, { method: 'POST', body })).id
        setEdit((e) => ({ ...e, id }))           // se a forma de pagamento falhar, o próximo Salvar não duplica o cadastro
      }
      if (schema.parcelasPrev && edit.id) await salvarParcelas(v, id, pp)
      if (fpMudou) {
        const fpBody = schema.parcelas
          ? { parcelas: fp.parcelas.map((x) => ({ ...x, valor: Number(x.valor), conta_id: x.conta_id || null })) }
          : { forma: fp.forma, conta_id: fp.conta_id }
        await api(`forma-pagamento/${tabela}/${id}`, { method: 'PUT', body: fpBody })
      }
      fechar(); setToast(edit.id ? 'Alterações salvas.' : 'Registro incluído.'); load(); bump()
    } catch (e) { setErro(e.message); load() }
  }
  async function remove() {
    if (!window.confirm('Excluir este registro? Esta ação não pode ser desfeita.')) return
    try {
      await api(`${tabela}/${edit.id}`, { method: 'DELETE' })
      fechar(); setToast('Registro excluído.'); load(); bump()
    } catch (e) { setErro(e.message) }
  }
  // Renovar: cria o novo período (registro novo, com o seu valor e boletos); o cartão atual volta para Vigente/Em andamento
  function abrirRenovar(r) {
    const ini = umDiaDepois(r.vig_fim) || hoje()
    setRen({ r, valor: r.valor ?? r.venda_valor ?? '', vig_inicio: ini, vig_fim: '', numero: '', id_contrato: r.id_contrato || '',
      parcelas: r.parcelas || 12, primeiro_vencimento: ini, mod_pagto: r.mod_pagto || '', erro: '' })
  }
  async function renovar() {
    try {
      const { r, erro: _e, ...body } = ren
      const { id } = await api(`${tabela}/${r.id}/renovar`, { method: 'POST', body })
      setRen(null); setEdit(null); bump()
      const rs = await api(tabela); setRows(rs)
      const novo = rs.find((x) => x.id === id)
      setToast(`${r[schema.chave] || 'Contrato'} renovado` + (r.vig_fim && r.vig_fim >= hoje() ? `: volta para ${schema.vigencia.rot.VIGENTE} até ${dateBR(r.vig_fim)}` : '') + `; o novo período começa em ${dateBR(novo?.vig_inicio)}.`)
      if (novo && schema.parcelas) { abrir({ ...novo }, id); setAba('Forma de pagamento') }   // seguro: já abre para lançar os boletos
    } catch (e) { setRen((x) => ({ ...x, erro: e.message })) }
  }
  async function moverVigencia(r, valor) {
    const rot = schema.vigencia.rot
    let body
    if (valor === 'RENOVACAO') {
      if (r.renovado_para) { setToast('Este contrato já foi renovado.'); return }
      abrirRenovar(r); return
    }
    if (valor === 'PROPOSTA') body = { status_fin: 'PROPOSTA' }
    if (valor === 'VIGENTE') {
      if (r.vig_fim && r.vig_fim < hoje()) { setToast(`A vigência terminou em ${dateBR(r.vig_fim)}. Para continuar, use Renovar.`); return }
      body = { status_fin: 'VIGENTE', vig_inicio: r.vig_inicio || hoje(), vig_fim: r.vig_fim || null }
    }
    if (valor === 'FINALIZADO') {
      if (!window.confirm(`Encerrar ${r[schema.chave] || ''} (${r.cliente || ''})? Use quando o cliente cancelar ou avisar que não vai renovar. Os boletos já lançados não mudam.`)) return
      body = { status_fin: 'FINALIZADO' }
    }
    if (!body) return
    try {
      await api(`${tabela}/${r.id}`, { method: 'PUT', body })
      setToast(`${r[schema.chave] || 'Registro'} → ${rot[valor]}${valor === 'VIGENTE' && !r.vig_inicio ? ` (vigência a partir de hoje, ${dateBR(hoje())}; ajuste no cadastro se for outra data)` : ''}`)
    } catch (e) { setErro(e.message) }
    load(); bump()
  }
  async function mover(r, valor) {
    const kb = schema.kanban
    if (schema.vigencia) return moverVigencia(r, valor)
    let body = { [kb.k]: valor || null }
    if (tabela === 'continua') {
      const pago = valor === 'PAGO'
      if (!window.confirm(pago ? `Marcar ${r.id_contrato || ''} (${r.cliente || ''}) como recebido${r.data_recebimento ? '' : ' hoje'}?` : `Desfazer o recebimento de ${r.id_contrato || ''} (${r.cliente || ''})?`)) return
      body = { status: pago ? 'PAGO' : null, data_recebimento: pago ? r.data_recebimento || hoje() : null }
    }
    setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, ...body } : x)))
    try {
      await api(`${tabela}/${r.id}`, { method: 'PUT', body })
      setToast(`${r[schema.chave] || 'Registro'} → ${kb.cols.find(([k]) => k === (valor || ''))?.[1] || valor}`)
    } catch (e) { setErro(e.message) }
    load(); bump()
  }

  const cur = edit && edit.values
  const set = (k, val) => { if (k === 'mod_pagto') setModEditado(true); setEdit((e) => ({ ...e, values: { ...e.values, [k]: val } })) }

  function input(c) {
    const v = cur[c.k] ?? ''
    if (c.t === 'estoque') return <EstoqueProjeto tabela={tabela} id={edit.id} valor={cur[c.k]} auto={cur.estoque_auto === 1} manual={cur.estoque_manual === 1}
      onDigitar={(val) => setEdit((e) => ({ ...e, values: { ...e.values, [c.k]: val, estoque_manual: 1 } }))}
      onAutomatico={(soma) => setEdit((e) => ({ ...e, values: { ...e.values, [c.k]: soma, estoque_manual: 0 } }))} />
    if (c.t === 'impostos') {
      // Impostos só existem com NF emitida. Antes disso, "Calcular impostos" liga uma simulação que vale só para o projeto
      // (custo, margem e DRE do projeto); a DRE mensal não leva. Nada é gravado em valor: emitiu a NF, vale o automático.
      const emitida = String(cur.status_nf || '').toUpperCase() === 'EMITIDA', sim = Number(cur.simular_impostos) === 1
      const venda = Number(cur.venda_valor) || 0, semNf = cur.valor_nf === null || cur.valor_nf === undefined || cur.valor_nf === ''
      const base = !semNf ? Number(cur.valor_nf) || 0 : tabela === 'instalacao' ? Math.max(venda - (Number(cur.compra_kit) || 0), 0) : venda
      const emp = cur.empresa || meta.params.empresa_conta_azul, smp = (meta.params._simples || []).includes(emp)
      const aV = Number((meta.params._pis || {})[emp]) || 0, aI = smp ? 0 : Number(meta.params.iss_aliquota) || 0
      const p2 = (x) => (x * 100).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%'
      const conta = <>{smp ? <>Simples (DAS) {p2(aV)}: <b>{money(base * aV)}</b></> : <>ISS {p2(aI)}: <b>{money(base * aI)}</b> · PIS/COFINS {p2(aV)}: <b>{money(base * aV)}</b></>} · total <b>{money(base * (aV + aI))}</b>, sobre a NF de {money(base)} ({emp || 'empresa não informada'})</>
      if (emitida) return <div className="note info">NF emitida: impostos automáticos, no projeto e na DRE do mês. {conta}.</div>
      if (sim) return <div className="note">
        <b>Simulação ligada.</b> {conta}. Entra no custo, na margem e na DRE deste projeto; a DRE do mês só leva quando a NF for emitida, e aí o cálculo passa a ser o automático, sem somar duas vezes.
        <div style={{ marginTop: 6 }}><button type="button" className="btn sm" onClick={() => set(c.k, 0)}>Remover simulação</button></div></div>
      return <div className="note info">
        NF não emitida: este projeto está sem impostos, no custo e na DRE.
        <div style={{ marginTop: 6 }}><button type="button" className="btn sm gold" onClick={() => set(c.k, 1)}>Calcular impostos (simular)</button> <span className="muted">daria {money(base * (aV + aI))}</span></div></div>
    }
    if (c.t === 'nf') {
      // vazio (null) = automático; digitado = valor manual da nota. Apagar o campo e salvar volta ao automático.
      const auto = cur[c.k] === null || cur[c.k] === undefined
      const venda = Number(cur.venda_valor) || 0
      const calc = Math.round((c.nfBase === 'kit' ? Math.max(venda - (Number(cur.compra_kit) || 0), 0) : venda) * 100) / 100
      const regra = c.nfBase === 'kit' ? 'venda − compra do kit' : 'valor do contrato'
      return <>
        <input type="number" step="0.01" value={auto ? calc : v} onChange={(e) => set(c.k, e.target.value)} />
        <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 2 }}>
          {auto ? `Automático: ${regra} (acompanha os valores). Digite outro valor se a nota sair diferente.`
            : v === '' ? `Campo vazio: ao salvar volta para o automático (${regra}). `
              : 'Valor da nota digitado à mão. '}
          {!auto && <button type="button" className="link" onClick={() => set(c.k, null)}>Voltar para o automático ({money(calc)})</button>}
        </div>
      </>
    }
    if (c.t === 'comissao') {
      // vazio (null) = automático: % do vendedor na regra comercial em vigor na data da venda (Comercial › Configurações,
      // 2/12/2026); antes das regras, o % dos Parâmetros. Apagado ('' ou 0) = sem comissão.
      const aliq = aliquotaComissao(meta.params, cur.vendedor, cur.inicio)
      const auto = cur[c.k] === null || cur[c.k] === undefined
      const calc = Math.round((Number(cur.venda_valor) || 0) * aliq * 100) / 100
      const zero = !auto && (cur[c.k] === '' || Number(cur[c.k]) === 0)
      return <>
        <input type="number" step="0.01" value={auto ? calc : v} onChange={(e) => set(c.k, e.target.value)} />
        <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 2 }}>
          {auto ? `Automático: ${pct(aliq)} da venda (acompanha a venda). Apague para ficar sem comissão.`
            : zero ? 'Sem comissão neste projeto. ' : 'Valor digitado à mão. '}
          {!auto && <button type="button" className="link" onClick={() => set(c.k, null)}>Voltar para {pct(aliq)} automático</button>}
        </div>
      </>
    }
    if (c.t === 'vendedor') {            // 27/11/2026: RH (área Comercial ou cargo de vendedor) + Parâmetros › fora do RH
      const dIni = cur.inicio || cur.data || cur.vig_inicio || ''         // data de início do projeto
      const vs = VENDEDORES.filter((x) => vendedorNaData(x, dIni)).map((x) => x.nome)
      const atual = v && !vs.includes(v) ? [v] : []                     // nome já gravado (ex.: desligado) continua no projeto
      const rot = (n) => { const x = VENDEDORES.find((y) => y.nome === n); return x && x.desligado ? n + ' (desligado)' : n }
      return <select value={v} onChange={(e) => set(c.k, e.target.value)}><option value="">(sem vendedor)</option>{[...vs, ...atual].map((o) => <option key={o} value={o}>{rot(o)}</option>)}</select>
    }
    if (c.t === 'select') return <select value={v} onChange={(e) => set(c.k, e.target.value)}><option value="" />{c.opts.map((o) => <option key={o} value={o}>{c.rot?.[o] || o}</option>)}</select>
    if (c.t === 'date') return <input type="date" value={v || ''} onChange={(e) => set(c.k, e.target.value)} />
    if (c.t === 'money') return <input type="number" step="0.01" value={v} onChange={(e) => set(c.k, e.target.value)} />
    if (c.t === 'int' || c.t === 'num') return <input type="number" step={c.t === 'int' ? '1' : 'any'} min={c.min} max={c.max} value={v} onChange={(e) => set(c.k, e.target.value)} />
    if (c.t === 'cliente') return <div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
      <select value={v ?? ''} onChange={(e) => set(c.k, e.target.value === '' ? null : Number(e.target.value))} style={{ flex: 1, minWidth: 0 }}>
        <option value="">(não ligado ao cadastro)</option>{CLIENTES.map((x) => <option key={x.id} value={x.id}>{x.codigo_lumeris ? x.codigo_lumeris + ' · ' : ''}{x.nome}{x.cpf_cnpj ? ' · ' + x.cpf_cnpj : ''}</option>)}</select>
      <button type="button" className="btn sm" onClick={() => setNovoCli({ campo: c.k, nome: String(cur.cliente || '').replace(/\s*\([^)]*\)\s*$/, '') })}>+ Cadastrar</button></div>
    if (c.t === 'conta') return <select value={v ?? ''} onChange={(e) => set(c.k, e.target.value === '' ? null : Number(e.target.value))}><option value="">Definir na conciliação</option>{CONTAS_FIN.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</select>
    if (c.t === 'dre') return <select value={v} onChange={(e) => set(c.k, e.target.value === '' ? null : Number(e.target.value))}><option value="">(sem código – fora da DRE)</option>{meta.plano.map((p) => <option key={p.codigo} value={p.codigo}>{p.codigo} · {p.nome}</option>)}</select>
    if (c.t === 'categoria') return <><input type="text" list="dl-cat" value={v} onChange={(e) => set(c.k, e.target.value)} /><datalist id="dl-cat">{meta.categorias.map((x) => <option key={x}>{x}</option>)}</datalist></>
    if (c.list) return <><input type="text" list={'dl-' + c.k} value={v} onChange={(e) => set(c.k, e.target.value)} /><datalist id={'dl-' + c.k}>{c.list.map((x) => <option key={x}>{x}</option>)}</datalist></>
    if (c.k.startsWith('fornecedor')) return <input type="text" value={v} onChange={(e) => set(c.k, e.target.value)} placeholder="nome ou CNPJ"
      onBlur={async (e) => { const nome = await nomePorCnpj(e.target.value); if (nome) set(c.k, nome) }} />
    return <input type="text" value={v} onChange={(e) => set(c.k, e.target.value)} />
  }

  return (
    <div className={'crud' + (full ? ' fs' : '')}>
      <div className="row" style={{ marginBottom: 12 }}>
        <input type="search" placeholder="Buscar… (nome, código ou ID L001)" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 260 }} aria-label="Buscar" />
        {hasAlert && <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={soAlerta} onChange={(e) => setSoAlerta(e.target.checked)} /> Só margem abaixo da meta</label>}
        {extraBar}
        {etapaCol && <label className="row" style={{ gap: 6 }} title="Contratos executados/finalizados descem para o fim da lista"><input type="checkbox" checked={fimNoFim} onChange={(e) => setFimNoFim(e.target.checked)} /> Finalizados no fim</label>}
        {filtrosAtivos > 0 && <button className="btn sm" onClick={() => { setColF({}); setSort(null); setEtapa(''); setMesF('') }}>Limpar filtros ({filtrosAtivos})</button>}
        <span className="spacer" />
        <span style={{ color: 'var(--muted)' }}>{shown.length} {shown.length === 1 ? 'registro' : 'registros'}</span>
        {schema.kanban && (
          <span className="seg" role="group" aria-label="Modo de exibição">
            <button className={modo === 'lista' ? 'on' : ''} onClick={() => trocarModo('lista')}>Lista</button>
            <button className={modo === 'kanban' ? 'on' : ''} onClick={() => trocarModo('kanban')}>Kanban</button>
          </span>)}
        {modo === 'lista' && <div style={{ position: 'relative' }}>
          <button className="btn" onClick={() => setColPick((x) => !x)}><Icon n="cols" /> Colunas</button>
          {colPick && (
            <div className="pop" onMouseLeave={() => setColPick(false)}>
              {schema.grupos.map((g) => (
                <div key={g}><h5>{g}</h5>{schema.cols.filter((c) => c.g === g).map((c) => (
                  <label key={c.k}><input type="checkbox" checked={!hidden.has(c.k)} onChange={() => setHidden((h) => { const n = new Set(h); n.has(c.k) ? n.delete(c.k) : n.add(c.k); return n })} />{c.l}</label>
                ))}</div>
              ))}
            </div>
          )}
        </div>}
        <button className="btn" onClick={() => setFull((x) => !x)} title="Esc para sair">{full ? 'Sair da tela cheia' : 'Tela cheia'}</button>
        {podeNovo && <button className="btn gold" onClick={() => abrir({ ...defaults })}><Icon n="plus" /> {nomeBotao || `Novo ${schema.singular}`}</button>}
      </div>
      {porMes && rows && rows.length > 0 && (
        <div className="chips mesf" style={{ marginBottom: 10 }}>
          <b className="mesf-rot">{mf.rot} ({ano})</b>
          <button className={'btn sm' + (!mesF ? ' on' : '')} onClick={() => setMesF('')}>Todos</button>
          {porMes.meses.map((m, i) => { const k = String(i + 1).padStart(2, '0'); return (
            <button key={k} className={'btn sm' + (mesF === k ? ' on' : '')} disabled={!m.n} onClick={() => setMesF(mesF === k ? '' : k)}
              title={m.n ? `${MESES_LONGOS[i]}: ${m.n} · ${money(m.v)}` : `${MESES_LONGOS[i]}: nenhum`}>{MESES_LONGOS[i].slice(0, 3)}{m.n ? ` (${m.n})` : ''}</button>) })}
          {porMes.sem.n > 0 && <button className={'btn sm' + (mesF === 'sem' ? ' on' : '')} onClick={() => setMesF(mesF === 'sem' ? '' : 'sem')}
            title="Executados ou finalizados sem data de conclusão: a receita ainda não entrou na DRE">Sem data ({porMes.sem.n})</button>}
        </div>)}
      {mf && mesF && rows && (
        <div className={'note ' + (mesF === 'sem' ? 'warn' : 'info')} style={{ marginBottom: 10 }}>
          {mesF === 'sem'
            ? <><b>{shown.length} {shown.length === 1 ? schema.singular : schema.singular + 's'} executado(s) ou finalizado(s) sem data de conclusão</b> · {money(somaMf(valorMf))}. Sem a data, a receita não entra em nenhum mês da DRE: abra cada um e preencha.</>
            : <><b>{mf.rot} {MESES_LONGOS[Number(mesF) - 1].toLowerCase()}/{ano}: {shown.length}</b> · vendido {money(somaMf(valorMf))}
              {schema.cols.some((c) => c.k === 'resultado') && <> · resultado com impostos {money(somaMf('resultado'))}{somaMf(valorMf) > 0 ? ` (margem ${pct(somaMf('resultado') / somaMf(valorMf))})` : ''}</>}.
              {mf.nota ? ' ' + mf.nota : ''}</>}
        </div>)}
      {modo === 'kanban' && rows && rows.length > 0 && (
        <Kanban rows={shown} schema={schema} onOpen={(r) => abrir({ ...r }, r.id)} onMove={mover} onDre={comDre ? (r) => setDreId(r.id) : null}
          onRenovar={schema.vigencia ? abrirRenovar : null} />)}
      {modo === 'lista' && etapaCol && rows && rows.length > 0 && (
        <div className="chips" style={{ marginBottom: 10 }}>
          <button className={'btn sm' + (!etapa ? ' on' : '')} onClick={() => setEtapa('')}>Todos ({Object.values(contEtapa).reduce((a, b) => a + b, 0)})</button>
          {etapasL.filter((e) => !schema.etapas || contEtapa[e] || etapasL.indexOf(e) < 4).map((e) => <button key={e} className={'btn sm' + (etapa === e ? ' on' : '')} onClick={() => setEtapa(etapa === e ? '' : e)}>{rotEtapa(e)} ({contEtapa[e] || 0})</button>)}
        </div>)}
      {erro && !edit && <div className="err" style={{ marginBottom: 10 }}>{erro}</div>}
      {rows && rows.length === 0 && <div className="card"><Empty title={`Nenhum ${schema.singular} cadastrado`}>Use “{nomeBotao || `Novo ${schema.singular}`}” ou importe sua planilha em Dados e backup.</Empty></div>}
      {modo === 'lista' && rows && rows.length > 0 && (
        <div className="tablewrap big">
          <table className="t">
            <thead>
              <tr className="group-row">{groups.map((g, i) => <th key={i} colSpan={g.n}>{g.g}</th>)}{comDre && <th />}</tr>
              <tr>{cols.map((c, i) => {
                const ativo = !!colF[c.k], ord = sort && sort.k === c.k ? sort.dir : null
                return (
                  <th key={c.k} className={(isNumeric(c.t) ? 'num ' : '') + (i === 0 ? 'sticky' : '')} style={{ top: 33 }}>
                    <span className="thf">
                      <button className="thl" onClick={() => setSort(ord === 'asc' ? { k: c.k, dir: 'desc' } : ord === 'desc' ? null : { k: c.k, dir: 'asc' })} title="Clique para ordenar">{c.l}{ord ? (ord === 'asc' ? ' ↑' : ' ↓') : ''}</button>
                      <button className={'thb' + (ativo ? ' on' : '')} onClick={() => setAbertoF(abertoF === c.k ? null : c.k)} aria-label={`Filtrar ${c.l}`}>▾</button>
                      {abertoF === c.k && <FiltroCol col={c} valores={valoresDe(c)} sel={colF[c.k] || null} sort={ord}
                        onSel={(n) => setColF((f) => ({ ...f, [c.k]: n }))} onSort={(d) => setSort({ k: c.k, dir: d })} onClose={() => setAbertoF(null)} />}
                    </span>
                  </th>)
              })}{comDre && <th className="noprint">DRE</th>}</tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className={"click" + (etapaCol && encerrado(r[etapaCol.k]) ? " done" : "")} onClick={() => abrir({ ...r }, r.id)}>
                  {cols.map((c, i) => (
                    <td key={c.k} className={(isNumeric(c.t) ? 'num ' : '') + (isCalc(c.t) ? 'calc ' : '') + (i === 0 ? 'sticky' : '')} style={c.w ? { minWidth: c.w } : null}>{renderCell(c, valorCol(c, r), meta)}</td>
                  ))}
                  {comDre && <td className="noprint"><button className="btn sm" onClick={(e) => { e.stopPropagation(); setDreId(r.id) }} title="DRE deste projeto (imprimir / exportar)">DRE</button></td>}
                </tr>
              ))}
            </tbody>
            {Object.keys(sums).length > 0 && (
              <tfoot><tr>{cols.map((c, i) => <td key={c.k} className={isNumeric(c.t) ? 'num' : ''}>{i === 0 ? 'Total' : sums[c.k] !== undefined ? money(sums[c.k]) : ''}</td>)}{comDre && <td />}</tr></tfoot>
            )}
          </table>
        </div>
      )}
      {edit && (
        <Modal title={(edit.id ? `Editar ${schema.singular}` : `Novo ${schema.singular}`) + (cur[schema.chave] ? ` · ${identificacaoProjeto(cur[schema.chave], cur.cliente)}` : '')}
          onClose={fechar} wide={temFp}
          footer={<>
            {edit.id && <button className="btn danger" onClick={remove} style={{ marginRight: 'auto' }}>Excluir</button>}
            {edit.id && schema.vigencia && !cur.renovado_para && ['VIGENTE', 'RENOVACAO', 'FINALIZADO'].includes(cur.etapa) &&
              <button className="btn gold" onClick={() => abrirRenovar(cur)}>Renovar</button>}
            {fp && fp.dirty && <span className="muted" style={{ marginRight: 'auto' }}>Forma de pagamento alterada: clique em Salvar para gravar.</span>}
            {veioDeOrigem && onVoltarOrigem && <button className="btn" onClick={() => { fechar(); setVeioDeOrigem(false); onVoltarOrigem() }}>← Voltar aos clientes</button>}
            <button className="btn" onClick={fechar}>Cancelar</button>
            <button className="btn pri" onClick={save}>Salvar</button></>}>
          {schema.grupos.length > 1 && <Tabs tabs={schema.grupos.map((g) => [g, g])} value={aba} onChange={setAba} />}
          {erro && <div className="err">{erro}</div>}
          {schema.grupos.filter((g) => schema.grupos.length === 1 || g === aba).map((g) => {
            const gc = schema.cols.filter((c) => c.g === g && (edit.id || !isCalc(c.t)) )
            const editable = gc.filter((c) => !isCalc(c.t)), calc = gc.filter((c) => isCalc(c.t))
            const ehFp = g === 'Forma de pagamento' && temFp
            return (
              <div className="fgrp" key={g}>
                {(editable.length > 0 || (calc.length > 0 && !(ehFp && schema.parcelas)) || (ehFp && schema.formaSimples)) && (
                  <div className="fields">
                    {editable.map((c) => <Field key={c.k} label={c.l + (c.req ? ' *' : '')}>{input(c)}{c.dica && <div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 2 }}>{c.dica}</div>}</Field>)}
                    {ehFp && schema.formaSimples && fp && <>
                      <Field label="Tipo de pagamento"><select value={fp.forma || ''} onChange={(e) => setFp({ ...fp, forma: e.target.value || null, dirty: true })}><option value="" />{(fpOpc.formas || []).map((f) => <option key={f}>{f}</option>)}</select></Field>
                      <Field label="Banco / conta"><select value={fp.conta_id || ''} onChange={(e) => setFp({ ...fp, conta_id: e.target.value || null, dirty: true })}><option value="">Definir depois</option>{(fpOpc.contas || []).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select></Field>
                    </>}
                    {!(ehFp && schema.parcelas) && calc.map((c) => <Field key={c.k} label={c.l + ' (calculado)'}><div className="calcv">{renderCell(c, cur[c.k], meta) || '–'}</div></Field>)}
                  </div>)}
                {ehFp && schema.parcelas && (fp
                  ? <FormaPagamento venda={cur[vendaK]} fp={fp} setFp={setFp} opc={fpOpc} />
                  : <div className="muted">Carregando forma de pagamento…</div>)}
                {ehFp && schema.parcelas && edit.id && cur.desconto_total > 0 && <div className="muted">Descontos concedidos em Contas a receber: {money(cur.desconto_total)} (já abatidos da venda).</div>}
                {g === 'Parcelas' && schema.parcelasPrev && <ParcelasPreventiva id={edit.id} contrato={cur} pp={pp} setPp={setPp} />}
                {g === 'Contrato' && schema.vigencia && edit.id && (cur.renovado_para || cur.renovado_de) && <div className="note info" style={{ marginTop: 8 }}>
                  {cur.renovado_para ? <>Já renovado: o novo período está cadastrado ({(rows || []).find((x) => x.id === cur.renovado_para)?.[schema.chave] || '#' + cur.renovado_para}). Este cartão fica em {schema.vigencia.rot.VIGENTE} até o fim da vigência e depois sai do quadro.</> : null}
                  {cur.renovado_de && cur.etapa === 'PROXIMO' ? <> Esta é a renovação de {(rows || []).find((x) => x.id === cur.renovado_de)?.[schema.chave] || '#' + cur.renovado_de}; aparece no quadro quando a vigência começar.</> : null}
                </div>}
              </div>
            )
          })}
        </Modal>
      )}
      {dreId && <ProjetoDre tab={tabela} id={dreId} onClose={() => setDreId(null)} />}
      {ren && (
        <Modal title={`Renovar ${ren.r[schema.chave] || ''} – ${ren.r.cliente || ''}`} onClose={() => setRen(null)}
          footer={<><button className="btn" onClick={() => setRen(null)}>Cancelar</button><button className="btn pri" onClick={renovar}>Renovar</button></>}>
          {ren.erro && <div className="err">{ren.erro}</div>}
          <p className="hint">O contrato atual {ren.r.vig_fim && ren.r.vig_fim >= hoje() ? <>volta para <b>{schema.vigencia.rot.VIGENTE}</b> e continua valendo até {dateBR(ren.r.vig_fim)}</> : <>sai do quadro como renovado</>}.
            O novo período vira um cadastro próprio, com o seu valor e {schema.parcelasPrev ? 'as suas parcelas' : 'os seus boletos'}, e entra no quadro quando a vigência começar.</p>
          <div className="fields">
            {schema.parcelasPrev
              ? <Field label="Nº do contrato (LE / LEV / LMN)"><input type="text" value={ren.id_contrato} onChange={(e) => setRen({ ...ren, id_contrato: e.target.value })} /></Field>
              : <Field label={`Nº do novo período (${schema.prefixo || 'LSS/IMS'} …) *`}><input type="text" placeholder={`ex.: ${schema.prefixo || 'LSS'} 070-12-2026`} value={ren.numero} onChange={(e) => setRen({ ...ren, numero: e.target.value })} /></Field>}
            <Field label={schema.parcelasPrev ? 'Valor total do novo período *' : 'Valor do novo período *'}><input type="number" step="0.01" value={ren.valor} onChange={(e) => setRen({ ...ren, valor: e.target.value })} /></Field>
            <Field label="Início da vigência"><input type="date" value={ren.vig_inicio} onChange={(e) => setRen({ ...ren, vig_inicio: e.target.value, primeiro_vencimento: ren.primeiro_vencimento === ren.vig_inicio ? e.target.value : ren.primeiro_vencimento })} /></Field>
            <Field label="Fim da vigência"><input type="date" value={ren.vig_fim} onChange={(e) => setRen({ ...ren, vig_fim: e.target.value })} /><div style={{ fontSize: 11.5, color: 'var(--muted)', marginTop: 2 }}>Vazio = início + 12 meses − 1 dia.</div></Field>
            {schema.parcelasPrev && <>
              <Field label="Nº de parcelas (mensais)"><input type="number" min="1" value={ren.parcelas} onChange={(e) => setRen({ ...ren, parcelas: e.target.value })} /></Field>
              <Field label="1º vencimento"><input type="date" value={ren.primeiro_vencimento} onChange={(e) => setRen({ ...ren, primeiro_vencimento: e.target.value })} /></Field>
            </>}
            <Field label="Mod. pagamento"><input type="text" value={ren.mod_pagto} onChange={(e) => setRen({ ...ren, mod_pagto: e.target.value })} /></Field>
          </div>
          {schema.parcelasPrev && Number(ren.valor) > 0 && Number(ren.parcelas) > 0 && <p className="hint">Gera {ren.parcelas} parcelas de {money(Number(ren.valor) / Number(ren.parcelas))} a partir de {dateBR(ren.primeiro_vencimento)}.</p>}
          {!schema.parcelasPrev && <p className="hint">Depois de renovar, o novo período abre na aba Forma de pagamento para você lançar os boletos.</p>}
        </Modal>)}
      {novoCli && <ClienteModal c={{ nome: novoCli.nome }} onClose={() => setNovoCli(null)}
        onSalvo={async (m, id) => { const campo = novoCli.campo; setNovoCli(null); await carregarClientes(); if (id) set(campo, id); setToast(m) }} />}
      {toast}
    </div>
  )
}
