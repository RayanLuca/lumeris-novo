// Rank de vendas (8/12/2026), no padrão do ERP oficial: meta mensal com andamento por dezena, ranking do mês, botões
// TV mês / TV ano (painel do escritório) e os dados manuais que alimentam a TV. Os números vêm do servidor
// (ranking_tv.py): vendas = projetos do Financeiro pela data de início, igual ao Relatório comercial.
import { useEffect, useState } from 'react'
import { api, brl, MESES_LONGOS } from '../lib'
import { Badge, Field, Kpi, useToast } from '../components/ui'
import { useOpcoes } from './Crm'

const hojeMes = () => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}` }
const pctTxt = (v) => (v === null || v === undefined ? '–' : `${Number(v).toFixed(1).replace('.', ',')}%`)
const nomeMes = (p) => `${MESES_LONGOS[Number(p.slice(5, 7)) - 1]} de ${p.slice(0, 4)}`
const FAIXAS = [['1-10', 'Dias 1 a 10'], ['11-20', 'Dias 11 a 20'], ['21-31', 'Dias 21 a 31'], ['all', 'Mês completo (somente totais gerais)']]
const TV_VAZIO = { id: null, modo: 'mes', faixa: '1-10', vendedor: '', propostas: '', vendas: '', faturamento: '' }
const TOM = { atingida: 'ok', perdida: 'bad', 'em andamento': 'warn' }

export function abrirTv(modo, periodo) {
  const p = modo === 'ano' ? periodo.slice(0, 4) : periodo
  window.open(`${window.location.pathname}#tv/${modo}/${p}`, `lumeris-tv-${modo}`)
}

export default function RankVendas() {
  const op = useOpcoes()
  const [periodo, setPeriodo] = useState(hojeMes), [d, setD] = useState(null), [erro, setErro] = useState('')
  const [meta, setMeta] = useState(''), [tv, setTv] = useState({ ...TV_VAZIO, periodo: hojeMes() })
  const [toast, setToast] = useToast()
  const load = () => api(`crm/rank/painel?periodo=${periodo}`).then((x) => { setD(x); setMeta(x.meta ? String(x.meta) : ''); setErro('') }).catch((e) => setErro(e.message))
  useEffect(() => { setD(null); load(); setTv((t) => ({ ...t, periodo: t.modo === 'ano' ? periodo.slice(0, 4) : periodo })) }, [periodo]) // eslint-disable-line

  async function salvarMeta() {
    try { await api('crm/rank/meta', { method: 'PUT', body: { periodo, meta: Number(meta) || 0 } }); setToast('Meta salva.'); load() } catch (e) { setErro(e.message) }
  }
  async function salvarMetaVend(vendedor, valor) {
    try { await api('crm/rank/meta-vendedor', { method: 'PUT', body: { periodo, vendedor, meta: Number(valor) || 0 } }); setToast(`Meta de ${vendedor} salva.`); load() } catch (e) { setErro(e.message) }
  }
  async function salvarTv(e) {
    e.preventDefault()
    try {
      const body = { ...tv, propostas: Number(tv.propostas) || 0, vendas: Number(tv.vendas) || 0, faturamento: Number(tv.faturamento) || 0 }
      if (tv.id) await api(`crm/rank/tv-dados/${tv.id}`, { method: 'PUT', body })
      else await api('crm/rank/tv-dados', { method: 'POST', body })
      setTv({ ...TV_VAZIO, modo: tv.modo, faixa: tv.faixa, periodo: tv.periodo }); setToast('Dados da TV salvos.'); load()
    } catch (e2) { setErro(e2.message) }
  }
  async function excluirTv(x) {
    if (!window.confirm(`Excluir os dados de ${x.vendedor}?`)) return
    try { await api(`crm/rank/tv-dados/${x.id}`, { method: 'DELETE' }); load() } catch (e) { setErro(e.message) }
  }
  const editarTv = (x) => setTv({ id: x.id, modo: x.modo, periodo: x.periodo, faixa: x.faixa || '1-10', vendedor: x.vendedor, propostas: String(x.propostas ?? ''), vendas: String(x.vendas ?? ''), faturamento: x.faturamento ? String(x.faturamento) : '' })
  const conv = Number(tv.propostas) > 0 ? Math.min(100, (Number(tv.vendas) || 0) / Number(tv.propostas) * 100) : 0
  if (!op || !d) return <div className="card">{erro || 'Carregando…'}</div>
  const vendedores = [...new Set([...(op.vendedores || []), ...d.ranking.map((r) => r.vendedor)])].sort()
  const lancados = [...d.tv_mes, ...d.tv_ano]
  const barra = Math.max(0, Math.min(100, d.pct || 0))
  return <div className="rank-pagina">
    {toast}
    <div className="card">
      <div className="panel-head rank-head">
        <div><h2>Ranking de vendas</h2><small className="muted">{d.ranking.reduce((a, r) => a + r.vendas, 0)} vendas em {nomeMes(periodo)}{d.equipe ? '' : ' · só as suas'}</small></div>
        <div className="toolbar" style={{ marginLeft: 'auto' }}>
          <Field label="Período"><input type="month" value={periodo} onChange={(e) => e.target.value && setPeriodo(e.target.value)} /></Field>
          <button className="btn" onClick={() => abrirTv('mes', periodo)}>TV mês</button>
          <button className="btn" onClick={() => abrirTv('ano', periodo)}>TV ano</button>
        </div>
      </div>
      {erro && <div className="err">{erro}</div>}
      <div className="toolbar rank-meta">
        <Field label="Meta mensal (R$)"><input type="number" min="0" step="0.01" value={meta} onChange={(e) => setMeta(e.target.value)} placeholder="500.000,00" disabled={!d.pode_editar} /></Field>
        {d.pode_editar ? <button className="btn pri" onClick={salvarMeta}>Salvar meta</button> : <span className="muted">Só acesso total ou gestor de área mudam a meta.</span>}
      </div>
      {d.meta > 0 ? <div className="rank-progresso">
        <div className="rank-mes">
          <div className="rank-mes-top"><span>Meta mensal atingida</span><b>{pctTxt(d.pct)}</b></div>
          <div className="rank-barra"><i style={{ width: `${barra}%` }} /></div>
          <div className="muted">{brl(d.vendido)} de {brl(d.meta)}{d.pct > 100 && <> · <b>meta superada em {pctTxt(d.pct - 100)}</b></>}</div>
        </div>
        <div className="rank-dezenas">
          {d.dezenas.map((z) => <div key={z.numero} className={'rank-dezena ' + z.situacao.replace(' ', '-')}>
            <div className="rank-dezena-top"><b>{z.nome}</b><Badge tone={TOM[z.situacao]}>{z.situacao}</Badge></div>
            <small className="muted">Dias {z.inicio} a {z.fim} · meta {brl(z.meta)}</small>
            <div className="rank-barra"><i style={{ width: `${Math.max(0, Math.min(100, z.pct))}%` }} /></div>
            <div className="rank-dezena-num"><span>{brl(z.efetivo)}</span><b>{pctTxt(z.pct)}</b></div>
            {z.veio_da_anterior > 0 && <small className="muted">inclui {brl(z.veio_da_anterior)} que passou da dezena anterior</small>}
          </div>)}
        </div>
      </div> : <div className="muted" style={{ marginTop: 8 }}>Cadastre a meta mensal para ver o andamento por dezena (dias 1-10, 11-20 e 21 ao fim do mês).</div>}
    </div>

    <div className="grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)', marginBottom: 14 }}>
      <Kpi label="Valor vendido no mês" value={brl(d.vendido)} />
      <Kpi label="Vendas" value={String(d.ranking.reduce((a, r) => a + r.vendas, 0))} />
      <Kpi label="Vendedores com venda" value={String(d.ranking.filter((r) => r.vendas > 0).length)} />
      <Kpi label="Falta para a meta" value={d.meta ? brl(Math.max(0, d.meta - d.vendido)) : '–'} />
    </div>

    <div className="card">
      <h3 style={{ marginTop: 0 }}>Ranking de {nomeMes(periodo)}</h3>
      <div className="rank-lista">
        {d.ranking.map((r) => <div key={r.vendedor} className={'rank-linha' + (r.posicao <= 3 ? ` top${r.posicao}` : '')}>
          <span className="rank-pos">{r.posicao}º</span>
          <span className="rank-nome"><b>{r.vendedor}</b><small className="muted">{r.vendas} venda(s) · ticket {r.ticket ? brl(r.ticket) : '–'} · conversão {r.conversao === null || r.conversao === undefined ? '–' : `${Math.round(r.conversao * 100)}%`}</small></span>
          <span className="rank-valor">{brl(r.valor)}{r.meta ? <small className={r.pct_meta >= 100 ? 'pos' : 'muted'}>{pctTxt(r.pct_meta)} da meta de {brl(r.meta)}</small> : null}</span>
        </div>)}
        {d.ranking.length === 0 && <div className="muted">Nenhuma venda no período.</div>}
      </div>
    </div>

    <MetasVendedor d={d} vendedores={vendedores} periodo={periodo} salvar={salvarMetaVend} />

    <div className="card rank-tv-admin">
      <div className="panel-head"><div><h3 style={{ margin: 0 }}>Dados manuais para TV mês / TV ano</h3>
        <small className="muted">TV Mês: cadastre os indicadores por faixa de dias para preencher cada card. TV Ano: cadastre o acumulado anual por vendedor. Com lançamento manual, propostas e vendas vêm daqui; o faturamento, quando preenchido, substitui o do sistema.</small></div></div>
      {d.pode_editar ? <form className="fields" onSubmit={salvarTv}>
        <Field label="Visualização"><select value={tv.modo} onChange={(e) => { const m = e.target.value; setTv((t) => ({ ...t, modo: m, periodo: m === 'ano' ? periodo.slice(0, 4) : periodo })) }}><option value="mes">TV mês</option><option value="ano">TV ano</option></select></Field>
        <Field label="Período">{tv.modo === 'ano'
          ? <input type="number" min="2020" max="2100" value={tv.periodo} onChange={(e) => setTv((t) => ({ ...t, periodo: e.target.value }))} required />
          : <input type="month" value={tv.periodo} onChange={(e) => setTv((t) => ({ ...t, periodo: e.target.value }))} required />}</Field>
        {tv.modo === 'mes' && <Field label="Faixa de dias (TV mês)"><select value={tv.faixa} onChange={(e) => setTv((t) => ({ ...t, faixa: e.target.value }))}>{FAIXAS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>}
        <Field label="Vendedor"><select value={tv.vendedor} onChange={(e) => setTv((t) => ({ ...t, vendedor: e.target.value }))} required><option value="">Selecione o vendedor</option>{vendedores.map((v) => <option key={v}>{v}</option>)}</select></Field>
        <Field label="Propostas geradas"><input type="number" min="0" step="1" value={tv.propostas} onChange={(e) => setTv((t) => ({ ...t, propostas: e.target.value }))} placeholder="0" /></Field>
        <Field label="Vendas fechadas"><input type="number" min="0" step="1" value={tv.vendas} onChange={(e) => setTv((t) => ({ ...t, vendas: e.target.value }))} placeholder="0" /></Field>
        <Field label="Taxa de conversão"><input readOnly value={`${conv.toFixed(2).replace('.', ',')}%`} /></Field>
        <Field label="Faturamento (R$)"><input type="number" min="0" step="0.01" value={tv.faturamento} onChange={(e) => setTv((t) => ({ ...t, faturamento: e.target.value }))} placeholder="0,00" /></Field>
        <div className="toolbar full">
          <button className="btn pri" type="submit">{tv.id ? 'Salvar alteração' : 'Adicionar aos dados da TV'}</button>
          {tv.id && <button className="btn" type="button" onClick={() => setTv({ ...TV_VAZIO, periodo })}>Cancelar edição</button>}
        </div>
      </form> : <div className="muted">Só acesso total ou gestor de área lançam dados na TV.</div>}
      <div className="tablewrap" style={{ marginTop: 12 }}><table className="t"><thead><tr><th>TV</th><th>Período</th><th>Faixa</th><th>Vendedor</th><th className="num">Propostas</th><th className="num">Vendas</th><th className="num">Conversão</th><th className="num">Faturamento</th>{d.pode_editar && <th />}</tr></thead><tbody>
        {lancados.map((x) => <tr key={x.id}><td>{x.modo === 'ano' ? 'TV ano' : 'TV mês'}</td><td>{x.periodo}</td><td>{x.modo === 'ano' ? 'Ano todo' : (FAIXAS.find(([k]) => k === x.faixa) || ['', x.faixa])[1]}</td><td>{x.vendedor}</td>
          <td className="num">{x.propostas}</td><td className="num">{x.vendas}</td><td className="num">{x.propostas ? `${Math.min(100, x.vendas / x.propostas * 100).toFixed(0)}%` : '–'}</td><td className="num">{x.faturamento ? brl(x.faturamento) : <span className="muted">do sistema</span>}</td>
          {d.pode_editar && <td><button className="btn sm" onClick={() => editarTv(x)}>Editar</button> <button className="btn sm danger" onClick={() => excluirTv(x)}>Excluir</button></td>}</tr>)}
        {lancados.length === 0 && <tr><td colSpan={9} className="muted">Nenhum dado manual em {nomeMes(periodo)} nem no ano. Sem lançamento, a TV usa os números do sistema.</td></tr>}
      </tbody></table></div>
    </div>
  </div>
}

// meta individual de cada vendedor no mês (8/12/2026, do oficial): % atingida aqui, no ranking e na TV
function MetasVendedor({ d, vendedores, periodo, salvar }) {
  const [ed, setEd] = useState({})
  useEffect(() => { setEd({}) }, [periodo, d])
  const nomes = [...new Set([...vendedores, ...Object.keys(d.metas_vendedor || {})])].sort()
  const vendido = (v) => (d.ranking.find((r) => r.vendedor.toLowerCase() === v.toLowerCase()) || {}).valor || 0
  const soma = Object.values(d.metas_vendedor || {}).reduce((a, x) => a + x, 0)
  return <div className="card">
    <div className="panel-head"><div><h3 style={{ margin: 0 }}>Metas por vendedor · {nomeMes(periodo)}</h3>
      <small className="muted">Meta individual do mês. Na TV mês, cada dezena usa um terço dela. Zero tira a meta.{soma > 0 && <> Soma das metas individuais: <b>{brl(soma)}</b>{d.meta ? ` (meta da empresa ${brl(d.meta)})` : ''}.</>}</small></div></div>
    <div className="tablewrap"><table className="t"><thead><tr><th>Vendedor</th><th className="num">Meta do mês</th><th className="num">Vendido</th><th className="num">% atingida</th><th>Andamento</th></tr></thead><tbody>
      {nomes.map((v) => { const m = (d.metas_vendedor || {})[v] || 0, val = vendido(v), pct = m ? val / m * 100 : null, mudou = ed[v] !== undefined && Number(ed[v] || 0) !== m
        return <tr key={v}><td><b>{v}</b></td>
          <td className="num">{d.pode_editar ? <span className="rank-meta-vend"><input type="number" min="0" step="0.01" value={ed[v] ?? (m ? String(m) : '')} placeholder="sem meta" onChange={(e) => setEd((x) => ({ ...x, [v]: e.target.value }))}
            onKeyDown={(e) => e.key === 'Enter' && mudou && salvar(v, ed[v])} />{mudou && <button className="btn sm pri" onClick={() => salvar(v, ed[v])}>Salvar</button>}</span> : (m ? brl(m) : '–')}</td>
          <td className="num">{brl(val)}</td><td className="num">{pctTxt(pct)}</td>
          <td style={{ minWidth: 140 }}>{m ? <div className="rank-barra"><i style={{ width: `${Math.max(0, Math.min(100, pct))}%` }} /></div> : <span className="muted">sem meta</span>}</td></tr> })}
      {nomes.length === 0 && <tr><td colSpan={5} className="muted">Nenhum vendedor cadastrado.</td></tr>}
    </tbody></table></div>
  </div>
}
