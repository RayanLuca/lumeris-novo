// Cadastro de clientes (26/11/2026): os mesmos clientes da nota fiscal (fiscal_tomadores). O projeto se liga ao cliente
// (campo "Cliente (cadastro)"); o nome digitado no projeto fica como está. O cliente mostra o histórico de projetos e
// serviços, e a nota do projeto puxa os dados dele. CPF/CNPJ e CEP preenchem o resto ao sair do campo.
import { useEffect, useState } from 'react'
import { api, brl, dateBR, preencherCep, preencherCnpj, useApp } from '../lib'
import { Field, Modal, useToast } from '../components/ui'
import { fmtDoc } from './FiscalEmissor'
import '../relatorios.css'

const VAZIO = { nome: '', cpf_cnpj: '', ie: '', ind_ie: '9', im: '', email: '', telefone: '', cep: '', logradouro: '', numero: '', complemento: '', bairro: '', municipio: '', cod_municipio: '', uf: '' }
const TELA = { instalacao: 'instalacao', manutencao: 'manutencao', preventiva: 'continua', seguros: 'seguro' }
// Nome gravado com dupla codificacao (UTF-8 lido como latin1: "AcentuaÃ§Ã£o"):
// corrige SO na exibicao da lista, de forma conservadora; o dado gravado e o
// modal de edicao continuam com o valor original (saneamento e decisao a parte).
export function nomeExibicao(nome) {
  const t = String(nome || '')
  if (!/[ÃÂ][\u0080-\u00bf]/.test(t)) return t
  try {
    const bytes = Uint8Array.from([...t].map((c) => c.charCodeAt(0) & 0xff))
    const dec = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return dec.includes('�') ? t : dec
  } catch { return t }
}

function Historico({ id }) {
  const { go } = useApp()
  const [h, setH] = useState(null)
  useEffect(() => { api(`fiscal/tomadores/${id}/projetos`).then(setH).catch(() => setH({ projetos: [], qtd: 0, total: 0 })) }, [id])
  if (!h) return null
  return <div className="fgrp" style={{ marginTop: 14 }}>
    <h4>Histórico de projetos e serviços · {h.qtd} {h.qtd === 1 ? 'registro' : 'registros'} · {brl(h.total)}</h4>
    {h.qtd === 0 ? <div className="muted">Nenhum projeto ligado. Ligue pelo campo “Cliente (cadastro)” dentro do projeto.</div>
      : <div className="tablewrap"><table className="t"><thead><tr><th>Data</th><th>Projeto</th><th>Tipo</th><th>Nome no projeto</th><th>Empresa</th><th className="num">Valor</th></tr></thead><tbody>
        {h.projetos.map((p) => <tr key={p.tab + p.id} className="click" onClick={() => go(TELA[p.tab])} title="Abrir a tela do projeto"><td>{dateBR(p.data)}</td><td>{p.codigo}</td><td>{p.tipo}</td><td>{p.cliente}</td><td>{p.empresa}</td><td className="num">{brl(p.valor)}</td></tr>)}
      </tbody></table></div>}
  </div>
}

export function ClienteModal({ c, onClose, onSalvo }) {
  const [ed, setEd] = useState({ ...VAZIO, ...c, cpf_cnpj: fmtDoc(c.cpf_cnpj || '') })
  const [erro, setErro] = useState(''), [info, setInfo] = useState('')
  const u = (k) => (e) => setEd((x) => ({ ...x, [k]: e.target.value }))
  async function aoSairDoc(v) {
    const r = await preencherCnpj({ ...ed, cpf_cnpj: fmtDoc(v) }, v, { razao: 'nome', fantasia: null, cnae: null })
    setEd(r.obj); setErro(r.erro ? 'CNPJ: ' + r.erro : '')
    setInfo(r.dados ? [r.dados.situacao && `Situação: ${r.dados.situacao}`, r.dados.regime, r.dados.cnae_descricao && `CNAE ${r.dados.cnae} ${r.dados.cnae_descricao}`].filter(Boolean).join(' · ') : '')
  }
  async function aoSairCep(v) { const r = await preencherCep(ed, v); setEd(r.obj); setErro(r.erro ? 'CEP: ' + r.erro : '') }
  async function salvar() {
    try {
      const r = await api('fiscal/tomadores', { method: 'POST', body: ed })
      const lig = r.projetos_ligados ? ` ${r.projetos_ligados} projeto(s) com o mesmo nome foram ligados a ele.` : ''
      onSalvo((ed.id ? 'Cliente atualizado.' : 'Cliente incluído.') + lig, r.id)
    } catch (e) { setErro(e.message) }
  }
  async function excluir() {
    if (!window.confirm(`Excluir o cadastro de ${ed.nome}? As notas já emitidas não mudam e os projetos ficam sem cliente ligado.`)) return
    try { await api(`fiscal/tomadores/${ed.id}`, { method: 'DELETE' }); onSalvo('Cliente excluído.') } catch (e) { setErro(e.message) }
  }
  return (
    <Modal title={ed.id ? `Cliente · ${ed.nome}` : 'Novo cliente'} onClose={onClose} wide
      footer={<>{ed.id && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={excluir}>Excluir</button>}<button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" onClick={salvar}>Salvar</button></>}>
      {erro && <div className="err">{erro}</div>}
      {info && <div className="note info" style={{ marginBottom: 8 }}>{info}</div>}
      <div className="fields">
        <Field label="CPF ou CNPJ (o CNPJ preenche o resto)"><input autoFocus value={ed.cpf_cnpj} onChange={u('cpf_cnpj')} onBlur={(e) => aoSairDoc(e.target.value)} /></Field>
        <Field label="Nome / razão social *"><input value={ed.nome} onChange={u('nome')} /></Field>
        <Field label="E-mail (recebe a nota)"><input value={ed.email} onChange={u('email')} /></Field>
        <Field label="Telefone"><input value={ed.telefone} onChange={u('telefone')} /></Field>
        <Field label="Inscrição estadual"><input value={ed.ie} onChange={(e) => setEd((x) => ({ ...x, ie: e.target.value, ind_ie: e.target.value.trim() ? '1' : x.ind_ie === '1' ? '9' : x.ind_ie }))} /></Field>
        <Field label="Contribuinte de ICMS?"><select value={ed.ind_ie} onChange={u('ind_ie')}><option value="1">Contribuinte (tem IE)</option><option value="2">Isento de IE</option><option value="9">Não contribuinte / consumidor final</option></select></Field>
        <Field label="Inscrição municipal"><input value={ed.im} onChange={u('im')} /></Field>
        <Field label="CEP (preenche o endereço)"><input value={ed.cep} onChange={u('cep')} onBlur={(e) => aoSairCep(e.target.value)} /></Field>
        <Field label="Endereço"><input value={ed.logradouro} onChange={u('logradouro')} /></Field>
        <Field label="Número"><input value={ed.numero} onChange={u('numero')} placeholder="SN" /></Field>
        <Field label="Complemento"><input value={ed.complemento} onChange={u('complemento')} /></Field>
        <Field label="Bairro"><input value={ed.bairro} onChange={u('bairro')} /></Field>
        <Field label="Município"><input value={ed.municipio} onChange={u('municipio')} /></Field>
        <Field label="Código IBGE do município"><input value={ed.cod_municipio} onChange={u('cod_municipio')} /></Field>
        <Field label="UF"><input value={ed.uf} maxLength={2} onChange={(e) => setEd((x) => ({ ...x, uf: e.target.value.toUpperCase() }))} /></Field>
      </div>
      {ed.id && <Historico id={ed.id} />}
    </Modal>
  )
}

// projetos ainda sem cliente: liga com um clique (ou cadastra o cliente a partir do nome do projeto)
function SemVinculo({ clientes, mudou }) {
  const [lista, setLista] = useState(null), [novo, setNovo] = useState(null), [erro, setErro] = useState('')
  const load = () => api('fiscal/tomadores/sem-vinculo').then(setLista).catch((e) => setErro(e.message))
  useEffect(() => { load() }, [clientes.length]) // eslint-disable-line
  async function ligar(p, cid) {
    try { await api('fiscal/tomadores/vincular', { method: 'POST', body: { tab: p.tab, ref: p.id, cliente_id: cid } }); load(); mudou() } catch (e) { setErro(e.message) }
  }
  if (!lista) return null
  return <div className="card">
    <h2>Projetos sem cliente ligado · {lista.length}</h2>
    <div className="sub">Escolha o cliente do cadastro ou cadastre a partir do nome do projeto. Os que tinham o nome igual a um cliente já foram ligados sozinhos.</div>
    {erro && <div className="err">{erro}</div>}
    {lista.length === 0 ? <div className="muted">Todos os projetos estão ligados.</div>
      : <div className="tablewrap" style={{ maxHeight: 420 }}><table className="t"><thead><tr><th>Data</th><th>Projeto</th><th>Tipo</th><th>Nome no projeto</th><th className="num">Valor</th><th style={{ width: 320 }}>Cliente do cadastro</th></tr></thead><tbody>
        {lista.map((p) => <tr key={p.tab + p.id}><td>{dateBR(p.data)}</td><td>{p.codigo}</td><td>{p.tipo}</td><td>{p.cliente}</td><td className="num">{brl(p.valor)}</td>
          <td><div className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
            <select value="" onChange={(e) => e.target.value && ligar(p, Number(e.target.value))} style={{ flex: 1, minWidth: 0 }}><option value="">Escolher…</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select>
            <button className="btn sm" onClick={() => setNovo(p)}>+ Cadastrar</button></div></td></tr>)}
      </tbody></table></div>}
    {novo && <ClienteModal c={{ nome: String(novo.cliente || '').replace(/\s*\([^)]*\)\s*$/, '') }} onClose={() => setNovo(null)}
      onSalvo={async (m, id) => { const p = novo; setNovo(null); if (id) await ligar(p, id); mudou(m) }} />}
  </div>
}

export default function Clientes() {
  const [lista, setLista] = useState([]), [todos, setTodos] = useState([]), [q, setQ] = useState(''), [ed, setEd] = useState(null), [pagina, setPagina] = useState(0)
  const [toast, setToast] = useToast()
  const load = () => api(`fiscal/tomadores?todos=1&q=${encodeURIComponent(q)}`).then(setLista)
  const loadTodos = () => api('fiscal/tomadores?todos=1').then(setTodos)
  useEffect(() => { setPagina(0); const t = setTimeout(load, 200); return () => clearTimeout(t) }, [q]) // eslint-disable-line
  useEffect(() => { loadTodos() }, [])
  const mudou = (m) => { if (m) setToast(m); load(); loadTodos() }
  return (
    <div className="rel-pagina">
      <div className="card">
        <div className="row"><h2 style={{ margin: 0 }}>Clientes</h2><span className="spacer" />
          <input type="search" placeholder="Buscar por nome ou CPF/CNPJ…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 260 }} />
          <button className="btn gold" onClick={() => setEd({})}>+ Novo cliente</button></div>
        <div className="sub" style={{ margin: '6px 0 10px' }}>Dados que a nota fiscal usa. Digite o CPF/CNPJ e o CEP: o resto vem preenchido. Clique no cliente para ver o histórico de projetos e serviços.</div>
        <div className="tablewrap"><table className="t"><thead><tr><th>ID</th><th>Nome</th><th>CPF/CNPJ</th><th>Cidade</th><th>E-mail</th><th>Telefone</th><th>Atualizado</th></tr></thead><tbody>
          {lista.slice(pagina * 50, pagina * 50 + 50).map((c) => <tr key={c.id} className="click" onClick={() => setEd(c)}><td><b>{String(c.id).padStart(5, '0')}</b></td><td>{nomeExibicao(c.nome)}</td><td>{fmtDoc(c.cpf_cnpj || '')}</td><td>{c.municipio ? `${c.municipio}/${c.uf || ''}` : ''}</td><td>{c.email}</td><td>{c.telefone}</td><td>{dateBR((c.atualizado_em || '').slice(0, 10))}</td></tr>)}
          {lista.length === 0 && <tr><td colSpan={7} className="muted" style={{ padding: 14 }}>Nenhum cliente encontrado.</td></tr>}
        </tbody></table></div>
        {lista.length > 50 && <div className="row" style={{ marginTop: 8, gap: 8, alignItems: 'center' }}>
          <button className="btn sm" disabled={pagina === 0} onClick={() => setPagina(pagina - 1)}>Anterior</button>
          <span className="muted">{pagina * 50 + 1}–{Math.min(lista.length, pagina * 50 + 50)} de {lista.length} clientes</span>
          <button className="btn sm" disabled={(pagina + 1) * 50 >= lista.length} onClick={() => setPagina(pagina + 1)}>Próxima</button>
        </div>}
      </div>
      <SemVinculo clientes={todos} mudou={mudou} />
      {ed && <ClienteModal c={ed} onClose={() => setEd(null)} onSalvo={(m) => { setEd(null); mudou(m) }} />}
      {toast}
    </div>
  )
}
