// Entregas técnicas (no bloco Estoque desde 19/11/2026): também do operador (responsável pela entrega, pela rede). Mostra só código, cliente,
// empresa e situação da obra/entrega — nada de valor, custo ou margem. Abre a mesma janela do projeto (EntregaTecnica).
// 2/12/2026: coluna "Campo" (fotos/vídeos/aviso vindos do app de campo) e a aba "App de campo" (só administrador e master).
import { useEffect, useState } from 'react'
import { api, cap, dateBR, useApp } from '../lib'
import { Badge } from '../components/ui'
import EntregaTecnica from '../components/EntregaTecnica'
import CampoApp from '../components/CampoApp'
import { casaCodigoCliente } from '../lib/codigoCliente'

export default function Entregas() {
  const { meta } = useApp()
  const total = meta?.papel !== 'usuario' && meta?.papel !== 'operador'
  // 8/12/2026: a aba "App de campo" do quadro de acessos também abre a equipe e os projetos do app
  const soCampo = !total && (meta?.usuario?.abas || []).includes('campo')
  const gestor = total || soCampo
  const [lista, setLista] = useState(null), [erro, setErro] = useState(''), [campo, setCampo] = useState({})
  const [busca, setBusca] = useState(''), [filtro, setFiltro] = useState('pendentes'), [aberta, setAberta] = useState(null)
  const [vis, setVis] = useState(() => { try { return sessionStorage.getItem('entregas_vis') || 'lista' } catch { return 'lista' } })
  const mudarVis = (v) => { setVis(v); try { sessionStorage.setItem('entregas_vis', v) } catch { /* ok */ } }
  const carregar = () => {
    api('entrega/projetos').then(setLista).catch((e) => setErro(e.message))
    if (gestor) api('campo/projetos').then(setCampo).catch(() => setCampo({}))
  }
  useEffect(() => { carregar() }, []) // eslint-disable-line
  if (erro) return <div className="err">{erro}</div>
  if (!lista) return <div className="muted">Carregando…</div>
  const q = busca.trim().toLowerCase()
  const concluida = (p) => /CONCLU|EXECUTAD|FINALIZ/.test(p.obra || '')
  const doCampo = (p) => campo[`${p.tab}:${p.id}`]
  const vis2 = lista.filter((p) => (!q || casaCodigoCliente(busca, p) ||
    `${p.codigo} ${p.cliente} ${p.cliente_codigo || ''}`.toLowerCase().includes(q))
    && (filtro === 'todas' || (filtro === 'geradas' ? p.entrega === 'gerada' : filtro === 'campo' ? !!doCampo(p) && p.entrega !== 'gerada' : concluida(p) && p.entrega !== 'gerada')))
  const n = { pendentes: lista.filter((p) => concluida(p) && p.entrega !== 'gerada').length, geradas: lista.filter((p) => p.entrega === 'gerada').length,
    campo: lista.filter((p) => doCampo(p) && p.entrega !== 'gerada').length }
  return <>
    {gestor && <span className="seg" style={{ marginBottom: 10, display: 'inline-flex' }}>
      <button className={vis === 'lista' ? 'on' : ''} onClick={() => mudarVis('lista')}>Entregas</button>
      <button className={vis === 'campo' ? 'on' : ''} onClick={() => mudarVis('campo')}>App de campo</button></span>}
    {gestor && vis === 'campo' ? <CampoApp projetos={lista} onBuscou={carregar} total={total} /> : <>
      <div className="row" style={{ gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        <input placeholder="Buscar por código, cliente ou ID L001" value={busca} onChange={(e) => setBusca(e.target.value)} style={{ minWidth: 260 }} />
        <span className="seg">{[['pendentes', `Obras concluídas sem entrega (${n.pendentes})`], ...(gestor ? [['campo', `Com equipe no app (${n.campo})`]] : []), ['geradas', `Entregas geradas (${n.geradas})`], ['todas', 'Todas']].map(([k, l]) =>
          <button key={k} className={filtro === k ? 'on' : ''} onClick={() => setFiltro(k)}>{l}</button>)}</span>
      </div>
      <div className="tablewrap big"><table className="t"><thead><tr><th>Projeto</th><th>Tipo</th><th>Cliente</th><th>Empresa</th><th>Obra</th><th>Conclusão</th>{gestor && <th>Campo</th>}<th>Entrega técnica</th><th /></tr></thead>
        <tbody>{vis2.map((p) => { const c = doCampo(p); return <tr key={p.tab + p.id} className="click" onClick={() => setAberta(p)}>
          <td><b>{p.codigo}</b></td><td>{p.tipo}</td><td>{p.cliente}</td><td>{cap(p.empresa)}</td>
          <td><Badge tone={concluida(p) ? 'ok' : 'info'}>{(p.obra || '').toLowerCase()}</Badge></td><td>{dateBR(p.conclusao) || '—'}</td>
          {gestor && <td title={c?.pessoas?.length ? 'No app: ' + c.pessoas.join(', ') : ''}>{c ? <>{c.aviso_em ? <Badge tone="ok">equipe concluiu {c.aviso_em.slice(8, 10)}/{c.aviso_em.slice(5, 7)}</Badge> : null}
            {' '}<span className="hint">{c.fotos} foto(s){c.videos ? ` · ${c.videos} vídeo(s)` : ''}</span></> : <span className="muted">—</span>}</td>}
          <td>{p.entrega === 'gerada' ? <Badge tone="ok">gerada {p.gerado_em ? `${p.gerado_em.slice(8, 10)}/${p.gerado_em.slice(5, 7)}` : ''}</Badge> : p.entrega ? <Badge tone="warn">em preenchimento</Badge> : <span className="muted">—</span>}</td>
          <td><button className="btn sm gold" onClick={(e) => { e.stopPropagation(); setAberta(p) }}>{p.entrega ? 'Abrir' : 'Fazer entrega'}</button></td></tr> })}
          {vis2.length === 0 && <tr><td colSpan={gestor ? 9 : 8} className="muted" style={{ padding: 14 }}>Nada por aqui.</td></tr>}</tbody></table></div>
    </>}
    {aberta && <EntregaTecnica tab={aberta.tab} id={aberta.id} onClose={() => { setAberta(null); carregar() }} />}
  </>
}
