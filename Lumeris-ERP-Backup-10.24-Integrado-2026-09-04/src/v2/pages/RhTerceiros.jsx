// RH e Pessoas › Terceiros (2/12/2026): empresas prestadoras e as pessoas delas, fora da folha. A validade do ASO, da
// NR-35 e da NR-10 só avisa (vencido / vence em até 30 dias). As pessoas ativas aparecem no App de campo.
import { useEffect, useState } from 'react'
import { api, dateBR, preencherCnpj } from '../lib'
import { Badge, Field, Modal, useToast } from '../components/ui'

const DOCS = [['aso_validade', 'ASO'], ['nr35_validade', 'NR-35'], ['nr10_validade', 'NR-10']]
const TOM = { vencido: 'bad', vencendo: 'warn', ok: 'ok' }
const fmtCpf = (v) => (v && v.length === 11 ? `${v.slice(0, 3)}.${v.slice(3, 6)}.${v.slice(6, 9)}-${v.slice(9)}` : v || '')
const fmtCnpj = (v) => (v && v.length === 14 ? `${v.slice(0, 2)}.${v.slice(2, 5)}.${v.slice(5, 8)}/${v.slice(8, 12)}-${v.slice(12)}` : v || '')

function Doc({ p, campo, rot }) {
  const sit = p.docs[rot], d = p[campo]
  if (!d) return <span className="muted">—</span>
  return <Badge tone={TOM[sit]}>{dateBR(d)}{sit === 'vencido' ? ' · vencido' : sit === 'vencendo' ? ' · vence logo' : ''}</Badge>
}

function PessoaModal({ p, empresas, funcoes, onClose, onSalvo }) {
  const [f, setF] = useState({ ativo: true, ...p, cpf: fmtCpf(p.cpf) }), [erro, setErro] = useState('')
  const u = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  async function salvar() {
    try { await api(p.id ? `pessoas/terceiros/${p.id}` : 'pessoas/terceiros', { method: p.id ? 'PUT' : 'POST', body: f }); onSalvo(p.id ? 'Terceiro salvo.' : 'Terceiro cadastrado.') }
    catch (e) { setErro(e.message) }
  }
  async function excluir() {
    if (!window.confirm(`Excluir ${p.nome} do cadastro?`)) return
    try { await api(`pessoas/terceiros/${p.id}`, { method: 'DELETE' }); onSalvo('Terceiro excluído.') } catch (e) { setErro(e.message) }
  }
  return <Modal wide title={p.id ? p.nome : 'Novo terceiro'} onClose={onClose}
    footer={<>{p.id && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={excluir}>Excluir</button>}
      <button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={!String(f.nome || '').trim()} onClick={salvar}>Salvar</button></>}>
    <div className="fields">
      <Field label="Nome"><input autoFocus value={f.nome || ''} onChange={u('nome')} /></Field>
      <Field label="CPF"><input value={f.cpf || ''} onChange={u('cpf')} placeholder="000.000.000-00" inputMode="numeric" /></Field>
      <Field label="Telefone"><input value={f.telefone || ''} onChange={u('telefone')} placeholder="(15) 99999-9999" inputMode="tel" /></Field>
      <Field label="Função"><input list="terc-funcoes" value={f.funcao || ''} onChange={u('funcao')} /><datalist id="terc-funcoes">{funcoes.map((x) => <option key={x} value={x} />)}</datalist></Field>
      <Field label="Empresa prestadora"><select value={f.empresa_id || ''} onChange={u('empresa_id')}>
        <option value="">— sem empresa (autônomo) —</option>{empresas.filter((e) => e.ativo || e.id === p.empresa_id).map((e) => <option key={e.id} value={e.id}>{e.razao}</option>)}</select></Field>
      <Field label="Situação"><label className="row" style={{ gap: 6 }}><input type="checkbox" checked={!!f.ativo} onChange={u('ativo')} /> ativo</label></Field>
    </div>
    <h3 style={{ margin: '14px 0 4px' }}>Validade dos documentos</h3>
    <div className="hint">Só para aviso na lista: vencido ou vencendo em até 30 dias. Não bloqueia nada.</div>
    <div className="fields" style={{ marginTop: 6 }}>
      {DOCS.map(([k, rot]) => <Field key={k} label={rot}><input type="date" value={f[k] || ''} onChange={u(k)} /></Field>)}
    </div>
    <Field label="Observação"><textarea rows={2} value={f.obs || ''} onChange={u('obs')} style={{ width: '100%', font: 'inherit' }} /></Field>
    {erro && <div className="err" style={{ marginTop: 8 }}>{erro}</div>}
  </Modal>
}

function EmpresaModal({ e, onClose, onSalvo }) {
  const [f, setF] = useState({ ativo: true, ...e, cnpj: fmtCnpj(e.cnpj) }), [erro, setErro] = useState('')
  const u = (k) => (ev) => setF({ ...f, [k]: ev.target.type === 'checkbox' ? ev.target.checked : ev.target.value })
  async function cnpjSaiu() {
    const r = await preencherCnpj(f, f.cnpj, { fantasia: null, cep: null, logradouro: null, numero: null, complemento: null, bairro: null, municipio: null, uf: null, cod_municipio: null, cnae: null })
    setF((x) => ({ ...r.obj, ...Object.fromEntries(Object.entries(x).filter(([, v]) => String(v ?? '').trim())) })); setErro(r.erro ? 'CNPJ: ' + r.erro : '')
  }
  async function salvar() {
    try { await api(e.id ? `pessoas/prestadoras/${e.id}` : 'pessoas/prestadoras', { method: e.id ? 'PUT' : 'POST', body: f }); onSalvo(e.id ? 'Empresa salva.' : 'Empresa cadastrada.') }
    catch (x) { setErro(x.message) }
  }
  async function excluir() {
    if (!window.confirm(`Excluir ${e.razao} do cadastro?`)) return
    try { await api(`pessoas/prestadoras/${e.id}`, { method: 'DELETE' }); onSalvo('Empresa excluída.') } catch (x) { setErro(x.message) }
  }
  return <Modal title={e.id ? e.razao : 'Nova empresa prestadora'} onClose={onClose}
    footer={<>{e.id && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={excluir}>Excluir</button>}
      <button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={!String(f.razao || '').trim()} onClick={salvar}>Salvar</button></>}>
    <div className="fields">
      <Field label="Razão social"><input autoFocus value={f.razao || ''} onChange={u('razao')} /></Field>
      <Field label="CNPJ"><input value={f.cnpj || ''} onChange={u('cnpj')} onBlur={cnpjSaiu} placeholder="preenche o resto" inputMode="numeric" /></Field>
      <Field label="Contato (nome)"><input value={f.contato || ''} onChange={u('contato')} /></Field>
      <Field label="Telefone"><input value={f.telefone || ''} onChange={u('telefone')} inputMode="tel" /></Field>
      <Field label="E-mail"><input type="email" value={f.email || ''} onChange={u('email')} /></Field>
      <Field label="Situação"><label className="row" style={{ gap: 6 }}><input type="checkbox" checked={!!f.ativo} onChange={u('ativo')} /> ativa</label></Field>
    </div>
    <Field label="Observação"><textarea rows={2} value={f.obs || ''} onChange={u('obs')} style={{ width: '100%', font: 'inherit' }} /></Field>
    {erro && <div className="err" style={{ marginTop: 8 }}>{erro}</div>}
  </Modal>
}

export default function Terceiros() {
  const [d, setD] = useState(null), [vista, setVista] = useState('pessoas'), [ed, setEd] = useState(null), [emp, setEmp] = useState('')
  const [inativos, setInativos] = useState(false)
  const [toast, setToast] = useToast()
  const load = () => api('pessoas/terceiros').then(setD).catch((e) => setToast(e.message))
  useEffect(() => { load() }, []) // eslint-disable-line
  if (!d) return toast
  const salvo = (m) => { setEd(null); setToast(m); load() }
  const pessoas = d.pessoas.filter((p) => (inativos || p.ativo) && (!emp || String(p.empresa_id || '') === emp))
  const nAtivos = d.pessoas.filter((p) => p.ativo).length
  const alertas = d.pessoas.filter((p) => p.ativo && p.alerta).length
  return <>
    <div className="row" style={{ marginBottom: 10, gap: 8, flexWrap: 'wrap' }}>
      <div className="seg"><button className={vista === 'pessoas' ? 'on' : ''} onClick={() => setVista('pessoas')}>Pessoas ({nAtivos})</button>
        <button className={vista === 'empresas' ? 'on' : ''} onClick={() => setVista('empresas')}>Empresas ({d.empresas.filter((e) => e.ativo).length})</button></div>
      {vista === 'pessoas' && <>
        <select value={emp} onChange={(e) => setEmp(e.target.value)}><option value="">Todas as empresas</option>
          {d.empresas.map((e) => <option key={e.id} value={e.id}>{e.razao}</option>)}</select>
        <label className="row" style={{ gap: 6 }}><input type="checkbox" checked={inativos} onChange={(e) => setInativos(e.target.checked)} /> mostrar inativos</label>
        {alertas > 0 && <Badge tone="warn">{alertas} com documento vencido ou vencendo</Badge>}</>}
      <span className="spacer" />
      <button className="btn gold" onClick={() => setEd(vista === 'pessoas' ? { tipo: 'p', x: {} } : { tipo: 'e', x: {} })}>{vista === 'pessoas' ? '+ Novo terceiro' : '+ Nova empresa'}</button>
    </div>
    <div className="muted" style={{ marginBottom: 8 }}>{vista === 'pessoas'
      ? 'Pessoas de empresas contratadas, fora da folha. Os ativos aparecem no App de campo para ganhar login.'
      : 'Empresas prestadoras de serviço. Cadastre a empresa antes e depois as pessoas dela.'}</div>
    {vista === 'pessoas' && <div className="tablewrap big"><table className="t">
      <thead><tr><th>Nome</th><th>Função</th><th>Empresa</th><th>Telefone</th>{DOCS.map(([k, r]) => <th key={k}>{r}</th>)}<th>Situação</th></tr></thead>
      <tbody>{pessoas.map((p) => <tr key={p.id} className="click" style={p.ativo ? null : { opacity: 0.55 }} onClick={() => setEd({ tipo: 'p', x: p })}>
        <td><b>{p.nome}</b></td><td>{p.funcao}</td><td>{p.empresa || <span className="muted">autônomo</span>}</td><td>{p.telefone}</td>
        {DOCS.map(([k, r]) => <td key={k}><Doc p={p} campo={k} rot={r} /></td>)}
        <td>{p.ativo ? <Badge tone="ok">ativo</Badge> : <Badge>inativo</Badge>}</td></tr>)}
        {pessoas.length === 0 && <tr><td colSpan={8} className="muted" style={{ padding: 14 }}>Nenhum terceiro cadastrado{emp ? ' nesta empresa' : ''}.</td></tr>}</tbody>
    </table></div>}
    {vista === 'empresas' && <div className="tablewrap big"><table className="t">
      <thead><tr><th>Razão social</th><th>CNPJ</th><th>Contato</th><th>Telefone</th><th>E-mail</th><th className="num">Pessoas ativas</th><th>Situação</th></tr></thead>
      <tbody>{d.empresas.map((e) => <tr key={e.id} className="click" style={e.ativo ? null : { opacity: 0.55 }} onClick={() => setEd({ tipo: 'e', x: e })}>
        <td><b>{e.razao}</b></td><td>{fmtCnpj(e.cnpj)}</td><td>{e.contato}</td><td>{e.telefone}</td><td>{e.email}</td>
        <td className="num">{e.pessoas_ativas}</td><td>{e.ativo ? <Badge tone="ok">ativa</Badge> : <Badge>inativa</Badge>}</td></tr>)}
        {d.empresas.length === 0 && <tr><td colSpan={7} className="muted" style={{ padding: 14 }}>Nenhuma empresa cadastrada.</td></tr>}</tbody>
    </table></div>}
    {ed?.tipo === 'p' && <PessoaModal p={ed.x} empresas={d.empresas} funcoes={d.funcoes} onClose={() => setEd(null)} onSalvo={salvo} />}
    {ed?.tipo === 'e' && <EmpresaModal e={ed.x} onClose={() => setEd(null)} onSalvo={salvo} />}
    {toast}
  </>
}
