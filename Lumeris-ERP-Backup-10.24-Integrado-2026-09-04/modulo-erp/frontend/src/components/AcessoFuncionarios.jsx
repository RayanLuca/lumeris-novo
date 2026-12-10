import { useEffect, useMemo, useState } from 'react'
import { api, dateBR } from '../lib'
import { Badge, Field, Modal, useToast } from './ui'

// Quadro de acessos (8/12/2026). Parâmetros › Acesso pela rede. Uma tabela com as pessoas nas linhas e as abas nas colunas:
// cada clique na célula passa por Editar → Ver → sem acesso. Três níveis: acesso total (tudo), gestor de área (vê e mexe nos
// dados da equipe dele) e colaborador (só o que é dele). Modelos prontos marcam as abas de um perfil de uma vez.
// O servidor confere cada rota (acesso_usuarios.py): aba "só ver" deixa passar só as leituras.

const NIVEL_ROT = { total: 'Acesso total', gestor: 'Gestor de área', colaborador: 'Colaborador' }
const NIVEL_TOM = { total: 'ok', gestor: 'warn', colaborador: '' }

const estado = (x, k) => (x.abas.includes(k) ? (x.abas_ver.includes(k) ? 'ver' : 'editar') : '')
function ciclar(x, k) {
  const e = estado(x, k)
  if (!e) return { ...x, abas: [...x.abas, k], abas_ver: x.abas_ver.filter((a) => a !== k) }
  if (e === 'editar') return { ...x, abas_ver: [...x.abas_ver, k] }
  return { ...x, abas: x.abas.filter((a) => a !== k), abas_ver: x.abas_ver.filter((a) => a !== k) }
}
const alternaFuncao = (x, f) => ({ ...x, funcoes: x.funcoes.includes(f) ? x.funcoes.filter((a) => a !== f) : [...x.funcoes, f] })
const doModelo = (x, m) => ({ ...x, abas: [...m.abas], abas_ver: [...m.abas_ver], funcoes: [...m.funcoes], perfil: m.nome })

function Celula({ e, onClick, travada }) {
  if (travada) return <td className="qa-c tudo" title="Acesso total">•</td>
  return <td className={`qa-c ${e}`} onClick={onClick} title={e === 'editar' ? 'Ver e editar (clique: só ver)' : e === 'ver' ? 'Só ver (clique: tirar)' : 'Sem acesso (clique: ver e editar)'}>
    {e === 'editar' ? 'E' : e === 'ver' ? 'V' : ''}</td>
}

// tabela de abas × linhas (pessoas ou modelos)
function Matriz({ d, linhas, rotulo, travada, onMuda, mudou }) {
  const grupos = useMemo(() => {
    const g = []
    d.abas.forEach((a) => { const u = g[g.length - 1]; if (u && u.nome === a.grupo) u.n++; else g.push({ nome: a.grupo, n: 1 }) })
    return g
  }, [d.abas])
  return (
    <div className="tablewrap qa-wrap"><table className="t qa">
      <thead>
        <tr><th className="qa-nome" rowSpan={2} />{grupos.map((g) => <th key={g.nome} colSpan={g.n} className="qa-g">{g.nome}</th>)}
          <th colSpan={d.funcoes.length} className="qa-g qa-f">Funções especiais</th></tr>
        <tr>{d.abas.map((a) => <th key={a.chave} className="qa-v"><span>{a.rotulo}</span></th>)}
          {d.funcoes.map((f) => <th key={f.chave} className="qa-v qa-f"><span>{f.rotulo}</span></th>)}</tr>
      </thead>
      <tbody>
        {linhas.map((x) => (
          <tr key={x.id} className={mudou?.(x) ? 'qa-mudou' : ''}>
            <td className="qa-nome">{rotulo(x)}</td>
            {d.abas.map((a) => <Celula key={a.chave} e={estado(x, a.chave)} travada={travada?.(x)} onClick={() => onMuda(ciclar(x, a.chave))} />)}
            {d.funcoes.map((f) => travada?.(x) ? <td key={f.chave} className="qa-c tudo">•</td>
              : <td key={f.chave} className={`qa-c ${x.funcoes.includes(f.chave) ? 'editar' : ''}`} onClick={() => onMuda(alternaFuncao(x, f.chave))}>{x.funcoes.includes(f.chave) ? 'S' : ''}</td>)}
          </tr>
        ))}
        {linhas.length === 0 && <tr><td colSpan={d.abas.length + d.funcoes.length + 1} className="muted">Nada cadastrado.</td></tr>}
      </tbody>
    </table></div>
  )
}

// abas de uma pessoa (no formulário): mesma regra de clique, em lista por grupo
function AbasPessoa({ d, x, onMuda }) {
  const grupos = [...new Set(d.abas.map((a) => a.grupo))]
  return (
    <div className="acesso-abas qa-abas">
      {grupos.map((g) => (
        <div key={g} className="acesso-grupo">
          <div className="acesso-grupo-t">{g}</div>
          {d.abas.filter((a) => a.grupo === g).map((a) => {
            const e = estado(x, a.chave)
            return <div key={a.chave} className="qa-aba">
              <span className="qa-aba-t">{a.rotulo}</span>
              <span className="seg sm">{[['', 'Não'], ['ver', 'Ver'], ['editar', 'Editar']].map(([k, l]) =>
                <button key={k} type="button" className={e === k ? 'on' : ''} onClick={() => {
                  const base = { ...x, abas: x.abas.filter((c) => c !== a.chave), abas_ver: x.abas_ver.filter((c) => c !== a.chave) }
                  onMuda(k === '' ? base : { ...base, abas: [...base.abas, a.chave], abas_ver: k === 'ver' ? [...base.abas_ver, a.chave] : base.abas_ver })
                }}>{l}</button>)}</span></div>
          })}
        </div>
      ))}
      <div className="acesso-grupo">
        <div className="acesso-grupo-t">Funções especiais</div>
        {d.funcoes.map((f) => <label key={f.chave} className="row" style={{ gap: 6 }}>
          <input type="checkbox" checked={x.funcoes.includes(f.chave)} onChange={() => onMuda(alternaFuncao(x, f.chave))} /> {f.rotulo}</label>)}
      </div>
    </div>
  )
}

function Equipe({ d, x, onMuda }) {
  const outros = d.usuarios.filter((u) => u.id !== x.id && u.tipo === 'operacional')
  const areas = new Set((x.areas || []).map((a) => a.toLowerCase()))
  const daArea = (u) => !!u.area && areas.has(u.area.toLowerCase())
  const dentro = (u) => (daArea(u) && !x.equipe_menos.includes(u.id)) || x.equipe_mais.includes(u.id)
  const alterna = (u) => {
    if (daArea(u)) onMuda({ ...x, equipe_menos: x.equipe_menos.includes(u.id) ? x.equipe_menos.filter((i) => i !== u.id) : [...x.equipe_menos, u.id] })
    else onMuda({ ...x, equipe_mais: x.equipe_mais.includes(u.id) ? x.equipe_mais.filter((i) => i !== u.id) : [...x.equipe_mais, u.id] })
  }
  return <>
    <div className="sub" style={{ margin: '12px 0 6px' }}>Área que comanda. Todos os da área, pelo cadastro de funcionários, entram na equipe; dá para tirar ou acrescentar alguém abaixo.</div>
    <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
      {d.areas.length === 0 && <span className="muted">Nenhuma área no cadastro de funcionários.</span>}
      {d.areas.map((a) => <label key={a} className="row" style={{ gap: 6 }}>
        <input type="checkbox" checked={(x.areas || []).includes(a)} onChange={() => onMuda({ ...x, areas: (x.areas || []).includes(a) ? x.areas.filter((c) => c !== a) : [...(x.areas || []), a] })} /> {a}</label>)}
    </div>
    <div className="sub" style={{ margin: '12px 0 6px' }}>Equipe ({outros.filter(dentro).length})</div>
    <div className="qa-equipe">
      {outros.length === 0 && <span className="muted">Ainda não há outros acessos para pôr na equipe.</span>}
      {outros.map((u) => <label key={u.id} className="qa-membro">
        <input type="checkbox" checked={dentro(u)} onChange={() => alterna(u)} /><span>{u.nome}</span>
        <span className="muted">{u.area || 'sem área'}{daArea(u) ? '' : x.equipe_mais.includes(u.id) ? ' · acrescentado' : ''}</span></label>)}
    </div>
  </>
}

const VAZIO = { abas: [], abas_ver: [], funcoes: [], areas: [], equipe_mais: [], equipe_menos: [], perfil: '' }

function Pessoa({ d, inicial, admin, onClose, onFeito }) {
  const novo = !inicial
  const [quem, setQuem] = useState(inicial ? '' : String(d.funcionarios[0]?.id ?? 'fora'))
  const [nome, setNome] = useState('')
  const [x, setX] = useState(inicial ? { ...VAZIO, ...inicial } : { ...VAZIO, id: 0, nivel: 'colaborador' })
  const [erro, setErro] = useState(''), [busy, setBusy] = useState(false)
  const nivel = x.nivel
  const podeTotal = admin || (inicial && inicial.nivel === 'total')
  async function salvar() {
    setErro(''); setBusy(true)
    const body = { nivel, abas: x.abas, abas_ver: x.abas_ver, funcoes: x.funcoes, areas: x.areas, equipe_mais: x.equipe_mais,
      equipe_menos: x.equipe_menos, perfil: x.perfil || null }
    try {
      if (novo) onFeito(await api('acesso/usuarios', { method: 'POST', body: { ...body, ...(quem === 'fora' ? { nome } : { func_id: Number(quem) }) } }))
      else { await api(`acesso/usuarios/${inicial.id}`, { method: 'PUT', body }); onFeito(null) }
    } catch (e) { setErro(e.message) }
    setBusy(false)
  }
  const podeSalvar = !busy && (nivel === 'total' || x.abas.length > 0) && (!novo || quem !== 'fora' || nome.trim().length >= 3)
  return (
    <Modal title={novo ? 'Novo acesso' : `Acesso de ${inicial.nome}`} onClose={onClose} wide
      footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={!podeSalvar} onClick={salvar}>{novo ? 'Criar e gerar senha' : 'Salvar'}</button></>}>
      {erro && <div className="err" style={{ marginBottom: 10 }}>{erro}</div>}
      <div className="fields">
        {novo && <Field label="Pessoa">
          <select value={quem} onChange={(e) => setQuem(e.target.value)}>
            {d.funcionarios.map((f) => <option key={f.id} value={f.id}>{f.nome}{f.funcao ? ` · ${f.funcao}` : ''}{f.area ? ` (${f.area})` : ''}</option>)}
            <option value="fora">Outra pessoa, fora do cadastro de funcionários</option>
          </select>
        </Field>}
        {novo && quem === 'fora' && <Field label="Nome"><input value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome e sobrenome" /></Field>}
        <Field label="Nível">
          <select value={nivel} onChange={(e) => setX({ ...x, nivel: e.target.value })} disabled={inicial?.nivel === 'total' && !admin}>
            {podeTotal && <option value="total">Acesso total: vê e mexe em tudo, e libera os acessos</option>}
            <option value="gestor">Gestor de área: vê e mexe em tudo da equipe dele</option>
            <option value="colaborador">Colaborador: só o que é dele</option>
          </select>
        </Field>
        {nivel !== 'total' && <Field label="Modelo pronto">
          <select value="" onChange={(e) => { const m = d.perfis.find((p) => String(p.id) === e.target.value); if (m) setX(doModelo(x, m)) }}>
            <option value="">{x.perfil ? `Usando: ${x.perfil} (escolha para trocar)` : 'Escolha para marcar as abas de uma vez'}</option>
            {d.perfis.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
          </select>
        </Field>}
      </div>
      {nivel === 'total'
        ? <div className="sub" style={{ marginTop: 12 }}>Acesso total usa todas as telas e libera os acessos dos outros. Só o computador principal dá ou tira este nível. A configuração do acesso pela rede e o certificado continuam só no computador principal.</div>
        : <>
          {nivel === 'gestor' && <Equipe d={d} x={x} onMuda={setX} />}
          <div className="sub" style={{ margin: '14px 0 6px' }}>Abas: <b>Editar</b> vê e grava; <b>Ver</b> só consulta (o servidor recusa gravar). Parâmetros, Dados e backup e Configuração fiscal ficam só com acesso total.</div>
          <AbasPessoa d={d} x={x} onMuda={setX} />
        </>}
    </Modal>
  )
}

function Modelos({ d, onMudou, setToast }) {
  const [linhas, setLinhas] = useState(d.perfis)
  const [mud, setMud] = useState({})
  useEffect(() => { setLinhas(d.perfis); setMud({}) }, [d.perfis])
  const muda = (m) => { setLinhas((ls) => ls.map((l) => (l.id === m.id ? m : l))); setMud((x) => ({ ...x, [m.id]: true })) }
  async function salvar() {
    try {
      for (const m of linhas.filter((l) => mud[l.id])) await api(`acesso/perfis/${m.id}`, { method: 'PUT', body: m })
      setToast('Modelos salvos. Quem já usa um modelo não muda sozinho: aplique de novo na pessoa, se quiser.'); onMudou()
    } catch (e) { setToast(e.message) }
  }
  async function novo() {
    const nome = window.prompt('Nome do modelo (ex.: Vendedor, Financeiro):')
    if (!nome) return
    try { await api('acesso/perfis', { method: 'POST', body: { nome, abas: [], abas_ver: [], funcoes: [] } }); onMudou() } catch (e) { setToast(e.message) }
  }
  async function excluir(m) {
    if (!window.confirm(`Excluir o modelo ${m.nome}? Quem já tem as abas dele continua com elas.`)) return
    try { await api(`acesso/perfis/${m.id}`, { method: 'DELETE' }); onMudou() } catch (e) { setToast(e.message) }
  }
  const n = Object.keys(mud).length
  return <>
    <div className="row" style={{ margin: '10px 0' }}>
      <span className="sub">Um modelo marca as abas de um perfil de uma vez, no novo acesso ou na pessoa. Depois dá para ajustar pessoa por pessoa.</span>
      <span className="spacer" /><button className="btn" onClick={novo}>Novo modelo</button>
      <button className="btn pri" disabled={!n} onClick={salvar} style={{ marginLeft: 8 }}>Salvar modelos{n ? ` (${n})` : ''}</button>
    </div>
    <Matriz d={d} linhas={linhas} onMuda={muda} mudou={(m) => mud[m.id]}
      rotulo={(m) => <div className="row" style={{ gap: 6 }}><b>{m.nome}</b><span className="spacer" /><button className="link" onClick={() => excluir(m)}>Excluir</button></div>} />
  </>
}

export default function AcessoFuncionarios({ admin }) {
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  const [linhas, setLinhas] = useState([]), [mud, setMud] = useState({})
  const [form, setForm] = useState(null)              // null | 'novo' | usuário em edição
  const [senha, setSenha] = useState(null)            // { usuario, senha } recém-gerada: aparece só agora
  const [aba, setAba] = useState('pessoas'), [busca, setBusca] = useState(''), [filtroNivel, setFiltroNivel] = useState('')
  const [toast, setToast] = useToast()
  const load = () => api('acesso/usuarios').then((r) => { setD(r); setLinhas(r.usuarios); setMud({}); setErro('') }).catch((e) => setErro(e.message))
  useEffect(() => { load() }, [])
  async function novaSenha(u) {
    if (!window.confirm(`Gerar uma senha nova para ${u.nome}? A senha atual deixa de valer e a pessoa troca no próximo acesso.`)) return
    try { setSenha(await api(`acesso/usuarios/${u.id}/senha`, { method: 'POST', body: {} })); load() } catch (e) { setToast(e.message) }
  }
  async function remover(u) {
    if (!window.confirm(`Remover o acesso de ${u.nome}? A pessoa deixa de conseguir entrar pela rede.`)) return
    try { await api(`acesso/usuarios/${u.id}`, { method: 'DELETE' }); setToast('Acesso removido.'); load() } catch (e) { setToast(e.message) }
  }
  async function salvarQuadro() {
    try {
      for (const u of linhas.filter((l) => mud[l.id])) {
        await api(`acesso/usuarios/${u.id}`, { method: 'PUT', body: { abas: u.abas, abas_ver: u.abas_ver, funcoes: u.funcoes } })
      }
      setToast('Acessos salvos. Quem estava conectado entra de novo.'); load()
    } catch (e) { setToast(e.message) }
  }
  if (erro) return <div className="card"><div className="err">{erro}</div></div>
  if (!d) return null
  const mexe = (u) => admin || u.nivel !== 'total'
  const q = busca.trim().toLowerCase()
  const vis = linhas.filter((u) => (!q || `${u.nome} ${u.area}`.toLowerCase().includes(q)) && (!filtroNivel || u.nivel === filtroNivel))
  const n = Object.keys(mud).length
  const muda = (u) => { setLinhas((ls) => ls.map((l) => (l.id === u.id ? u : l))); setMud((x) => ({ ...x, [u.id]: true })) }
  const rotulo = (u) => (
    <div className="qa-pessoa">
      <button className="link" onClick={() => mexe(u) && setForm(u)} title="Nível, equipe, modelo, senha"><b>{u.nome}</b></button>
      <div className="row" style={{ gap: 4, flexWrap: 'wrap' }}>
        <Badge tone={NIVEL_TOM[u.nivel]}>{NIVEL_ROT[u.nivel]}</Badge>
        {u.area && <span className="muted">{u.area}</span>}
        {!u.funcionario_ativo ? <Badge tone="bad">Desligado</Badge> : u.bloqueado ? <Badge tone="bad">Bloqueado</Badge> : u.trocar_senha ? <Badge tone="warn">Senha provisória</Badge> : null}
      </div>
      {u.nivel === 'gestor' && <div className="muted qa-eq" title={u.equipe.join(', ')}>Equipe: {u.equipe.length ? u.equipe.join(', ') : 'ninguém ainda'}</div>}
      {mexe(u) && <div className="qa-acoes"><button className="link" onClick={() => novaSenha(u)}>Gerar senha</button> · <button className="link" onClick={() => remover(u)}>Remover</button>
        {u.ultimo_acesso && <span className="muted"> · entrou {dateBR(u.ultimo_acesso)}</span>}</div>}
    </div>
  )
  return (
    <div className="card">
      <div className="row"><h2 style={{ margin: 0 }}>Quadro de acessos</h2><span className="spacer" />
        <button className="btn pri" onClick={() => setForm('novo')}>Novo acesso</button></div>
      <div className="sub" style={{ marginTop: 6 }}>Clique na célula para trocar: <b>E</b> vê e edita, <b>V</b> só vê, vazio sem acesso. Clique no nome para o nível, a equipe do gestor e os modelos prontos. Cada pessoa entra com o próprio usuário; a senha de 8 números gerada aqui é provisória e 5 senhas erradas seguidas bloqueiam o usuário.</div>
      {senha && <div className="note info" style={{ marginTop: 12 }}>
        Usuário <b>{senha.usuario}</b>, senha provisória <code style={{ fontSize: 16 }}>{senha.senha}</code>. Anote e entregue à pessoa: ela não aparece de novo. <button className="link" onClick={() => setSenha(null)}>Fechar</button>
      </div>}
      <div className="row" style={{ gap: 8, margin: '12px 0', flexWrap: 'wrap' }}>
        <span className="seg"><button className={aba === 'pessoas' ? 'on' : ''} onClick={() => setAba('pessoas')}>Pessoas</button>
          <button className={aba === 'modelos' ? 'on' : ''} onClick={() => setAba('modelos')}>Modelos prontos</button></span>
        {aba === 'pessoas' && <>
          <input placeholder="Buscar nome ou área" value={busca} onChange={(e) => setBusca(e.target.value)} style={{ width: 200 }} />
          <select value={filtroNivel} onChange={(e) => setFiltroNivel(e.target.value)}><option value="">Todos os níveis</option>
            {d.niveis.map((x) => <option key={x.chave} value={x.chave}>{x.rotulo}</option>)}</select>
          <span className="spacer" />
          {n > 0 && <button className="btn" onClick={() => { setLinhas(d.usuarios); setMud({}) }}>Desfazer</button>}
          <button className="btn pri" disabled={!n} onClick={salvarQuadro}>Salvar alterações{n ? ` (${n})` : ''}</button>
        </>}
      </div>
      {aba === 'pessoas'
        ? <Matriz d={d} linhas={vis} rotulo={rotulo} travada={(u) => u.nivel === 'total' || !mexe(u)} onMuda={muda} mudou={(u) => mud[u.id]} />
        : <Modelos d={d} onMudou={load} setToast={setToast} />}
      {form && <Pessoa d={d} admin={admin} inicial={form === 'novo' ? null : form} onClose={() => setForm(null)}
        onFeito={(r) => { setForm(null); if (r) setSenha(r); else setToast('Acesso salvo. Se a pessoa estava conectada, ela entra de novo.'); load() }} />}
      {toast}
    </div>
  )
}
