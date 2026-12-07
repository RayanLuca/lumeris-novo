import { useEffect, useState } from 'react'
import { api, dateBR } from '../lib'
import { Badge, Field, Modal, useToast } from './ui'

// Parâmetros › Acesso pela rede › Acesso por funcionário (27/11/2026): o master escolhe a pessoa, marca as abas e gera a
// senha de 8 números (a pessoa troca no primeiro acesso). O servidor confere cada rota (acesso_usuarios.py).
// Só o computador principal cria ou altera um usuário master.

function Abas({ abas, marcadas, onChange }) {
  const grupos = [...new Set(abas.map((a) => a.grupo))]
  const alterna = (k) => onChange(marcadas.includes(k) ? marcadas.filter((x) => x !== k) : [...marcadas, k])
  return (
    <div className="acesso-abas">
      {grupos.map((g) => (
        <div key={g} className="acesso-grupo">
          <div className="acesso-grupo-t">{g}</div>
          {abas.filter((a) => a.grupo === g).map((a) => (
            <label key={a.chave} className="row" style={{ gap: 6 }}>
              <input type="checkbox" checked={marcadas.includes(a.chave)} onChange={() => alterna(a.chave)} /> {a.rotulo}
            </label>
          ))}
        </div>
      ))}
    </div>
  )
}

function Formulario({ d, inicial, admin, onClose, onFeito }) {
  const novo = !inicial
  const [quem, setQuem] = useState(inicial ? '' : String(d.funcionarios[0]?.id ?? 'fora'))
  const [nome, setNome] = useState('')
  const [tipo, setTipo] = useState(inicial?.tipo || 'operacional')
  const [abas, setAbas] = useState(inicial?.abas || [])
  const [erro, setErro] = useState(''), [busy, setBusy] = useState(false)
  async function salvar() {
    setErro(''); setBusy(true)
    try {
      if (novo) {
        const body = { tipo, abas, ...(quem === 'fora' ? { nome } : { func_id: Number(quem) }) }
        onFeito(await api('acesso/usuarios', { method: 'POST', body }))
      } else {
        await api(`acesso/usuarios/${inicial.id}`, { method: 'PUT', body: { tipo, abas } })
        onFeito(null)
      }
    } catch (e) { setErro(e.message) }
    setBusy(false)
  }
  const podeSalvar = !busy && (tipo === 'master' || abas.length > 0) && (!novo || quem !== 'fora' || nome.trim().length >= 3)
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
        {(admin || tipo === 'master') && <Field label="Tipo">
          <select value={tipo} onChange={(e) => setTipo(e.target.value)} disabled={!admin}>
            <option value="operacional">Operacional: só as abas marcadas</option>
            <option value="master">Master: tudo, e libera as abas dos operacionais</option>
          </select>
        </Field>}
      </div>
      {tipo === 'operacional'
        ? <><div className="sub" style={{ margin: '12px 0 6px' }}>Abas liberadas. Quem tem a aba pode ver e editar. Parâmetros, Dados e backup e Configuração fiscal ficam só para o master.</div>
          <Abas abas={d.abas} marcadas={abas} onChange={setAbas} /></>
        : <div className="sub" style={{ marginTop: 12 }}>O master usa todas as telas, menos a configuração do acesso pela rede e o certificado, que ficam no computador principal.</div>}
    </Modal>
  )
}

export default function AcessoFuncionarios({ admin }) {
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  const [form, setForm] = useState(null)              // null | 'novo' | usuário em edição
  const [senha, setSenha] = useState(null)            // { usuario, senha } recém-gerada: aparece só agora
  const [toast, setToast] = useToast()
  const load = () => api('acesso/usuarios').then((r) => { setD(r); setErro('') }).catch((e) => setErro(e.message))
  useEffect(() => { load() }, [])
  async function novaSenha(u) {
    if (!window.confirm(`Gerar uma senha nova para ${u.nome}? A senha atual deixa de valer e a pessoa troca no próximo acesso.`)) return
    try { setSenha(await api(`acesso/usuarios/${u.id}/senha`, { method: 'POST', body: {} })); load() } catch (e) { setToast(e.message) }
  }
  async function remover(u) {
    if (!window.confirm(`Remover o acesso de ${u.nome}? A pessoa deixa de conseguir entrar pela rede.`)) return
    try { await api(`acesso/usuarios/${u.id}`, { method: 'DELETE' }); setToast('Acesso removido.'); load() } catch (e) { setToast(e.message) }
  }
  if (erro) return <div className="card"><div className="err">{erro}</div></div>
  if (!d) return null
  const rot = Object.fromEntries(d.abas.map((a) => [a.chave, a.rotulo]))
  const mexe = (u) => admin || u.tipo !== 'master'
  return (
    <div className="card">
      <div className="row"><h2 style={{ margin: 0 }}>Acesso por funcionário</h2><span className="spacer" /><button className="btn pri" onClick={() => setForm('novo')}>Novo acesso</button></div>
      <div className="sub" style={{ marginTop: 6 }}>Cada pessoa entra pelo mesmo endereço da rede com o próprio usuário e senha. A senha de 8 números gerada aqui é provisória: no primeiro acesso a pessoa troca pela dela. Depois de 5 senhas erradas seguidas o usuário fica bloqueado até um master gerar uma senha nova.</div>
      {senha && <div className="note info" style={{ marginTop: 12 }}>
        Usuário <b>{senha.usuario}</b>, senha provisória <code style={{ fontSize: 16 }}>{senha.senha}</code>. Anote e entregue à pessoa: ela não aparece de novo. <button className="link" onClick={() => setSenha(null)}>Fechar</button>
      </div>}
      <div className="tablewrap" style={{ marginTop: 12 }}><table className="t">
        <thead><tr><th>Nome</th><th>Usuário</th><th>Tipo</th><th>Abas</th><th>Situação</th><th>Último acesso</th><th /></tr></thead>
        <tbody>
          {d.usuarios.length === 0 && <tr><td colSpan={7} className="muted">Nenhum acesso cadastrado.</td></tr>}
          {d.usuarios.map((u) => (
            <tr key={u.id}>
              <td>{u.nome}{u.func_id == null && <span className="muted"> (fora do cadastro)</span>}</td>
              <td><code>{u.usuario}</code></td>
              <td>{u.tipo === 'master' ? 'Master' : 'Operacional'}</td>
              <td style={{ maxWidth: 320 }}>{u.tipo === 'master' ? 'Todas' : u.abas.map((a) => rot[a]).join(', ')}</td>
              <td>{!u.funcionario_ativo ? <Badge tone="bad">Desligado</Badge> : u.bloqueado ? <Badge tone="bad">Bloqueado</Badge> : u.trocar_senha ? <Badge tone="warn">Senha provisória</Badge> : <Badge tone="ok">Ativo</Badge>}</td>
              <td>{u.ultimo_acesso ? dateBR(u.ultimo_acesso) : '–'}</td>
              <td style={{ whiteSpace: 'nowrap' }}>{mexe(u) && <>
                <button className="link" onClick={() => setForm(u)}>Abas</button> · <button className="link" onClick={() => novaSenha(u)}>Gerar senha</button> · <button className="link" onClick={() => remover(u)}>Remover</button>
              </>}</td>
            </tr>
          ))}
        </tbody>
      </table></div>
      {form && <Formulario d={d} admin={admin} inicial={form === 'novo' ? null : form} onClose={() => setForm(null)}
        onFeito={(r) => { setForm(null); if (r) setSenha(r); else setToast('Abas salvas. Se a pessoa estava conectada, ela entra de novo.'); load() }} />}
      {toast}
    </div>
  )
}
