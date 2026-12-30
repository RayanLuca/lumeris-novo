// Relatório Comercial (26/11/2026): vendas fechadas (pela data de início) no mês e por quem, com filtros. Os cartões filtram a
// lista de projetos fechados. Leads e propostas (antes em Projetos › Operacional) são editados aqui embaixo.
import { useEffect, useMemo, useState } from 'react'
import { api, brl, dateBR, MESES, MESES_LONGOS, pct, useApp, colunasCartoes } from '../lib'
import CrudPage from '../components/CrudPage'
import { Tabs } from '../components/ui'
import ComercialOrcado from './ComercialOrcado'
import ComercialConfig from './ComercialConfig'
import { SCHEMAS } from '../schemas'
import { BotaoImprimir, TituloImpressao } from './RelatoriosAbas'
import '../relatorios.css'

const TELA = { instalacao: 'instalacao', manutencao: 'manutencao', continua: 'continua', seguro: 'seguro', monitoramento: 'monitoramento' }
const SCHEMA_OP = { ...SCHEMAS.operacional, titulo: 'Leads e propostas', cols: SCHEMAS.operacional.cols.filter((c) => !c.k.startsWith('estoque')) }

function agrupa(lista, chave) {
  const m = new Map()
  for (const v of lista) { const k = v[chave]; const x = m.get(k) || { k, qtd: 0, valor: 0 }; x.qtd += 1; x.valor += v.valor; m.set(k, x) }
  return [...m.values()].sort((a, b) => b.valor - a.valor)
}

// 1º/12/2026: "Vendas mês" é o relatório de antes, sem mudança; "Orçado × Realizado" tem metas, bônus e CAC.
// 2/12/2026: "Configurações" tem as regras de comissão, metas e bônus com vigência (ligadas à Agenda).
export default function Comercial() {
  const [aba, setAba] = useState(() => sessionStorage.getItem('comercial_aba') || 'vendas')
  const troca = (k) => { setAba(k); sessionStorage.setItem('comercial_aba', k) }
  return <>
    <div className="rel-abas-com"><Tabs tabs={[['vendas', 'Vendas mês'], ['orcado', 'Orçado × Realizado'], ['config', 'Configurações']]} value={aba} onChange={troca} /></div>
    {aba === 'orcado' ? <ComercialOrcado /> : aba === 'config' ? <ComercialConfig /> : <VendasMes />}
  </>
}

function VendasMes() {
  const { visao, ano, mesFech, refreshKey, go } = useApp()
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  const [mes, setMes] = useState(mesFech)
  const [f, setF] = useState({ tipo: '', vendedor: '', pagto: '', kwpMin: '', kwpMax: '' })
  const [cartao, setCartao] = useState(null)          // { campo, valor } do cartão clicado
  useEffect(() => { setErro(''); api(`comercial?ano=${ano}&visao=${visao}`).then(setD).catch((e) => setErro(e.message)) }, [ano, visao, refreshKey])
  useEffect(() => { setMes(mesFech) }, [mesFech])

  const filtra = (lista, semMes = false) => lista.filter((v) => (semMes || !mes || v.mes === mes) && (!f.tipo || v.tipo === f.tipo) && (!f.vendedor || v.vendedor === f.vendedor)
    && (!f.pagto || v.mod_pagto === f.pagto) && (f.kwpMin === '' || (v.kwp ?? -1) >= Number(f.kwpMin)) && (f.kwpMax === '' || (v.kwp ?? Infinity) <= Number(f.kwpMax)))
  const sel = useMemo(() => (d ? filtra(d.vendas) : []), [d, mes, f]) // eslint-disable-line
  const ano12 = useMemo(() => (d ? filtra(d.vendas, true) : []), [d, f]) // eslint-disable-line
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>

  const total = sel.reduce((s, v) => s + v.valor, 0)
  const lista = cartao ? sel.filter((v) => v[cartao.campo] === cartao.valor) : sel
  const porVend = agrupa(sel, 'vendedor'), porTipo = agrupa(sel, 'tipo_nome'), porEmp = agrupa(sel, 'empresa')
  const ant = mes > 1 ? ano12.filter((v) => v.mes === mes - 1) : []
  const totAnt = ant.reduce((s, v) => s + v.valor, 0)
  const op = mes ? d.por_mes[mes - 1] : null
  const pagtos = [...new Set(d.vendas.map((v) => v.mod_pagto))].sort()
  const vendedores = [...new Set([...d.vendedores, ...d.vendas.map((v) => v.vendedor)])]
  const periodo = mes ? `${MESES_LONGOS[mes - 1].toLowerCase()}/${ano}` : `${ano}`
  const clica = (campo, valor) => setCartao(cartao && cartao.campo === campo && cartao.valor === valor ? null : { campo, valor })
  const cartaoEl = (campo, x) => <button key={campo + x.k} className={'cartao-venda' + (cartao && cartao.campo === campo && cartao.valor === x.k ? ' on' : '')} onClick={() => clica(campo, x.k)}>
    <small>{x.k}</small><b>{brl(x.valor)}</b>
    <span className="cv-rodape"><span className="cv-qtd">{x.qtd} {x.qtd === 1 ? 'venda' : 'vendas'}</span><span className="cv-pct">{pct(total ? x.valor / total : 0)}</span></span>
    <span className="cv-barra" aria-hidden="true"><i style={{ width: `${Math.min(100, Math.max(0, total ? (x.valor / total) * 100 : 0))}%` }} /></span></button>

  return (
    <div className="rel-pagina">
      <div className="filtros-rel">
        <label>Mês<select value={mes} onChange={(e) => { setMes(Number(e.target.value)); setCartao(null) }}><option value={0}>Ano inteiro</option>{MESES_LONGOS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select></label>
        <label>Tipo<select value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })}><option value="">Todos</option>{Object.entries(d.tipos).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
        <label>Vendedor<select value={f.vendedor} onChange={(e) => setF({ ...f, vendedor: e.target.value })}><option value="">Todos</option>{vendedores.map((v) => <option key={v} value={v}>{(d.vendedores_info || []).some((x) => x.nome === v && x.desligado) ? v + ' (desligado)' : v}</option>)}</select></label>
        <label>Forma de pagamento<select value={f.pagto} onChange={(e) => setF({ ...f, pagto: e.target.value })}><option value="">Todas</option>{pagtos.map((v) => <option key={v}>{v}</option>)}</select></label>
        <label><span>Potência mínima <span className="un">(kWp)</span></span><input type="number" step="0.1" value={f.kwpMin} onChange={(e) => setF({ ...f, kwpMin: e.target.value })} /></label>
        <label><span>Potência máxima <span className="un">(kWp)</span></span><input type="number" step="0.1" value={f.kwpMax} onChange={(e) => setF({ ...f, kwpMax: e.target.value })} /></label>
        <label title="Troque no seletor Total / Iluminar / Lumeris do topo">Empresa<span className="fixo">{visao === 'TOTAL' ? 'Iluminar e Lumeris' : visao === 'ILUMINAR' ? 'Iluminar' : 'Lumeris'}</span></label>
        <div className="rel-acao"><BotaoImprimir /></div>
      </div>
      <TituloImpressao>Relatório Comercial · {periodo} · {visao === 'TOTAL' ? 'Iluminar e Lumeris' : visao === 'ILUMINAR' ? 'Iluminar' : 'Lumeris'}</TituloImpressao>

      <div className="card rel-sub">
        <h2>Vendas de {periodo}</h2>
        <p className="rel-explica">
          {sel.length
            ? <>Foram fechadas <b>{sel.length} {sel.length === 1 ? 'venda' : 'vendas'}</b> somando <b>{brl(total)}</b>, ticket médio de <b>{brl(total / sel.length)}</b>.
              {mes > 1 && <> No mês anterior foram {ant.length} vendas e {brl(totAnt)}{totAnt ? <> ({total >= totAnt ? 'alta' : 'queda'} de {pct(Math.abs(total / totAnt - 1))})</> : null}.</>}
              {porVend[0] && <> Quem mais vendeu: <b>{porVend[0].k}</b>, com {brl(porVend[0].valor)}.</>}
              {porTipo[0] && <> O tipo com mais valor foi <b>{porTipo[0].k}</b>.</>}</>
            : 'Nenhuma venda com estes filtros.'}
          {op && (op.leads || op.propostas) ? <> Entraram {op.leads ?? '–'} leads e saíram {op.propostas ?? '–'} propostas{op.propostas ? <>; {pct(sel.length / op.propostas)} das propostas viraram venda</> : null}.</> : null}
          {' '}A venda conta na data de início do projeto; a receita só entra na DRE Financeiro na entrega técnica.
        </p>
        <div className="rotulo-sec">Por vendedor · clique para ver os projetos</div>
        <div className="cartoes-venda folga" style={{ '--cols': colunasCartoes(porVend.length) }}>{porVend.map((x) => cartaoEl('vendedor', x))}</div>
        <div className="rotulo-sec">Por tipo e por empresa</div>
        <div className="cartoes-venda folga" style={{ '--cols': colunasCartoes(porTipo.length + (visao === 'TOTAL' ? porEmp.length : 0)) }}>{porTipo.map((x) => cartaoEl('tipo_nome', x))}{visao === 'TOTAL' && porEmp.map((x) => cartaoEl('empresa', x))}</div>
      </div>

      <div className="card rel-sub">
        <div className="row"><h2 style={{ margin: 0 }}>Projetos fechados{cartao ? ` · ${cartao.valor}` : ''}</h2><span className="spacer" />{cartao && <button className="btn sm" onClick={() => setCartao(null)}>Mostrar todos</button>}</div>
        <div className="tablewrap"><table className="t"><thead><tr><th>Início</th><th>Projeto</th><th>Cliente</th><th>Tipo</th><th>Vendedor</th>{visao === 'TOTAL' && <th>Empresa</th>}<th>Pagamento</th><th className="num">kWp</th><th>Status</th><th className="num">Valor</th></tr></thead><tbody>
          {lista.map((v) => <tr key={v.tab + v.id} className="click" onClick={() => go(TELA[v.tipo])} title="Abrir a tela do projeto"><td>{dateBR(v.data)}</td><td>{v.codigo}</td><td>{v.cliente}</td><td>{v.tipo_nome}</td><td>{v.vendedor}</td>{visao === 'TOTAL' && <td>{v.empresa}</td>}<td>{v.mod_pagto}</td><td className="num">{v.kwp ?? ''}</td><td>{v.status}</td><td className="num">{brl(v.valor)}</td></tr>)}
          {!lista.length && <tr><td colSpan={10} className="muted" style={{ padding: 14 }}>Nenhum projeto.</td></tr>}
        </tbody></table></div>
      </div>

      <div className="card rel-sub">
        <h2>Mês a mês em {ano}</h2>
        <div className="tablewrap"><table className="t"><thead><tr><th /> {MESES.map((m, i) => <th key={m} className={'num' + (i + 1 === mes ? ' cur' : '')}>{m}</th>)}</tr></thead><tbody>
          {(() => { const pm = MESES.map((_, i) => ano12.filter((v) => v.mes === i + 1)); return <>
            <tr><td>Vendas (qtd)</td>{pm.map((x, i) => <td key={i} className="num">{x.length || ''}</td>)}</tr>
            <tr><td>Valor vendido</td>{pm.map((x, i) => <td key={i} className="num">{x.length ? brl(x.reduce((s, v) => s + v.valor, 0)) : ''}</td>)}</tr>
            <tr><td>Leads</td>{d.por_mes.map((x, i) => <td key={i} className="num">{x.leads ?? ''}</td>)}</tr>
            <tr><td>Propostas</td>{d.por_mes.map((x, i) => <td key={i} className="num">{x.propostas ?? ''}</td>)}</tr>
            <tr><td>Propostas que viraram venda</td>{d.por_mes.map((x, i) => <td key={i} className="num">{x.propostas ? pct(pm[i].length / x.propostas) : ''}</td>)}</tr>
          </> })()}
        </tbody></table></div>
      </div>

      <div className="card rel-sub">
        <h2>Leads e propostas do mês</h2>
        <div className="sub">Um número por mês. Antes ficava em Projetos › Operacional.</div>
        <CrudPage tabela="operacional" schema={SCHEMA_OP} defaults={{ ano, mes: mes || mesFech }} />
      </div>
    </div>
  )
}
