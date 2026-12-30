// Visita técnica (30/12/2026): pedido do vendedor no CRM, tratamento da Instalação e os pop-ups dos dois lados.
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, dateBR, download } from '../lib'
import { Field, Modal } from './ui'

const hoje = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
export const visitaAberta = (o) => (['NOVA', 'MARCADA'].includes(o?.visita?.situacao) ? o.visita : null)
export const quandoVisita = (v) => `${dateBR(v.data_visita).slice(0, 5)}${v.hora ? ` às ${v.hora}` : ''}`
export const situacaoVisita = (v) => (v.situacao === 'MARCADA' ? `Visita marcada para ${quandoVisita(v)}` : `Com a instalação desde ${dateBR(String(v.pedido_em).slice(0, 10)).slice(0, 5)}`)

function enderecoDaConta(o) {
  if (o.logradouro) return [[o.logradouro, o.endereco_numero].filter(Boolean).join(', '), o.bairro, o.cidade].filter(Boolean).join(', ')
  try {
    const c = JSON.parse(o.conta_energia || 'null')
    if (c?.logradouro) return [[c.logradouro, c.numero].filter(Boolean).join(', '), c.bairro, c.municipio || o.cidade].filter(Boolean).join(', ')
  } catch { /* conta ilegível */ }
  return ''
}

/** O vendedor descreve o que precisa ser visto. onEnviar recebe o corpo que vai junto com a troca de etapa. */
export function PedirVisita({ o, onClose, onEnviar }) {
  const [v, setV] = useState({ pedido: '', endereco: enderecoDaConta(o), data_desejada: '' }), [erro, setErro] = useState(''), [ocupado, setOcupado] = useState(false)
  const u = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }))
  async function enviar() {
    if (!v.pedido.trim()) { setErro('Descreva o que precisa ser visto na visita.'); return }
    if (!v.endereco.trim()) { setErro('Informe o endereço da visita.'); return }
    setOcupado(true)
    try { await onEnviar({ etapa: 'VISITA', visita: v }) } catch (e) { setErro(e.message); setOcupado(false) }
  }
  return <Modal title={`Enviar para visita técnica: ${o.cliente_nome}`} onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" disabled={ocupado} onClick={enviar}>Enviar para a instalação</button></>}>
    {erro && <div className="err" role="alert">{erro}</div>}
    <Field label="O que precisa ser visto na visita *"><textarea autoFocus rows={5} maxLength={2000} value={v.pedido} onChange={u('pedido')} placeholder="Ex.: estado do telhado, espaço no quadro, onde fica o inversor" /></Field>
    <Field label="Endereço da visita *"><input maxLength={300} value={v.endereco} onChange={u('endereco')} placeholder="Rua, número, bairro e cidade" /></Field>
    <Field label="Data desejada pelo cliente"><input type="date" min={hoje()} value={v.data_desejada} onChange={u('data_desejada')} /></Field>
  </Modal>
}

/** Tirar o cliente da visita antes de concluir só com motivo. */
export function CancelarVisita({ o, etapa, nomeEtapa, onClose, onEnviar }) {
  const [motivo, setMotivo] = useState(''), [erro, setErro] = useState(''), [ocupado, setOcupado] = useState(false)
  async function enviar() {
    if (!motivo.trim()) { setErro('Informe o motivo.'); return }
    setOcupado(true)
    try { await onEnviar({ etapa, cancelar_visita: motivo.trim() }) } catch (e) { setErro(e.message); setOcupado(false) }
  }
  return <Modal title={`Cancelar a visita técnica: ${o.cliente_nome}`} onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>Manter a visita</button><button className="btn pri" disabled={ocupado} onClick={enviar}>Cancelar a visita</button></>}>
    {erro && <div className="err" role="alert">{erro}</div>}
    <p style={{ marginTop: 0 }}>A visita está com a instalação. Ao cancelar, ela sai da lista da instalação e o cliente vai para {nomeEtapa}.</p>
    <Field label="Motivo do cancelamento *"><textarea autoFocus rows={3} maxLength={500} value={motivo} onChange={(e) => setMotivo(e.target.value)} /></Field>
  </Modal>
}

const lerArquivo = (f) => new Promise((ok, falha) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = falha; r.readAsDataURL(f) })

/** A Instalação marca, anexa fotos, escreve o resultado e conclui. */
export function TratarVisita({ id, onClose, onSalvo }) {
  const [v, setV] = useState(null), [f, setF] = useState(null), [erro, setErro] = useState(''), [ocupado, setOcupado] = useState(''), [msg, setMsg] = useState('')
  const ler = useCallback(() => api(`visitas/${id}`), [id])
  useEffect(() => { ler().then((r) => { setV(r); setF({ data_visita: r.data_visita || r.data_desejada || '', hora: r.hora || '', equipe: r.equipe || '', resultado: r.resultado || '' }) }).catch((e) => setErro(e.message)) }, [ler])
  const u = (k) => (e) => { const x = e.target.value; setMsg(''); setF((y) => ({ ...y, [k]: x })) }
  async function salvar(concluir) {
    setErro(''); setMsg('')
    if (concluir) {
      const falta = [['data_visita', 'a data da visita'], ['equipe', 'quem foi'], ['resultado', 'o resultado']].filter(([k]) => !f[k].trim()).map(([, n]) => n)
      if (falta.length) { setErro(`Para concluir, informe ${falta.join(', ')}.`); return }
    }
    setOcupado(concluir ? 'concluir' : 'salvar')
    try {
      const r = await api(`visitas/${id}`, { method: 'PUT', body: { ...f, concluir } })
      window.dispatchEvent(new Event('visitas-mudou'))
      onSalvo?.(concluir ? `Visita de ${r.cliente_nome} concluída. O cliente está em Negociação e o vendedor foi avisado.` : `Visita de ${r.cliente_nome} salva.`)
    } catch (e) { setErro(e.message); setOcupado('') }
  }
  async function fotos(e) {
    const arqs = [...e.target.files]; e.target.value = ''
    setErro(''); setMsg(''); setOcupado('fotos')
    try {
      for (const a of arqs) {
        if (a.size > 10 * 1024 * 1024) throw new Error(`${a.name}: maior que 10 MB.`)
        await api(`visitas/${id}/fotos`, { method: 'POST', body: { nome: a.name, base64: await lerArquivo(a) } })
      }
      setMsg(arqs.length === 1 ? 'Foto anexada.' : `${arqs.length} fotos anexadas.`)
    } catch (er) { setErro(er.message) }
    try { const r = await ler(); setV(r) } catch { /* a lista de fotos atualiza ao reabrir */ }
    setOcupado('')
  }
  const fim = v && !['NOVA', 'MARCADA'].includes(v.situacao)
  return <Modal title={v ? `Visita técnica: ${v.cliente_nome}` : 'Visita técnica'} onClose={onClose} wide
    footer={fim ? <button className="btn" onClick={onClose}>Fechar</button> : v && <>
      <label className="btn">{ocupado === 'fotos' ? 'Enviando…' : 'Anexar fotos'}<input type="file" multiple accept=".jpg,.jpeg,.png,.webp,.pdf" style={{ display: 'none' }} disabled={!!ocupado} onChange={fotos} /></label>
      <button className="btn" disabled={!!ocupado} onClick={() => salvar(false)}>Salvar</button>
      <button className="btn pri" disabled={!!ocupado} onClick={() => salvar(true)}>Concluir visita</button></>}>
    {erro && <div className="err" role="alert">{erro}</div>}
    {msg && <div className="note info" role="status" style={{ marginBottom: 10 }}>{msg}</div>}
    {!v ? !erro && 'Carregando…' : <>
      <div className="vis-pedido"><small>O que precisa ser visto (pedido de {v.pedido_por || 'vendedor'})</small><p>{v.pedido}</p></div>
      <dl className="vis-dados">
        <div><dt>Endereço</dt><dd>{v.endereco} <a className="link" href={`https://www.google.com/maps/search/${encodeURIComponent(v.endereco)}`} target="_blank" rel="noreferrer">ver no mapa</a></dd></div>
        <div><dt>Telefone</dt><dd>{v.telefone || '–'}</dd></div>
        <div><dt>Vendedor</dt><dd>{v.vendedor || '–'}</dd></div>
        <div><dt>Data desejada</dt><dd>{dateBR(v.data_desejada) || '–'}</dd></div>
        {(v.modulos || v.potencia_kwp) && <div><dt>Sistema</dt><dd>{[v.modulos && `${v.modulos} módulos`, v.potencia_kwp && `${String(v.potencia_kwp).replace('.', ',')} kWp`].filter(Boolean).join(', ')}</dd></div>}
      </dl>
      <fieldset disabled={fim} style={{ border: 0, padding: 0, margin: 0 }}>
        <div className="fields">
          <Field label="Data da visita"><input type="date" value={f.data_visita} onChange={u('data_visita')} /></Field>
          <Field label="Horário"><input type="time" value={f.hora} onChange={u('hora')} /></Field>
          <Field label="Quem vai"><input maxLength={200} value={f.equipe} onChange={u('equipe')} placeholder="Nome da pessoa ou da equipe" /></Field>
        </div>
        <Field label="Resultado da visita"><textarea rows={5} maxLength={4000} value={f.resultado} onChange={u('resultado')} placeholder="O que foi encontrado e o que precisa ser feito" /></Field>
      </fieldset>
      {v.arquivos.length > 0 && <div className="vis-fotos"><small>Fotos do local</small>{v.arquivos.map((a) => <button key={a.id} type="button" className="link" onClick={() => download(`visitas/${id}/fotos/${a.id}`).catch((e) => setErro(e.message))}>{a.nome}</button>)}</div>}
      {fim && v.concluida_por && <p className="muted">Concluída por {v.concluida_por} em {dateBR(String(v.concluida_em).slice(0, 10))}.</p>}
    </>}
  </Modal>
}

/** Pop-ups que aparecem em qualquer tela. "Ver depois" guarda até o dia seguinte, neste computador. */
export function AvisosVisita({ usuario, go }) {
  const chave = `visitasDepois:${usuario?.usuario || 'local'}`
  const [avisos, setAvisos] = useState({ instalacao: [], vendedor: [] }), [tratar, setTratar] = useState(null), [recado, setRecado] = useState('')
  const caixa = useRef(null)
  const adiados = () => { try { const x = JSON.parse(localStorage.getItem(chave) || '{}'); return x.dia === hoje() ? x.ids : [] } catch { return [] } }
  const ler = useCallback(() => {
    if (document.hidden) return
    api('visitas/avisos').then((r) => {
      const nao = new Set(adiados()), novo = (tipo) => r[tipo].filter((v) => !nao.has(`${tipo}:${v.id}`))
      // não abre por cima de outra janela: espera a próxima leitura
      const outra = [...document.querySelectorAll('.overlay, dialog[open]')].some((x) => !caixa.current?.contains(x))
      if (!outra) setAvisos({ instalacao: novo('instalacao'), vendedor: novo('vendedor') })
    }).catch(() => { /* sem login ou sem rede: tenta de novo depois */ })
  }, [chave]) // eslint-disable-line
  useEffect(() => {
    ler()
    const t = setInterval(ler, 60000)
    window.addEventListener('visitas-mudou', ler); document.addEventListener('visibilitychange', ler)
    return () => { clearInterval(t); window.removeEventListener('visitas-mudou', ler); document.removeEventListener('visibilitychange', ler) }
  }, [ler])
  useEffect(() => { if (!recado) return undefined; const t = setTimeout(() => setRecado(''), 6000); return () => clearTimeout(t) }, [recado])
  function depois(tipo) {
    try { localStorage.setItem(chave, JSON.stringify({ dia: hoje(), ids: [...new Set([...adiados(), ...avisos[tipo].map((v) => `${tipo}:${v.id}`)])] })) } catch { /* ok */ }
    setAvisos((a) => ({ ...a, [tipo]: [] }))
  }
  async function abrirCliente(v) {
    setAvisos((a) => ({ ...a, vendedor: a.vendedor.filter((x) => x.id !== v.id) }))
    api(`visitas/${v.id}/visto`, { method: 'PUT', body: {} }).catch(() => { /* volta a aparecer */ })
    go(`crm/op/${v.oportunidade_id}/conversas`)
  }
  const { instalacao, vendedor } = avisos
  return <div className="v2-app vis-avisos" ref={caixa}>
    {recado && <div className="toast" role="status">{recado}</div>}
    {tratar ? <TratarVisita id={tratar} onClose={() => { setTratar(null); ler() }} onSalvo={(m) => { setTratar(null); setRecado(m) }} />
      : instalacao.length > 0 ? <Modal title={instalacao.length === 1 ? 'Nova visita técnica' : `${instalacao.length} visitas técnicas para tratar`} onClose={() => depois('instalacao')}
        footer={<button className="btn" onClick={() => depois('instalacao')}>Ver depois</button>}>
        {instalacao.map((v) => <div key={v.id} className="vis-aviso"><div><b>{v.cliente_nome}</b>{v.cidade && <span className="muted">, {v.cidade}</span>}<p>{v.pedido}</p><small className="muted">Pedido de {v.pedido_por || 'vendedor'} em {dateBR(String(v.pedido_em).slice(0, 10))}</small></div>
          <button className="btn pri" onClick={() => { setAvisos((a) => ({ ...a, instalacao: a.instalacao.filter((x) => x.id !== v.id) })); setTratar(v.id) }}>Tratar</button></div>)}
      </Modal>
        : vendedor.length > 0 && <Modal title={vendedor.length === 1 ? 'Visita técnica concluída' : `${vendedor.length} visitas técnicas concluídas`} onClose={() => depois('vendedor')}
          footer={<button className="btn" onClick={() => depois('vendedor')}>Ver depois</button>}>
          {vendedor.map((v) => <div key={v.id} className="vis-aviso"><div><b>{v.cliente_nome}</b><p>{v.resultado}</p><small className="muted">O cliente está em Negociação. Fale com ele e marque a próxima ação.</small></div>
            <button className="btn pri" onClick={() => abrirCliente(v)}>Abrir o cliente</button></div>)}
        </Modal>}
  </div>
}
