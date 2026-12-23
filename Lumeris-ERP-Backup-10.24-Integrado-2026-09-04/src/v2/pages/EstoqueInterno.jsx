// 4/12/2026: Uso interno e Patrimônio, contas separadas do estoque de obra (Estoque e Requisições).
// Uso interno: retirada direto para um centro de custo e uma linha da DRE (entra na DRE no mês da retirada).
// Patrimônio: ferramentas e bens; não sai por requisição, só deprecia pela vida útil.
import { useEffect, useMemo, useState } from 'react'
import { api, brl, dateBR, download, isNum, money } from '../lib'
import { Field, Kpi } from '../components/ui'
import { filtraBusca } from '../lib/busca'
import { Carrinho, TIPOS_CONTA } from './EstoqueNovo'

const q3 = (v) => (isNum(v) ? (Number.isInteger(v) ? String(v) : v.toLocaleString('pt-BR', { maximumFractionDigits: 3 })) : '')
const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const ult = () => { try { return JSON.parse(localStorage.getItem('uso_interno_ult')) || {} } catch { return {} } }

// ------------------------------------------------------------------ uso interno
export function UsoInterno({ itens, opc, saidas, pessoas = [], salvo }) {
  const uso = useMemo(() => itens.filter((i) => i.tipo === 'USO_INTERNO' && i.ativo !== 0), [itens])
  const u0 = ult()
  const [f, setF] = useState({ data: hoje(), quem: '', obs: '', centro_custos: u0.centro_custos || '', codigo_dre: u0.codigo_dre || '', empresa: u0.empresa || 'ILUMINAR' })
  const [cart, setCart] = useState([]), [erro, setErro] = useState(''), [busy, setBusy] = useState(false), [feita, setFeita] = useState(null), [q, setQ] = useState('')
  // centros do Banco: os numerados (0 - GGP, 6 - Despesas administrativas…) em cima; nomes de projeto (IE, ISS, LE…) ficam fora
  const centros = useMemo(() => {
    const lst = (opc.centros_custo || []).filter((c) => !/^(IE|IEV|IEP|ISS|IMS|LE|LEV|MN|MP)\b|\d+-\d{2}-\d{2}/i.test(c.trim()))
    return { principais: lst.filter((c) => /^\d+\s*-/.test(c)), outros: lst.filter((c) => !/^\d+\s*-/.test(c)) }
  }, [opc.centros_custo])
  const plano = opc.plano || []
  const grupos = [...new Set(plano.map((p) => p.grupo))]
  const nomeLinha = (c) => { const p = plano.find((x) => x.codigo === Number(c)); return p ? `${p.codigo} · ${p.nome}` : c }
  const it = (id) => itens.find((i) => i.id === id) || {}
  const total = cart.reduce((a, c) => a + (Number(c.qtd) || 0) * (it(c.item_id).custo_medio || 0), 0)
  const falta = [!f.centro_custos && 'o centro de custo', !f.codigo_dre && 'a linha da DRE', !f.quem.trim() && 'quem retirou', !cart.length && 'os itens'].filter(Boolean)
  async function lancar() {
    setBusy(true)
    try {
      const r = await api('estoque/lote-saidas', { method: 'POST', body: { ...f, itens: cart } })
      try { localStorage.setItem('uso_interno_ult', JSON.stringify({ centro_custos: f.centro_custos, codigo_dre: f.codigo_dre, empresa: f.empresa })) } catch { /* ok */ }
      setFeita({ ids: r.ids || [], texto: `${r.lancadas} itens para ${f.centro_custos}, linha ${nomeLinha(f.codigo_dre)} (${brl(r.total)})` })
      setCart([]); setErro(''); salvo(`Retirada de uso interno lançada: ${brl(r.total)} na DRE do mês.`)
    } catch (e) { setErro(e.message) }
    setBusy(false)
  }
  const feitas = filtraBusca(saidas.filter((s) => s.interno), q, (s) => [s.item, s.centro_custos, s.quem, s.obs, s.data])
  async function excluir(s) {
    if (!window.confirm(`Excluir a retirada de ${q3(s.qtd)} × ${s.item} em ${dateBR(s.data)}? O material volta para o uso interno e sai da DRE.`)) return
    try { await api(`estoque/saidas/${s.id}`, { method: 'DELETE' }); salvo('Retirada excluída.') } catch (e) { window.alert(e.message) }
  }
  const valor = uso.reduce((a, i) => a + i.valor, 0)
  return <>
    <div className="card" style={{ marginBottom: 12 }}>
      <h2>Retirada de uso interno</h2>
      <div className="sub">Copa, cozinha, limpeza, escritório, EPI, uniforme, carro. Não vai para obra: escolha o centro de custo e a linha da DRE; o valor entra na DRE no mês da retirada.</div>
      {feita && <div className="note info row" style={{ marginBottom: 8 }}><span>Lançada: {feita.texto}.</span><span className="spacer" />
        {feita.ids.length > 0 && <button className="btn sm" onClick={() => download(`estoque/retirada-pdf?ids=${feita.ids.join(',')}`)}>PDF para assinatura</button>}
        <button className="btn sm" onClick={() => setFeita(null)} aria-label="Fechar aviso">×</button></div>}
      {erro && <div className="err" style={{ marginBottom: 8 }}>{erro}</div>}
      <div className="fields">
        <Field label="Centro de custo *"><select value={f.centro_custos} onChange={(e) => setF({ ...f, centro_custos: e.target.value })}><option value="">— escolher —</option>
          <optgroup label="Centros de custo">{centros.principais.map((c) => <option key={c}>{c}</option>)}</optgroup>
          {centros.outros.length > 0 && <optgroup label="Outros">{centros.outros.map((c) => <option key={c}>{c}</option>)}</optgroup>}</select></Field>
        <Field label="Linha da DRE *"><select value={f.codigo_dre} onChange={(e) => setF({ ...f, codigo_dre: e.target.value })}><option value="">— escolher —</option>
          {grupos.map((g) => <optgroup key={g} label={g}>{plano.filter((p) => p.grupo === g).map((p) => <option key={p.codigo} value={p.codigo}>{p.codigo} · {p.nome}</option>)}</optgroup>)}</select></Field>
        <Field label="Empresa"><select value={f.empresa} onChange={(e) => setF({ ...f, empresa: e.target.value })}><option>ILUMINAR</option><option>LUMERIS</option></select></Field>
        <Field label="Data"><input type="date" value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} /></Field>
        <Field label="Quem retirou *"><input value={f.quem} onChange={(e) => setF({ ...f, quem: e.target.value })} list="dl-quem-uso" /><datalist id="dl-quem-uso">{pessoas.map((n) => <option key={n}>{n}</option>)}</datalist></Field>
        <Field label="Observação"><input value={f.obs} onChange={(e) => setF({ ...f, obs: e.target.value })} /></Field>
      </div>
      <div style={{ marginTop: 12 }}><Carrinho itens={uso} cart={cart} setCart={setCart} /></div>
      <div className="row" style={{ marginTop: 10 }}><b>{cart.length} itens · {brl(total)}</b><span className="spacer" />
        {falta.length > 0 && <span className="muted">Falta: {falta.join(', ')}</span>}
        <button className="btn gold" disabled={busy || falta.length > 0} onClick={lancar}>Lançar retirada</button></div>
    </div>
    <div className="grid g2" style={{ marginBottom: 12 }}>
      <div className="card"><h2>Saldo de uso interno · {brl(valor)}</h2><div className="sub">{uso.length} produtos. Fora do valor do estoque de obra.</div>
        <div className="tablewrap" style={{ maxHeight: 360 }}><table className="t"><thead><tr><th>Produto</th><th className="num">Saldo</th><th className="num">Valor</th></tr></thead><tbody>
          {uso.map((i) => <tr key={i.id}><td>{i.nome}<div className="muted" style={{ fontSize: 11.5 }}>{i.codigo} · {i.categoria}</div></td><td className={'num' + (i.saldo < 0 ? ' neg' : '')}>{q3(i.saldo)}</td><td className="num">{money(i.valor)}</td></tr>)}
          {uso.length === 0 && <tr><td colSpan={3} className="muted" style={{ padding: 12 }}>Nenhum produto de uso interno. Mude o tipo em Produtos › Cadastro.</td></tr>}
        </tbody></table></div></div>
      <div className="card"><div className="row"><h2 style={{ margin: 0 }}>Retiradas de uso interno</h2><span className="spacer" />
        <input type="search" placeholder="Pesquisar…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 180 }} /></div>
        <div className="tablewrap" style={{ maxHeight: 360, marginTop: 8 }}><table className="t"><thead><tr><th>Data</th><th>Produto</th><th className="num">Qtd</th><th className="num">Valor</th><th>Centro / linha da DRE</th><th /></tr></thead><tbody>
          {feitas.map((s) => <tr key={s.id}><td>{dateBR(s.data)}</td><td>{s.item}<div className="muted" style={{ fontSize: 11.5 }}>{s.quem}</div></td><td className="num">{q3(s.qtd)}</td><td className="num">{money(s.valor_liquido ?? s.valor)}</td>
            <td>{s.centro_custos}<div className="muted" style={{ fontSize: 11.5 }}>{nomeLinha(s.codigo_dre)}</div></td>
            <td><button className="btn sm danger" onClick={() => excluir(s)}>Excluir</button></td></tr>)}
          {feitas.length === 0 && <tr><td colSpan={6} className="muted" style={{ padding: 12 }}>Nenhuma retirada de uso interno ainda.</td></tr>}
        </tbody></table></div></div>
    </div>
  </>
}

// ------------------------------------------------------------------ patrimônio
export function Patrimonio({ itens, salvo, refresh }) {
  const [d, setD] = useState(null), [sug, setSug] = useState([]), [marc, setMarc] = useState({}), [erro, setErro] = useState('')
  useEffect(() => {
    Promise.all([api('estoque/patrimonio'), api('estoque/patrimonio/sugestoes')]).then(([p, s]) => { setD(p); setSug(s); setErro('') }).catch((e) => setErro(e.message))
  }, [refresh])
  async function gravar(id, campo, v) {
    const it = itens.find((i) => i.id === id)
    if (!it) return
    try { await api(`estoque/itens/${id}`, { method: 'PUT', body: { ...it, [campo]: v } }); salvo(`${it.nome}: ${campo === 'vida_util_meses' ? 'vida útil' : 'data de aquisição'} gravada.`) } catch (e) { window.alert(e.message) }
  }
  async function mover(ids, tipo, msg) {
    try { await api('estoque/patrimonio/mover', { method: 'POST', body: { ids, tipo } }); setMarc({}); salvo(msg) } catch (e) { window.alert(e.message) }
  }
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const escolhidos = sug.filter((s) => marc[s.id]).map((s) => s.id)
  return <>
    <div className="grid g4" style={{ marginBottom: 12 }}>
      <Kpi label="Valor de aquisição" value={brl(d.valor)} hint={`${d.linhas.length} produtos no patrimônio`} />
      <Kpi label="Depreciação acumulada" value={brl(d.depreciacao_acumulada)} hint="linear pela vida útil" />
      <Kpi label="Valor líquido" value={brl(d.valor_liquido)} hint="aquisição menos depreciação" />
      <Kpi label="Depreciação do mês" value={brl(d.depreciacao_mes)} hint={`vida útil padrão ${d.vida_padrao} meses`} />
    </div>
    <div className="card" style={{ marginBottom: 12 }}>
      <h2>Patrimônio</h2>
      <div className="sub">Ferramentas e bens: não são estoque de obra e não saem por requisição. Controle gerencial; a depreciação da DRE contábil continua a informada pelo contador em Parâmetros. Sem data de aquisição gravada, vale a primeira entrada do produto.</div>
      <div className="tablewrap big"><table className="t"><thead><tr><th>Produto</th><th className="num">Qtd</th><th className="num">Aquisição (R$)</th><th>Data de aquisição</th><th className="num">Vida útil (meses)</th><th className="num">Deprec. mês</th><th className="num">Acumulada</th><th className="num">Valor líquido</th><th>Até</th><th>Conta</th></tr></thead><tbody>
        {d.linhas.map((l) => <tr key={l.id}><td>{l.nome}<div className="muted" style={{ fontSize: 11.5 }}>{l.codigo} · {l.categoria}</div></td><td className="num">{q3(l.saldo)}</td><td className="num">{money(l.valor)}</td>
          <td><input type="date" defaultValue={l.aquisicao} onBlur={(e) => e.target.value && e.target.value !== l.aquisicao && gravar(l.id, 'aquisicao', e.target.value)} aria-label={`Data de aquisição de ${l.nome}`} /></td>
          <td className="num"><input type="number" min="1" defaultValue={l.vida_util_meses} onBlur={(e) => Number(e.target.value) !== l.vida_util_meses && gravar(l.id, 'vida_util_meses', e.target.value)} style={{ width: 70, textAlign: 'right' }} aria-label={`Vida útil de ${l.nome}`} /></td>
          <td className="num">{money(l.depreciacao_mensal)}</td><td className="num">{money(l.depreciacao_acumulada)}</td><td className="num"><b>{money(l.valor_liquido)}</b></td><td>{l.fim.split('-').reverse().join('/')}</td>
          <td><select value="PATRIMONIO" onChange={(e) => mover([l.id], e.target.value, `${l.nome} saiu do patrimônio.`)} aria-label={`Conta de ${l.nome}`} style={{ minWidth: 0 }}>{TIPOS_CONTA.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></td></tr>)}
        {d.linhas.length === 0 && <tr><td colSpan={10} className="muted" style={{ padding: 12 }}>Nenhum produto no patrimônio ainda.</td></tr>}
      </tbody></table></div>
    </div>
    {sug.length > 0 && <div className="card">
      <div className="row"><div><h2 style={{ margin: 0 }}>Parecem ferramentas</h2><div className="sub" style={{ margin: 0 }}>Produtos ainda no estoque de obra com nome de ferramenta. Marque os que são patrimônio.</div></div><span className="spacer" />
        <button className="btn gold" disabled={!escolhidos.length} onClick={() => mover(escolhidos, 'PATRIMONIO', `${escolhidos.length} produto(s) passaram para o patrimônio.`)}>Mover para patrimônio ({escolhidos.length})</button></div>
      <div className="tablewrap" style={{ marginTop: 8 }}><table className="t"><tbody>
        {sug.map((s) => <tr key={s.id}><td style={{ width: 30 }}><input type="checkbox" checked={!!marc[s.id]} onChange={(e) => setMarc({ ...marc, [s.id]: e.target.checked })} aria-label={`Marcar ${s.nome}`} /></td>
          <td>{s.nome}<div className="muted" style={{ fontSize: 11.5 }}>{s.codigo} · {s.categoria}</div></td><td className="num">{q3(s.saldo)}</td><td className="num">{money(s.valor)}</td></tr>)}
      </tbody></table></div>
    </div>}
  </>
}
