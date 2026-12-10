// Tela de entrada pela rede e troca de senha (27/11/2026): cartão em duas partes sobre fundo preto, no visual da marca.
import { useState } from 'react'
import { api } from '../lib'
import '../entrada.css'

function Moldura({ children }) {
  return (
    <div className="entrada">
      {/* letras brancas do logo viram pretas; o E e o arco amarelos continuam amarelos (R-B, G-B) */}
      <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
        <filter id="logo-escuro" colorInterpolationFilters="sRGB">
          <feColorMatrix type="matrix" values="1 0 -1 0 0  0 1 -1 0 0  0 0 0 0 0  0 0 0 1 0" />
        </filter>
      </svg>
      <div className="entrada-arco" aria-hidden="true" />
      <div className="entrada-palco">
        <div className="entrada-letras" aria-hidden="true"><span>LU</span><span>ME</span><span>RIS</span></div>
        <div className="entrada-lua" aria-hidden="true" />
        <div className="entrada-cartao">
          <div className="entrada-marca">
            <img src="./logo-lateral.png" alt="Lumeris Engenharia" />
            <div className="entrada-gestao">GESTÃO FINANCEIRA</div>
          </div>
          <div className="entrada-form">
            <div className="entrada-selo">LUMERIS ERP</div>
            {children}
          </div>
        </div>
        <div className="entrada-eng" aria-hidden="true">ENGENHARIA</div>
      </div>
      <div className="entrada-rodape">© Lumeris Engenharia</div>
    </div>
  )
}

function Cabecalho({ titulo, sub }) {
  return <><h1>{titulo}</h1><div className="entrada-sub">{sub}</div><div className="entrada-traco" /></>
}

const soNumeros = (v) => v.replace(/\D/g, '').slice(0, 6)

// 27/11/2026: todos entram com usuário e senha (as senhas gerais foram desligadas); o administrador também digita o
// código de 6 números do app do celular, pedido depois que a senha confere
export function Login({ onOk }) {
  const [usuario, setUsuario] = useState(''), [senha, setSenha] = useState(''), [codigo, setCodigo] = useState(''), [pedeCodigo, setPedeCodigo] = useState(false)
  const [erro, setErro] = useState(''), [busy, setBusy] = useState(false)
  async function entrar(e) {
    e.preventDefault(); setBusy(true); setErro('')
    try {
      const r = await api('login', { method: 'POST', body: { usuario: usuario.trim(), senha, ...(pedeCodigo ? { codigo } : {}) } })
      if (r && r.precisa_codigo) { setPedeCodigo(true); setCodigo('') } else onOk()
    } catch (er) { setErro(er.message); if (pedeCodigo) setCodigo('') }
    setBusy(false)
  }
  return (
    <Moldura>
      <form onSubmit={entrar}>
        <Cabecalho titulo="Entrar" sub={pedeCodigo ? 'Digite o código que aparece no app do seu celular' : 'Acesse sua conta para continuar'} />
        <label htmlFor="ent-usuario">Usuário</label>
        <input id="ent-usuario" autoFocus={!pedeCodigo} value={usuario} onChange={(e) => { setUsuario(e.target.value); setPedeCodigo(false) }} placeholder="Digite seu usuário"
          autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" />
        <label htmlFor="ent-senha">Senha</label>
        <input id="ent-senha" type="password" value={senha} onChange={(e) => { setSenha(e.target.value); setPedeCodigo(false) }} placeholder="Digite sua senha" autoComplete="current-password" />
        {pedeCodigo && <>
          <label htmlFor="ent-codigo">Código do celular</label>
          <input id="ent-codigo" autoFocus inputMode="numeric" value={codigo} onChange={(e) => setCodigo(soNumeros(e.target.value))} placeholder="6 números"
            autoComplete="one-time-code" />
        </>}
        {erro && <div className="entrada-erro" role="alert">{erro}</div>}
        <button className="entrada-btn" disabled={busy || !usuario.trim() || !senha || (pedeCodigo && codigo.length !== 6)}>{busy ? 'Entrando…' : 'Entrar'}</button>
      </form>
    </Moldura>
  )
}

// QR Code (matriz de 0 e 1 vinda do servidor) com a margem branca que os apps exigem
function Qr({ m }) {
  const n = m.length, b = 4
  return (
    <svg viewBox={`0 0 ${n + 2 * b} ${n + 2 * b}`} width="200" height="200" role="img" aria-label="QR Code para o app autenticador"
      style={{ display: 'block', margin: '8px auto', background: '#fff' }} shapeRendering="crispEdges">
      {m.flatMap((lin, i) => lin.map((v, j) => (v ? <rect key={`${i}-${j}`} x={j + b} y={i + b} width="1" height="1" fill="#000" /> : null)))}
    </svg>
  )
}

// primeira configuração do administrador: só aparece na tela do próprio computador do sistema, quando ainda não existe
// administrador (ou depois do RESETAR_ADMIN). 1) usuário, nome e senha; 2) QR Code no app do celular e o código de 6 números
export function CriarAdmin({ onOk }) {
  const [f, setF] = useState({ usuario: '', nome: '', senha: '', confirmar: '' }), [passo, setPasso] = useState(null), [codigo, setCodigo] = useState('')
  const [erro, setErro] = useState(''), [busy, setBusy] = useState(false)
  const u = (k) => (e) => setF({ ...f, [k]: e.target.value })
  async function iniciar(e) {
    e.preventDefault(); setErro('')
    if (f.senha !== f.confirmar) { setErro('A confirmação não é igual à senha.'); return }
    setBusy(true)
    try {
      const r = await api('acesso/admin/iniciar', { method: 'POST', body: f })
      if (r && r.pronto) { onOk(); return }          // modo desenvolvimento: sem o passo do celular
      setPasso(r); setF({ ...f, senha: '', confirmar: '' })
    } catch (er) { setErro(er.message) }
    setBusy(false)
  }
  async function confirmar(e) {
    e.preventDefault(); setBusy(true); setErro('')
    try { await api('acesso/admin/confirmar', { method: 'POST', body: { token: passo.token, codigo } }); onOk() } catch (er) { setErro(er.message); setCodigo('') }
    setBusy(false)
  }
  if (passo) return (
    <Moldura>
      <form onSubmit={confirmar}>
        <Cabecalho titulo="Código do celular" sub="Passo 2 de 2: ligue o app autenticador a este sistema" />
        <div className="entrada-dica">No celular, abra o Google Authenticator (ou Microsoft Authenticator), toque em <b>+</b> e em <b>Ler código QR</b>.</div>
        <Qr m={passo.qr} />
        <div className="entrada-dica">Sem câmera? Escolha “Inserir chave” e digite: <code style={{ wordBreak: 'break-all' }}>{passo.segredo}</code></div>
        <label htmlFor="ent-codigo">Código que o app mostra agora</label>
        <input id="ent-codigo" autoFocus inputMode="numeric" value={codigo} onChange={(e) => setCodigo(soNumeros(e.target.value))} placeholder="6 números" autoComplete="one-time-code" />
        {erro && <div className="entrada-erro" role="alert">{erro}</div>}
        <button className="entrada-btn" disabled={busy || codigo.length !== 6}>{busy ? 'Conferindo…' : 'Concluir'}</button>
        <button type="button" className="entrada-voltar" onClick={() => { setPasso(null); setErro('') }}>Voltar</button>
      </form>
    </Moldura>
  )
  return (
    <Moldura>
      <form onSubmit={iniciar}>
        <Cabecalho titulo="Configurar o administrador" sub="Passo 1 de 2: o sistema agora pede login também neste computador" />
        <label htmlFor="adm-usuario">Usuário</label>
        <input id="adm-usuario" autoFocus value={f.usuario} onChange={u('usuario')} placeholder="ex.: admin ou seu nome" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" />
        <label htmlFor="adm-nome">Nome</label>
        <input id="adm-nome" value={f.nome} onChange={u('nome')} placeholder="Seu nome" autoComplete="name" />
        <label htmlFor="adm-senha">Senha</label>
        <input id="adm-senha" type="password" value={f.senha} onChange={u('senha')} placeholder="Pelo menos 12 caracteres" autoComplete="new-password" />
        <label htmlFor="adm-conf">Repita a senha</label>
        <input id="adm-conf" type="password" value={f.confirmar} onChange={u('confirmar')} placeholder="Digite de novo" autoComplete="new-password" />
        <div className="entrada-dica">Misture letras e números. Guarde a senha num lugar seguro: sem ela, só o RESETAR_ADMIN, rodado neste computador, volta a esta tela.</div>
        {erro && <div className="entrada-erro" role="alert">{erro}</div>}
        <button className="entrada-btn" disabled={busy || !f.usuario.trim() || !f.nome.trim() || !f.senha || !f.confirmar}>{busy ? 'Aguarde…' : 'Continuar'}</button>
      </form>
    </Moldura>
  )
}

// senha provisória (8 números do master): troca obrigatória no primeiro acesso; depois, pelo rodapé do menu
export function TrocarSenha({ usuario, obrigatoria, onOk, onSair }) {
  const [atual, setAtual] = useState(''), [nova, setNova] = useState(''), [conf, setConf] = useState(''), [erro, setErro] = useState(''), [busy, setBusy] = useState(false)
  async function trocar(e) {
    e.preventDefault(); setErro('')
    if (nova !== conf) { setErro('A confirmação não é igual à senha nova.'); return }
    setBusy(true)
    try { await api('acesso/minha-senha', { method: 'POST', body: { atual, nova } }); onOk() } catch (er) { setErro(er.message) }
    setBusy(false)
  }
  return (
    <Moldura>
      <form onSubmit={trocar}>
        <Cabecalho titulo="Trocar senha" sub={obrigatoria ? `${usuario.nome}, troque a senha provisória pela sua` : usuario.nome} />
        <label htmlFor="ent-atual">{obrigatoria ? 'Senha provisória' : 'Senha atual'}</label>
        <input id="ent-atual" type="password" autoFocus value={atual} onChange={(e) => setAtual(e.target.value)} placeholder="Digite a senha que recebeu" autoComplete="current-password" />
        <label htmlFor="ent-nova">Senha nova</label>
        <input id="ent-nova" type="password" value={nova} onChange={(e) => setNova(e.target.value)} placeholder="Pelo menos 8 caracteres" autoComplete="new-password" />
        <label htmlFor="ent-conf">Repita a senha nova</label>
        <input id="ent-conf" type="password" value={conf} onChange={(e) => setConf(e.target.value)} placeholder="Digite de novo" autoComplete="new-password" />
        <div className="entrada-dica">Sem sequência (12345678) e sem repetir o mesmo caractere.</div>
        {erro && <div className="entrada-erro" role="alert">{erro}</div>}
        <button className="entrada-btn" disabled={busy || !atual || !nova || !conf}>{busy ? 'Salvando…' : 'Salvar senha'}</button>
        <button type="button" className="entrada-voltar" onClick={onSair}>{obrigatoria ? 'Sair' : 'Voltar'}</button>
      </form>
    </Moldura>
  )
}
