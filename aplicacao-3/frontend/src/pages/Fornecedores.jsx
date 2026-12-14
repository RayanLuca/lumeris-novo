// Fornecedores (4/12/2026, bloco Estoque): cadastro pelo CNPJ (criado a partir das notas recebidas ou à mão), soma das
// compras no período (notas de mercadoria e de serviço) e ligação dos nomes digitados nas compras do estoque.
import { useCallback, useEffect, useState } from 'react'
import { api, brl, dateBR, money, preencherCnpj, useApp } from '../lib'
import { Badge, Field, Kpi, Modal, useToast } from '../components/ui'

const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const casa = (campos, q) => { const t = semAcento(q).split(/\s+/).filter(Boolean); if (!t.length) return true; const a = semAcento(campos.join(' ')); return t.every((w) => a.includes(w)) }
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const fmtDoc = (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : (v || '') }

function FornecedorModal({ f, onClose, salvo }) {
  const [ed, setEd] = useState({ ativo: 1, ...f }), [det, setDet] = useState(null), [erro, setErro] = useState('')
  useEffect(() => { if (f.id) api(`estoque/fornecedores/${f.id}`).then(setDet).catch(() => {}) }, [f.id])
  const u = (k) => (e) => setEd({ ...ed, [k]: e.target.type === 'checkbox' ? (e.target.checked ? 1 : 0) : e.target.value })
  async function salvar() {
    try {
      if (ed.id) await api(`estoque/fornecedores/${ed.id}`, { method: 'PUT', body: ed })
      else await api('estoque/fornecedores', { method: 'POST', body: ed })
      salvo('Fornecedor salvo.'); onClose()
    } catch (e) { setErro(e.message) }
  }
  async function excluir() {
    if (!window.confirm('Excluir este fornecedor?')) return
    try { await api(`estoque/fornecedores/${ed.id}`, { method: 'DELETE' }); salvo('Fornecedor excluído.'); onClose() } catch (e) { setErro(e.message) }
  }
  async function cnpjSaiu() {
    const r = await preencherCnpj(ed, ed.cnpj, { razao: 'nome', municipio: 'cidade', cep: null, logradouro: null, numero: null, complemento: null, bairro: null, uf: null, cod_municipio: null, cnae: null })
    setEd(r.obj); if (r.erro) setErro(r.erro)
  }
  const notasAtivas = det ? det.notas.filter((n) => n.situacao !== 'cancelada') : []
  return <Modal wide title={ed.id ? ed.nome : 'Novo fornecedor'} onClose={onClose}
    footer={<>{ed.id && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={excluir}>Excluir</button>}<button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" onClick={salvar}>Salvar</button></>}>
    {erro && <div className="err">{erro}</div>}
    <div className="fields">
      <Field label="CNPJ ou CPF"><input value={ed.cnpj ? fmtDoc(ed.cnpj) : ''} onChange={u('cnpj')} onBlur={cnpjSaiu} placeholder="Preenche o nome sozinho" /></Field>
      <Field label="Razão social *"><input value={ed.nome || ''} onChange={u('nome')} /></Field>
      <Field label="Nome fantasia"><input value={ed.fantasia || ''} onChange={u('fantasia')} /></Field>
      <Field label="Contato"><input value={ed.contato || ''} onChange={u('contato')} placeholder="Vendedor, setor…" /></Field>
      <Field label="Telefone"><input value={ed.telefone || ''} onChange={u('telefone')} /></Field>
      <Field label="E-mail"><input value={ed.email || ''} onChange={u('email')} /></Field>
      <Field label="Cidade"><input value={ed.cidade || ''} onChange={u('cidade')} /></Field>
      <Field label="Observação"><input value={ed.obs || ''} onChange={u('obs')} placeholder="Prazo, condição de pagamento…" /></Field>
      <Field label="Situação"><label className="row" style={{ gap: 6 }}><input type="checkbox" checked={ed.ativo !== 0} onChange={u('ativo')} /> Ativo</label></Field>
    </div>
    {det && <>
      <div className="fgrp" style={{ marginTop: 10 }}><h4>Notas recebidas ({notasAtivas.length} · {brl(notasAtivas.reduce((a, n) => a + (n.valor || 0), 0))})</h4>
        {det.notas.length === 0 ? <div className="muted">Nenhuma nota recebida deste CNPJ.</div>
          : <div className="tablewrap" style={{ maxHeight: 200 }}><table className="t"><thead><tr><th>Emissão</th><th>Tipo</th><th>Número</th><th>Empresa</th><th className="num">Valor</th><th /></tr></thead><tbody>
            {det.notas.map((n) => <tr key={n.id} className={n.situacao === 'cancelada' ? 'vazio' : ''}><td>{dateBR(n.emissao)}</td><td>{n.tipo === 'NFSE' ? 'Serviço' : 'Mercadoria'}</td><td>{n.numero}</td><td>{n.empresa}</td><td className="num">{money(n.valor)}</td><td>{n.situacao === 'cancelada' && <Badge>cancelada</Badge>}</td></tr>)}
          </tbody></table></div>}</div>
      <div className="fgrp"><h4>Produtos comprados (entradas no estoque)</h4>
        {det.itens.length === 0 ? <div className="muted">Nenhuma entrada no estoque ligada a este fornecedor{det.nomes.length ? '' : ': ligue o nome usado nas compras na aba Nomes nas compras'}.</div>
          : <div className="tablewrap" style={{ maxHeight: 220 }}><table className="t"><thead><tr><th>Produto</th><th className="num">Compras</th><th className="num">Qtd</th><th className="num">Total</th><th className="num">Último preço</th><th>Última</th></tr></thead><tbody>
            {det.itens.map((x) => <tr key={x.item_id}><td>{x.nome}</td><td className="num">{x.compras}</td><td className="num">{x.qtd.toLocaleString('pt-BR')}</td><td className="num">{money(x.valor)}</td><td className="num">{money(x.ultimo_preco)}</td><td>{dateBR(x.ultima)}</td></tr>)}
          </tbody></table></div>}
        {det.nomes.length > 0 && <div className="muted" style={{ marginTop: 4 }}>Nomes ligados: {det.nomes.join(', ')}</div>}</div>
      {det.pedidos.length > 0 && <div className="fgrp"><h4>Pedidos de compra</h4>
        <table className="t"><tbody>{det.pedidos.map((p) => <tr key={p.id}><td>Nº {String(p.id).padStart(4, '0')}</td><td>{dateBR(p.data)}</td><td>{p.status.toLowerCase()}</td><td className="num">{money(p.total)}</td></tr>)}</tbody></table></div>}
    </>}
  </Modal>
}

function Cadastro({ salvo, recarga }) {
  const h = new Date()
  const [per, setPer] = useState([`${h.getFullYear()}-01-01`, ymd(h)])
  const [q, setQ] = useState(''), [so, setSo] = useState('compras'), [lista, setLista] = useState(null), [ed, setEd] = useState(null), [erro, setErro] = useState('')
  const carregar = useCallback(() => api(`estoque/fornecedores?de=${per[0]}&ate=${per[1]}`).then((r) => { setLista(r); setErro('') }).catch((e) => setErro(e.message)), [per])
  useEffect(() => { carregar() }, [carregar, recarga])
  if (erro) return <div className="err">{erro}</div>
  if (!lista) return <div className="empty">Carregando…</div>
  const vis = lista.filter((f) => casa([f.nome, f.fantasia, f.cnpj, f.contato, ...(f.nomes || [])], q)
    && (so === 'todos' || (so === 'compras' ? f.total > 0 || f.entradas_estoque > 0 : so === 'mercadoria' ? f.mercadoria > 0 : so === 'servico' ? f.servico > 0 : f.ativo === 0)))
  const soma = (k) => vis.reduce((a, f) => a + (f[k] || 0), 0)
  const atalho = (k) => setPer(k === 'ano' ? [`${h.getFullYear()}-01-01`, ymd(h)] : k === '12' ? [ymd(new Date(h.getFullYear() - 1, h.getMonth(), h.getDate())), ymd(h)] : k === 'mes' ? [ymd(new Date(h.getFullYear(), h.getMonth(), 1)), ymd(h)] : ['', ''])
  return <>
    <div className="card filtros" style={{ marginBottom: 10 }}>
      <div className="row">
        <input type="search" placeholder="Buscar: nome, CNPJ, contato…" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: '1 1 260px' }} />
        <span className="muted">Compras de</span><input type="date" value={per[0]} onChange={(e) => setPer([e.target.value, per[1]])} aria-label="De" />
        <span className="muted">até</span><input type="date" value={per[1]} onChange={(e) => setPer([per[0], e.target.value])} aria-label="Até" />
        <button className="btn sm" onClick={() => atalho('mes')}>Este mês</button><button className="btn sm" onClick={() => atalho('ano')}>Este ano</button>
        <button className="btn sm" onClick={() => atalho('12')}>12 meses</button><button className="btn sm" onClick={() => atalho('tudo')}>Tudo</button>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <select value={so} onChange={(e) => setSo(e.target.value)} aria-label="Mostrar"><option value="compras">Com compras no período</option><option value="mercadoria">Com notas de mercadoria</option><option value="servico">Com notas de serviço</option><option value="todos">Todos os cadastrados</option><option value="inativos">Desativados</option></select>
        <span className="spacer" /><span className="muted">{vis.length} fornecedores</span>
        <button className="btn gold" onClick={() => setEd({})}>+ Novo fornecedor</button>
      </div>
    </div>
    <div className="grid g4" style={{ marginBottom: 12 }}>
      <Kpi label="Compras no período" value={brl(soma('total'))} hint="notas recebidas, sem as canceladas" neg={false} />
      <Kpi label="Mercadoria (NF-e)" value={brl(soma('mercadoria'))} neg={false} />
      <Kpi label="Serviço (NFS-e)" value={brl(soma('servico'))} neg={false} />
      <Kpi label="Entradas no estoque" value={brl(soma('entradas_estoque'))} hint="pelos nomes ligados; boa parte é a mesma nota" neg={false} />
    </div>
    <div className="tablewrap big"><table className="t"><thead><tr><th>Fornecedor</th><th>CNPJ</th><th className="num">Mercadoria</th><th className="num">Serviço</th><th className="num">Total</th><th className="num">Notas</th><th className="num">Entradas no estoque</th><th>Última compra</th></tr></thead><tbody>
      {vis.map((f) => <tr key={f.id} className={'click' + (f.ativo === 0 ? ' vazio' : '')} onClick={() => setEd(f)}>
        <td style={{ maxWidth: 340 }}>{f.nome}{(f.fantasia || f.contato) && <div className="muted" style={{ fontSize: 11.5 }}>{[f.fantasia, f.contato, f.telefone].filter(Boolean).join(' · ')}</div>}</td>
        <td>{fmtDoc(f.cnpj)}</td><td className="num">{money(f.mercadoria || null)}</td><td className="num">{money(f.servico || null)}</td><td className="num"><b>{money(f.total || null)}</b></td>
        <td className="num">{f.notas || ''}</td><td className="num">{money(f.entradas_estoque || null)}</td><td>{dateBR(f.ultima_compra)}</td></tr>)}
      {vis.length === 0 && <tr><td colSpan={8} className="muted" style={{ padding: 12 }}>Nenhum fornecedor com esse filtro.</td></tr>}
    </tbody></table></div>
    {ed && <FornecedorModal f={ed} onClose={() => setEd(null)} salvo={(m) => { salvo(m); carregar() }} />}
  </>
}

function Nomes({ salvo, recarga }) {
  const [lista, setLista] = useState(null), [forns, setForns] = useState([]), [so, setSo] = useState(true), [erro, setErro] = useState('')
  const carregar = useCallback(() => Promise.all([api('estoque/fornecedores/nomes'), api('estoque/fornecedores?de=&ate=')])
    .then(([n, f]) => { setLista(n); setForns([...f].filter((x) => x.ativo !== 0).sort((a, b) => a.nome.localeCompare(b.nome))); setErro('') }).catch((e) => setErro(e.message)), [])
  useEffect(() => { carregar() }, [carregar, recarga])
  async function ligar(l, msg) {
    try { setLista(await api('estoque/fornecedores/nomes', { method: 'PUT', body: { lista: l } })); salvo(msg) } catch (e) { window.alert(e.message) }
  }
  if (erro) return <div className="err">{erro}</div>
  if (!lista) return <div className="empty">Carregando…</div>
  const vis = lista.filter((n) => !so || !n.fornecedor_id), sug = lista.filter((n) => !n.fornecedor_id && n.sugestao)
  return <>
    <div className="note info" style={{ marginBottom: 10 }}>As compras lançadas no estoque guardam só o nome digitado. Ligue cada nome a um fornecedor do cadastro uma vez: todas as compras com esse nome passam a contar para ele (também as próximas). Ajuste de inventário e retorno de obra não aparecem aqui.</div>
    <div className="row" style={{ marginBottom: 10 }}>
      <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={so} onChange={(e) => setSo(e.target.checked)} /> Só os sem ligação</label>
      {sug.length > 0 && <button className="btn gold" onClick={() => window.confirm(`Ligar ${sug.length} nomes pela sugestão?\n\n` + sug.map((n) => `${n.exemplo} → ${n.sugestao.nome}`).join('\n'))
        && ligar(sug.map((n) => ({ nome: n.nome, fornecedor_id: n.sugestao.id })), `${sug.length} nomes ligados.`)}>Aplicar {sug.length} sugestões</button>}
      <span className="spacer" /><span className="muted">{vis.length} nomes · {brl(vis.reduce((a, n) => a + n.valor, 0))}</span>
    </div>
    <div className="tablewrap big"><table className="t"><thead><tr><th>Nome nas compras</th><th className="num">Compras</th><th className="num">Valor</th><th>Última</th><th>Sugestão</th><th>Fornecedor do cadastro</th></tr></thead><tbody>
      {vis.map((n) => <tr key={n.nome}><td>{n.exemplo}</td><td className="num">{n.compras}</td><td className="num">{money(n.valor)}</td><td>{dateBR(n.ultima)}</td>
        <td>{!n.fornecedor_id && n.sugestao ? <>{n.sugestao.nome} <button className="link" onClick={() => ligar([{ nome: n.nome, fornecedor_id: n.sugestao.id }], `“${n.exemplo}” ligado a ${n.sugestao.nome}.`)}>usar</button></> : <span className="muted">{n.fornecedor_id ? 'ligado' : '—'}</span>}</td>
        <td style={{ overflow: 'visible' }}><select value={n.fornecedor_id || ''} onChange={(e) => ligar([{ nome: n.nome, fornecedor_id: e.target.value }], e.target.value ? 'Nome ligado ao fornecedor.' : 'Ligação removida.')} style={{ maxWidth: 320 }}>
          <option value="">— sem ligação —</option>{forns.map((f) => <option key={f.id} value={f.id}>{f.nome}{f.cnpj ? ` · ${fmtDoc(f.cnpj)}` : ''}</option>)}</select></td></tr>)}
      {vis.length === 0 && <tr><td colSpan={6} className="muted" style={{ padding: 12 }}>Todos os nomes estão ligados a um fornecedor.</td></tr>}
    </tbody></table></div>
    <div className="muted" style={{ marginTop: 8, fontSize: 12.5 }}>Fornecedor sem CNPJ nas notas (ex.: compra no balcão)? Cadastre na aba Cadastro e ligue o nome aqui.</div>
  </>
}

export default function Fornecedores() {
  const { refreshKey, bump } = useApp()
  const [aba, setAba] = useState(() => { try { return localStorage.getItem('aba_fornecedores') || 'cadastro' } catch { return 'cadastro' } })
  const [toast, setToast] = useToast()
  const ir = (a) => { setAba(a); try { localStorage.setItem('aba_fornecedores', a) } catch { /* ok */ } }
  const salvo = (m) => { setToast(m); bump() }
  return <div>
    <div className="seg est-sub" role="tablist" aria-label="Fornecedores">
      {[['cadastro', 'Cadastro e compras'], ['nomes', 'Nomes nas compras do estoque']].map(([k, l]) => <button key={k} role="tab" aria-selected={aba === k} className={aba === k ? 'on' : ''} onClick={() => ir(k)}>{l}</button>)}
    </div>
    {aba === 'nomes' ? <Nomes salvo={salvo} recarga={refreshKey} /> : <Cadastro salvo={salvo} recarga={refreshKey} />}
    {toast}
  </div>
}
