// App de campo da entrega técnica (2/12/2026): ligação com o app (endereço + chave + link da equipe), andamento dos
// projetos no app, pessoas de campo (RH ou terceirizado) e projetos que cada uma vê. Só administrador e master.
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib'
import { Badge, Field, Modal, useToast } from './ui'
import { casaCodigoCliente } from '../lib/codigoCliente'
import { filtraBusca } from '../lib/busca'

const quando = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)} ${s.slice(11, 16)}` : '—')

async function copiar(texto) {
  try { await navigator.clipboard.writeText(texto); return true } catch {
    const t = document.createElement('textarea'); t.value = texto; document.body.appendChild(t); t.select()
    const ok = document.execCommand('copy'); t.remove(); return ok
  }
}

function Ligacao({ onBuscou, onLink }) {
  const [c, setC] = useState(null), [chave, setChave] = useState(''), [busy, setBusy] = useState('')
  const [toast, setToast] = useToast()
  const load = useCallback(() => api('campo/config').then((x) => { setC({ ...x }); onLink(x.link_equipe || '') }).catch((e) => setToast(e.message)), []) // eslint-disable-line
  useEffect(() => { load() }, [load])
  if (!c) return null
  async function fazer(rotulo, fn) {
    setBusy(rotulo)
    try { await fn() } catch (e) { setToast(e.message) }
    setBusy(''); load()
  }
  const salvar = (ativo) => fazer('Salvando…', async () => {
    await api('campo/config', { method: 'PUT', body: { url: c.url, link_equipe: c.link_equipe, ativo, ...(chave ? { chave } : {}) } }); setChave('')
    setToast(ativo ? 'Ligado. O sistema busca as fotos a cada 5 minutos.' : 'Desligado.')
  })
  const testar = () => fazer('Testando…', async () => {
    const r = await api('campo/testar', { method: 'POST', body: { url: c.url, ...(chave ? { chave } : {}) } })
    setToast(`Ligação OK com o app (versão ${r.versao}).`)
  })
  const buscar = () => fazer('Buscando…', async () => {
    const r = await api('campo/buscar', { method: 'POST', body: {} })
    setToast(`${r.fotos} foto(s), ${r.videos} vídeo(s) e ${r.avisos} aviso(s) recebidos · ${r.pessoas} pessoa(s) e ${r.projetos} projeto(s) no app.${r.erros.length ? ' ' + r.erros.length + ' com erro.' : ''}`)
    onBuscou()
  })
  const res = c.resumo
  return (
    <div className="card">
      <h2>Ligação com o app</h2>
      <div className="sub">O app roda neste notebook, e os celulares o abrem pelo link da equipe. Para funcionar, o notebook fica ligado
        com a janela “Abrir app de campo” aberta. O ERP busca fotos, vídeos e aceites por dentro do computador, a cada 5 minutos,
        e nada do ERP fica aberto para a internet.</div>
      <div className="fields" style={{ marginTop: 10 }}>
        <Field label="Link da equipe (o que abre no celular)">
          <div className="row" style={{ gap: 6 }}>
            <input style={{ flex: 1 }} placeholder="https://… (aparece na janela do app)" value={c.link_equipe} onChange={(e) => setC({ ...c, link_equipe: e.target.value })} />
            <button className="btn sm" disabled={!c.link_equipe} onClick={async () => setToast(await copiar(c.link_equipe) ? 'Link copiado.' : 'Não consegui copiar.')}>Copiar</button>
          </div></Field>
        <Field label="Endereço do app para o ERP"><input placeholder="http://127.0.0.1:8790" value={c.url} onChange={(e) => setC({ ...c, url: e.target.value })} /></Field>
        <Field label={c.tem_chave ? 'Chave (guardada; cole só para trocar)' : 'Chave do app'}><input type="password" autoComplete="new-password" placeholder={c.tem_chave ? '••••••••' : ''} value={chave} onChange={(e) => setChave(e.target.value)} /></Field>
      </div>
      <div className="hint" style={{ marginTop: 4 }}>A chave está no arquivo “CHAVE PARA O ERP.txt” da pasta do app. O link da equipe aparece na janela do app e no arquivo “LINK DO APP.txt”.</div>
      <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
        <button className="btn" disabled={!!busy || !c.url} onClick={testar}>Testar ligação</button>
        {c.ativo ? <button className="btn" disabled={!!busy} onClick={() => salvar(false)}>Desligar</button> : null}
        <button className="btn gold" disabled={!!busy} onClick={() => salvar(true)}>{c.ativo ? 'Salvar' : 'Ligar'}</button>
        {c.ativo && <button className="btn" disabled={!!busy} onClick={buscar}>Buscar agora</button>}
        {busy && <span className="hint">{busy}</span>}
      </div>
      <div className="hint" style={{ marginTop: 8 }}>
        {c.ativo ? <Badge tone={c.ultimo_erro ? 'bad' : 'ok'}>{c.ultimo_erro ? 'com erro' : 'ligado'}</Badge> : <Badge>desligado</Badge>}
        {' '}Última busca: {quando(c.ultimo_sync)}{res ? ` · ${res.fotos} foto(s), ${res.videos} vídeo(s), ${res.avisos} aviso(s)` : ''}
      </div>
      {c.ultimo_erro && <div className="err" style={{ marginTop: 6 }}>{c.ultimo_erro}</div>}
      {toast}
    </div>
  )
}

function Andamento({ versao }) {
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  useEffect(() => { api('campo/andamento').then((x) => setD(x.projetos)).catch((e) => setErro(e.message)) }, [versao])
  if (erro) return <div className="card"><div className="err">{erro}</div></div>
  if (!d) return null
  return (
    <div className="card">
      <h2 style={{ margin: 0 }}>Projetos no app</h2>
      <div className="sub">Projetos liberados a alguém de campo e com a entrega técnica ainda não gerada. “Enviado pelo app” é o
        que a equipe mandou; “No ERP” é o que já chegou à entrega técnica.</div>
      <div className="tablewrap" style={{ marginTop: 10 }}><table className="t">
        <thead><tr><th>Projeto</th><th>Quem vê</th><th>Enviado pelo app</th><th>No ERP</th><th>Aceite</th><th>Último envio</th></tr></thead>
        <tbody>{d.map((p) => {
          return (
            <tr key={`${p.tab}:${p.id}`}>
              <td><b>{p.codigo}</b> · {p.cliente}</td>
              <td>{p.pessoas.join(', ')}</td>
              <td>{p.fotos_app == null ? <span className="muted">aguardando o app</span>
                : p.fotos_app || p.videos_app ? `${p.fotos_app} foto(s)${p.videos_app ? ` · ${p.videos_app} vídeo(s)` : ''}` : <span className="muted">nada ainda</span>}</td>
              <td>{p.fotos_erp} foto(s){p.videos_erp ? ` · ${p.videos_erp} vídeo(s)` : ''}</td>
              <td>{!p.aceite ? <span className="muted">—</span> : p.aceite.ausente ? <Badge tone="warn">cliente ausente</Badge>
                : <Badge tone="ok">assinado{p.aceite.cliente ? ` · ${p.aceite.cliente}` : ''}</Badge>}</td>
              <td>{quando(p.ultimo_envio || p.recebido_em)}</td>
            </tr>)
        })}
          {d.length === 0 && <tr><td colSpan={6} className="muted" style={{ padding: 12 }}>Nenhum projeto liberado no app. Use “Projetos” na pessoa de campo, abaixo.</td></tr>}</tbody>
      </table></div>
    </div>
  )
}

function mensagem(s, link) {
  return [`Olá, ${s.nome}. Este é o seu acesso ao app de campo da Lumeris Engenharia, para as fotos da entrega técnica.`,
    '', `Link: ${link || '(peça o link ao escritório)'}`, `Usuário: ${s.login}`, `Senha provisória: ${s.senha}`, '',
    'No primeiro acesso o app pede para você criar a sua senha. Dica: no celular, use "Adicionar à tela inicial" para abrir como aplicativo.'].join('\n')
}

function Pessoas({ projetos, link, onMudou }) {
  const [d, setD] = useState(null), [nova, setNova] = useState(null), [senha, setSenha] = useState(null), [proj, setProj] = useState(null)
  const [busca, setBusca] = useState('')
  const [toast, setToast] = useToast()
  const load = useCallback(() => api('campo/pessoas').then(setD).catch((e) => setToast(e.message)), []) // eslint-disable-line
  useEffect(() => { load() }, [load])
  if (!d) return null
  const rot = Object.fromEntries(projetos.map((p) => [`${p.tab}:${p.id}`, `${p.codigo} · ${p.cliente}`]))
  async function criar() {
    const [tipo, id] = nova.quem.split(':')
    const body = { [tipo === 'f' ? 'func_id' : 'terc_id']: id, login: nova.login }
    try { const r = await api('campo/pessoas', { method: 'POST', body }); setNova(null); const p = r.pessoas.find((x) => x.id === r.id); setSenha({ nome: p?.nome, login: p?.login, senha: r.senha }); load(); onMudou() }
    catch (e) { setToast(e.message) }
  }
  async function gerarSenha(p) {
    if (!window.confirm(`Gerar uma senha provisória nova para ${p.nome}? A atual deixa de valer em alguns segundos.`)) return
    try { const r = await api(`campo/pessoas/${p.id}/senha`, { method: 'POST', body: {} }); setSenha({ nome: p.nome, login: p.login, senha: r.senha }); load() } catch (e) { setToast(e.message) }
  }
  async function ativar(p) {
    try { await api(`campo/pessoas/${p.id}`, { method: 'PUT', body: { ...p, ativo: !p.ativo } }); load(); onMudou() } catch (e) { setToast(e.message) }
  }
  async function salvarProj() {
    try { await api(`campo/pessoas/${proj.p.id}/projetos`, { method: 'PUT', body: { projetos: [...proj.sel] } }); setProj(null); load(); onMudou(); setToast('Projetos salvos. Aparecem no app em alguns segundos.') } catch (e) { setToast(e.message) }
  }
  const abertos = projetos.filter((p) => p.entrega !== 'gerada')
  const q = busca.trim().toLowerCase()
  return (
    <div className="card">
      <div className="row" style={{ justifyContent: 'space-between' }}><h2 style={{ margin: 0 }}>Pessoas de campo</h2>
        <button className="btn gold" onClick={() => setNova({ quem: '', login: '' })}>Adicionar pessoa</button></div>
      <div className="sub">Cada pessoa vê no app só os projetos liberados aqui. Gerou a entrega técnica (PDF), o projeto sai do app sozinho.</div>
      <div className="tablewrap" style={{ marginTop: 10 }}><table className="t">
        <thead><tr><th>Nome</th><th>Login</th><th>Vínculo</th><th>Projetos liberados</th><th>Situação</th><th /></tr></thead>
        <tbody>{d.pessoas.map((p) => (
          <tr key={p.id} style={p.vale ? null : { opacity: 0.55 }}>
            <td><b>{p.nome}</b></td><td>{p.login}</td><td>{p.func_id ? 'RH' : `Terceiro${p.empresa ? ' · ' + p.empresa : ''}`}</td>
            <td title={p.projetos.map((x) => rot[x] || x).join('\n')}>{p.projetos.length ? `${p.projetos.length} projeto(s)` : <span className="muted">nenhum</span>}</td>
            <td>{!p.vale ? <Badge>{p.func_id && !p.ativo_rh ? 'desligado no RH' : p.terc_id && !p.ativo_terc ? 'inativo em Terceiros' : 'inativo'}</Badge> : p.senha_pendente ? <Badge tone="warn">enviando a senha ao app</Badge> : <Badge tone="ok">ativo</Badge>}</td>
            <td style={{ whiteSpace: 'nowrap', textAlign: 'right' }}>
              <button className="btn sm gold" onClick={() => setProj({ p, sel: new Set(p.projetos) })}>Projetos</button>{' '}
              <button className="btn sm" onClick={() => gerarSenha(p)}>Nova senha</button>{' '}
              <button className="btn sm" onClick={() => ativar(p)}>{p.ativo ? 'Desativar' : 'Ativar'}</button></td>
          </tr>))}
          {d.pessoas.length === 0 && <tr><td colSpan={6} className="muted" style={{ padding: 12 }}>Ninguém cadastrado ainda.</td></tr>}</tbody>
      </table></div>
      {nova && <Modal title="Adicionar pessoa de campo" onClose={() => setNova(null)}
        footer={<><button className="btn" onClick={() => setNova(null)}>Cancelar</button><button className="btn pri" disabled={!nova.quem} onClick={criar}>Adicionar e gerar senha</button></>}>
        <Field label="Pessoa"><select autoFocus value={nova.quem} onChange={(e) => setNova({ ...nova, quem: e.target.value })}>
          <option value="">— escolha —</option>
          <optgroup label="Funcionários do RH">{d.funcionarios.filter((f) => !d.pessoas.some((p) => p.func_id === f.id)).map((f) => <option key={f.id} value={`f:${f.id}`}>{f.nome}{f.funcao ? ` · ${f.funcao}` : ''}</option>)}</optgroup>
          <optgroup label="Terceiros">{(d.terceiros || []).filter((t) => !d.pessoas.some((p) => p.terc_id === t.id)).map((t) => <option key={t.id} value={`t:${t.id}`}>{t.nome}{t.empresa ? ` · ${t.empresa}` : ''}{t.funcao ? ` · ${t.funcao}` : ''}</option>)}</optgroup>
        </select></Field>
        <div className="hint" style={{ margin: '-4px 0 8px' }}>Terceiro que não aparece? Cadastre em RH e Pessoas › Terceiros.</div>
        <Field label="Login (opcional; sem preencher vira nome.sobrenome)"><input value={nova.login} onChange={(e) => setNova({ ...nova, login: e.target.value.toLowerCase() })} /></Field>
      </Modal>}
      {senha && <Modal title="Senha provisória" onClose={() => setSenha(null)} footer={<>
        <button className="btn" onClick={() => setSenha(null)}>Fechar</button>
        <button className="btn pri" onClick={async () => setToast(await copiar(mensagem(senha, link)) ? 'Mensagem copiada. Cole no WhatsApp da pessoa.' : 'Não consegui copiar.')}>Copiar mensagem</button></>}>
        <p>Passe para <b>{senha.nome}</b>. A senha aparece só agora; no primeiro acesso a pessoa cria a dela.</p>
        <div className="grid g2"><div className="card kpi small"><div className="lab">Usuário</div><div className="val">{senha.login}</div></div>
          <div className="card kpi small"><div className="lab">Senha provisória</div><div className="val">{senha.senha}</div></div></div>
        <div className="lab" style={{ marginTop: 12 }}>Mensagem para o WhatsApp</div>
        <pre className="hint" style={{ whiteSpace: 'pre-wrap', font: 'inherit', background: 'var(--line-2)', padding: 10, borderRadius: 6, margin: '4px 0 0' }}>{mensagem(senha, link)}</pre>
        {!link && <p className="warn-t" style={{ marginTop: 8 }}>Preencha o “Link da equipe” em Ligação com o app para ele sair na mensagem.</p>}
        <p className="hint" style={{ marginTop: 8 }}>A senha chega ao app em alguns segundos.</p>
        {toast}
      </Modal>}
      {proj && <Modal wide title={`Projetos de ${proj.p.nome}`} onClose={() => setProj(null)}
        footer={<><span className="hint" style={{ marginRight: 'auto' }}>{proj.sel.size} marcado(s)</span><button className="btn" onClick={() => setProj(null)}>Cancelar</button><button className="btn pri" onClick={salvarProj}>Salvar</button></>}>
        <input placeholder="Buscar por código, cliente ou ID L001" value={busca} onChange={(e) => setBusca(e.target.value)} style={{ width: '100%', marginBottom: 8 }} />
        <div style={{ maxHeight: 420, overflow: 'auto' }}>{filtraBusca(abertos, busca, (p) => [p.codigo, p.cliente, p.cliente_codigo], (p) => casaCodigoCliente(busca, p) || proj.sel.has(`${p.tab}:${p.id}`)).map((p) => {
          const k = `${p.tab}:${p.id}`
          return <label key={k} className="row" style={{ gap: 8, padding: '5px 0', borderBottom: '1px solid var(--line-2)' }}>
            <input type="checkbox" checked={proj.sel.has(k)} onChange={(e) => { const s = new Set(proj.sel); e.target.checked ? s.add(k) : s.delete(k); setProj({ ...proj, sel: s }) }} />
            <span><b>{p.codigo}</b> · {p.cliente} <span className="muted">· {p.tipo} · {(p.obra || '').toLowerCase()}</span></span></label>
        })}</div>
      </Modal>}
      {!senha && toast}
    </div>
  )
}

// 8/12/2026: quem recebeu só a aba "App de campo" (quadro de acessos) cuida da equipe e dos projetos; a ligação (endereço
// e chave) fica com quem tem acesso total
export default function CampoApp({ projetos, onBuscou, total = true }) {
  const [link, setLink] = useState(''), [versao, setVersao] = useState(0)
  const buscou = () => { setVersao((v) => v + 1); onBuscou() }
  return <div className="grid" style={{ gap: 14 }}>
    {total && <Ligacao onBuscou={buscou} onLink={setLink} />}
    <Andamento versao={versao} />
    <Pessoas projetos={projetos} link={link} onMudou={() => setVersao((v) => v + 1)} />
  </div>
}
