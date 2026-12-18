// Relatórios (hub do Lumeris Financeiro): Comercial, DRE Financeiro,
// DRE Contábil, Fluxo de Planejamento e Estoque — rotas /api/v2/relatorios/*.
//
// Consumo DEFENSIVO de propósito: o backend desta fase é construído em
// paralelo, então cada resposta é normalizada aqui (array direto ou dentro
// de linhas/itens/dados; número ou string "1.234,56"; valores[12] ou objeto
// por mês; percentual como fração 0,31 ou já em 31). Campo que vier
// diferente vira tabela genérica em vez de quebrar a tela.
//
// Contexto global: visao/ano/mesFech vêm do V2App; o seletor
// Total/Iluminar/Lumeris + ano + fechamento é o filtro do V2App
// (página 'relatorios' em COM_FILTRO), visível no topo desta tela.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, brl, cap, dateBR, dec, MESES, MESES_LONGOS, money, pct, useApp } from '../lib'
import { Badge, Empty, Kpi, Modal, Tabs, useToast } from '../components/ui'

// ------------------------------------------------------------------ defensivo
export const ehObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
export function num(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'string') {
    const s = v.replace(/[R$\s%]/g, '')
    if (!s || !/^-?[\d.,]+$/.test(s)) return null
    const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s)
    return Number.isFinite(n) ? n : null
  }
  return null
}
export const arr = (v) => {
  if (Array.isArray(v)) return v
  if (ehObj(v)) for (const k of ['linhas', 'itens', 'dados', 'rows', 'lista', 'registros']) if (Array.isArray(v[k])) return v[k]
  return []
}
export const pick = (o, ks) => { if (!ehObj(o)) return undefined; for (const k of ks) if (o[k] !== undefined && o[k] !== null) return o[k]; return undefined }
// percentual: fração (0,31) ou já em % (31) — normaliza para fração
export const fracao = (v) => { const n = num(v); return n === null ? null : Math.abs(n) > 1.5 ? n / 100 : n }
export const rotulo = (k) => String(k).replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
const RE_DINHEIRO = /valor|total|receita|custo|despesa|saldo|preco|preço|ticket|margem_r|lucro|ebit|cmv|pagar|receber|orcado|orçado|realizado|meta_r|venda/i
const RE_PCT = /pct|percent|convers|margem(?!_r)|taxa|av$|particip/i
export function fmtCelula(k, v) {
  if (v === null || v === undefined || v === '') return '–'
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não'
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return dateBR(v)
  const n = num(v)
  if (n !== null && (typeof v === 'number' || /^-?[\d.,]+$/.test(String(v).trim()))) {
    if (RE_PCT.test(k)) return pct(fracao(n))
    if (RE_DINHEIRO.test(k)) return brl(n)
    return Number.isInteger(n) ? String(n) : dec(n)
  }
  if (ehObj(v) || Array.isArray(v)) return JSON.stringify(v)
  return String(v)
}
// valores de 12 meses: array, objeto {1..12}/{jan..} ou campos mes_1..mes_12
export function meses12(o) {
  const v = pick(o, ['valores', 'meses', 'valores_meses', 'serie'])
  if (Array.isArray(v)) return Array.from({ length: 12 }, (_, i) => num(ehObj(v[i]) ? pick(v[i], ['valor', 'total', 'realizado']) : v[i]))
  if (ehObj(v)) return Array.from({ length: 12 }, (_, i) => num(v[i + 1] ?? v[String(i + 1)] ?? v[MESES[i].toLowerCase()]))
  if (ehObj(o) && (o.mes_1 !== undefined || o.m1 !== undefined)) return Array.from({ length: 12 }, (_, i) => num(o[`mes_${i + 1}`] ?? o[`m${i + 1}`]))
  return null
}

function useDados(path, deps) {
  const [st, setSt] = useState({ d: null, erro: '', carregando: true })
  const recarregar = useCallback(() => {
    if (!path) { setSt({ d: null, erro: '', carregando: false }); return }
    let vivo = true
    setSt((s) => ({ ...s, carregando: true }))
    api(path).then((d) => vivo && setSt({ d, erro: '', carregando: false }))
      .catch((e) => vivo && setSt({ d: null, erro: e.message, carregando: false }))
    return () => { vivo = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps])
  useEffect(recarregar, [recarregar])
  return { ...st, recarregar }
}
const qs = (o) => Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== '')
  .map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')

// ------------------------------------------------------------------ genéricos
export function TabelaGenerica({ linhas, maxCol = 14 }) {
  const rows = arr(linhas).filter((r) => r !== null && r !== undefined)
  if (!rows.length) return <div className="muted">Sem registros.</div>
  if (!ehObj(rows[0])) return <div className="row" style={{ gap: 6 }}>{rows.map((r, i) => <Badge key={i}>{String(r)}</Badge>)}</div>
  const cols = [...new Set(rows.flatMap((r) => Object.keys(ehObj(r) ? r : {})))]
    .filter((c) => rows.some((r) => !ehObj(r[c]) && !Array.isArray(r[c]))).slice(0, maxCol)
  return (
    <div className="tablewrap big"><table className="t">
      <thead><tr>{cols.map((c) => <th key={c} className={RE_DINHEIRO.test(c) || RE_PCT.test(c) ? 'num' : ''}>{rotulo(c)}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => <tr key={r.id ?? i}>{cols.map((c) => (
        <td key={c} className={num(r[c]) !== null && typeof r[c] !== 'string' ? 'num' : ''}>{fmtCelula(c, r[c])}</td>))}</tr>)}</tbody>
    </table></div>
  )
}
export function KpisObjeto({ dados, excluir = [] }) {
  if (!ehObj(dados)) return null
  const itens = Object.entries(dados).filter(([k, v]) => !excluir.includes(k) && !ehObj(v) && !Array.isArray(v) && v !== null && v !== '')
  if (!itens.length) return null
  return <div className="grid g4">{itens.slice(0, 12).map(([k, v]) => (
    <Kpi key={k} small label={rotulo(k)} value={fmtCelula(k, v)} neg={num(v) !== null && num(v) < 0} />))}</div>
}
// Renderiza qualquer objeto de relatório: escalares viram KPIs, arrays de
// objetos viram tabelas, objetos aninhados viram seções (1 nível).
export function SecoesGenericas({ dados, excluir = [] }) {
  if (Array.isArray(dados)) return <div className="card"><TabelaGenerica linhas={dados} /></div>
  if (!ehObj(dados)) return dados == null ? null : <div className="card">{String(dados)}</div>
  const chaves = Object.keys(dados).filter((k) => !excluir.includes(k) && dados[k] !== null && dados[k] !== undefined && dados[k] !== '')
  const escalares = chaves.filter((k) => !ehObj(dados[k]) && !Array.isArray(dados[k]))
  const resto = chaves.filter((k) => !escalares.includes(k))
  return <>
    {escalares.length > 0 && <KpisObjeto dados={Object.fromEntries(escalares.map((k) => [k, dados[k]]))} />}
    {resto.map((k) => {
      const v = dados[k]
      if (Array.isArray(v)) return (
        <div className="card" key={k} style={{ marginTop: 14 }}><h2>{rotulo(k)}</h2>
          {v.length && ehObj(v[0]) && meses12(v[0]) ? <TabelaMeses linhas={v} /> : <TabelaGenerica linhas={v} />}</div>)
      const sub = Object.entries(v).filter(([, x]) => x !== null && x !== undefined)
      return (
        <div className="card" key={k} style={{ marginTop: 14 }}><h2>{rotulo(k)}</h2>
          {sub.every(([, x]) => !ehObj(x) && !Array.isArray(x))
            ? <KpisObjeto dados={v} />
            : sub.map(([sk, sv]) => <div key={sk}><h3>{rotulo(sk)}</h3>
              {Array.isArray(sv) ? <TabelaGenerica linhas={sv} /> : ehObj(sv) ? <KpisObjeto dados={sv} /> : <p>{fmtCelula(sk, sv)}</p>}</div>)}
        </div>)
    })}
  </>
}
// linhas com valores[12] (formato da DRE do indicadores): código, nome, meses, total, AV%
export function TabelaMeses({ linhas, onCelula }) {
  const rows = arr(linhas)
  if (!rows.length) return <div className="muted">Sem linhas.</div>
  return (
    <div className="tablewrap big"><table className="t">
      <thead><tr><th>Cód.</th><th>Linha</th>{MESES.map((m) => <th key={m} className="num">{m}</th>)}<th className="num">Total</th><th className="num">AV%</th></tr></thead>
      <tbody>{rows.map((r, i) => {
        const vals = meses12(r) || Array(12).fill(null)
        const total = num(pick(r, ['total', 'ano_total', 'soma'])) ?? vals.reduce((a, v) => a + (v || 0), 0)
        const tipo = String(r.tipo || '')
        const forte = ['total', 'subtotal', 'secao'].includes(tipo)
        const clicavel = onCelula && (r.codigo !== null && r.codigo !== undefined) && tipo !== 'secao'
        return (
          <tr key={`${r.codigo ?? ''}-${i}`} style={forte ? { fontWeight: 700 } : undefined}>
            <td>{r.codigo ?? ''}</td>
            <td style={tipo === 'secao' ? { textTransform: 'uppercase', letterSpacing: 0.4 } : undefined}>
              {clicavel ? <button type="button" className="link" title="Ver a origem (ano todo)" onClick={() => onCelula(r, null)}>{r.nome ?? rotulo(r.linha ?? '')}</button>
                : (r.nome ?? r.linha ?? r.descricao ?? '')}</td>
            {vals.map((v, m) => (
              <td key={m} className={'num' + (v !== null && v < 0 ? ' neg' : '')}
                style={clicavel && v ? { cursor: 'pointer' } : undefined}
                title={clicavel && v ? `Origem de ${MESES_LONGOS[m]}` : undefined}
                onClick={clicavel && v ? () => onCelula(r, m + 1) : undefined}>{v ? money(v) : '–'}</td>))}
            <td className={'num' + (total < 0 ? ' neg' : '')} style={clicavel ? { cursor: 'pointer' } : undefined}
              onClick={clicavel ? () => onCelula(r, null) : undefined}>{money(total)}</td>
            <td className="num">{r.av !== undefined && r.av !== null ? pct(fracao(r.av)) : '–'}</td>
          </tr>)
      })}</tbody>
    </table></div>
  )
}
const Cabecalho = ({ titulo, sub, children }) => (
  <div className="row" style={{ gap: 8, marginBottom: 12 }}><div><h2 style={{ margin: 0 }}>{titulo}</h2>{sub && <div className="sub">{sub}</div>}</div>
    <span className="spacer" />{children}
    <button className="btn sm noprint" onClick={() => window.print()}>Imprimir</button></div>
)
const Estado = ({ carregando, erro, children }) => erro
  ? <div className="err">{erro}</div>
  : carregando && !children ? <div className="empty">Carregando…</div> : children

// ------------------------------------------------------------------ Comercial
function ComercialVendas({ ano, mes, visao, somenteLeitura }) {
  const { d, erro, carregando, recarregar } = useDados(`relatorios/comercial?${qs({ ano, mes, visao })}`, [ano, mes, visao])
  const [edit, setEdit] = useState({})
  const [toast, mostrar] = useToast()
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const resumo = ehObj(d.resumo) ? d.resumo : {}
  const ranking = ehObj(d.ranking) ? d.ranking : { vendedor: d.ranking_vendedor, tipo: d.ranking_tipo, empresa: d.ranking_empresa }
  const matriz = arr(d.matriz)
  const qtd = num(pick(resumo, ['qtd', 'quantidade', 'vendas', 'n']))
  const total = num(pick(resumo, ['total', 'valor', 'valor_total', 'receita']))
  const ticket = num(pick(resumo, ['ticket_medio', 'ticket'])) ?? (qtd && total !== null ? total / qtd : null)
  const kwp = num(pick(resumo, ['kwp', 'kwp_total', 'potencia']))
  const salvarLeads = async (linha, campo, valor) => {
    const m = num(linha.mes)
    if (!m) return
    const corpo = { ano, mes: m, leads: num(campo === 'leads' ? valor : linha.leads) ?? 0, propostas: num(campo === 'propostas' ? valor : linha.propostas) ?? 0 }
    try { await api('relatorios/leads', { method: 'PUT', body: corpo }); mostrar('Leads/propostas salvos.'); recarregar() }
    catch (e) { window.alert(e.message) }
  }
  const rankingTab = (titulo, linhas) => (
    <div className="card"><h2>{titulo}</h2>{arr(linhas).length ? <TabelaGenerica linhas={linhas} maxCol={8} /> : <div className="muted">Sem vendas no período.</div>}</div>)
  return <>
    {toast}
    <div className="note info" style={{ marginBottom: 12 }}>
      Em {MESES_LONGOS[mes - 1]}/{ano} ({visao === 'TOTAL' ? 'Total' : cap(visao)}): <b>{qtd ?? '–'} venda(s)</b>
      {total !== null && <> somando <b>{brl(total)}</b></>}{ticket !== null && <>, ticket médio de <b>{brl(ticket)}</b></>}
      {kwp !== null && <> e <b>{dec(kwp)} kWp</b> vendidos</>}. Venda conta na data de início do projeto.
    </div>
    <div className="grid g4">
      <Kpi small label="Vendas no mês" value={qtd ?? '–'} />
      <Kpi small label="Valor vendido" value={brl(total)} />
      <Kpi small label="Ticket médio" value={brl(ticket)} />
      <Kpi small label="kWp vendidos" value={kwp !== null ? dec(kwp) : '–'} />
    </div>
    <KpisObjeto dados={resumo} excluir={['qtd', 'quantidade', 'vendas', 'n', 'total', 'valor', 'valor_total', 'receita', 'ticket_medio', 'ticket', 'kwp', 'kwp_total', 'potencia']} />
    <div className="grid g2" style={{ marginTop: 14 }}>
      {rankingTab('Ranking por vendedor', ranking.vendedor ?? ranking.vendedores)}
      {rankingTab('Ranking por tipo', ranking.tipo ?? ranking.tipos)}
    </div>
    <div className="card" style={{ marginTop: 14 }}><h2>Ranking por empresa</h2>
      {arr(ranking.empresa ?? ranking.empresas).length ? <TabelaGenerica linhas={ranking.empresa ?? ranking.empresas} maxCol={8} /> : <div className="muted">Sem vendas no período.</div>}</div>
    <div className="card" style={{ marginTop: 14 }}><h2>Vendas do mês</h2>
      {arr(d.vendas).length ? <TabelaGenerica linhas={d.vendas} /> : <div className="muted">Nenhuma venda neste mês.</div>}</div>
    <div className="card" style={{ marginTop: 14 }}><h2>Mês a mês — leads, propostas e conversão</h2>
      <div className="sub">Leads e propostas são digitados à mão (salva ao sair do campo); conversão = vendas ÷ leads.</div>
      {matriz.length ? (
        <div className="tablewrap big"><table className="t">
          <thead><tr><th>Mês</th><th className="num">Vendas</th><th className="num">Valor</th><th className="num">Leads</th><th className="num">Propostas</th><th className="num">Conversão</th></tr></thead>
          <tbody>{matriz.map((r, i) => {
            const m = num(r.mes) || i + 1
            const conv = fracao(pick(r, ['conversao', 'conversão'])) ?? (num(r.leads) ? (num(r.qtd) || 0) / num(r.leads) : null)
            const campo = (nome) => (
              <input type="number" min="0" style={{ width: 84, textAlign: 'right' }} disabled={somenteLeitura}
                value={edit[`${m}-${nome}`] ?? (r[nome] ?? '')}
                onChange={(e) => setEdit((s) => ({ ...s, [`${m}-${nome}`]: e.target.value }))}
                onBlur={(e) => { if (String(r[nome] ?? '') !== e.target.value) salvarLeads(r, nome, e.target.value) }}
                onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} aria-label={`${nome} de ${MESES_LONGOS[m - 1]}`} />)
            return <tr key={m} style={m === mes ? { fontWeight: 700 } : undefined}>
              <td>{MESES_LONGOS[m - 1]}</td><td className="num">{num(r.qtd) ?? '–'}</td>
              <td className="num">{brl(num(pick(r, ['valor', 'total'])))}</td>
              <td className="num">{campo('leads')}</td><td className="num">{campo('propostas')}</td>
              <td className="num">{conv !== null ? pct(conv) : '–'}</td></tr>
          })}</tbody></table></div>) : <div className="muted">Matriz mensal não veio na resposta.</div>}
    </div>
    {carregando && <div className="muted">Atualizando…</div>}
  </>
}

// orçado × realizado: aceita linhas com orcado[12]/realizado[12],
// meses[{mes,orcado,realizado}] ou linhas soltas por mês (agrupa por linha).
function normalizarOrcado(d) {
  const brutas = arr(d?.linhas ?? d)
  const mapa = new Map()
  const garante = (nome, extra = {}) => {
    if (!mapa.has(nome)) mapa.set(nome, { linha: nome, ...extra, orcado: Array(12).fill(null), realizado: Array(12).fill(null) })
    return mapa.get(nome)
  }
  for (const r of brutas) {
    if (!ehObj(r)) continue
    const nome = String(pick(r, ['linha', 'nome', 'categoria', 'descricao']) ?? r.codigo ?? '—')
    const alvo = garante(nome, { codigo: r.codigo })
    const orc = pick(r, ['orcado', 'orçado', 'meta', 'previsto'])
    const rea = pick(r, ['realizado', 'real', 'executado'])
    if (Array.isArray(orc) || Array.isArray(rea)) {
      for (let i = 0; i < 12; i++) { alvo.orcado[i] = num(Array.isArray(orc) ? orc[i] : null); alvo.realizado[i] = num(Array.isArray(rea) ? rea[i] : null) }
    } else if (Array.isArray(r.meses)) {
      for (const mm of r.meses) { const i = (num(mm.mes) || 0) - 1; if (i >= 0 && i < 12) { alvo.orcado[i] = num(pick(mm, ['orcado', 'orçado', 'meta'])); alvo.realizado[i] = num(pick(mm, ['realizado', 'real'])) } }
    } else if (num(r.mes)) {
      const i = num(r.mes) - 1
      if (i >= 0 && i < 12) { alvo.orcado[i] = num(orc); alvo.realizado[i] = num(rea) }
    } else {
      const vals = meses12(r)
      if (vals) alvo.realizado = vals
      alvo.orcadoTotal = num(orc); alvo.realizadoTotal = num(rea)
    }
  }
  return [...mapa.values()]
}
function ComercialOrcado({ ano, visao, somenteLeitura }) {
  const { d, erro, recarregar } = useDados(`relatorios/orcado?${qs({ ano, visao })}`, [ano, visao])
  const [edit, setEdit] = useState({})
  const [toast, mostrar] = useToast()
  const linhas = useMemo(() => normalizarOrcado(d), [d])
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const salvar = async (linha, mes, valor) => {
    try {
      await api('relatorios/orcado', { method: 'PUT', body: { ano, mes, linha: linha.linha, valor: num(valor) ?? 0 } })
      mostrar('Orçado salvo.'); recarregar()
    } catch (e) { window.alert(e.message) }
  }
  if (!linhas.length) return <div className="card"><Empty title="Sem linhas de orçado">O backend não devolveu linhas para {ano}.</Empty></div>
  return <>
    {toast}
    <div className="card"><h2>Orçado × Realizado — {ano}</h2>
      <div className="sub">Orçado editável (salva ao sair do campo); realizado e desvio vêm do sistema.</div>
      <div className="tablewrap big"><table className="t">
        <thead><tr><th>Linha</th>{MESES.map((m) => <th key={m} className="num">{m}</th>)}<th className="num">Ano orçado</th><th className="num">Ano realizado</th></tr></thead>
        <tbody>{linhas.map((l) => {
          const totO = l.orcadoTotal ?? l.orcado.reduce((a, v) => a + (v || 0), 0)
          const totR = l.realizadoTotal ?? l.realizado.reduce((a, v) => a + (v || 0), 0)
          return <tr key={l.linha}><td>{l.codigo ? `${l.codigo} · ` : ''}{l.linha}</td>
            {l.orcado.map((o, i) => {
              const r = l.realizado[i]
              const desvio = o ? (r || 0) / o - 1 : null
              const chave = `${l.linha}-${i + 1}`
              return <td key={i} className="num">
                <input type="number" step="0.01" style={{ width: 82, textAlign: 'right' }} disabled={somenteLeitura}
                  value={edit[chave] ?? (o ?? '')} aria-label={`Orçado ${l.linha} ${MESES_LONGOS[i]}`}
                  onChange={(e) => setEdit((s) => ({ ...s, [chave]: e.target.value }))}
                  onBlur={(e) => { if (String(o ?? '') !== e.target.value) salvar(l, i + 1, e.target.value) }}
                  onKeyDown={(e) => e.key === 'Enter' && e.target.blur()} />
                <div className="muted" style={{ fontSize: 11.5 }}>{r !== null && r !== undefined ? money(r) : '–'}
                  {desvio !== null && <> · <span className={desvio >= 0 ? 'pos' : 'neg'}>{pct(desvio)}</span></>}</div>
              </td>
            })}
            <td className="num">{money(totO)}</td><td className="num">{money(totR)}</td></tr>
        })}</tbody></table></div>
    </div>
  </>
}

const LISTAS_CONHECIDAS = ['canais', 'campanhas', 'vendedores', 'cidades', 'faixas_kwp', 'tipos_cliente', 'formas_pagamento', 'faixas_ticket', 'motivos_perda', 'origens_lead']
function ComercialMetas({ somenteLeitura }) {
  const { d, erro, recarregar } = useDados('relatorios/metas', [])
  const [metas, setMetas] = useState(null)
  const [listas, setListas] = useState(null) // {nome: [{texto, orig}]}
  const [salvando, setSalvando] = useState(false)
  const [toast, mostrar] = useToast()
  useEffect(() => {
    if (!d) return
    setMetas(ehObj(d.metas) ? { ...d.metas } : {})
    const fonte = ehObj(d.listas) ? d.listas : {}
    const out = {}
    for (const nome of [...new Set([...LISTAS_CONHECIDAS, ...Object.keys(fonte)])]) {
      out[nome] = arr(fonte[nome]).map((x) => ehObj(x)
        ? { texto: String(pick(x, ['nome', 'valor', 'label', 'descricao']) ?? ''), orig: x }
        : { texto: String(x ?? ''), orig: null })
    }
    setListas(out)
  }, [d])
  if (erro) return <div className="err">{erro}</div>
  if (!d || !metas || !listas) return <div className="empty">Carregando…</div>
  const salvar = async () => {
    const metasOut = {}
    for (const [k, v] of Object.entries(metas)) {
      if (typeof v === 'string' && /^[[{]/.test(v.trim())) {
        try { metasOut[k] = JSON.parse(v) } catch { window.alert(`A meta "${k}" está com JSON inválido.`); return }
      } else metasOut[k] = num(v) !== null && String(v).trim() !== '' && /^-?[\d.,]+$/.test(String(v).trim()) ? num(v) : v
    }
    const listasOut = {}
    for (const [nome, itens] of Object.entries(listas)) {
      listasOut[nome] = itens.filter((x) => x.texto.trim()).map((x) => x.orig
        ? { ...x.orig, ...('nome' in x.orig ? { nome: x.texto.trim() } : 'valor' in x.orig ? { valor: x.texto.trim() } : { nome: x.texto.trim() }) }
        : x.texto.trim())
    }
    setSalvando(true)
    try { await api('relatorios/metas', { method: 'PUT', body: { metas: metasOut, listas: listasOut } }); mostrar('Metas e listas salvas.'); recarregar() }
    catch (e) { window.alert(e.message) } finally { setSalvando(false) }
  }
  return <>
    {toast}
    <div className="card"><h2>Metas</h2><div className="sub">Valores usados nos relatórios comerciais. Salve tudo de uma vez no botão abaixo.</div>
      {Object.keys(metas).length ? (
        <div className="fields">{Object.entries(metas).map(([k, v]) => (
          <div className="field" key={k}><label>{rotulo(k)}</label><div className="field-c">
            {ehObj(v) || Array.isArray(v) || (typeof v === 'string' && /^[[{]/.test(v.trim()))
              ? <textarea rows={3} disabled={somenteLeitura} value={typeof v === 'string' ? v : JSON.stringify(v, null, 1)}
                onChange={(e) => setMetas((s) => ({ ...s, [k]: e.target.value }))} />
              : <input disabled={somenteLeitura} value={v ?? ''} onChange={(e) => setMetas((s) => ({ ...s, [k]: e.target.value }))} />}
          </div></div>))}</div>)
        : <div className="muted">Nenhuma meta cadastrada ainda.</div>}
      <div className="row" style={{ marginTop: 10, gap: 6 }}>
        <input id="nova-meta" placeholder="nome_da_nova_meta" disabled={somenteLeitura} style={{ width: 220 }} />
        <button className="btn sm" disabled={somenteLeitura} onClick={() => {
          const el = document.getElementById('nova-meta'); const k = el.value.trim()
          if (k) { setMetas((s) => ({ ...s, [k]: '' })); el.value = '' }
        }}>Adicionar meta</button>
      </div>
    </div>
    <div className="grid g2" style={{ marginTop: 14 }}>
      {Object.entries(listas).map(([nome, itens]) => (
        <div className="card" key={nome}><h2>{rotulo(nome)}</h2>
          <div className="sub">Um item por linha.</div>
          <textarea rows={Math.max(4, Math.min(12, itens.length + 1))} disabled={somenteLeitura} style={{ width: '100%' }}
            value={itens.map((x) => x.texto).join('\n')}
            onChange={(e) => {
              const textos = e.target.value.split('\n')
              setListas((s) => ({ ...s, [nome]: textos.map((t, i) => ({ texto: t, orig: (s[nome][i] && s[nome][i].texto === t) ? s[nome][i].orig : (s[nome].find((x) => x.texto === t)?.orig ?? null) })) }))
            }} />
        </div>))}
    </div>
    <div className="row noprint" style={{ marginTop: 14 }}>
      <button className="btn" disabled={somenteLeitura || salvando} onClick={salvar}>{salvando ? 'Salvando…' : 'Salvar metas e listas'}</button>
    </div>
  </>
}

// ------------------------------------------------------------------ DRE financeiro
function DreFinanceiro({ ano, visao }) {
  const { d, erro } = useDados(`relatorios/dre?${qs({ ano, visao })}`, [ano, visao])
  const [drill, setDrill] = useState(null) // {linha, mes, dados, erro}
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const linhas = arr(d.linhas ?? d.dre?.linhas ?? d)
  const abrir = async (linha, mes) => {
    setDrill({ linha, mes, dados: null, erro: '' })
    try {
      const dados = await api(`relatorios/dre/origem?${qs({ ano, visao, codigo: linha.codigo, mes: mes ?? '' })}`)
      setDrill({ linha, mes, dados, erro: '' })
    } catch (e) { setDrill({ linha, mes, dados: null, erro: e.message }) }
  }
  return <>
    <div className="card"><h2>DRE Financeiro (gerencial) — {ano} · {visao === 'TOTAL' ? 'Total' : cap(visao)}</h2>
      <div className="sub">Plano de contas 1–73, mês a mês. Receita entra na entrega técnica. Clique numa conta ou num valor para ver a origem.</div>
      {linhas.length ? <TabelaMeses linhas={linhas} onCelula={abrir} /> : <SecoesGenericas dados={d} />}
      {arr(d.avisos).length > 0 && <div className="note" style={{ marginTop: 10 }}>{arr(d.avisos).map((a, i) => <div key={i}>{String(ehObj(a) ? pick(a, ['texto', 'mensagem', 'aviso']) ?? JSON.stringify(a) : a)}</div>)}</div>}
    </div>
    {drill && (
      <Modal wide title={`Origem — ${drill.linha.codigo} · ${drill.linha.nome || ''}${drill.mes ? ` · ${MESES_LONGOS[drill.mes - 1]}/${ano}` : ` · ${ano}`}`}
        onClose={() => setDrill(null)}>
        {drill.erro ? <div className="err">{drill.erro}</div>
          : !drill.dados ? <div className="empty">Carregando…</div>
            : <>
              {drill.dados.regra && <div className="note info" style={{ marginBottom: 10 }}>{drill.dados.regra}</div>}
              <div className="grid g4">
                <Kpi small label="Valor na DRE" value={brl(num(drill.dados.valor))} />
                <Kpi small label="Soma dos itens" value={brl(num(drill.dados.soma))} />
                <Kpi small label="Diferença" value={brl(num(drill.dados.diferenca))} neg={Math.abs(num(drill.dados.diferenca) || 0) > 0.01} />
                <Kpi small label="Itens" value={arr(drill.dados.itens).length} />
              </div>
              <div style={{ marginTop: 12 }}>
                {arr(drill.dados.itens).length ? <TabelaGenerica linhas={drill.dados.itens} /> : <div className="muted">Nenhum lançamento de origem neste período.</div>}
              </div>
            </>}
      </Modal>)}
  </>
}
function GenericoRelatorio({ path, titulo, sub }) {
  const { d, erro } = useDados(path, [path])
  return <>
    <Cabecalho titulo={titulo} sub={sub} />
    <Estado carregando={!d} erro={erro}>{d && <SecoesGenericas dados={d} excluir={['ano', 'mes', 'visao', 'empresa']} />}</Estado>
  </>
}

// ------------------------------------------------------------------ DRE contábil
function DreContabil({ ano }) {
  const [empresa, setEmpresa] = useState('total')
  const [st, setSt] = useState({ d: null, erro: '' })
  useEffect(() => {
    let vivo = true
    setSt({ d: null, erro: '' })
    Promise.allSettled(['total', 'iluminar', 'lumeris'].map((e) => api(`relatorios/dre-contabil?${qs({ ano, empresa: e })}`)))
      .then((rs) => {
        if (!vivo) return
        const d = {}
        ;['total', 'iluminar', 'lumeris'].forEach((e, i) => { if (rs[i].status === 'fulfilled') d[e] = rs[i].value })
        if (!Object.keys(d).length) setSt({ d: null, erro: rs[0].reason?.message || 'Sem resposta do DRE contábil.' })
        else setSt({ d, erro: '' })
      })
    return () => { vivo = false }
  }, [ano])
  if (st.erro) return <div className="err">{st.erro}</div>
  if (!st.d) return <div className="empty">Carregando…</div>
  // cada resposta pode trazer as três empresas dentro ou só a pedida
  const porEmpresa = {}
  for (const e of ['total', 'iluminar', 'lumeris']) {
    const r = st.d[e]
    if (!r) continue
    for (const k of ['total', 'iluminar', 'lumeris']) if (ehObj(r[k]) || Array.isArray(r[k])) porEmpresa[k] = porEmpresa[k] || r[k]
    if (!porEmpresa[e]) porEmpresa[e] = r
  }
  const linhasDe = (e) => arr(porEmpresa[e]?.linhas ?? porEmpresa[e])
  const totalLinha = (r) => num(pick(r, ['total', 'ano_total', 'soma'])) ?? (meses12(r) || []).reduce((a, v) => a + (v || 0), 0)
  const chaves = []
  const mapa = new Map()
  for (const e of ['iluminar', 'lumeris', 'total']) for (const r of linhasDe(e)) {
    const chave = String(r.codigo ?? r.nome ?? r.linha ?? '')
    if (!chave) continue
    if (!mapa.has(chave)) { mapa.set(chave, { codigo: r.codigo, nome: r.nome ?? r.linha, tipo: r.tipo }); chaves.push(chave) }
    mapa.get(chave)[e] = totalLinha(r)
  }
  const comparativo = chaves.map((c) => mapa.get(c))
  const detalhe = linhasDe(empresa)
  return <>
    <div className="card"><h2>DRE Contábil — {ano}</h2>
      <div className="sub">Iluminar no Lucro Presumido, Lumeris no Simples Nacional; Total com eliminação intragrupo. Por emissão/regime (diferente da DRE Financeiro, que é por entrega técnica).</div>
      {comparativo.length ? (
        <div className="tablewrap big"><table className="t">
          <thead><tr><th>Cód.</th><th>Linha</th><th className="num">Iluminar (Presumido)</th><th className="num">Lumeris (Simples)</th><th className="num">Total</th></tr></thead>
          <tbody>{comparativo.map((r, i) => (
            <tr key={i} style={['total', 'subtotal', 'secao'].includes(String(r.tipo)) ? { fontWeight: 700 } : undefined}>
              <td>{r.codigo ?? ''}</td><td>{r.nome ?? ''}</td>
              <td className="num">{r.iluminar !== undefined ? money(r.iluminar) : '–'}</td>
              <td className="num">{r.lumeris !== undefined ? money(r.lumeris) : '–'}</td>
              <td className="num">{r.total !== undefined ? money(r.total) : '–'}</td></tr>))}</tbody>
        </table></div>) : <SecoesGenericas dados={porEmpresa.total || st.d} />}
    </div>
    <div className="card" style={{ marginTop: 14 }}>
      <div className="row" style={{ gap: 8 }}><h2 style={{ margin: 0 }}>Detalhe mês a mês</h2><span className="spacer" />
        <span className="seg noprint" role="group" aria-label="Empresa">
          {[['total', 'Total'], ['iluminar', 'Iluminar'], ['lumeris', 'Lumeris']].map(([k, l]) => (
            <button key={k} type="button" className={empresa === k ? 'on' : ''} onClick={() => setEmpresa(k)}>{l}</button>))}
        </span></div>
      {detalhe.length && meses12(detalhe[0]) ? <TabelaMeses linhas={detalhe} />
        : detalhe.length ? <TabelaGenerica linhas={detalhe} />
          : <SecoesGenericas dados={porEmpresa[empresa]} excluir={['ano', 'empresa']} />}
    </div>
  </>
}

// ------------------------------------------------------------------ Planejamento (editável genérico)
function Planejamento({ ano, visao, somenteLeitura }) {
  const { d, erro, recarregar } = useDados(`relatorios/planejamento?${qs({ ano, visao })}`, [ano, visao])
  const [rows, setRows] = useState(null)
  const [chave, setChave] = useState(null) // onde as linhas moram na resposta
  const [toast, mostrar] = useToast()
  useEffect(() => {
    if (!d) return
    if (Array.isArray(d)) { setRows(d.map((r) => ({ ...r }))); setChave(null); return }
    for (const k of ['linhas', 'itens', 'dados', 'meses', 'planejamento']) {
      if (Array.isArray(d[k]) && d[k].length && ehObj(d[k][0])) { setRows(d[k].map((r) => ({ ...r }))); setChave(k); return }
    }
    setRows(null); setChave(null)
  }, [d])
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const salvar = async () => {
    const limpas = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) =>
      [k, typeof v === 'string' && /^-?[\d.,]+$/.test(v.trim()) && v.trim() !== '' ? num(v) : v])))
    const corpo = chave ? { ...d, [chave]: limpas } : { linhas: limpas }
    try { await api('relatorios/planejamento', { method: 'PUT', body: corpo }); mostrar('Planejamento salvo.'); recarregar() }
    catch (e) { window.alert(e.message) }
  }
  const cols = rows ? [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((c) => rows.every((r) => !ehObj(r[c]) && !Array.isArray(r[c]))).slice(0, 16) : []
  return <>
    {toast}
    <Cabecalho titulo={`Fluxo de Planejamento — ${ano}`} sub="Previsto × realizado do fluxo; valores editáveis salvam no botão abaixo." />
    {rows ? (
      <div className="card">
        <div className="tablewrap big"><table className="t">
          <thead><tr>{cols.map((c) => <th key={c}>{rotulo(c)}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={r.id ?? i}>{cols.map((c) => (
            <td key={c}>{typeof r[c] === 'number' || num(r[c]) !== null
              ? <input type="number" step="0.01" style={{ width: 104, textAlign: 'right' }} disabled={somenteLeitura}
                value={r[c] ?? ''} aria-label={`${rotulo(c)} linha ${i + 1}`}
                onChange={(e) => setRows((s) => s.map((x, j) => j === i ? { ...x, [c]: e.target.value } : x))} />
              : (r[c] ?? '–')}</td>))}</tr>)}</tbody>
        </table></div>
        <div className="row noprint" style={{ marginTop: 12 }}>
          <button className="btn" disabled={somenteLeitura} onClick={salvar}>Salvar planejamento</button>
        </div>
        <SecoesGenericas dados={d} excluir={[chave, 'ano', 'visao'].filter(Boolean)} />
      </div>)
      : <SecoesGenericas dados={d} excluir={['ano', 'visao']} />}
  </>
}

// ------------------------------------------------------------------ hub
export default function Relatorios() {
  const { visao, ano, mesFech, somenteLeitura } = useApp()
  const [aba, setAba] = useState('comercial')
  const [subCom, setSubCom] = useState('vendas')
  const [subDre, setSubDre] = useState('dre')
  const anoN = num(ano) || new Date().getFullYear()
  const mesN = Math.min(12, Math.max(1, num(mesFech) || new Date().getMonth() + 1))
  const visaoN = ['TOTAL', 'ILUMINAR', 'LUMERIS'].includes(visao) ? visao : 'TOTAL'
  return <>
    <div className="row noprint" style={{ gap: 8, marginBottom: 12 }}>
      <Tabs value={aba} onChange={setAba} tabs={[
        ['comercial', 'Comercial'], ['dre', 'DRE Financeiro'], ['contabil', 'DRE Contábil'],
        ['planejamento', 'Fluxo de Planejamento'], ['estoque', 'Estoque']]} />
      <span className="spacer" />
      <Badge tone="info">{visaoN === 'TOTAL' ? 'Total' : cap(visaoN)} · {MESES_LONGOS[mesN - 1]}/{anoN}</Badge>
      <button className="btn sm" onClick={() => window.print()}>Imprimir</button>
    </div>
    {aba === 'comercial' && <>
      <div className="noprint" style={{ marginBottom: 12 }}>
        <Tabs value={subCom} onChange={setSubCom} tabs={[['vendas', 'Vendas do mês'], ['orcado', 'Orçado × Realizado'], ['metas', 'Configurações (metas e listas)']]} />
      </div>
      {subCom === 'vendas' && <ComercialVendas ano={anoN} mes={mesN} visao={visaoN} somenteLeitura={somenteLeitura} />}
      {subCom === 'orcado' && <ComercialOrcado ano={anoN} visao={visaoN} somenteLeitura={somenteLeitura} />}
      {subCom === 'metas' && <ComercialMetas somenteLeitura={somenteLeitura} />}
    </>}
    {aba === 'dre' && <>
      <div className="noprint" style={{ marginBottom: 12 }}>
        <Tabs value={subDre} onChange={setSubDre} tabs={[['dre', 'DRE mês a mês'], ['painel', 'Painel executivo'], ['mensal', 'Relatório mensal'], ['kpis', 'KPIs']]} />
      </div>
      {subDre === 'dre' && <DreFinanceiro ano={anoN} visao={visaoN} />}
      {subDre === 'painel' && <GenericoRelatorio titulo={`Painel executivo — ${MESES_LONGOS[mesN - 1]}/${anoN}`}
        sub="Indicadores, alertas e divergências do fechamento."
        path={`relatorios/painel?${qs({ ano: anoN, mes: mesN, visao: visaoN })}`} />}
      {subDre === 'mensal' && <GenericoRelatorio titulo={`Relatório mensal — ${MESES_LONGOS[mesN - 1]}/${anoN}`}
        sub="Resumo do mês de fechamento."
        path={`relatorios/mensal?${qs({ ano: anoN, mes: mesN, visao: visaoN })}`} />}
      {subDre === 'kpis' && <GenericoRelatorio titulo={`KPIs — ${anoN}`}
        sub="Indicadores do ano na visão escolhida."
        path={`relatorios/kpis?${qs({ ano: anoN, visao: visaoN })}`} />}
    </>}
    {aba === 'contabil' && <DreContabil ano={anoN} />}
    {aba === 'planejamento' && <Planejamento ano={anoN} visao={visaoN} somenteLeitura={somenteLeitura} />}
    {aba === 'estoque' && <GenericoRelatorio titulo={`Relatório de Estoque — ${MESES_LONGOS[mesN - 1]}/${anoN}`}
      sub="Posição, capital parado, saldos negativos e requisições."
      path={`relatorios/estoque?${qs({ ano: anoN, mes: mesN, visao: visaoN })}`} />}
  </>
}
