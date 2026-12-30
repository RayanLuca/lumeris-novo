// CRM › Dados (30/12/2026): um campo só para achar o cliente ou preencher, cidade com sugestão e aviso de negociação repetida.
import { useEffect, useMemo, useRef, useState } from 'react'
import { api, enderecoPorCep, preencherCnpj } from '../lib'
import { docBR, docValido, reconhecer } from '../lib/reconhecer.mjs'
import MUNICIPIOS from '../lib/municipiosSP'

const chave = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
export const cidadeCerta = (v) => MUNICIPIOS.find((m) => chave(m) === chave(v)) || String(v || '').trim()
const cidadesDe = (v, n = 6) => {
  const q = chave(v); if (q.length < 2) return []
  return [...MUNICIPIOS.filter((m) => chave(m).startsWith(q)), ...MUNICIPIOS.filter((m) => !chave(m).startsWith(q) && chave(m).includes(q))].slice(0, n)
}
/** Endereço do CEP nos campos da oportunidade; `erro` quando não achou. */
export async function camposDoCep(cep) {
  const r = await enderecoPorCep(cep)
  if (r.erro || !r.municipio) return { erro: r.erro ? `CEP: ${r.erro}` : '' }
  return { campos: { cep: r.cep, cidade: cidadeCerta(r.municipio), uf: r.uf || '', ...(r.logradouro ? { logradouro: r.logradouro } : {}), ...(r.bairro ? { bairro: r.bairro } : {}) } }
}

// lista de sugestões com setas e Enter; o botão usa onMouseDown para agir antes de o campo perder o foco
function Lista({ id, itens, ativo }) {
  return <div className="sug" id={id} role="listbox">{itens.map((x, i) => <button key={x.k} type="button" role="option" aria-selected={i === ativo} tabIndex={-1} className={i === ativo ? 'on' : ''}
    onMouseDown={(e) => { e.preventDefault(); x.faz() }}><b>{x.t}</b>{x.s && <span>{x.s}</span>}{x.n && <em>{x.n}</em>}</button>)}</div>
}
function useSetas(itens, fechar) {
  const [ativo, setAtivo] = useState(0)
  useEffect(() => setAtivo(0), [itens.length, itens[0]?.k])
  const tecla = (e) => {
    if (e.key === 'Escape') { fechar(); return }
    if (!itens.length) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAtivo((a) => (a + (e.key === 'ArrowDown' ? 1 : itens.length - 1)) % itens.length) }
    else if (e.key === 'Enter') { e.preventDefault(); itens[ativo]?.faz() }
  }
  return [ativo, tecla]
}

const ROTULO = { telefone: 'telefone', email: 'e-mail', cpf_cnpj: 'CPF/CNPJ', cep: 'CEP', nome: 'nome' }
const descreve = (n) => (n.outro ? `Em negociação com ${n.vendedor}` : `Em negociação: ${[n.codigo, n.etapa, n.vendedor].filter(Boolean).join(', ')}`)

/** `usarCliente(c)` só na oportunidade nova; `preencher(campos)` grava; `abrir(id)` vai para a negociação que já existe. */
export function BuscaUnica({ o, preencher, usarCliente, abrir }) {
  const nova = !o.id
  const [q, setQ] = useState(''), [achados, setAchados] = useState(null), [aberto, setAberto] = useState(false), [ocupado, setOcupado] = useState(''), [aviso, setAviso] = useState('')
  const pedido = useRef(0), r = useMemo(() => reconhecer(q), [q]), cnpj = String(r.cpf_cnpj || '').length === 18
  useEffect(() => {
    const n = ++pedido.current
    if (!nova || q.trim().length < 2 || r.cep) { setAchados(null); return undefined }
    // com telefone ou documento no meio do texto, procura por ele: é mais certo que o nome
    const termo = (!r.duvida && (r.cpf_cnpj || r.telefone)) || r.nome || r.telefone || r.email || q
    const t = setTimeout(() => api(`crm/oportunidades/procurar?q=${encodeURIComponent(termo)}`).then((x) => { if (n === pedido.current) setAchados(x) }).catch(() => { if (n === pedido.current) setAchados(null) }), 220)
    return () => clearTimeout(t)
  }, [q]) // eslint-disable-line
  const limpar = () => { setQ(''); setAchados(null); setAberto(false) }
  async function usar(c) {
    limpar(); setAviso('')
    const { cep, nome, duvida, ...resto } = c, campos = { ...resto, ...(nome && nova ? { cliente_nome: nome } : {}) }
    setOcupado(cep || String(c.cpf_cnpj || '').length === 18 ? 'Buscando os dados…' : '')
    try {
      if (cep) { const x = await camposDoCep(cep); if (x.erro) setAviso(x.erro); Object.assign(campos, x.campos || { cep }) }
      if (String(campos.cpf_cnpj || '').length === 18) {
        const x = await preencherCnpj({}, campos.cpf_cnpj)
        if (x.erro) setAviso(`CNPJ: ${x.erro}`)
        const d = x.dados
        if (d) for (const [k, v] of Object.entries({ ...(nova ? { cliente_nome: d.razao } : {}), telefone: d.telefone, email: d.email, cep: d.cep, logradouro: d.logradouro, endereco_numero: d.numero, bairro: d.bairro, cidade: cidadeCerta(d.municipio), uf: d.uf })) if (v && !campos[k] && !String(o[k] || '').trim()) campos[k] = v
      }
      await preencher(campos)
    } finally { setOcupado('') }
  }
  const itens = []
  if (q.trim().length >= 2) {
    for (const c of achados?.clientes || []) {
      const minha = c.negociacoes.find((n) => !n.outro), outra = c.negociacoes.find((n) => n.outro)
      if (minha) itens.push({ k: `n${minha.id}`, t: `Abrir a negociação de ${c.nome}`, s: [minha.codigo, minha.etapa, minha.vendedor].filter(Boolean).join(', '), faz: () => abrir(minha.id) })
      itens.push({ k: `c${c.id}`, t: minha ? `Nova oportunidade para ${c.nome}` : c.nome, s: [c.telefone, c.cidade, docBR(c.cpf_cnpj)].filter(Boolean).join(', '), n: !minha && outra ? descreve(outra) : '', faz: () => { limpar(); usarCliente(c) } })
    }
    for (const n of achados?.negociacoes || []) itens.push({ k: `s${n.id}`, t: `Abrir a negociação de ${n.cliente_nome}`, s: [n.codigo, n.etapa, n.vendedor].filter(Boolean).join(', '), faz: () => abrir(n.id) })
    const partes = Object.keys(ROTULO).filter((k) => r[k] && (k !== 'nome' || nova))
    if (r.duvida) { itens.push({ k: 'tel', t: `Usar como telefone: ${r.telefone}`, faz: () => usar({ telefone: r.telefone }) }, { k: 'doc', t: `Usar como CPF: ${r.cpf_cnpj}`, faz: () => usar({ cpf_cnpj: r.cpf_cnpj }) }) }
    else if (cnpj) itens.push({ k: 'cnpj', t: `Preencher pelo CNPJ ${r.cpf_cnpj}`, s: nova ? 'Nome, telefone e endereço da Receita' : 'Completa o que está vazio', faz: () => usar(r) })
    else if (partes.length > 1) itens.push({ k: 'varios', t: `Preencher ${partes.map((k) => ROTULO[k]).join(', ')}`, s: partes.map((k) => r[k]).join(', '), faz: () => usar(r) })
    else if (r.cep) itens.push({ k: 'cep', t: `Buscar o endereço do CEP ${r.cep}`, faz: () => usar(r) })
    else if (partes.length === 1 && r[partes[0]] && partes[0] !== 'nome') itens.push({ k: partes[0], t: `Usar como ${ROTULO[partes[0]]}: ${r[partes[0]]}`, faz: () => usar(r) })
    else if (nova && r.nome && /\p{L}{2}/u.test(r.nome)) itens.push({ k: 'novo', t: `Cliente novo: ${r.nome}`, faz: () => usar(r) })
    if (!nova && partes.length === 0) for (const m of cidadesDe(q, 4)) itens.push({ k: `m${m}`, t: `Cidade: ${m}`, faz: () => usar({ cidade: m }) })
  }
  const [ativo, tecla] = useSetas(aberto ? itens : [], () => setAberto(false)), mostra = aberto && itens.length > 0
  return <div className="busca-unica">
    <label htmlFor="buscaUnica">{nova ? 'Comece pelo cliente' : 'Preencher rápido'}</label>
    <div className="sug-caixa"><input id="buscaUnica" type="text" autoFocus={nova && !o.cliente_nome} autoComplete="off" role="combobox" aria-expanded={mostra} aria-controls="sugBusca" value={q}
      placeholder={nova ? 'Nome, telefone, CPF/CNPJ ou CEP' : 'Telefone, e-mail, CPF/CNPJ, CEP ou cidade. Pode colar tudo junto'}
      onChange={(e) => { setQ(e.target.value); setAberto(true) }} onFocus={() => setAberto(true)} onBlur={() => setAberto(false)} onKeyDown={tecla} />
      {mostra && <Lista id="sugBusca" itens={itens} ativo={ativo} />}</div>
    {ocupado && <small className="muted" role="status">{ocupado}</small>}{aviso && <small className="busca-erro" role="alert">{aviso}</small>}
  </div>
}

export function CampoCidade({ valor, digitar, gravar, cepAchado }) {
  const [aberto, setAberto] = useState(false)
  const itens = useMemo(() => cidadesDe(valor).filter((m) => m !== valor).map((m) => ({ k: m, t: m, faz: () => { setAberto(false); gravar({ cidade: m }) } })), [valor]) // eslint-disable-line
  const [ativo, tecla] = useSetas(aberto ? itens : [], () => setAberto(false)), mostra = aberto && itens.length > 0
  async function saiu(e) {
    setAberto(false)
    const v = e.target.value
    if (/^\s*\d{5}-?\d{3}\s*$/.test(v)) { cepAchado(v); return }
    gravar({ cidade: cidadeCerta(v) })
  }
  return <div className="sug-caixa"><input value={valor || ''} autoComplete="off" role="combobox" aria-expanded={mostra} aria-label="Cidade" onChange={(e) => { digitar('cidade', e.target.value); setAberto(true) }} onBlur={saiu} onKeyDown={tecla} />
    {mostra && <Lista id="sugCidade" itens={itens} ativo={ativo} />}</div>
}

/** Negociação ou cadastro repetido. Não bloqueia: mostra e oferece abrir o que já existe. */
export function AvisoRepetido({ o, usarCliente, abrir }) {
  const [r, setR] = useState(null), [visto, setVisto] = useState('')
  const alvo = JSON.stringify([o.id || '', o.cliente_id || '', o.cliente_nome || '', docValido(o.cpf_cnpj) ? o.cpf_cnpj : '', o.telefone || ''])
  useEffect(() => {
    const [exceto, cliente_id, nome, cpf_cnpj, telefone] = JSON.parse(alvo)
    if (!cliente_id && !nome && !cpf_cnpj && !telefone) { setR(null); return undefined }
    let vivo = true
    const t = setTimeout(() => api(`crm/oportunidades/repetidos?${new URLSearchParams({ exceto, cliente_id, nome, cpf_cnpj, telefone })}`).then((x) => vivo && setR(x)).catch(() => vivo && setR(null)), 500)
    return () => { vivo = false; clearTimeout(t) }
  }, [alvo])
  if (!r || visto === alvo || (!r.negociacoes.length && !r.cadastros.length)) return null
  return <div className="note warn rep-aviso" role="status"><div>
    {r.negociacoes.map((n, i) => <div key={n.id || `o${i}`}>{n.outro ? <>Este cliente já está em negociação com <b>{n.vendedor}</b>.</> : <>Já existe uma negociação de <b>{n.cliente_nome}</b>: {[n.codigo, n.etapa, n.vendedor].filter(Boolean).join(', ')}. <button type="button" className="link" onClick={() => abrir(n.id)}>abrir a que já existe</button></>}</div>)}
    {!o.id && r.negociacoes.every((n) => n.outro) && r.cadastros.map((c) => <div key={c.id}>Já existe no cadastro: <b>{c.nome}</b>{c.cidade ? `, ${c.cidade}` : ''}. <button type="button" className="link" onClick={() => usarCliente(c)}>usar este cadastro</button></div>)}
  </div><button type="button" className="link" onClick={() => setVisto(alvo)}>{o.id ? 'fechar' : 'é outro caso'}</button></div>
}
