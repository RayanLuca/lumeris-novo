// Parâmetros (Configurações): parâmetros gerais + dados mensais manuais,
// via /api/v2/relatorios/parametros e /api/v2/relatorios/dados-mensais.
//
// Consumo DEFENSIVO (backend em construção em paralelo): aceita objeto
// plano, {parametros:{...}}, lista [{chave,valor}] e, nos dados mensais,
// lista de linhas, {linhas|itens|dados:[...]} ou objeto por mês
// {"2026-01":{...}}. Ao salvar, devolve no MESMO formato em que veio.
import { useCallback, useEffect, useState } from 'react'
import { api, MESES_LONGOS, useApp } from '../lib'
import { Empty, Tabs, useToast } from '../components/ui'
import { ehObj, num, rotulo } from '../lib/generico'

const escalar = (v) => v === null || ['string', 'number', 'boolean'].includes(typeof v)
// valor digitado -> número quando parece número, boolean quando true/false
function converter(v) {
  if (typeof v !== 'string') return v
  const t = v.trim()
  if (t === 'true') return true
  if (t === 'false') return false
  if (t !== '' && /^-?[\d.,]+$/.test(t)) return num(t)
  if (/^[[{]/.test(t)) { try { return JSON.parse(t) } catch { return v } }
  return v
}

// normaliza parâmetros para [{chave, valor, extra}] + formato de origem
function normalizarParametros(d) {
  if (Array.isArray(d)) return { formato: 'lista', itens: d.map((x) => ehObj(x)
    ? { chave: String(x.chave ?? x.nome ?? x.key ?? ''), valor: x.valor ?? x.value ?? '', extra: x }
    : { chave: String(x), valor: '', extra: null }) }
  const fonte = ehObj(d?.parametros) ? d.parametros : ehObj(d?.params) ? d.params : ehObj(d) ? d : {}
  const formato = ehObj(d?.parametros) ? 'parametros' : ehObj(d?.params) ? 'params' : 'plano'
  return { formato, itens: Object.entries(fonte).map(([chave, valor]) => ({ chave, valor, extra: null })) }
}
function corpoParametros(formato, itens, original) {
  const validos = itens.filter((x) => x.chave.trim())
  if (formato === 'lista') return validos.map((x) => ({ ...(x.extra || {}), chave: x.chave.trim(), valor: converter(x.valor) }))
  const obj = Object.fromEntries(validos.map((x) => [x.chave.trim(), converter(x.valor)]))
  if (formato === 'parametros') return { ...(ehObj(original) ? original : {}), parametros: obj }
  if (formato === 'params') return { ...(ehObj(original) ? original : {}), params: obj }
  return obj
}

// dados mensais -> {formato, chave, rows} (rows sempre objetos editáveis)
function normalizarMensais(d) {
  if (Array.isArray(d)) return { formato: 'lista', chave: null, rows: d.map((r) => ({ ...(ehObj(r) ? r : { valor: r }) })) }
  if (ehObj(d)) {
    for (const k of ['linhas', 'itens', 'dados', 'meses', 'registros']) {
      if (Array.isArray(d[k])) return { formato: 'embrulho', chave: k, rows: d[k].map((r) => ({ ...(ehObj(r) ? r : { valor: r }) })) }
      if (ehObj(d[k])) return { formato: 'porMes', chave: k, rows: Object.entries(d[k]).map(([mes, v]) => ({ mes_ref: mes, ...(ehObj(v) ? v : { valor: v }) })) }
    }
    const entradas = Object.entries(d).filter(([, v]) => ehObj(v))
    if (entradas.length) return { formato: 'porMes', chave: null, rows: entradas.map(([mes, v]) => ({ mes_ref: mes, ...v })) }
  }
  return { formato: 'lista', chave: null, rows: [] }
}
function corpoMensais({ formato, chave }, rows, original) {
  const limpas = rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, converter(v)])))
  if (formato === 'lista') return { linhas: limpas }
  if (formato === 'embrulho') return { ...(ehObj(original) ? original : {}), [chave]: limpas }
  const porMes = Object.fromEntries(limpas.map(({ mes_ref, ...resto }) => [mes_ref, resto]))
  return chave ? { ...(ehObj(original) ? original : {}), [chave]: porMes } : porMes
}

// 21/12/2026: numeração única dos projetos (IE, MN, MP, ISS, IMS), sem zerar na virada do ano.
// O administrador indica de onde seguir; o servidor recusa número que já exista.
function NumeracaoProjetos() {
  const [d, setD] = useState(null), [novo, setNovo] = useState(''), [erro, setErro] = useState(''), [salvando, setSalvando] = useState(false)
  const [toast, mostrar] = useToast()
  const carregar = useCallback(() => { api('crm/numeracao').then((r) => { setD(r); setErro('') }).catch((e) => setErro(e.message)) }, [])
  useEffect(carregar, [carregar])
  const salvar = async () => {
    setSalvando(true)
    try { const r = await api('crm/numeracao', { method: 'PUT', body: { proximo: Number(novo) } }); setD(r); setNovo(''); mostrar('Numeração salva.') }
    catch (e) { window.alert(e.message) } finally { setSalvando(false) }
  }
  return <div className="card">{toast}<h2>Numeração dos projetos</h2>
    <div className="sub">Uma sequência só para todos os tipos (IE, MN, MP, ISS, IMS), que não volta a 1 na virada do ano. O número nasce quando a venda é registrada no CRM; o mês e o ano vêm da data em que a oportunidade foi aberta.</div>
    {erro && <div className="err">{erro}</div>}
    {!d ? (!erro && <div className="empty">Carregando…</div>) : <>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, margin: '12px 0' }}>
        <div><small className="muted">Maior número já usado</small><div><b>{d.maior_existente || '–'}</b></div></div>
        <div><small className="muted">Indicado pelo administrador</small><div><b>{d.configurado || '–'}</b></div></div>
        <div><small className="muted">Próxima venda recebe</small><div><b>{String(d.proximo).padStart(4, '0')}</b> <span className="muted">(ex.: IE {String(d.proximo).padStart(4, '0')}-12-26)</span></div></div>
      </div>
      {d.pode_alterar ? <div className="row" style={{ gap: 8, alignItems: 'flex-end' }}>
        <label className="field"><span>Seguir a partir do número</span><input type="number" min={d.maior_existente + 1} value={novo} onChange={(e) => setNovo(e.target.value)} placeholder={String(d.proximo)} /></label>
        <button className="btn" disabled={!novo || salvando} onClick={salvar}>{salvando ? 'Salvando…' : 'Salvar'}</button>
        <span className="muted">Precisa ser maior que {d.maior_existente}, para não duplicar projeto.</span>
      </div> : <div className="muted">Só o administrador altera.</div>}
    </>}
  </div>
}

export default function Parametros() {
  const { ano, mesFech, meta, somenteLeitura } = useApp()
  const [aba, setAba] = useState('gerais')
  const [toast, mostrar] = useToast()
  const [param, setParam] = useState(null) // {formato, itens, original, erro}
  const [mensais, setMensais] = useState(null) // {formato, chave, rows, original, erro}
  const [salvando, setSalvando] = useState('')

  const carregar = useCallback(() => {
    api('relatorios/parametros')
      .then((d) => setParam({ ...normalizarParametros(d), original: d, erro: '' }))
      .catch((e) => setParam({ formato: 'plano', itens: [], original: null, erro: e.message }))
    api('relatorios/dados-mensais')
      .then((d) => setMensais({ ...normalizarMensais(d), original: d, erro: '' }))
      .catch((e) => setMensais({ formato: 'lista', chave: null, rows: [], original: null, erro: e.message }))
  }, [])
  useEffect(carregar, [carregar])

  const salvar = async (qual) => {
    setSalvando(qual)
    try {
      if (qual === 'parametros') {
        await api('relatorios/parametros', { method: 'PUT', body: corpoParametros(param.formato, param.itens, param.original) })
        mostrar('Parâmetros salvos.')
      } else {
        await api('relatorios/dados-mensais', { method: 'PUT', body: corpoMensais(mensais, mensais.rows, mensais.original) })
        mostrar('Dados mensais salvos.')
      }
      carregar()
    } catch (e) { window.alert(e.message) } finally { setSalvando('') }
  }

  const colsMensais = mensais ? [...new Set(mensais.rows.flatMap((r) => Object.keys(r)))]
    .filter((c) => mensais.rows.every((r) => escalar(r[c]))) : []
  const paramsGlobais = ehObj(meta?.params) ? meta.params : {}

  return <>
    {toast}
    <div className="noprint" style={{ marginBottom: 12 }}>
      <Tabs value={aba} onChange={setAba} tabs={[['gerais', 'Parâmetros gerais'], ['mensais', 'Dados mensais'], ['numeracao', 'Numeração dos projetos']]} />
    </div>

    {aba === 'numeracao' && <NumeracaoProjetos />}
    {aba === 'gerais' && <>
      <div className="card"><h2>Parâmetros gerais</h2>
        <div className="sub">Valores que alimentam relatórios e cálculos. Número digitado salva como número; true/false como sim/não.</div>
        {!param ? <div className="empty">Carregando…</div>
          : param.erro ? <div className="err">{param.erro}</div>
            : param.itens.length ? (
              <div className="tablewrap big"><table className="t">
                <thead><tr><th>Parâmetro</th><th>Valor</th><th className="noprint"></th></tr></thead>
                <tbody>{param.itens.map((x, i) => (
                  <tr key={i}>
                    <td><b>{x.chave}</b>{x.chave !== rotulo(x.chave) && <div className="muted" style={{ fontSize: 11.5 }}>{rotulo(x.chave)}</div>}
                      {ehObj(x.extra) && (x.extra.descricao || x.extra.obs) && <div className="muted" style={{ fontSize: 11.5 }}>{x.extra.descricao || x.extra.obs}</div>}</td>
                    <td>{typeof x.valor === 'boolean'
                      ? <select disabled={somenteLeitura} value={String(x.valor)} aria-label={x.chave}
                        onChange={(e) => setParam((s) => ({ ...s, itens: s.itens.map((y, j) => j === i ? { ...y, valor: e.target.value === 'true' } : y) }))}>
                        <option value="true">Sim</option><option value="false">Não</option></select>
                      : escalar(x.valor)
                        ? <input disabled={somenteLeitura} style={{ width: 260 }} value={x.valor ?? ''} aria-label={x.chave}
                          onChange={(e) => setParam((s) => ({ ...s, itens: s.itens.map((y, j) => j === i ? { ...y, valor: e.target.value } : y) }))} />
                        : <textarea disabled={somenteLeitura} rows={3} style={{ width: 340 }} aria-label={x.chave}
                          value={typeof x.valor === 'string' ? x.valor : JSON.stringify(x.valor, null, 1)}
                          onChange={(e) => setParam((s) => ({ ...s, itens: s.itens.map((y, j) => j === i ? { ...y, valor: e.target.value } : y) }))} />}</td>
                    <td className="noprint"><button type="button" className="link" disabled={somenteLeitura}
                      onClick={() => window.confirm(`Remover o parâmetro "${x.chave}"?`) &&
                        setParam((s) => ({ ...s, itens: s.itens.filter((_, j) => j !== i) }))}>remover</button></td>
                  </tr>))}</tbody>
              </table></div>)
              : <Empty title="Nenhum parâmetro cadastrado">Adicione o primeiro abaixo.</Empty>}
        <div className="row noprint" style={{ gap: 6, marginTop: 12 }}>
          <input id="novo-param" placeholder="nome_do_parametro" disabled={somenteLeitura} style={{ width: 240 }} />
          <button type="button" className="btn sm" disabled={somenteLeitura} onClick={() => {
            const el = document.getElementById('novo-param'); const k = el.value.trim()
            if (k) { setParam((s) => ({ ...s, itens: [...s.itens, { chave: k, valor: '', extra: null }] })); el.value = '' }
          }}>Adicionar parâmetro</button>
          <span className="spacer" />
          <button type="button" className="btn" disabled={somenteLeitura || !param || !!param.erro || salvando === 'parametros'}
            onClick={() => salvar('parametros')}>{salvando === 'parametros' ? 'Salvando…' : 'Salvar parâmetros'}</button>
        </div>
      </div>
      {Object.keys(paramsGlobais).length > 0 && (
        <div className="card" style={{ marginTop: 14 }}><h2>Contexto global atual (somente leitura aqui)</h2>
          <div className="sub">Ano e mês de fechamento são trocados no seletor do topo das telas financeiras/de relatórios; hoje: {MESES_LONGOS[(Number(mesFech) || 1) - 1]}/{ano}.</div>
          <div className="tablewrap"><table className="t"><tbody>
            {Object.entries(paramsGlobais).filter(([, v]) => escalar(v)).map(([k, v]) => (
              <tr key={k}><td>{k}</td><td>{String(v)}</td></tr>))}
          </tbody></table></div>
        </div>)}
    </>}

    {aba === 'mensais' && (
      <div className="card"><h2>Dados mensais manuais</h2>
        <div className="sub">Números digitados mês a mês que os relatórios usam (ex.: leads, metas, saldos de abertura). Edite e salve tudo de uma vez.</div>
        {!mensais ? <div className="empty">Carregando…</div>
          : mensais.erro ? <div className="err">{mensais.erro}</div>
            : mensais.rows.length ? (
              <div className="tablewrap big"><table className="t">
                <thead><tr>{colsMensais.map((c) => <th key={c}>{rotulo(c)}</th>)}<th className="noprint"></th></tr></thead>
                <tbody>{mensais.rows.map((r, i) => (
                  <tr key={i}>{colsMensais.map((c) => (
                    <td key={c}><input disabled={somenteLeitura} style={{ width: c === 'mes_ref' ? 96 : 120, textAlign: num(r[c]) !== null ? 'right' : 'left' }}
                      value={r[c] ?? ''} aria-label={`${rotulo(c)} linha ${i + 1}`}
                      onChange={(e) => setMensais((s) => ({ ...s, rows: s.rows.map((x, j) => j === i ? { ...x, [c]: e.target.value } : x) }))} /></td>))}
                    <td className="noprint"><button type="button" className="link" disabled={somenteLeitura}
                      onClick={() => window.confirm('Remover esta linha de dados mensais?') &&
                        setMensais((s) => ({ ...s, rows: s.rows.filter((_, j) => j !== i) }))}>remover</button></td>
                  </tr>))}</tbody>
              </table></div>)
              : <Empty title="Sem dados mensais">Adicione a primeira linha abaixo.</Empty>}
        <div className="row noprint" style={{ gap: 6, marginTop: 12 }}>
          <button type="button" className="btn sm" disabled={somenteLeitura || !mensais} onClick={() => {
            const base = mensais.rows[0] ? Object.fromEntries(Object.keys(mensais.rows[0]).map((k) => [k, '']))
              : { ano: Number(ano) || new Date().getFullYear(), mes: Number(mesFech) || 1, valor: '' }
            if ('ano' in base && !base.ano) base.ano = Number(ano) || new Date().getFullYear()
            if ('mes' in base && !base.mes) base.mes = Number(mesFech) || 1
            if ('mes_ref' in base && !base.mes_ref) base.mes_ref = `${Number(ano) || new Date().getFullYear()}-${String(Number(mesFech) || 1).padStart(2, '0')}`
            setMensais((s) => ({ ...s, rows: [...s.rows, base] }))
          }}>Adicionar linha</button>
          <span className="spacer" />
          <button type="button" className="btn" disabled={somenteLeitura || !mensais || !!mensais.erro || salvando === 'mensais'}
            onClick={() => salvar('mensais')}>{salvando === 'mensais' ? 'Salvando…' : 'Salvar dados mensais'}</button>
        </div>
      </div>)}
  </>
}
