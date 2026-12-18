// Estoque: requisição rápida (vários itens de uma vez), compra por nota, reposição automática e saúde do estoque (contagem).
import { useMemo, useState } from 'react'
import { api, brl, dateBR, download, isNum, money } from '../lib'
import { Badge, Field, Kpi, Modal } from '../components/ui'

const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const q3 = (v) => (isNum(v) ? (Number.isInteger(v) ? String(v) : v.toLocaleString('pt-BR', { maximumFractionDigits: 3 })) : '')
const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const casa = (txt, q) => { const t = semAcento(q).split(/\s+/).filter(Boolean), a = semAcento(txt); return t.every((w) => a.includes(w)) }

export function DestinoSelect({ opc, value, onChange, vazio = 'Escolha o projeto ou centro…', soAbertos, filtro = '', semAntigos }) {
  const ok = (p) => (!soAbertos || p.status !== 'FINALIZADO' || p.valor === value) && (!filtro.trim() || p.valor === value || casa(p.rotulo, filtro))
  const inst = opc.projetos.filter((p) => p.tipo === 'Instalação' && ok(p)), man = opc.projetos.filter((p) => p.tipo === 'Manutenção' && ok(p))
  // "Projetos antigos" e "Ajuste de inventário" não são para retirada do dia a dia
  const centros = opc.centros.filter((c) => c.ativo !== 0 && (!semAntigos || !['Projetos antigos', 'Ajuste de inventário'].includes(c.nome) || `centro:${c.id}` === value)
    && (!filtro.trim() || `centro:${c.id}` === value || casa(c.nome, filtro)))
  return (
    <select value={value || ''} onChange={(e) => onChange(e.target.value)}>
      <option value="">{vazio}</option>
      {centros.length > 0 && <optgroup label="Centros internos">{centros.map((c) => <option key={c.id} value={`centro:${c.id}`}>{c.nome}</option>)}</optgroup>}
      <optgroup label="Projetos instalação">{inst.map((p) => <option key={p.valor} value={p.valor}>{p.rotulo}{p.status === 'FINALIZADO' ? ' (finalizado)' : ''}</option>)}</optgroup>
      <optgroup label="Projetos manutenção">{man.map((p) => <option key={p.valor} value={p.valor}>{p.rotulo}{p.status === 'FINALIZADO' ? ' (finalizado)' : ''}</option>)}</optgroup>
    </select>
  )
}

// 4/12/2026: um campo só para achar o projeto (ou centro): digita número ou cliente e escolhe na lista
export function opcoesDestino(opc, { soAbertos, semAntigos, centros = true } = {}) {
  const out = []
  if (centros) opc.centros.filter((c) => c.ativo !== 0 && (!semAntigos || !['Projetos antigos', 'Ajuste de inventário'].includes(c.nome)))
    .forEach((c) => out.push({ valor: `centro:${c.id}`, rotulo: c.nome, grupo: 'Centro interno' }))
  opc.projetos.filter((p) => !soAbertos || p.status !== 'FINALIZADO')
    .forEach((p) => out.push({ valor: p.valor, rotulo: p.rotulo + (p.status === 'FINALIZADO' ? ' (finalizado)' : ''), grupo: 'Projeto ' + p.tipo.toLowerCase() }))
  return out
}
export function BuscaDestino({ opcoes, value, onChange, placeholder = 'Digite o número do projeto ou o cliente (ex.: 1085, Flávio)', extra }) {
  const [q, setQ] = useState(''), [aberto, setAberto] = useState(false)
  const atual = opcoes.find((o) => o.valor === value)
  const lista = q.trim() ? opcoes.filter((o) => casa(`${o.rotulo} ${o.grupo}`, q)).slice(0, 12) : opcoes.slice(0, 12)
  const escolher = (o) => { onChange(o.valor); setQ(''); setAberto(false) }
  if (atual) return <div className="row" style={{ gap: 8 }}><b>{atual.rotulo}</b><span className="muted">{atual.grupo}</span><button className="btn sm" onClick={() => onChange('')}>Trocar</button></div>
  return <div style={{ position: 'relative' }}>
    <input type="search" value={q} placeholder={placeholder} autoComplete="off" style={{ width: '100%' }}
      onChange={(e) => { setQ(e.target.value); setAberto(true) }} onFocus={() => setAberto(true)} onBlur={() => setTimeout(() => setAberto(false), 150)}
      onKeyDown={(e) => { if (e.key === 'Enter' && lista.length) { e.preventDefault(); escolher(lista[0]) } }} />
    {aberto && <div className="tablewrap" style={{ position: 'absolute', zIndex: 20, left: 0, minWidth: 'max(100%, 520px)', maxHeight: 300, marginTop: 2, background: 'var(--card, #fff)', boxShadow: '0 6px 18px rgba(0,0,0,.15)' }}>
      <table className="t"><tbody>
        {lista.map((o) => <tr key={o.valor} className="click" onMouseDown={(e) => { e.preventDefault(); escolher(o) }}><td>{o.rotulo}</td><td className="muted">{extra ? extra(o) : o.grupo}</td></tr>)}
        {lista.length === 0 && <tr><td className="muted">Nada encontrado.</td></tr>}
      </tbody></table></div>}
  </div>
}

// conta do produto na entrada (4/12/2026): estoque de obra, uso interno ou patrimônio
export const TIPOS_CONTA = [['MATERIAL', 'Estoque de obra'], ['USO_INTERNO', 'Uso interno'], ['PATRIMONIO', 'Patrimônio']]

// busca de item + lista (carrinho); `preco` liga a coluna de preço unitário (compra); `comTipo` mostra a conta de cada item
export function Carrinho({ itens, cart, setCart, preco, precoPadrao, comTipo }) {
  const [q, setQ] = useState('')
  const res = q.trim() ? itens.filter((i) => i.ativo !== 0 && casa(`${i.nome} ${i.codigo || ''} ${i.categoria || ''}`, q) && !cart.some((c) => c.item_id === i.id)).slice(0, 10) : []
  const add = (i) => { setCart([...cart, { item_id: i.id, qtd: 1, preco_unit: preco ? (precoPadrao ? precoPadrao(i) : '') : undefined, ...(comTipo ? { tipo: i.tipo } : {}) }]); setQ('') }
  const upd = (k, campo, v) => setCart(cart.map((c, j) => (j === k ? { ...c, [campo]: v } : c)))
  const it = (id) => itens.find((i) => i.id === id) || {}
  return <>
    <input type="search" placeholder="Buscar item: parte do nome ou do código (ex.: cabo 6mm, mc4, disjuntor)…" value={q} onChange={(e) => setQ(e.target.value)}
      onKeyDown={(e) => { if (e.key === 'Enter' && res.length) { e.preventDefault(); add(res[0]) } }} style={{ width: '100%' }} autoComplete="off" />
    {res.length > 0 && <div className="tablewrap" style={{ maxHeight: 240, marginTop: 6 }}><table className="t"><tbody>
      {res.map((i) => <tr key={i.id} className="click" onClick={() => add(i)}><td>{i.nome}<div className="muted" style={{ fontSize: 11.5 }}>{i.codigo} · {i.categoria}</div></td>
        <td className="num">saldo {q3(i.saldo)}</td><td className="num">{brl(i.custo_medio)}</td></tr>)}
    </tbody></table></div>}
    {q.trim() && res.length === 0 && <div className="muted" style={{ marginTop: 6 }}>Nenhum item encontrado (ou já está na lista).</div>}
    <div className="tablewrap" style={{ marginTop: 10 }}><table className="t"><thead><tr><th>Item</th>{comTipo && <th>Conta</th>}<th className="num">Saldo</th><th className="num">Qtd</th>
      {preco ? <><th className="num">Preço un. (R$)</th><th className="num">Total</th></> : <><th className="num">Fica</th><th className="num">Valor</th></>}<th /></tr></thead><tbody>
      {cart.map((c, k) => { const i = it(c.item_id), qtd = Number(c.qtd) || 0, fica = (i.saldo || 0) - qtd
        return <tr key={c.item_id}><td>{i.nome}</td>
          {comTipo && <td><select value={c.tipo || i.tipo || 'MATERIAL'} onChange={(e) => upd(k, 'tipo', e.target.value)} aria-label={`Conta de ${i.nome}`} style={{ minWidth: 0 }}>{TIPOS_CONTA.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></td>}
          <td className="num">{q3(i.saldo)}</td>
          <td className="num"><input type="number" min="0" step="any" value={c.qtd} onChange={(e) => upd(k, 'qtd', e.target.value)} style={{ width: 84, textAlign: 'right' }} aria-label={`Quantidade de ${i.nome}`} /></td>
          {preco ? <><td className="num"><input type="number" min="0" step="0.01" value={c.preco_unit ?? ''} onChange={(e) => upd(k, 'preco_unit', e.target.value)} style={{ width: 100, textAlign: 'right' }} aria-label={`Preço de ${i.nome}`} /></td>
            <td className="num">{money(qtd * (Number(c.preco_unit) || 0))}</td></>
            : <><td className={'num' + (fica < 0 ? ' neg' : '')}>{q3(Math.round(fica * 1000) / 1000)}</td><td className="num">{money(qtd * (i.custo_medio || 0))}</td></>}
          <td><button className="btn sm" onClick={() => setCart(cart.filter((_, j) => j !== k))} aria-label="Tirar da lista">×</button></td></tr> })}
      {cart.length === 0 && <tr><td colSpan={7} className="muted" style={{ padding: 12 }}>Nenhum item ainda: use a busca acima.</td></tr>}
    </tbody></table></div>
  </>
}

// ------------------------------------------------------------------ requisição rápida
// 4/12/2026: projeto num campo só, o que já saiu para o projeto logo abaixo, nomes só de quem está ativo (funcionários,
// terceiros) e o PDF da requisição para imprimir e assinar.
const baixarPdfRetirada = (ids) => download(`estoque/retirada-pdf?ids=${ids.join(',')}`)

function HistoricoProjeto({ saidas }) {
  const [ver, setVer] = useState('itens')
  const porItem = Object.values(saidas.reduce((a, s) => {
    const x = a[s.item_id] = a[s.item_id] || { nome: s.item, codigo: s.item_codigo, qtd: 0, dev: 0, valor: 0, ultima: '' }
    x.qtd += s.qtd; x.dev += s.devolvido || 0; x.valor += s.valor_liquido ?? s.valor ?? 0; x.ultima = s.data > x.ultima ? s.data : x.ultima; return a
  }, {})).sort((a, b) => b.valor - a.valor)
  const grupos = Object.values(saidas.reduce((a, s) => {
    const k = `${s.data}|${s.quem || ''}`
    const g = a[k] = a[k] || { k, data: s.data, quem: s.quem, ids: [], itens: 0, valor: 0 }
    g.ids.push(s.id); g.itens += 1; g.valor += s.valor || 0; return a
  }, {})).sort((a, b) => (a.data < b.data ? 1 : -1))
  const total = porItem.reduce((a, x) => a + x.valor, 0)
  return <div className="fgrp" style={{ marginTop: 12 }}>
    <div className="row"><h4 style={{ margin: 0 }}>Já retirado para este projeto · {brl(total)}</h4><span className="spacer" />
      <div className="seg" role="tablist"><button className={ver === 'itens' ? 'on' : ''} onClick={() => setVer('itens')}>Por produto</button><button className={ver === 'ret' ? 'on' : ''} onClick={() => setVer('ret')}>Por retirada</button></div></div>
    {saidas.length === 0 ? <div className="muted" style={{ marginTop: 6 }}>Nenhuma retirada para este projeto ainda.</div> : ver === 'itens'
      ? <div className="tablewrap" style={{ maxHeight: 260, marginTop: 6 }}><table className="t"><thead><tr><th>Produto</th><th className="num">Retirado</th><th className="num">Devolvido</th><th className="num">Ficou na obra</th><th className="num">Valor</th><th>Última</th></tr></thead><tbody>
        {porItem.map((x) => <tr key={x.nome}><td>{x.nome}<div className="muted" style={{ fontSize: 11.5 }}>{x.codigo}</div></td><td className="num">{q3(x.qtd)}</td><td className="num">{x.dev ? q3(x.dev) : ''}</td><td className="num"><b>{q3(Math.round((x.qtd - x.dev) * 1000) / 1000)}</b></td><td className="num">{money(x.valor)}</td><td>{dateBR(x.ultima)}</td></tr>)}
      </tbody></table></div>
      : <div className="tablewrap" style={{ maxHeight: 260, marginTop: 6 }}><table className="t"><thead><tr><th>Data</th><th>Quem retirou</th><th className="num">Produtos</th><th className="num">Valor</th><th /></tr></thead><tbody>
        {grupos.map((g) => <tr key={g.k}><td>{dateBR(g.data)}</td><td>{g.quem || '—'}</td><td className="num">{g.itens}</td><td className="num">{money(g.valor)}</td><td><button className="btn sm" onClick={() => baixarPdfRetirada(g.ids)}>PDF para assinatura</button></td></tr>)}
      </tbody></table></div>}
  </div>
}

export function RequisicaoRapida({ itens, opc, saidas, pessoas = [], salvo }) {
  const [aberto, setAberto] = useState(() => { try { return localStorage.getItem('req_rapida') !== '0' } catch { return true } })
  const [f, setF] = useState({ data: hoje(), quem: '', destino: '', obs: '' }), [cart, setCart] = useState([]), [erro, setErro] = useState(''), [busy, setBusy] = useState(false)
  const [feita, setFeita] = useState(null)          // última retirada lançada: { ids, texto } para o PDF
  const falta = [!f.destino && 'o projeto', !f.quem.trim() && 'quem retirou', !cart.length && 'os itens'].filter(Boolean)
  const abrir = (v) => { setAberto(v); try { localStorage.setItem('req_rapida', v ? '1' : '0') } catch { /* ok */ } }
  const opcoes = useMemo(() => opcoesDestino(opc, { soAbertos: true, semAntigos: true }), [opc])
  const doProjeto = useMemo(() => (f.destino ? saidas.filter((s) => s.destino === f.destino) : []), [saidas, f.destino])
  const ultima = useMemo(() => { if (!doProjeto.length) return null; const d = doProjeto.reduce((m, s) => (s.data > m ? s.data : m), ''); return doProjeto.filter((s) => s.data === d) }, [doProjeto])
  const it = (id) => itens.find((i) => i.id === id) || {}
  const total = cart.reduce((a, c) => a + (Number(c.qtd) || 0) * (it(c.item_id).custo_medio || 0), 0)
  const negativos = cart.filter((c) => (Number(c.qtd) || 0) > (it(c.item_id).saldo || 0))
  function repetir() { setCart((c) => [...c, ...ultima.filter((s) => !c.some((x) => x.item_id === s.item_id)).map((s) => ({ item_id: s.item_id, qtd: Math.round((s.qtd - (s.devolvido || 0)) * 1000) / 1000 || 1 }))]) }
  async function lancar() {
    if (falta.length) return setErro(`Falta preencher: ${falta.join(', ')}.`)   // projeto é obrigatório: toda retirada entra no custo de algo
    if (negativos.length && !window.confirm(`${negativos.length} item(ns) vão ficar com saldo negativo:\n${negativos.map((c) => '• ' + it(c.item_id).nome).join('\n')}\n\nLançar assim mesmo?`)) return
    setBusy(true)
    try {
      const r = await api('estoque/lote-saidas', { method: 'POST', body: { ...f, itens: cart, confirmar_negativo: negativos.length > 0 } })
      const rot = opcoes.find((o) => o.valor === f.destino)?.rotulo || ''
      setFeita({ ids: r.ids || [], texto: `${r.lancadas} itens para ${rot}, retirados por ${f.quem} (${brl(r.total)})` })
      setCart([]); setErro(''); salvo(`${r.lancadas} itens lançados de uma vez (${brl(r.total)}).`)
    } catch (e) { setErro(e.message) }
    setBusy(false)
  }
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <div className="row"><div><h2 style={{ margin: 0 }}>Nova retirada</h2><div className="sub" style={{ margin: 0 }}>Escolha o projeto e quem retirou, adicione os itens e lance tudo junto. O custo entra direto no projeto.</div></div>
        <span className="spacer" /><button className="btn sm" onClick={() => abrir(!aberto)}>{aberto ? 'Recolher' : 'Abrir'}</button></div>
      {feita && <div className="note info row" style={{ marginTop: 10 }}><span>Retirada lançada: {feita.texto}.</span><span className="spacer" />
        {feita.ids.length > 0 && <button className="btn sm gold" onClick={() => baixarPdfRetirada(feita.ids)}>PDF para impressão e assinatura</button>}
        <button className="btn sm" onClick={() => setFeita(null)} aria-label="Fechar aviso">×</button></div>}
      {aberto && <>
        {erro && <div className="err" style={{ margin: '8px 0' }}>{erro}</div>}
        <div className="fields" style={{ marginTop: 10 }}>
          <Field label="Projeto ou centro de custo *"><BuscaDestino opcoes={opcoes} value={f.destino} onChange={(v) => { setF({ ...f, destino: v }); setErro('') }} /></Field>
          <Field label="Data"><input type="date" value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} /></Field>
          <Field label="Quem retirou *"><input value={f.quem} onChange={(e) => setF({ ...f, quem: e.target.value })} placeholder="Nome" list="dl-quem-req" /><datalist id="dl-quem-req">{pessoas.map((n) => <option key={n}>{n}</option>)}</datalist></Field>
          <Field label="Observação"><input value={f.obs} onChange={(e) => setF({ ...f, obs: e.target.value })} /></Field>
        </div>
        {pessoas.length > 0 && <div className="row" style={{ gap: 4, marginTop: 6, flexWrap: 'wrap' }}><span className="muted">Quem:</span>{pessoas.map((n) => <button key={n} className={'btn sm' + (f.quem === n ? ' on' : '')} onClick={() => setF({ ...f, quem: n })}>{n}</button>)}</div>}
        {f.destino && <HistoricoProjeto saidas={doProjeto} />}
        {ultima && <div className="note info row" style={{ marginTop: 10 }}><span>Última retirada deste destino: {dateBR(ultima[0].data)}, {ultima.length} itens.</span><span className="spacer" /><button className="btn sm" onClick={repetir}>Usar como base</button></div>}
        <div style={{ marginTop: 12 }}><Carrinho itens={itens} cart={cart} setCart={setCart} /></div>
        {negativos.length > 0 && <div className="note" style={{ marginTop: 8 }}>{negativos.length} item(ns) ficam com saldo negativo: confira a quantidade ou faça a contagem em Saúde do estoque.</div>}
        <div className="row" style={{ marginTop: 10 }}><b>{cart.length} itens · {brl(total)}</b><span className="spacer" />
          {cart.length > 0 && <button className="btn" onClick={() => setCart([])}>Limpar</button>}
          {falta.length > 0 && <span className="muted">Falta: {falta.join(', ')}</span>}
          <button className="btn gold" disabled={busy || falta.length > 0} onClick={lancar}>Lançar retirada</button></div>
      </>}
    </div>
  )
}

// ------------------------------------------------------------------ compra por nota
export function CompraNota({ itens, entradas, salvo, inicial, limparInicial }) {
  const vazio = () => ({ data: hoje(), fornecedor: '', nf: '', conta_pagar: false, vencimento: '', empresa: 'ILUMINAR', motivo: '' })
  const [f, setF] = useState(() => ({ ...vazio(), fornecedor: inicial?.fornecedor || '' })), [cart, setCart] = useState(inicial?.itens || []), [erro, setErro] = useState(''), [busy, setBusy] = useState(false)
  const forns = useMemo(() => [...new Set(entradas.map((e) => e.fornecedor).filter(Boolean))].sort(), [entradas])
  const ultPreco = useMemo(() => { const m = {}; [...entradas].sort((a, b) => (a.data < b.data ? -1 : 1)).forEach((e) => { m[e.item_id] = e.preco_unit }); return m }, [entradas])
  const total = cart.reduce((a, c) => a + (Number(c.qtd) || 0) * (Number(c.preco_unit) || 0), 0)
  async function lancar() {
    setBusy(true)
    try {
      const r = await api('estoque/lote-entradas', { method: 'POST', body: { ...f, itens: cart, pedido_id: inicial?.pedido_id || undefined, liberacao: f.motivo.trim() ? { motivo: f.motivo } : null } })
      setCart([]); setF(vazio()); setErro(''); limparInicial && limparInicial()
      salvo(`Nota lançada: ${r.lancadas} itens, ${brl(r.total)}.${r.conta_id ? ' Conta a pagar criada em Custos.' : ''}${r.liberacao_id ? ' Pedido de liberação aberto (acima do teto).' : ''}`)
    } catch (e) { setErro(e.message) }
    setBusy(false)
  }
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <h2>Compra digitada (sem o arquivo da nota)</h2><div className="sub">Fornecedor e NF uma vez, vários itens. Use quando não tiver o PDF nem o XML.</div>
      {erro && <div className="err" style={{ marginBottom: 8 }}>{erro}</div>}
      {(/teto/i.test(erro) || f.motivo) && <Field label="Motivo da compra acima do teto *"><input value={f.motivo} onChange={(e) => setF({ ...f, motivo: e.target.value })} style={{ width: '100%' }} placeholder="Ex.: obra antecipada, preço promocional…" /></Field>}
      {inicial && <div className="note info" style={{ marginBottom: 8 }}>{inicial.pedido_id ? `Pedido de compra nº ${String(inicial.pedido_id).padStart(4, '0')}: confira as quantidades e os preços com a nota. Ao lançar, o pedido fica recebido.` : 'Lista vinda da lista de compras: confira as quantidades e os preços com a nota antes de lançar.'}</div>}
      <div className="fields">
        <Field label="Fornecedor"><input value={f.fornecedor} onChange={(e) => setF({ ...f, fornecedor: e.target.value })} list="dl-forn-est" /><datalist id="dl-forn-est">{forns.map((x) => <option key={x}>{x}</option>)}</datalist></Field>
        <Field label="NF"><input value={f.nf} onChange={(e) => setF({ ...f, nf: e.target.value })} /></Field>
        <Field label="Data da entrada"><input type="date" value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} /></Field>
      </div>
      <div style={{ marginTop: 12 }}><Carrinho itens={itens} cart={cart} setCart={setCart} preco comTipo precoPadrao={(i) => ultPreco[i.id] ?? i.custo_medio ?? ''} /></div>
      <div className="note info" style={{ marginTop: 10 }}>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={f.conta_pagar} onChange={(e) => setF({ ...f, conta_pagar: e.target.checked })} /> <b>Criar também a conta a pagar em Custos</b></label>
        <div className="muted" style={{ marginTop: 4 }}>Evita digitar a mesma nota duas vezes. A conta entra como “só pagamento”: aparece em Contas a pagar e no fluxo de caixa, mas não na DRE, porque o material já entra no resultado quando é requisitado para o projeto. Deixe desmarcado se a nota já foi lançada em Custos.</div>
        {f.conta_pagar && <div className="fields" style={{ marginTop: 8 }}>
          <Field label="Vencimento"><input type="date" value={f.vencimento} onChange={(e) => setF({ ...f, vencimento: e.target.value })} /></Field>
          <Field label="Empresa"><select value={f.empresa} onChange={(e) => setF({ ...f, empresa: e.target.value })}><option>ILUMINAR</option><option>LUMERIS</option></select></Field>
        </div>}
      </div>
      <div className="row" style={{ marginTop: 10 }}><b>{cart.length} itens · {brl(total)}</b><span className="spacer" />
        {cart.length > 0 && <button className="btn" onClick={() => { setCart([]); limparInicial && limparInicial() }}>Limpar</button>}
        <button className="btn gold" disabled={busy || !cart.length || (f.conta_pagar && !f.vencimento)} onClick={lancar}>Lançar nota</button></div>
    </div>
  )
}

// ------------------------------------------------------------------ reposição automática
export function Reposicao({ rep, salvo, realizarPedido }) {
  const [forn, setForn] = useState(''), [sel, setSel] = useState(null), [qtd, setQtd] = useState({}), [fora, setFora] = useState(() => new Set())
  const SEM = 'Sem fornecedor anterior', nomeF = (i) => i.fornecedor || SEM
  const forns = useMemo(() => [...new Set(rep.comprar.map(nomeF))].sort(), [rep])
  const lista = rep.comprar.filter((i) => !forn || nomeF(i) === forn)
  const q = (i) => (qtd[i.id] !== undefined ? Number(qtd[i.id]) || 0 : i.comprar), tot = (a) => a.reduce((s, i) => s + q(i) * i.preco, 0)
  const grupos = {}; lista.forEach((i) => (grupos[nomeF(i)] = grupos[nomeF(i)] || []).push(i))
  const rg = rep.regras
  // 4/12/2026: os marcados viram um pedido de compra (preço = custo médio do estoque); sem marcados, o pedido abre vazio
  const marcados = lista.filter((i) => !fora.has(i.id) && q(i) > 0)
  const marcar = (id) => { const n = new Set(fora); n.has(id) ? n.delete(id) : n.add(id); setFora(n) }
  async function aplicar() {
    const l = rep.sugestoes.filter((i) => sel.has(i.id)).map((i) => ({ id: i.id, minimo: i.min_sugerido, maximo: i.max_sugerido }))
    try { const r = await api('estoque/minmax', { method: 'PUT', body: { lista: l } }); setSel(null); salvo(`Mínimo e máximo gravados em ${r.alterados} itens.`) } catch (e) { window.alert(e.message) }
  }
  return <>
    <div className="grid g4" style={{ marginBottom: 12 }}>
      <Kpi label="Itens a comprar" value={rep.comprar.length} hint={`abaixo do mínimo ou com menos de ${rg.alerta_dias} dias de saldo`} neg={false} />
      <Kpi label="Valor estimado" value={brl(rep.total)} hint="pelo último preço pago" neg={false} />
      <Kpi label="Fornecedores" value={forns.length} hint="pela última compra de cada item" neg={false} />
      <Kpi label="Itens sem mínimo ou máximo" value={rep.sugestoes.length} hint="com consumo: sugestão abaixo" neg={false} />
    </div>
    <div className="card" style={{ marginBottom: 12 }}>
      <div className="row"><div><h2 style={{ margin: 0 }}>Lista de compras</h2><div className="sub" style={{ margin: 0 }}>Consumo médio dos últimos {rg.consumo_dias} dias. Sugestão: repor até o máximo; sem máximo cadastrado, {rg.max_dias} dias de consumo. Você pode mudar a quantidade.</div></div><span className="spacer" />
        <select value={forn} onChange={(e) => setForn(e.target.value)} aria-label="Fornecedor"><option value="">Todos os fornecedores</option>{forns.map((x) => <option key={x}>{x}</option>)}</select>
        <button className="btn gold" onClick={() => realizarPedido(marcados.map((i) => ({ item_id: i.id, qtd: q(i) })), forn && forn !== SEM ? forn : '')}>Realizar pedido{marcados.length ? ` (${marcados.length})` : ''}</button></div>
      <div className="tablewrap big" style={{ marginTop: 10 }}><table className="t"><thead><tr><th><input type="checkbox" checked={lista.length > 0 && lista.every((i) => !fora.has(i.id))} onChange={(e) => setFora(e.target.checked ? new Set() : new Set(lista.map((i) => i.id)))} aria-label="Marcar todos" /></th><th>Item</th><th className="num">Saldo</th><th className="num">Mín.</th><th className="num">Consumo/mês</th><th>Saldo dura</th><th className="num">Comprar</th><th className="num">Últ. preço</th><th className="num">Total</th></tr></thead><tbody>
        {Object.keys(grupos).sort((a, b) => tot(grupos[b]) - tot(grupos[a])).map((g) => [
          <tr key={'g' + g} className="strong"><td colSpan={8}>{g} · {grupos[g].length} itens</td><td className="num">{money(tot(grupos[g]))}</td></tr>,
          ...grupos[g].map((i) => <tr key={i.id} className={fora.has(i.id) ? 'vazio' : ''}><td><input type="checkbox" checked={!fora.has(i.id)} onChange={() => marcar(i.id)} aria-label={`Incluir ${i.nome} no pedido`} /></td><td style={{ maxWidth: 360 }}>{i.nome}<div className="muted" style={{ fontSize: 11.5 }}>{i.codigo} · {i.categoria} · {i.motivo}</div></td>
            <td className={'num' + (i.saldo <= 0 ? ' neg' : '')}>{q3(i.saldo)}</td><td className="num">{i.minimo ? q3(i.minimo) : '–'}</td><td className="num">{i.consumo_mes ? q3(i.consumo_mes) : '–'}</td>
            <td>{i.cobertura_dias === null ? '–' : i.cobertura_dias <= 0 ? <Badge tone="bad">zerado</Badge> : <Badge tone={i.cobertura_dias < 15 ? 'bad' : 'warn'}>{i.cobertura_dias} dias</Badge>}</td>
            <td className="num"><input type="number" min="0" step="any" value={qtd[i.id] ?? i.comprar} onChange={(e) => setQtd({ ...qtd, [i.id]: e.target.value })} style={{ width: 84, textAlign: 'right' }} aria-label={`Comprar ${i.nome}`} /></td>
            <td className="num">{money(i.preco)}</td><td className="num">{money(q(i) * i.preco)}</td></tr>)])}
        {lista.length === 0 && <tr><td colSpan={9} className="muted" style={{ padding: 14 }}>Nada a comprar agora.</td></tr>}
      </tbody></table></div>
    </div>
    <div className="card">
      <div className="row"><div><h2 style={{ margin: 0 }}>Mínimo e máximo sugeridos</h2><div className="sub" style={{ margin: 0 }}>Itens com consumo e sem mínimo ou máximo. Sugestão: mínimo = {rg.min_dias} dias de consumo, máximo = {rg.max_dias} dias.</div></div><span className="spacer" />
        {rep.sugestoes.length > 0 && <button className="btn" onClick={() => setSel(new Set(rep.sugestoes.map((i) => i.id)))}>Revisar e aplicar…</button>}</div>
      <div className="tablewrap" style={{ marginTop: 10, maxHeight: 320 }}><table className="t"><thead><tr><th>Item</th><th className="num">Saldo</th><th className="num">Consumo/mês</th><th className="num">Mín. hoje</th><th className="num">Mín. sugerido</th><th className="num">Máx. hoje</th><th className="num">Máx. sugerido</th></tr></thead><tbody>
        {rep.sugestoes.map((i) => <tr key={i.id}><td>{i.nome}</td><td className="num">{q3(i.saldo)}</td><td className="num">{q3(i.consumo_mes)}</td><td className="num">{i.minimo ? q3(i.minimo) : '–'}</td><td className="num"><b>{q3(i.min_sugerido)}</b></td><td className="num">{i.maximo ? q3(i.maximo) : '–'}</td><td className="num"><b>{q3(i.max_sugerido)}</b></td></tr>)}
        {rep.sugestoes.length === 0 && <tr><td colSpan={7} className="muted" style={{ padding: 14 }}>Todos os itens com consumo já têm mínimo e máximo.</td></tr>}
      </tbody></table></div>
    </div>
    {sel && <Modal wide title="Aplicar mínimo e máximo sugeridos" onClose={() => setSel(null)}
      footer={<><span className="muted" style={{ marginRight: 'auto' }}>{sel.size} de {rep.sugestoes.length} marcados</span><button className="btn" onClick={() => setSel(null)}>Cancelar</button><button className="btn pri" disabled={!sel.size} onClick={aplicar}>Gravar nos marcados</button></>}>
      <div className="note info">Desmarque o que não quiser alterar. Quem já tinha mínimo ou máximo mantém o valor atual naquele campo.</div>
      <div className="tablewrap" style={{ maxHeight: 420 }}><table className="t"><thead><tr><th><input type="checkbox" checked={sel.size === rep.sugestoes.length} onChange={(e) => setSel(new Set(e.target.checked ? rep.sugestoes.map((i) => i.id) : []))} aria-label="Marcar todos" /></th><th>Item</th><th className="num">Mínimo</th><th className="num">Máximo</th></tr></thead><tbody>
        {rep.sugestoes.map((i) => <tr key={i.id}><td><input type="checkbox" checked={sel.has(i.id)} onChange={() => { const n = new Set(sel); n.has(i.id) ? n.delete(i.id) : n.add(i.id); setSel(n) }} aria-label={i.nome} /></td><td>{i.nome}</td><td className="num">{q3(i.min_sugerido)}</td><td className="num">{q3(i.max_sugerido)}</td></tr>)}
      </tbody></table></div>
    </Modal>}
  </>
}

// ------------------------------------------------------------------ saúde do estoque: parados, contagem, sem vínculo
export function Saude({ itens, rep, destinos, salvo, irPara }) {
  const neg = useMemo(() => itens.filter((i) => i.ativo !== 0 && i.saldo < 0).sort((a, b) => a.saldo - b.saldo), [itens])
  const [cont, setCont] = useState(null)          // { q, quem, valores: {id: contado} }
  const semV = destinos.filter((d) => !d.vinculado), fortes = semV.filter((d) => d.sugestao?.forte)
  const maior = Math.max(...rep.parados.map((i) => i.valor), 1)
  async function aplicarFortes() {
    if (!window.confirm(`Aplicar ${fortes.length} sugestões fortes?\n\n` + fortes.map((d) => `${d.texto} → ${d.sugestao.candidatos[0].rotulo}`).join('\n'))) return
    try { await api('estoque/destinos', { method: 'PUT', body: { lista: fortes.map((d) => ({ chave: d.chave, destino: d.sugestao.candidatos[0].destino })) } }); salvo(`${fortes.length} destinos vinculados pelas sugestões.`) } catch (e) { window.alert(e.message) }
  }
  async function gravarContagem() {
    const l = Object.entries(cont.valores).filter(([, v]) => v !== '').map(([id, v]) => ({ item_id: Number(id), contado: v }))
    try {
      const r = await api('estoque/contagem', { method: 'POST', body: { data: hoje(), quem: cont.quem, itens: l } })
      setCont(null); salvo(r.ajustados ? `Contagem gravada: ${r.ajustados} ajustes (${r.sobras} sobra(s), ${r.faltas} falta(s)), ${brl(r.valor)} no valor do estoque.` : 'Contagem conferida: nenhum ajuste necessário.')
    } catch (e) { window.alert(e.message) }
  }
  const listaCont = cont ? itens.filter((i) => i.ativo !== 0 && (cont.so === 'neg' ? i.saldo < 0 : cont.so === 'mov' ? (i.entradas || i.saidas) : true) && casa(`${i.nome} ${i.codigo || ''} ${i.categoria || ''}`, cont.q)).slice(0, 400) : []
  const preenchidos = cont ? Object.values(cont.valores).filter((v) => v !== '').length : 0
  return <>
    <div className="grid g3" style={{ marginBottom: 12 }}>
      <Kpi label="Capital parado" value={brl(rep.parados_valor)} hint={`${rep.parados.length} itens com saldo e sem saída há ${rep.regras.consumo_dias} dias`} neg={false} />
      <Kpi label="Saldos negativos" value={neg.length} hint="saiu mais do que entrou: precisa de contagem" neg={neg.length > 0} />
      <Kpi label="Requisições sem destino" value={brl(semV.reduce((a, d) => a + d.valor, 0))} hint={`${semV.length} destinos · ${fortes.length} com sugestão forte`} neg={semV.length > 0} />
    </div>
    <div className="grid g3">
      <div className="card"><h2>Itens parados</h2><div className="sub">Maiores valores sem movimento: use em obra antes de comprar ou negocie devolução.</div>
        <div className="tablewrap" style={{ maxHeight: 420 }}><table className="t"><tbody>
          {rep.parados.slice(0, 60).map((i) => <tr key={i.id}><td>{i.nome}<div className="muted" style={{ fontSize: 11.5 }}>saldo {q3(i.saldo)} · última saída {i.ultima_saida ? dateBR(i.ultima_saida) : 'nunca'}</div>
            <div style={{ height: 5, marginTop: 3, borderRadius: 3, background: 'var(--slate)', width: `${Math.max(2, (i.valor / maior) * 100)}%` }} /></td><td className="num">{brl(i.valor)}</td></tr>)}
          {rep.parados.length === 0 && <tr><td className="muted" style={{ padding: 14 }}>Nenhum item parado.</td></tr>}
        </tbody></table></div></div>
      <div className="card"><div className="row"><h2 style={{ margin: 0 }}>Contagem de estoque</h2><span className="spacer" /><button className="btn sm gold" onClick={() => setCont({ q: '', quem: '', so: neg.length ? 'neg' : 'mov', valores: {} })}>Iniciar contagem</button></div>
        <div className="sub">Digite o que há na prateleira: o sistema grava o ajuste com data e responsável, sem apagar o histórico.</div>
        <div className="tablewrap" style={{ maxHeight: 420 }}><table className="t"><thead><tr><th>Item com saldo negativo</th><th className="num">Saldo</th></tr></thead><tbody>
          {neg.map((i) => <tr key={i.id}><td>{i.nome}</td><td className="num neg">{q3(i.saldo)}</td></tr>)}
          {neg.length === 0 && <tr><td colSpan={2} className="muted" style={{ padding: 14 }}>Nenhum saldo negativo.</td></tr>}
        </tbody></table></div></div>
      <div className="card"><div className="row"><h2 style={{ margin: 0 }}>Destinos sem vínculo</h2><span className="spacer" />{fortes.length > 0 && <button className="btn sm gold" onClick={aplicarFortes}>Aplicar {fortes.length} fortes</button>}</div>
        <div className="sub">Textos da planilha sem projeto: esse custo não entra em lugar nenhum. <button className="link" onClick={() => irPara('destinos')}>Abrir a aba Destinos</button></div>
        <div className="tablewrap" style={{ maxHeight: 420 }}><table className="t"><tbody>
          {semV.sort((a, b) => b.valor - a.valor).map((d) => <tr key={d.chave}><td>{d.texto}<div className="muted" style={{ fontSize: 11.5 }}>{d.sugestao?.candidatos?.length ? <><Badge tone={d.sugestao.forte ? 'ok' : ''}>{d.sugestao.forte ? 'forte' : 'possível'}</Badge> {d.sugestao.candidatos[0].rotulo}</> : 'sem projeto parecido'}</div></td>
            <td className="num">{brl(d.valor)}<div className="muted" style={{ fontSize: 11.5 }}>{d.qtd} req.</div></td></tr>)}
          {semV.length === 0 && <tr><td className="muted" style={{ padding: 14 }}>Tudo vinculado.</td></tr>}
        </tbody></table></div></div>
    </div>
    {cont && <Modal wide title="Contagem de estoque" onClose={() => setCont(null)}
      footer={<><span className="muted" style={{ marginRight: 'auto' }}>{preenchidos} item(ns) contado(s)</span><button className="btn" onClick={() => setCont(null)}>Cancelar</button><button className="btn pri" disabled={!preenchidos} onClick={gravarContagem}>Gravar contagem</button></>}>
      <div className="note info">Preencha só os itens que você contou; os demais ficam como estão. A diferença vira um ajuste de hoje: sobra entra pelo custo médio, falta sai para o centro “Ajuste de inventário”, que fica fora da DRE e não mexe em nenhum projeto.</div>
      <div className="row" style={{ margin: '10px 0' }}>
        <input type="search" placeholder="Buscar item…" value={cont.q} onChange={(e) => setCont({ ...cont, q: e.target.value })} style={{ flex: '1 1 240px' }} />
        <select value={cont.so} onChange={(e) => setCont({ ...cont, so: e.target.value })} aria-label="Quais itens"><option value="neg">Só saldos negativos</option><option value="mov">Itens com movimento</option><option value="todos">Todos os itens</option></select>
        <input placeholder="Quem contou" value={cont.quem} onChange={(e) => setCont({ ...cont, quem: e.target.value })} style={{ width: 160 }} />
      </div>
      <div className="tablewrap" style={{ maxHeight: 420 }}><table className="t"><thead><tr><th>Item</th><th className="num">Saldo no sistema</th><th className="num">Contado</th><th className="num">Diferença</th></tr></thead><tbody>
        {listaCont.map((i) => { const v = cont.valores[i.id] ?? '', dif = v === '' ? null : Math.round((Number(v) - i.saldo) * 1000) / 1000
          return <tr key={i.id}><td>{i.nome}<div className="muted" style={{ fontSize: 11.5 }}>{i.codigo} · {i.categoria}</div></td><td className={'num' + (i.saldo < 0 ? ' neg' : '')}>{q3(i.saldo)}</td>
            <td className="num"><input type="number" min="0" step="any" value={v} onChange={(e) => setCont({ ...cont, valores: { ...cont.valores, [i.id]: e.target.value } })} style={{ width: 90, textAlign: 'right' }} aria-label={`Contado de ${i.nome}`} /></td>
            <td className={'num' + (dif < 0 ? ' neg' : '')}>{dif === null ? '' : dif === 0 ? 'confere' : (dif > 0 ? '+' : '') + q3(dif)}</td></tr> })}
        {listaCont.length === 0 && <tr><td colSpan={4} className="muted" style={{ padding: 14 }}>Nenhum item neste filtro.</td></tr>}
      </tbody></table></div>
    </Modal>}
  </>
}
