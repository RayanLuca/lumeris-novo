// Relatórios › Comercial › Configurações (2/12/2026): regras de comissão, metas e bônus com vigência. Cada regra vale da
// data de início até a véspera da próxima e ganha um compromisso na Agenda no dia em que entra em vigor. As regras mexem
// no Orçado × Realizado (metas e bônus) e na DRE (comissão na linha 28, bônus na linha 70). Backend: comercial_regras.py.
import { useEffect, useState } from 'react'
import { api, brl, dateBR, MESES, pct, useApp } from '../lib'
import '../relatorios.css'

const PCT = ['comissao_padrao', 'mensal_pct', 'mensal_faixa_min', 'mensal_faixa_pct', 'trimestre_pct', 'semestre_pct', 'anual_pct']
const BONUS = [['individual', 'Pela meta individual'], ['equipe', 'Pela meta da equipe'], ['nenhum', 'Sem bônus']]
const PROPRIOS = [['T1', '1º tri'], ['T2', '2º tri'], ['T3', '3º tri'], ['T4', '4º tri'], ['S1', '1º sem'], ['S2', '2º sem'], ['A', 'Ano']]
const p100 = (v) => (v == null || v === '' ? '' : +(Number(v) * 100).toFixed(4))
const hojeISO = () => new Date().toISOString().slice(0, 10)

function situacao(r, hoje) {
  if (r.inicio > hoje) return 'A partir de ' + dateBR(r.inicio)
  if (r.fim && r.fim < hoje) return 'Encerrada'
  return 'Em vigor'
}

export default function ComercialConfig() {
  const { ano, meta } = useApp()
  const pode = meta?.papel !== 'usuario'
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  const [ed, setEd] = useState(null), [msg, setMsg] = useState('')
  const carrega = () => { setErro(''); api('comercial/regras').then(setD).catch((e) => setErro(e.message)) }
  useEffect(carrega, [])
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const hoje = hojeISO()

  const abrir = (r) => {
    const base = r || d.regras[d.regras.length - 1] || { ...d.padrao, pessoas: [] }
    const f = { ...base, id: r ? r.id : null, nome: r ? r.nome : '', inicio: r ? r.inicio : '' }
    for (const k of PCT) f[k] = p100(base[k])
    f.pessoas = (base.pessoas || []).map((x) => ({ ...x, comissao: p100(x.comissao) }))
    setEd(f); setMsg('')
  }
  const muda = (k) => (e) => setEd({ ...ed, [k]: e.target.value })
  const mudaP = (i, k, v) => setEd({ ...ed, pessoas: ed.pessoas.map((x, j) => (j === i ? { ...x, [k]: v } : x)) })
  const livres = d.vendedores.filter((v) => !ed?.pessoas.some((x) => x.nome === v.nome))
  const salvar = () => {
    const body = { ...ed }
    for (const k of PCT) body[k] = ed[k] === '' ? '' : Number(ed[k]) / 100
    body.pessoas = ed.pessoas.map((x) => ({ ...x, comissao: x.comissao === '' ? '' : Number(x.comissao) / 100 }))
    api(ed.id ? `comercial/regras/${ed.id}` : 'comercial/regras', { method: ed.id ? 'PUT' : 'POST', body })
      .then(() => { setEd(null); setMsg('Regra gravada. O compromisso na Agenda foi criado ou atualizado.'); carrega() })
      .catch((e) => setMsg(e.message))
  }
  const excluir = () => {
    if (!window.confirm(`Excluir "${ed.nome}"? O compromisso dela na Agenda também sai, e os meses em que ela valia passam a usar a regra anterior.`)) return
    api(`comercial/regras/${ed.id}/excluir`, { method: 'POST', body: {} })
      .then(() => { setEd(null); setMsg('Regra excluída.'); carrega() }).catch((e) => setMsg(e.message))
  }
  const faixaRS = ed && ed.meta_individual && ed.mensal_faixa_min !== '' ? Number(ed.meta_individual) * Number(ed.mensal_faixa_min) / 100 : null

  return (
    <div className="rel-pagina">
      <div className="card rel-sub">
        <div className="row"><h2 style={{ margin: 0 }}>Regras comerciais</h2><span className="spacer" />
          {pode && !ed && <button className="btn primary" onClick={() => abrir(null)}>Nova regra</button>}</div>
        <p className="rel-explica">
          Cada regra vale da data de início até a véspera da regra seguinte. Nessa data ela entra na Agenda e o sistema passa a usá-la sozinho:
          {' '}as metas e o bônus no Orçado × Realizado, a comissão na linha 28 da DRE e o bônus na linha 70.
          {' '}A comissão segue a regra da data da venda; a meta e o bônus de cada período seguem a regra do último dia do período.
          {' '}O bônus é só cálculo: não gera conta a pagar.
        </p>
        {msg && <div className={msg.startsWith('Regra') ? 'ok-msg' : 'err'} style={{ margin: '8px 0' }}>{msg}</div>}
        <div className="tablewrap"><table className="t"><thead><tr><th>Regra</th><th>Vale de</th><th>Até</th><th className="num">Meta individual</th>
          <th className="num">Meta da equipe</th><th className="num">Comissão</th><th>Bônus</th><th>Situação</th><th /></tr></thead><tbody>
          {d.regras.map((r) => (
            <tr key={r.id}><td><b>{r.nome}</b></td><td>{dateBR(r.inicio)}</td><td>{r.fim ? dateBR(r.fim) : 'sem fim'}</td>
              <td className="num">{brl(r.meta_individual)}</td><td className="num">{r.meta_equipe ? brl(r.meta_equipe) : 'sem meta'}</td>
              <td className="num">{[...new Set([r.comissao_padrao, ...r.pessoas.map((x) => x.comissao)])].map((x) => pct(x)).join(' / ')}</td>
              <td>{r.pessoas.filter((x) => x.bonus !== 'nenhum').map((x) => x.nome.split(' ')[0] + (x.bonus === 'equipe' ? ' (equipe)' : '')).join(', ') || 'ninguém'}</td>
              <td>{situacao(r, hoje)}</td>
              <td>{pode && !ed && <button className="btn sm" onClick={() => abrir(r)}>Editar</button>}</td></tr>))}
          {!d.regras.length && <tr><td colSpan={9} className="muted">Nenhuma regra cadastrada: vale a comissão de Parâmetros ({pct(d.comissao_parametros)}), só na instalação, e não há bônus.</td></tr>}
        </tbody></table></div>
      </div>

      {ed && <div className="card rel-sub">
        <h2>{ed.id ? `Editar ${ed.nome}` : 'Nova regra'}</h2>
        {!ed.id && <div className="sub">Os valores começam iguais aos da última regra. Mude o que for diferente e escolha a data de início.</div>}
        <div className="filtros-rel orc-regras">
          <label className="largo">Nome<input value={ed.nome} onChange={muda('nome')} placeholder="Regras comerciais 2028" /></label>
          <label>Começa a valer em<input type="date" value={ed.inicio} onChange={muda('inicio')} /></label>
        </div>
        <div className="rotulo-sec">Metas do mês (R$)</div>
        <div className="filtros-rel orc-regras">
          <label>Individual (cada vendedor com meta)<input type="number" min="0" step="any" value={ed.meta_individual ?? ''} onChange={muda('meta_individual')} /></label>
          <label>Da equipe (vazio = sem meta)<input type="number" min="0" step="any" value={ed.meta_equipe ?? ''} onChange={muda('meta_equipe')} /></label>
        </div>
        <div className="sub">Trimestre, semestre e ano: a soma das metas dos meses do período.</div>
        <div className="rotulo-sec">Bônus</div>
        <div className="filtros-rel orc-regras">
          <label>Decêndio (R$ pago)<input type="number" min="0" step="any" value={ed.decendio_valor} onChange={muda('decendio_valor')} /></label>
          <label>Decêndio: venda mínima (R$)<input type="number" min="0" step="any" value={ed.decendio_minimo} onChange={muda('decendio_minimo')} /></label>
          <label>Mês com a meta batida (%)<input type="number" min="0" step="any" value={ed.mensal_pct} onChange={muda('mensal_pct')} /></label>
          <label>Faixa do mês: a partir de (% da meta)<input type="number" min="0" step="any" value={ed.mensal_faixa_min} onChange={muda('mensal_faixa_min')} /></label>
          <label>Faixa do mês: paga (%)<input type="number" min="0" step="any" value={ed.mensal_faixa_pct} onChange={muda('mensal_faixa_pct')} /></label>
          <label>Trimestre (%)<input type="number" min="0" step="any" value={ed.trimestre_pct} onChange={muda('trimestre_pct')} /></label>
          <label>Semestre (%)<input type="number" min="0" step="any" value={ed.semestre_pct} onChange={muda('semestre_pct')} /></label>
          <label>Ano (%)<input type="number" min="0" step="any" value={ed.anual_pct} onChange={muda('anual_pct')} /></label>
        </div>
        <div className="sub">
          Bônus individual: decêndio com venda de {brl(Number(ed.decendio_minimo) || 0)} ou mais paga {brl(Number(ed.decendio_valor) || 0)};
          {' '}no mês, a faixa vale a partir de {faixaRS != null ? brl(faixaRS) : '–'} (só no mês).
          {' '}Bônus pela equipe: a venda de toda a equipe contra a meta da equipe, com os mesmos % de mês, trimestre, semestre e ano, sem faixa e sem decêndio.
        </div>
        <div className="rotulo-sec">Vendedores</div>
        <div className="tablewrap"><table className="t orc-edita"><thead><tr><th>Vendedor</th><th>Comissão (%)</th><th>Bônus</th><th>Tem meta individual</th><th /></tr></thead><tbody>
          {ed.pessoas.map((x, i) => (
            <tr key={x.nome}><td>{x.nome}</td>
              <td><input type="number" min="0" step="any" value={x.comissao} onChange={(e) => mudaP(i, 'comissao', e.target.value)} /></td>
              <td><select value={x.bonus} onChange={(e) => mudaP(i, 'bonus', e.target.value)}>{BONUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
              <td><input type="checkbox" checked={!!x.meta} onChange={(e) => mudaP(i, 'meta', e.target.checked)} style={{ width: 'auto' }} /></td>
              <td><button className="btn sm" onClick={() => setEd({ ...ed, pessoas: ed.pessoas.filter((_, j) => j !== i) })}>Tirar</button></td></tr>))}
          <tr><td colSpan={5}>
            {livres.length > 0 && <select value="" onChange={(e) => e.target.value && setEd({ ...ed, pessoas: [...ed.pessoas, { nome: e.target.value, comissao: ed.comissao_padrao, bonus: 'nenhum', meta: false }] })}>
              <option value="">Incluir vendedor…</option>{livres.map((v) => <option key={v.nome} value={v.nome}>{v.nome}{v.desligado ? ' (desligado)' : ''}</option>)}</select>}
          </td></tr>
        </tbody></table></div>
        <div className="filtros-rel orc-regras">
          <label>Comissão de quem não está na lista (%)<input type="number" min="0" step="any" value={ed.comissao_padrao} onChange={muda('comissao_padrao')} /></label>
        </div>
        <div className="sub">A comissão vale para todos os tipos de venda (instalação, manutenção, preventiva, seguro e monitoramento). Comissão digitada no projeto continua valendo.</div>
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn primary" onClick={salvar}>Salvar regra</button><button className="btn" onClick={() => setEd(null)}>Cancelar</button>
          <span className="spacer" />{ed.id && <button className="btn" onClick={excluir}>Excluir regra</button>}
        </div>
      </div>}

      <AjusteMetas ano={ano} pode={pode} />
    </div>
  )
}

// Ajuste de meta de um mês (ou meta própria de trimestre/semestre/ano) de um vendedor ou da equipe, no ano escolhido.
function AjusteMetas({ ano, pode }) {
  const [d, setD] = useState(null), [ed, setEd] = useState(null), [msg, setMsg] = useState('')
  const carrega = () => api(`comercial/orcado?ano=${ano}`).then(setD).catch((e) => setMsg(e.message))
  useEffect(() => { carrega() }, [ano]) // eslint-disable-line
  if (!d) return null
  const regraMeta = (n, i) => {
    const q = n === '*' ? d.equipe : d.pessoas.find((p) => p.nome === n)
    const g = (d.metas[n] || {})[`M${String(i + 1).padStart(2, '0')}`]
    return g == null && q ? q.meses[i].meta : null
  }
  const abrir = () => { const m = {}; for (const n of ['*', ...d.vendedores]) m[n] = { ...(d.metas[n] || {}) }; setEd(m); setMsg('') }
  const muda = (n, per, v) => setEd({ ...ed, [n]: { ...ed[n], [per]: v } })
  const salvar = () => {
    const metas = {}
    for (const [n, per] of Object.entries(ed)) metas[n] = Object.fromEntries(Object.entries(per).map(([k, v]) => [k, v === '' ? null : v]))
    api('comercial/metas', { method: 'PUT', body: { ano, metas } }).then(() => { setEd(null); setMsg('Metas gravadas.'); carrega() }).catch((e) => setMsg(e.message))
  }
  return (
    <div className="card rel-sub">
      <div className="row"><h2 style={{ margin: 0 }}>Ajuste de meta · {ano}</h2><span className="spacer" />
        {pode && !ed && <button className="btn" onClick={abrir}>Ajustar metas</button>}</div>
      <div className="sub">Só para um mês diferente da regra (ex.: meta menor em janeiro). Vazio = a meta da regra, que aparece apagada no campo.</div>
      {msg && <div className={msg.startsWith('Metas') ? 'ok-msg' : 'err'} style={{ marginTop: 8 }}>{msg}</div>}
      {ed && <>
        <div className="rotulo-sec">Meta do mês (R$)</div>
        <div className="tablewrap"><table className="t orc-edita"><thead><tr><th>Vendedor</th>{MESES.map((m) => <th key={m}>{m}</th>)}</tr></thead><tbody>
          {Object.keys(ed).map((n) => <tr key={n}><td>{n === '*' ? 'Equipe' : n}</td>
            {MESES.map((_, i) => { const k = `M${String(i + 1).padStart(2, '0')}`; const r = regraMeta(n, i); return <td key={k}><input type="number" min="0" step="any" value={ed[n][k] ?? ''}
              placeholder={r != null ? String(r) : ''} onChange={(e) => muda(n, k, e.target.value)} /></td> })}</tr>)}
        </tbody></table></div>
        <div className="rotulo-sec">Metas próprias de trimestre, semestre e ano (vazio = soma dos meses)</div>
        <div className="tablewrap"><table className="t orc-edita"><thead><tr><th>Vendedor</th>{PROPRIOS.map(([, l]) => <th key={l}>{l}</th>)}</tr></thead><tbody>
          {Object.keys(ed).map((n) => <tr key={n}><td>{n === '*' ? 'Equipe' : n}</td>
            {PROPRIOS.map(([k]) => <td key={k}><input type="number" min="0" step="any" value={ed[n][k] ?? ''} onChange={(e) => muda(n, k, e.target.value)} /></td>)}</tr>)}
        </tbody></table></div>
        <div className="row"><button className="btn primary" onClick={salvar}>Salvar metas</button><button className="btn" onClick={() => setEd(null)}>Cancelar</button></div>
      </>}
    </div>
  )
}
