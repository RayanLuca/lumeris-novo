// Produtos (4/12/2026, bloco Estoque): cadastro e ficha de cada produto, compras com pedido de compra (PDF para
// aprovação e para o fornecedor) e curva ABC das saídas para obras. Tipo do produto: material de obra entra no giro e na
// curva ABC; uso interno e patrimônio ficam em contas à parte.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, brl, dateBR, download, isNum, money, preencherCnpj, useApp } from '../lib'
import { Badge, Field, Kpi, Modal, useToast } from '../components/ui'
import { filtraBusca } from '../lib/busca'
import { Carrinho } from './EstoqueNovo'

// 4/12/2026: estoque de obra, uso interno e patrimônio são contas separadas (cada uma com sua aba em Estoque e Requisições)
export const TIPOS = [['MATERIAL', 'Estoque de obra'], ['USO_INTERNO', 'Uso interno'], ['PATRIMONIO', 'Patrimônio']]
export const rotuloTipo = (t) => (TIPOS.find((x) => x[0] === t) || [, 'Estoque de obra'])[1]
const q3 = (v) => (isNum(v) ? (Number.isInteger(v) ? String(v) : v.toLocaleString('pt-BR', { maximumFractionDigits: 3 })) : '')
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const nPed = (id) => String(id).padStart(4, '0')

// leva uma lista para a Entrada de mercadoria (Estoque e Requisições › Requisições Obras)
export function abrirEntrada(go, nota) {
  try {
    sessionStorage.setItem('estoque_nota_inicial', JSON.stringify(nota))
    localStorage.setItem('aba_estoque', 'entradas'); localStorage.setItem('aba_estoque_req', 'entradas')
  } catch { /* ok */ }
  go('estoque')
}

// ------------------------------------------------------------------ cadastro
function Ficha({ id }) {
  const [f, setF] = useState(null)
  useEffect(() => { api(`estoque/produtos/${id}`).then(setF).catch(() => setF(false)) }, [id])
  if (f === null) return <div className="muted">Carregando a ficha…</div>
  if (!f) return null
  return <div className="fgrp" style={{ marginTop: 10 }}>
    <h4>Ficha do produto</h4>
    <div className="muted" style={{ marginBottom: 6 }}>
      Saldo {q3(f.saldo)} {f.unidade || ''} · custo médio {brl(f.custo_medio)} · valor {brl(f.valor)}
      {f.ultimo_preco != null && <> · último preço {brl(f.ultimo_preco)} ({f.ultimo_fornecedor}, {dateBR(f.ultima_compra)})</>}
      {' · '}NCM {f.ncm || <i>sem cadastro fiscal</i>} · {f.retiradas} retiradas{f.ultima_saida ? `, a última em ${dateBR(f.ultima_saida)}` : ''}
    </div>
    {f.por_fornecedor.length > 0 ? <div className="tablewrap" style={{ maxHeight: 200 }}><table className="t"><thead><tr><th>Fornecedor</th><th className="num">Compras</th><th className="num">Qtd</th><th className="num">Total</th><th className="num">Menor preço</th><th className="num">Último preço</th><th>Última</th></tr></thead><tbody>
      {f.por_fornecedor.map((x) => <tr key={x.fornecedor}><td>{x.fornecedor}</td><td className="num">{x.compras}</td><td className="num">{q3(x.qtd)}</td><td className="num">{money(x.valor)}</td>
        <td className="num">{money(x.menor_preco)}</td><td className="num">{money(x.ultimo_preco)}</td><td>{dateBR(x.ultima)}</td></tr>)}
    </tbody></table></div> : <div className="muted">Nenhuma compra registrada no estoque.</div>}
  </div>
}

function Cadastro({ itens, opc, forns, salvo, financeiro }) {
  const [q, setQ] = useState(''), [cat, setCat] = useState(''), [st, setSt] = useState(''), [tp, setTp] = useState('')
  const [ed, setEd] = useState(null), [erro, setErro] = useState('')
  const lista = filtraBusca(itens, q, (i) => [i.nome, i.codigo, i.categoria]).filter((i) => (!cat || i.categoria === cat) && (!tp || i.tipo === tp)
    && (!st || (st === 'comprar' ? i.abaixo_min : st === 'zerado' ? i.zerado : st === 'excesso' ? i.acima_max : i.ativo === 0)))
  async function salvar() {
    try {
      if (ed.id) await api(`estoque/itens/${ed.id}`, { method: 'PUT', body: ed })
      else await api('estoque/itens', { method: 'POST', body: ed })
      setEd(null); setErro(''); salvo('Produto salvo.')
    } catch (e) { setErro(e.message) }
  }
  async function excluir() {
    if (!window.confirm('Excluir este produto?')) return
    try { await api(`estoque/itens/${ed.id}`, { method: 'DELETE' }); setEd(null); salvo('Produto excluído.') } catch (e) { setErro(e.message) }
  }
  async function mudarTipo(i, tipo) {
    try { await api(`estoque/itens/${i.id}`, { method: 'PUT', body: { ...i, tipo } }); salvo(`${i.nome} passou para ${rotuloTipo(tipo)}.`) } catch (e) { window.alert(e.message) }
  }
  const u = (k) => (e) => setEd({ ...ed, [k]: e.target.type === 'checkbox' ? (e.target.checked ? 1 : 0) : e.target.value })
  const fora = itens.filter((i) => i.tipo !== 'MATERIAL' && i.valor > 0)
  return <>
    <div className="row" style={{ marginBottom: 10 }}>
      <input type="search" placeholder="Buscar produto ou código…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240 }} />
      <select value={tp} onChange={(e) => setTp(e.target.value)} aria-label="Tipo"><option value="">Todos os tipos</option>{TIPOS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Categoria"><option value="">Todas as categorias</option>{opc.categorias.map((c) => <option key={c}>{c}</option>)}</select>
      <select value={st} onChange={(e) => setSt(e.target.value)} aria-label="Situação"><option value="">Todos</option><option value="comprar">Abaixo do mínimo</option><option value="zerado">Zerados ou negativos</option><option value="excesso">Acima do máximo</option><option value="inativo">Desativados</option></select>
      <span className="spacer" /><span className="muted">{lista.length} produtos · {brl(lista.reduce((a, i) => a + i.valor, 0))}</span>
      <button className="btn gold" onClick={() => setEd({ ativo: 1, tipo: '' })}>+ Novo produto</button>
    </div>
    <div className="muted" style={{ marginBottom: 8, fontSize: 12.5 }}>O tipo muda direto na lista e o produto passa para a aba da finalidade dele em Estoque e Requisições. Só o estoque de obra conta como estoque; uso interno e patrimônio são contas à parte: hoje {fora.length} produtos com {brl(fora.reduce((a, i) => a + i.valor, 0))}.</div>
    <div className="tablewrap big"><table className="t"><thead><tr><th>Código</th><th>Produto</th><th>Tipo</th><th>Categoria</th><th>Un.</th><th className="num">Mín.</th><th className="num">Máx.</th><th className="num">Saldo</th><th className="num">Custo médio</th><th className="num">Valor</th><th>Situação</th></tr></thead><tbody>
      {lista.map((i) => <tr key={i.id} className={'click' + (i.ativo === 0 ? ' vazio' : '')} onClick={() => setEd({ ...i })}>
        <td>{i.codigo}</td><td style={{ maxWidth: 360 }}>{i.nome}</td>
        <td onClick={(e) => e.stopPropagation()}><select value={i.tipo} onChange={(e) => mudarTipo(i, e.target.value)} aria-label={`Tipo de ${i.nome}`} style={{ minWidth: 0 }}>{TIPOS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></td>
        <td>{i.categoria}</td><td>{i.unidade || ''}</td><td className="num">{q3(i.minimo)}</td><td className="num">{q3(i.maximo)}</td>
        <td className={'num' + (i.saldo < 0 ? ' neg' : '')}>{q3(i.saldo)}</td><td className="num">{money(i.custo_medio)}</td><td className="num">{money(i.valor)}</td>
        <td>{i.ativo === 0 ? <Badge>DESATIVADO</Badge> : <Badge tone={i.status === 'OK' ? 'ok' : i.status === 'COMPRAR' ? 'warn' : 'bad'}>{i.status}</Badge>}</td></tr>)}
    </tbody></table></div>
    {ed && <Modal wide title={ed.id ? 'Editar produto' : 'Novo produto'} onClose={() => { setEd(null); setErro('') }}
      footer={<>{ed.id && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={excluir}>Excluir</button>}<button className="btn" onClick={() => setEd(null)}>Cancelar</button><button className="btn pri" onClick={salvar}>Salvar</button></>}>
      {erro && <div className="err">{erro}</div>}
      <div className="fields">
        <Field label="Código"><input value={ed.codigo || ''} onChange={u('codigo')} /></Field>
        <Field label="Produto *"><input value={ed.nome || ''} onChange={u('nome')} /></Field>
        <Field label="Tipo"><select value={ed.tipo || ''} onChange={u('tipo')}>{!ed.id && <option value="">Pela categoria</option>}{TIPOS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Categoria"><input list="dl-cat-prod" value={ed.categoria || ''} onChange={u('categoria')} /><datalist id="dl-cat-prod">{opc.categorias.map((c) => <option key={c}>{c}</option>)}</datalist></Field>
        <Field label="Unidade"><input list="dl-un-prod" value={ed.unidade || ''} onChange={u('unidade')} placeholder="UN, M, PC, KG…" /><datalist id="dl-un-prod">{['UN', 'PC', 'M', 'KG', 'CX', 'RL', 'PAR', 'KIT'].map((x) => <option key={x}>{x}</option>)}</datalist></Field>
        <Field label="Fornecedor preferido"><select value={ed.fornecedor_id || ''} onChange={u('fornecedor_id')}><option value="">—</option>{forns.filter((f) => f.ativo !== 0 || f.id === Number(ed.fornecedor_id)).map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}</select></Field>
        <Field label="Mínimo"><input type="number" value={ed.minimo ?? ''} onChange={u('minimo')} /></Field>
        <Field label="Máximo"><input type="number" value={ed.maximo ?? ''} onChange={u('maximo')} /></Field>
        {financeiro && <Field label="Saldo inicial"><input type="number" value={ed.saldo_inicial ?? ''} onChange={u('saldo_inicial')} /></Field>}
        {financeiro && <Field label="Custo inicial (R$)"><input type="number" step="0.01" value={ed.custo_inicial ?? ''} onChange={u('custo_inicial')} /></Field>}
        <Field label="Situação"><label className="row" style={{ gap: 6 }}><input type="checkbox" checked={ed.ativo !== 0} onChange={u('ativo')} /> Ativo</label></Field>
        {ed.tipo === 'PATRIMONIO' && <Field label="Vida útil (meses)"><input type="number" min="1" value={ed.vida_util_meses ?? ''} onChange={u('vida_util_meses')} placeholder="60 (20% ao ano)" /></Field>}
        {ed.tipo === 'PATRIMONIO' && <Field label="Data de aquisição"><input type="date" value={ed.aquisicao || ''} onChange={u('aquisicao')} /></Field>}
      </div>
      {!financeiro && <div className="muted" style={{ fontSize: 12 }}>Saldo e custo inicial são com o financeiro. Para acertar a quantidade, use a contagem em Estoque e Requisições.</div>}
      {ed.id && <Ficha id={ed.id} />}
    </Modal>}
  </>
}

// fornecedor do pedido: procura por nome, fantasia ou CNPJ; se não existir, cadastra ali mesmo (4/12/2026)
function BuscaFornecedor({ forns, value, onChange, onNovo, disabled }) {
  const [q, setQ] = useState(''), [aberto, setAberto] = useState(false), [novo, setNovo] = useState(null), [erro, setErro] = useState('')
  const atual = forns.find((x) => x.id === Number(value))
  const dig = q.replace(/\D/g, '')
  const lista = filtraBusca(forns.filter((x) => x.ativo !== 0), q, (x) => [x.nome, x.fantasia, x.cidade, x.cnpj]).slice(0, 40)
  const fmt = (c) => (c || '').replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5')
  async function cadastrar() {
    try { const r = await api('estoque/fornecedores', { method: 'POST', body: novo }); await onNovo(r.id); onChange(r.id); setNovo(null); setQ(''); setErro('') } catch (e) { setErro(e.message) }
  }
  async function cnpjSaiu() {
    const r = await preencherCnpj(novo, novo.cnpj, { razao: 'nome', fantasia: 'fantasia', municipio: 'cidade', cep: null, logradouro: null, numero: null, complemento: null, bairro: null, uf: null, cod_municipio: null, cnae: null })
    setNovo((x) => x && { ...r.obj, ...Object.fromEntries(Object.entries(x).filter(([, v]) => String(v ?? '').trim())) }); setErro(r.erro ? 'CNPJ: ' + r.erro : '')
  }
  if (atual) return <div className="row" style={{ gap: 8 }}><b>{atual.nome}</b><span className="muted">{fmt(atual.cnpj)}</span>
    {!disabled && <button className="btn sm" onClick={() => { onChange(''); setQ('') }}>Trocar</button>}</div>
  if (disabled) return <span className="muted">A definir (cotação)</span>
  if (novo) return <div className="card" style={{ padding: 10 }}>
    {erro && <div className="err" style={{ marginBottom: 6 }}>{erro}</div>}
    <div className="fields">
      <Field label="Nome *"><input value={novo.nome} onChange={(e) => setNovo({ ...novo, nome: e.target.value })} autoFocus /></Field>
      <Field label="CNPJ"><input value={novo.cnpj} onChange={(e) => setNovo({ ...novo, cnpj: e.target.value })} onBlur={cnpjSaiu} placeholder="Preenche o nome sozinho" /></Field>
      <Field label="Telefone"><input value={novo.telefone} onChange={(e) => setNovo({ ...novo, telefone: e.target.value })} /></Field>
      <Field label="E-mail"><input value={novo.email} onChange={(e) => setNovo({ ...novo, email: e.target.value })} /></Field>
    </div>
    <div className="row" style={{ marginTop: 8 }}><span className="spacer" /><button className="btn" onClick={() => setNovo(null)}>Voltar</button>
      <button className="btn pri" disabled={!novo.nome.trim()} onClick={cadastrar}>Cadastrar fornecedor</button></div>
  </div>
  return <div style={{ position: 'relative' }}>
    <input type="search" value={q} placeholder="Digite nome, fantasia ou CNPJ (vazio = a definir na cotação)" onChange={(e) => { setQ(e.target.value); setAberto(true) }}
      onFocus={() => setAberto(true)} onBlur={() => setTimeout(() => setAberto(false), 150)} aria-label="Procurar fornecedor" style={{ width: '100%' }} />
    {aberto && q.trim() && <div className="card" style={{ position: 'absolute', zIndex: 20, left: 0, minWidth: 'max(100%, 460px)', top: '100%', marginTop: 2, padding: 4, maxHeight: 280, overflowY: 'auto' }}>
      {lista.map((x) => <button key={x.id} className="link" style={{ display: 'block', width: '100%', textAlign: 'left', padding: '6px 8px' }} onMouseDown={() => { onChange(x.id); setQ('') }}>
        {x.nome}{x.fantasia && x.fantasia !== x.nome ? ` (${x.fantasia})` : ''}<span className="muted" style={{ fontSize: 11.5 }}> · {fmt(x.cnpj) || 'sem CNPJ'}{x.cidade ? ` · ${x.cidade}` : ''}</span></button>)}
      {lista.length === 0 && <div className="muted" style={{ padding: 8 }}>Nenhum fornecedor encontrado.</div>}
      <button className="btn sm" style={{ margin: 6 }} onMouseDown={() => setNovo({ nome: dig.length >= 11 ? '' : q.trim().toUpperCase(), cnpj: dig.length >= 11 ? dig : '', telefone: '', email: '' })}>Cadastrar fornecedor</button>
    </div>}
  </div>
}

// ------------------------------------------------------------------ pedido de compra
function PedidoModal({ ped, itens, forns, financeiro, onClose, salvo, recarregar }) {
  const { go } = useApp()
  const novo = !ped.id, editavel = novo || ped.status === 'AGUARDANDO'
  const [f, setF] = useState({ data: ped.data || ymd(new Date()), fornecedor_id: ped.fornecedor_id || '', empresa: ped.empresa || 'ILUMINAR', obs: ped.obs || '' })
  const [cart, setCart] = useState(() => (ped.itens || []).map((x) => ({ item_id: x.item_id, qtd: x.qtd, preco_unit: x.preco_unit ?? (Math.round((itens.find((i) => i.id === x.item_id)?.custo_medio ?? 0) * 100) / 100) })))
  const [erro, setErro] = useState(''), [busy, setBusy] = useState(false)
  const total = cart.reduce((a, c) => a + (Number(c.qtd) || 0) * (Number(c.preco_unit) || 0), 0)
  const corpo = () => ({ ...f, itens: cart })
  async function gravar() {
    setBusy(true)
    try {
      if (novo) { const r = await api('estoque/pedidos', { method: 'POST', body: corpo() }); salvo(`Pedido nº ${nPed(r.id)} criado: aguardando aprovação. Baixe o PDF para enviar.`); onClose(r.id) }
      else { await api(`estoque/pedidos/${ped.id}`, { method: 'PUT', body: corpo() }); salvo(`Pedido nº ${nPed(ped.id)} alterado.`); onClose() }
    } catch (e) { setErro(e.message) }
    setBusy(false)
  }
  async function passo(acao, msg) {
    try { await api(`estoque/pedidos/${ped.id}/${acao}`, { method: 'POST', body: {} }); salvo(msg); onClose() } catch (e) { setErro(e.message) }
  }
  async function excluir() {
    if (!window.confirm(`Excluir o pedido nº ${nPed(ped.id)}?`)) return
    try { await api(`estoque/pedidos/${ped.id}`, { method: 'DELETE' }); salvo('Pedido excluído.'); onClose() } catch (e) { setErro(e.message) }
  }
  const forn = forns.find((x) => x.id === Number(f.fornecedor_id))
  return <Modal wide title={novo ? 'Realizar pedido de compra' : `Pedido de compra nº ${nPed(ped.id)} · ${ped.rotulo}`} onClose={() => onClose()}
    footer={<>
      {!novo && ['AGUARDANDO', 'CANCELADO'].includes(ped.status) && <button className="btn danger" onClick={excluir}>Excluir</button>}
      {!novo && ['AGUARDANDO', 'APROVADO', 'ENVIADO'].includes(ped.status) && <button className="btn" onClick={() => window.confirm('Cancelar este pedido?') && passo('cancelar', 'Pedido cancelado.')}>Cancelar pedido</button>}
      {!novo && ['APROVADO', 'CANCELADO'].includes(ped.status) && <button className="btn" onClick={() => passo('reabrir', 'Pedido reaberto: volta a aguardar aprovação.')}>Reabrir para alterar</button>}
      <span className="spacer" />
      {!novo && <button className="btn" onClick={() => download(`estoque/pedidos/${ped.id}/pdf`)}>Baixar PDF</button>}
      {editavel ? <button className="btn pri" disabled={busy || !cart.length} onClick={gravar}>{novo ? 'Criar pedido' : 'Salvar'}</button>
        : <button className="btn" onClick={() => onClose()}>Fechar</button>}
    </>}>
    {erro && <div className="err">{erro}</div>}
    {novo && <div className="note info" style={{ marginBottom: 8 }}>O preço vem do custo médio do estoque e pode ser trocado. O pedido nasce aguardando aprovação; o PDF serve para a aprovação e, depois, para mandar ao fornecedor. Não gera conta a pagar: a conta nasce da nota.</div>}
    <div className="fields">
      <Field label="Fornecedor"><BuscaFornecedor forns={forns} value={f.fornecedor_id} disabled={!editavel} onChange={(v) => setF((g) => ({ ...g, fornecedor_id: v }))} onNovo={recarregar} /></Field>
      <Field label="Data"><input type="date" value={f.data} disabled={!editavel} onChange={(e) => setF({ ...f, data: e.target.value })} /></Field>
      <Field label="Empresa que compra"><select value={f.empresa} disabled={!editavel} onChange={(e) => setF({ ...f, empresa: e.target.value })}><option>ILUMINAR</option><option>LUMERIS</option></select></Field>
      <Field label="Observação"><input value={f.obs} disabled={!editavel} onChange={(e) => setF({ ...f, obs: e.target.value })} placeholder="Prazo, local de entrega…" /></Field>
    </div>
    {forn && <div className="muted" style={{ marginTop: 4 }}>{[forn.contato, forn.telefone, forn.email].filter(Boolean).join(' · ') || 'Sem contato no cadastro do fornecedor.'}</div>}
    {editavel ? <div style={{ marginTop: 12 }}><Carrinho itens={itens} cart={cart} setCart={setCart} preco precoPadrao={(i) => (i.custo_medio != null ? Math.round(i.custo_medio * 100) / 100 : '')} /></div>
      : <div className="tablewrap" style={{ marginTop: 12 }}><table className="t"><thead><tr><th>Produto</th><th className="num">Qtd</th><th className="num">Preço un.</th><th className="num">Total</th></tr></thead><tbody>
        {ped.itens.map((x) => <tr key={x.item_id}><td>{x.nome}</td><td className="num">{q3(x.qtd)} {x.unidade || ''}</td><td className="num">{money(x.preco_unit)}</td><td className="num">{money(x.total)}</td></tr>)}
      </tbody></table></div>}
    <div className="row" style={{ marginTop: 10 }}><b>{cart.length} produtos · {brl(total)}</b><span className="spacer" />
      {!novo && <span className="muted">Criado por {ped.criado_por || '—'}{ped.aprovado_em ? ` · aprovado por ${ped.aprovado_por || '—'} em ${dateBR(ped.aprovado_em.slice(0, 10))}` : ''}{ped.enviado_em ? ` · enviado em ${dateBR(ped.enviado_em.slice(0, 10))}` : ''}{ped.recebido_em ? ` · recebido em ${dateBR(ped.recebido_em.slice(0, 10))}` : ''}</span>}</div>
    {!novo && ped.status === 'AGUARDANDO' && !financeiro && <div className="muted" style={{ marginTop: 6 }}>A aprovação é com o financeiro.</div>}
    {!novo && ['APROVADO', 'ENVIADO'].includes(ped.status) && <div className="row" style={{ marginTop: 8 }}><span className="spacer" />
      <button className="btn gold" onClick={() => { onClose(); abrirEntrada(go, { pedido_id: ped.id, fornecedor: ped.fornecedor || '', itens: ped.itens.map((x) => ({ item_id: x.item_id, qtd: x.qtd, preco_unit: x.preco_unit })) }) }}>Dar entrada da mercadoria</button></div>}
  </Modal>
}

const TOM = { AGUARDANDO: 'warn', APROVADO: 'info', ENVIADO: 'info', RECEBIDO: 'ok', CANCELADO: '' }

function Pedidos({ pedidos, abrir, financeiro, salvo }) {
  const [todos, setTodos] = useState(false)
  const lista = pedidos.filter((p) => todos || !['RECEBIDO', 'CANCELADO'].includes(p.status))
  async function passo(p, acao, msg) {
    try { await api(`estoque/pedidos/${p.id}/${acao}`, { method: 'POST', body: {} }); salvo(msg) } catch (e) { window.alert(e.message) }
  }
  const proximo = (p) => (p.status === 'AGUARDANDO' ? (financeiro ? <button className="btn sm gold" onClick={() => passo(p, 'aprovar', `Pedido nº ${nPed(p.id)} aprovado.`)}>Aprovar</button> : <span className="muted">aguardando o financeiro</span>)
    : p.status === 'APROVADO' ? <button className="btn sm" onClick={() => passo(p, 'enviar', `Pedido nº ${nPed(p.id)} marcado como enviado ao fornecedor.`)}>Marcar como enviado</button>
      : p.status === 'ENVIADO' ? <button className="btn sm" onClick={() => abrir(p)}>Dar entrada…</button> : null)
  return <div className="card" style={{ marginBottom: 12 }}>
    <div className="row"><div><h2 style={{ margin: 0 }}>Pedidos de compra</h2><div className="sub" style={{ margin: 0 }}>Aguardando aprovação, aprovados e enviados ao fornecedor. A entrada da mercadoria fecha o pedido.</div></div><span className="spacer" />
      <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={todos} onChange={(e) => setTodos(e.target.checked)} /> Mostrar recebidos e cancelados</label>
      <button className="btn gold" onClick={() => abrir({ itens: [] })}>Realizar pedido</button></div>
    <div className="tablewrap" style={{ marginTop: 10, maxHeight: 340 }}><table className="t"><thead><tr><th>Nº</th><th>Data</th><th>Fornecedor</th><th className="num">Produtos</th><th className="num">Total estimado</th><th>Situação</th><th /><th /></tr></thead><tbody>
      {lista.map((p) => <tr key={p.id} className="click" onClick={() => abrir(p)}><td>{nPed(p.id)}</td><td>{dateBR(p.data)}</td><td>{p.fornecedor || <span className="muted">a definir</span>}</td>
        <td className="num">{p.itens.length}</td><td className="num">{money(p.total)}</td><td><Badge tone={TOM[p.status]}>{p.rotulo}</Badge></td>
        <td onClick={(e) => e.stopPropagation()}><button className="btn sm" onClick={() => download(`estoque/pedidos/${p.id}/pdf`)}>PDF</button></td>
        <td onClick={(e) => e.stopPropagation()}>{proximo(p)}</td></tr>)}
      {lista.length === 0 && <tr><td colSpan={8} className="muted" style={{ padding: 12 }}>Nenhum pedido em aberto.</td></tr>}
    </tbody></table></div>
  </div>
}

// ------------------------------------------------------------------ curva ABC
function CurvaAbc({ irCadastro }) {
  const h = new Date()
  const [per, setPer] = useState([ymd(new Date(h.getFullYear(), h.getMonth() - 6, h.getDate())), ymd(h)])
  const [por, setPor] = useState('valor'), [cls, setCls] = useState(''), [d, setD] = useState(null), [erro, setErro] = useState('')
  useEffect(() => { api(`estoque/abc?de=${per[0]}&ate=${per[1]}`).then((r) => { setD(r); setErro('') }).catch((e) => setErro(e.message)) }, [per])
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const campo = por, ck = 'classe_' + campo
  const linhas = [...d.linhas].sort((a, b) => b[campo] - a[campo]).filter((l) => !cls || l[ck] === cls)
  const r = d.resumo[campo], tot = campo === 'valor' ? d.total_valor : d.total_qtd
  const atalho = (m) => setPer([ymd(new Date(h.getFullYear(), h.getMonth() - m, h.getDate())), ymd(h)])
  return <>
    <div className="card filtros" style={{ marginBottom: 10 }}><div className="row">
      <span className="muted">Saídas para projetos de instalação e manutenção (e projetos antigos), já descontadas as devoluções, de</span>
      <input type="date" value={per[0]} onChange={(e) => setPer([e.target.value, per[1]])} aria-label="De" /><span className="muted">até</span>
      <input type="date" value={per[1]} onChange={(e) => setPer([per[0], e.target.value])} aria-label="Até" />
      <button className="btn sm" onClick={() => atalho(3)}>3 meses</button><button className="btn sm" onClick={() => atalho(6)}>6 meses</button><button className="btn sm" onClick={() => atalho(12)}>12 meses</button>
      <span className="spacer" />
      <div className="seg" role="tablist" aria-label="Critério"><button className={por === 'valor' ? 'on' : ''} onClick={() => setPor('valor')}>Por valor</button><button className={por === 'qtd' ? 'on' : ''} onClick={() => setPor('qtd')}>Por quantidade</button></div>
    </div></div>
    <div className="grid g4" style={{ marginBottom: 12 }}>
      {['A', 'B', 'C'].map((c) => <Kpi key={c} label={`Classe ${c} · ${r[c].itens} produtos`} value={campo === 'valor' ? brl(r[c].valor) : `${q3(r[c].qtd)} un.`}
        hint={`${tot ? Math.round((campo === 'valor' ? r[c].valor : r[c].qtd) / tot * 100) : 0}% das saídas · ${brl(r[c].estoque)} em estoque hoje`} neg={false} />)}
      <Kpi label="Sem saída para obras no período" value={brl(d.parados_valor)} hint={`${d.parados.length} produtos de obra com saldo parado`} neg={d.parados_valor > 0} />
    </div>
    <div className="row" style={{ marginBottom: 8 }}>
      {['', 'A', 'B', 'C'].map((c) => <button key={c || 't'} className={'btn sm' + (cls === c ? ' on' : '')} onClick={() => setCls(c)}>{c ? `Só classe ${c}` : 'Todas as classes'}</button>)}
      <span className="spacer" /><span className="muted">A = até 80% do acumulado · B = de 80% a 95% · C = o resto</span>
    </div>
    <div className="tablewrap big"><table className="t"><thead><tr><th className="num">#</th><th>Classe</th><th>Produto</th><th className="num">Retiradas</th><th className="num">Qtd</th><th className="num">Valor</th><th className="num">% acum.</th><th className="num">Saldo</th><th className="num">Em estoque</th><th>Saldo dura</th></tr></thead><tbody>
      {linhas.map((l, k) => <tr key={l.id}><td className="num">{k + 1}</td><td><Badge tone={l[ck] === 'A' ? 'ok' : l[ck] === 'B' ? 'info' : ''}>{l[ck]}</Badge></td>
        <td style={{ maxWidth: 360 }}>{l.nome}<div className="muted" style={{ fontSize: 11.5 }}>{l.codigo} · {l.categoria}{l.manutencao > 0 && l.instalacao > 0 ? ' · instalação e manutenção' : l.manutencao > 0 ? ' · manutenção' : ''}</div></td>
        <td className="num">{l.retiradas}</td><td className="num">{q3(l.qtd)}</td><td className="num">{money(l.valor)}</td><td className="num">{l['acum_' + campo].toLocaleString('pt-BR')}%</td>
        <td className={'num' + (l.saldo < 0 ? ' neg' : '')}>{q3(l.saldo)}</td><td className="num">{money(l.valor_estoque)}</td>
        <td>{l.cobertura_dias == null ? '–' : l.cobertura_dias <= 0 ? <Badge tone="bad">zerado</Badge> : `${l.cobertura_dias} dias`}</td></tr>)}
      {linhas.length === 0 && <tr><td colSpan={10} className="muted" style={{ padding: 12 }}>Nenhuma saída para obras no período.</td></tr>}
    </tbody></table></div>
    <div className="grid g2" style={{ marginTop: 12 }}>
      <div className="card"><h2>Produtos de obra sem saída no período</h2><div className="sub">Com saldo e nenhuma retirada para obra: candidatos a revisar o mínimo, devolver ou passar para patrimônio</div>
        <div className="tablewrap" style={{ maxHeight: 320 }}><table className="t"><tbody>
          {d.parados.slice(0, 60).map((p) => <tr key={p.id}><td>{p.nome}<div className="muted" style={{ fontSize: 11.5 }}>{p.codigo} · {p.categoria}</div></td><td className="num">{q3(p.saldo)}</td><td className="num">{money(p.valor)}</td></tr>)}
        </tbody></table></div></div>
      <div className="card"><h2>Fora do giro</h2><div className="sub">Uso interno e patrimônio não entram na curva nem no giro do estoque</div>
        {d.fora_giro.length === 0 ? <div className="muted">Nenhum produto de uso interno ou patrimônio com saldo.</div>
          : <table className="t"><tbody>{d.fora_giro.map((f) => <tr key={f.tipo}><td>{rotuloTipo(f.tipo)}</td><td className="num">{f.itens} produtos</td><td className="num">{brl(f.valor)}</td></tr>)}</tbody></table>}
        <button className="link" style={{ marginTop: 8 }} onClick={irCadastro}>Mudar o tipo no cadastro</button></div>
    </div>
  </>
}

// ------------------------------------------------------------------ página
export default function Produtos() {
  const { refreshKey, bump, meta } = useApp()
  const [aba, setAba] = useState(() => { try { return localStorage.getItem('aba_produtos') || 'cadastro' } catch { return 'cadastro' } })
  const [d, setD] = useState(null), [erro, setErro] = useState(''), [ped, setPed] = useState(null)
  const [toast, setToast] = useToast()
  const carregar = useCallback(() => Promise.all(['itens', 'opcoes', 'pedidos', 'fornecedores'].map((k) => api('estoque/' + k)))
    .then(([itens, opcoes, pedidos, forns]) => { setD({ itens, opcoes, pedidos, forns: [...forns].sort((a, b) => a.nome.localeCompare(b.nome)) }); setErro('') })
    .catch((e) => setErro(e.message)), [])
  useEffect(() => { carregar() }, [carregar, refreshKey])
  const ir = (a) => { setAba(a); try { localStorage.setItem('aba_produtos', a) } catch { /* ok */ } }
  const salvo = (msg) => { setToast(msg); carregar(); bump() }
  const abertos = useMemo(() => (d ? d.pedidos.filter((p) => ['AGUARDANDO', 'APROVADO', 'ENVIADO'].includes(p.status)).length : 0), [d])
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const financeiro = meta.papel !== 'operador'
  const abas = [['cadastro', 'Cadastro'], ['compras', `Compras${abertos ? ` (${abertos} pedido${abertos > 1 ? 's' : ''} em aberto)` : ''}`], ['abc', 'Curva ABC']]
  const abaOk = abas.some(([k]) => k === aba) ? aba : 'cadastro'
  return <div>
    <div className="seg est-sub" role="tablist" aria-label="Produtos">
      {abas.map(([k, l]) => <button key={k} role="tab" aria-selected={abaOk === k} className={abaOk === k ? 'on' : ''} onClick={() => ir(k)}>{l}</button>)}
    </div>
    {abaOk === 'cadastro' && <Cadastro itens={d.itens} opc={d.opcoes} forns={d.forns} salvo={salvo} financeiro={financeiro} />}
    {abaOk === 'compras' && <Pedidos pedidos={d.pedidos} abrir={setPed} financeiro={financeiro} salvo={salvo} />}
    {abaOk === 'abc' && <CurvaAbc irCadastro={() => ir('cadastro')} />}
    {ped && <PedidoModal key={ped.id || 'novo'} ped={ped} itens={d.itens} forns={d.forns} financeiro={financeiro} salvo={salvo} recarregar={carregar}
      onClose={(novoId) => { setPed(null); if (novoId) api(`estoque/pedidos/${novoId}`).then(setPed).catch(() => {}) }} />}
    {toast}
  </div>
}
