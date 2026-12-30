// Entregas técnicas (no bloco Estoque desde 19/11/2026): também do operador (responsável pela entrega, pela rede). Mostra só código, cliente,
// empresa e situação da obra/entrega — nada de valor, custo ou margem. Abre a mesma janela do projeto (EntregaTecnica).
// 2/12/2026: coluna "Campo" (fotos/vídeos/aviso vindos do app de campo) e a aba "App de campo" (só administrador e master).
// 29/12/2026: baixa manual em lote — entrega já feita na prática sai das pendências com data e responsável,
// sem gerar PDF/PPT retroativo; filtro próprio "Já entregues (baixa manual)" e desfazer baixa.
import { useEffect, useState } from 'react'
import { api, cap, dateBR, useApp } from '../lib'
import { Badge, Field, Modal } from '../components/ui'
import EntregaTecnica from '../components/EntregaTecnica'
import CampoApp from '../components/CampoApp'
import { casaCodigoCliente } from '../lib/codigoCliente'
import { filtraBusca } from '../lib/busca'

const chave = (p) => `${p.tab}:${p.id}`
const hoje = () => new Date().toISOString().slice(0, 10)

export default function Entregas() {
  const { meta } = useApp()
  const total = meta?.papel !== 'usuario' && meta?.papel !== 'operador'
  // 8/12/2026: a aba "App de campo" do quadro de acessos também abre a equipe e os projetos do app
  const soCampo = !total && (meta?.usuario?.abas || []).includes('campo')
  const gestor = total || soCampo
  const [lista, setLista] = useState(null), [erro, setErro] = useState(''), [campo, setCampo] = useState({})
  const [busca, setBusca] = useState(''), [filtro, setFiltro] = useState('pendentes'), [aberta, setAberta] = useState(null)
  const [sel, setSel] = useState(() => new Set()), [baixa, setBaixa] = useState(null), [msg, setMsg] = useState('')
  const [vis, setVis] = useState(() => { try { return sessionStorage.getItem('entregas_vis') || 'lista' } catch { return 'lista' } })
  const mudarVis = (v) => { setVis(v); try { sessionStorage.setItem('entregas_vis', v) } catch { /* ok */ } }
  const carregar = () => {
    api('entrega/projetos').then(setLista).catch((e) => setErro(e.message))
    if (gestor) api('campo/projetos').then(setCampo).catch(() => setCampo({}))
  }
  useEffect(() => { carregar() }, []) // eslint-disable-line
  if (erro) return <div className="err">{erro}</div>
  if (!lista) return <div className="muted">Carregando…</div>
  const concluida = (p) => /CONCLU|EXECUTAD|FINALIZ/.test(p.obra || '')
  const pendente = (p) => p.entrega !== 'gerada' && p.entrega !== 'baixa'
  const doCampo = (p) => campo[`${p.tab}:${p.id}`]
  const vis2 = filtraBusca(lista, busca, (p) => [p.codigo, p.cliente, p.cliente_codigo], (p) => casaCodigoCliente(busca, p))
    .filter((p) => (filtro === 'todas' || (filtro === 'geradas' ? p.entrega === 'gerada'
      : filtro === 'baixas' ? p.entrega === 'baixa'
      : filtro === 'campo' ? !!doCampo(p) && pendente(p) : concluida(p) && pendente(p))))
  const n = { pendentes: lista.filter((p) => concluida(p) && pendente(p)).length, geradas: lista.filter((p) => p.entrega === 'gerada').length,
    baixas: lista.filter((p) => p.entrega === 'baixa').length,
    campo: lista.filter((p) => doCampo(p) && pendente(p)).length }
  const selecionaveis = vis2.filter(pendente)
  const todasSel = selecionaveis.length > 0 && selecionaveis.every((p) => sel.has(chave(p)))
  const alternar = (p) => setSel((s) => { const x = new Set(s); x.has(chave(p)) ? x.delete(chave(p)) : x.add(chave(p)); return x })
  const alternarTodas = () => setSel((s) => {
    const x = new Set(s)
    if (todasSel) selecionaveis.forEach((p) => x.delete(chave(p)))
    else selecionaveis.forEach((p) => x.add(chave(p)))
    return x
  })
  const selecionados = lista.filter((p) => sel.has(chave(p)) && pendente(p))
  async function confirmarBaixa() {
    setBaixa((b) => ({ ...b, ocupado: true, erro: '' }))
    try {
      const r = await api('entrega/baixa-lote', { method: 'POST', body: {
        data: baixa.data, responsavel: baixa.responsavel,
        itens: selecionados.map((p) => ({ tab: p.tab, id: p.id })) } })
      setSel(new Set()); setBaixa(null); carregar()
      setMsg(`${r.total_baixados} entrega(s) baixada(s) como já feita(s).` +
        (r.total_pulados ? ` ${r.total_pulados} pulada(s): ${r.pulados.map((x) => `${x.codigo || x.id} (${x.motivo})`).join('; ')}.` : ''))
    } catch (e) { setBaixa((b) => ({ ...b, ocupado: false, erro: e.message })) }
  }
  async function desfazerBaixa(p) {
    if (!window.confirm(`Desfazer a baixa manual de ${p.codigo}? O projeto volta para as pendências de entrega técnica.`)) return
    try {
      await api(`entrega/${p.tab}/${p.id}/desfazer-baixa`, { method: 'POST', body: {} })
      setMsg(`Baixa de ${p.codigo} desfeita: voltou para as pendências.`); carregar()
    } catch (e) { setMsg(''); setErro(e.message) }
  }
  return <>
    {gestor && <span className="seg" style={{ marginBottom: 10, display: 'inline-flex' }}>
      <button className={vis === 'lista' ? 'on' : ''} onClick={() => mudarVis('lista')}>Entregas</button>
      <button className={vis === 'campo' ? 'on' : ''} onClick={() => mudarVis('campo')}>App de campo</button></span>}
    {gestor && vis === 'campo' ? <CampoApp projetos={lista} onBuscou={carregar} total={total} /> : <>
      <div className="row" style={{ gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        <input placeholder="Buscar por código, cliente ou ID L001" value={busca} onChange={(e) => setBusca(e.target.value)} style={{ minWidth: 'min(260px, 100%)', flex: '1 1 220px' }} />
        <span className="seg">{[['pendentes', `Obras concluídas sem entrega (${n.pendentes})`], ...(gestor ? [['campo', `Com equipe no app (${n.campo})`]] : []), ['geradas', `Entregas geradas (${n.geradas})`], ['baixas', `Já entregues (baixa manual) (${n.baixas})`], ['todas', 'Todas']].map(([k, l]) =>
          <button key={k} className={filtro === k ? 'on' : ''} onClick={() => setFiltro(k)}>{l}</button>)}</span>
      </div>
      {msg && <div className="note" style={{ marginBottom: 10 }}>{msg}</div>}
      {selecionados.length > 0 && <div className="row" style={{ gap: 8, marginBottom: 10, flexWrap: 'wrap', alignItems: 'center' }}>
        <b>{selecionados.length} selecionada(s)</b>
        <button className="btn gold" onClick={() => setBaixa({ data: hoje(), responsavel: '', ocupado: false, erro: '' })}>Marcar como já entregue</button>
        <button className="btn sm" onClick={() => setSel(new Set())}>Limpar seleção</button>
        <span className="muted" style={{ fontSize: 12 }}>Baixa manual: não gera PDF nem PPT, só tira das pendências com data e responsável.</span>
      </div>}
      <div className="tablewrap big"><table className="t"><thead><tr>
        <th style={{ width: 34 }}><input type="checkbox" aria-label="Selecionar todas as pendências visíveis" checked={todasSel}
          disabled={selecionaveis.length === 0} onChange={alternarTodas} /></th>
        <th>Projeto</th><th>Tipo</th><th>Cliente</th><th>Empresa</th><th>Obra</th><th>Conclusão</th>{gestor && <th>Campo</th>}<th>Entrega técnica</th><th /></tr></thead>
        <tbody>{vis2.map((p) => { const c = doCampo(p); return <tr key={p.tab + p.id} className="click" onClick={() => setAberta(p)}>
          <td onClick={(e) => e.stopPropagation()}>{pendente(p)
            ? <input type="checkbox" aria-label={`Selecionar ${p.codigo}`} checked={sel.has(chave(p))} onChange={() => alternar(p)} />
            : null}</td>
          <td><b>{p.codigo}</b></td><td>{p.tipo}</td><td>{p.cliente}</td><td>{cap(p.empresa)}</td>
          <td><Badge tone={concluida(p) ? 'ok' : 'info'}>{(p.obra || '').toLowerCase()}</Badge></td><td>{dateBR(p.conclusao) || '—'}</td>
          {gestor && <td title={c?.pessoas?.length ? 'No app: ' + c.pessoas.join(', ') : ''}>{c ? <>{c.aviso_em ? <Badge tone="ok">equipe concluiu {c.aviso_em.slice(8, 10)}/{c.aviso_em.slice(5, 7)}</Badge> : null}
            {' '}<span className="hint">{c.fotos} foto(s){c.videos ? ` · ${c.videos} vídeo(s)` : ''}</span></> : <span className="muted">—</span>}</td>}
          <td>{p.entrega === 'gerada' ? <Badge tone="ok">gerada {p.gerado_em ? `${p.gerado_em.slice(8, 10)}/${p.gerado_em.slice(5, 7)}` : ''}</Badge>
            : p.entrega === 'baixa' ? <span title={`Responsável: ${p.baixa_responsavel || '—'} · baixado por ${p.baixa_por || '—'}`}>
              <Badge tone="info">já entregue {p.baixa_data ? `${p.baixa_data.slice(8, 10)}/${p.baixa_data.slice(5, 7)}` : ''}</Badge></span>
            : p.entrega ? <Badge tone="warn">em preenchimento</Badge> : <span className="muted">—</span>}</td>
          <td><span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}>
            {p.entrega === 'baixa' && <button className="btn sm" onClick={(e) => { e.stopPropagation(); desfazerBaixa(p) }}>Desfazer baixa</button>}
            <button className="btn sm gold" onClick={(e) => { e.stopPropagation(); setAberta(p) }}>{p.entrega ? 'Abrir' : 'Fazer entrega'}</button>
          </span></td></tr> })}
          {vis2.length === 0 && <tr><td colSpan={gestor ? 10 : 9} className="muted" style={{ padding: 14 }}>Nada por aqui.</td></tr>}</tbody></table></div>
    </>}
    {baixa && <Modal title="Marcar como já entregue" onClose={() => !baixa.ocupado && setBaixa(null)}
      footer={<><button className="btn" disabled={baixa.ocupado} onClick={() => setBaixa(null)}>Cancelar</button>
        <button className="btn gold" disabled={baixa.ocupado || !baixa.data || baixa.responsavel.trim().length < 2} onClick={confirmarBaixa}>
          {baixa.ocupado ? 'Baixando…' : `Confirmar baixa de ${selecionados.length} projeto(s)`}</button></>}>
      {baixa.erro && <div className="err" style={{ marginBottom: 8 }}>{baixa.erro}</div>}
      <p>Estes <b>{selecionados.length} projeto(s)</b> saem das pendências como entrega já feita, <b>sem gerar PDF nem PPT</b>. Dá para desfazer depois, um a um, no filtro “Já entregues (baixa manual)”.</p>
      <div style={{ maxHeight: 180, overflowY: 'auto', marginBottom: 10 }}>
        {selecionados.map((p) => <div key={chave(p)} style={{ fontSize: 13 }}><b>{p.codigo}</b> · {p.cliente}</div>)}
      </div>
      <div className="fields">
        <Field label="Data em que a entrega foi feita"><input type="date" max={hoje()} value={baixa.data}
          onChange={(e) => setBaixa({ ...baixa, data: e.target.value })} /></Field>
        <Field label="Responsável pela entrega"><input value={baixa.responsavel} placeholder="Nome de quem entregou"
          onChange={(e) => setBaixa({ ...baixa, responsavel: e.target.value })} /></Field>
      </div>
    </Modal>}
    {aberta && <EntregaTecnica tab={aberta.tab} id={aberta.id} onClose={() => { setAberta(null); carregar() }} />}
  </>
}
