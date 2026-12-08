// ERP único (7/12/2026): Vendas e ranking, Status das obras (kit, instalação, homologação), Protocolos e Comunicação.
// Os projetos vêm das tabelas do Financeiro; aqui só se acompanha o andamento (nada de valor, custo ou recebimento).
import { useEffect, useState } from 'react'
import { api, brl, dateBR, MESES } from '../lib'
import { Badge, Field, Kpi, Modal, Tabs, useToast } from '../components/ui'
import Quadro from '../components/Quadro'
import { useOpcoes } from './Crm'

const TAB_NOME = { instalacao: 'Instalação', manutencao: 'Manutenção', preventiva: 'Preventiva', seguros: 'Seguro / monitoramento' }

// --------------------------------------------------------------------- Vendas e ranking
// 8/12/2026: as vendas são as mesmas do Relatório comercial (projetos do Financeiro pela data de início, com a comissão
// pela regra do vendedor). A que veio do CRM abre a OP de origem. O vendedor vê só as dele; administrador, master e quem
// tem "Vendas e ranking de toda a equipe" veem todos.
const pct = (v) => (v === null || v === undefined ? '–' : `${(v * 100).toFixed(0).replace('.', ',')}%`)
export function Vendas({ podeCrm = true }) {
  const op = useOpcoes()
  const [ano, setAno] = useState(new Date().getFullYear()), [mes, setMes] = useState(0)
  const [vendas, setVendas] = useState(null), [rk, setRk] = useState([]), [erro, setErro] = useState(''), [aba, setAba] = useState('ranking')
  useEffect(() => {
    api(`crm/vendas?ano=${ano}`).then(setVendas).catch((e) => setErro(e.message))
    api(`crm/ranking?ano=${ano}&mes=${mes}`).then(setRk).catch((e) => setErro(e.message))
  }, [ano, mes])
  if (!op || !vendas) return <div className="card">{erro || 'Carregando…'}</div>
  const doMes = vendas.filter((v) => !mes || v.mes === mes)
  const total = doMes.reduce((a, v) => a + v.valor, 0), comissao = doMes.reduce((a, v) => a + v.comissao, 0)
  const equipe = op.equipe
  const eu = rk[0]
  return <div>
    <div className="card"><div className="toolbar">
      <select value={ano} onChange={(e) => setAno(Number(e.target.value))}>{[ano - 1, ano, ano + 1].map((a) => <option key={a}>{a}</option>)}</select>
      <select value={mes} onChange={(e) => setMes(Number(e.target.value))}><option value={0}>Ano todo</option>{MESES.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}</select>
      <Tabs tabs={[['ranking', equipe ? 'Ranking' : 'Meu desempenho'], ['vendas', equipe ? 'Vendas' : 'Minhas vendas']]} value={aba} onChange={setAba} />
      <span className="muted" style={{ marginLeft: 'auto' }}>{equipe ? 'Toda a equipe' : `Só as suas vendas${op.eu ? ` (${op.eu.nome})` : ''}`}</span>
    </div>{erro && <div className="err">{erro}</div>}</div>
    <div className="grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)', marginBottom: 14 }}>
      <Kpi label="Vendas no período" value={String(doMes.length)} /><Kpi label="Valor vendido" value={brl(total)} />
      <Kpi label="Ticket médio" value={doMes.length ? brl(total / doMes.length) : '–'} /><Kpi label="Comissão prevista" value={brl(comissao)} />
    </div>
    {aba === 'ranking' && !equipe && <div className="card">
      {eu ? <div className="rk-eu"><div className="rk-pos">{eu.posicao}º<small>de {eu.de} vendedores</small></div>
        <div className="rk-num"><div><small>Valor vendido</small><b>{brl(eu.valor)}</b></div><div><small>Vendas</small><b>{eu.vendas}</b></div><div><small>Comissão prevista</small><b>{brl(eu.comissao)}</b></div>
          <div><small>OPs em andamento</small><b>{eu.abertas}</b></div><div><small>Ganhas / perdidas</small><b>{eu.ganhas} / {eu.perdidas}</b></div><div><small>Conversão</small><b>{pct(eu.conversao)}</b></div></div></div>
        : <div className="muted">Nenhuma venda sua no período.</div>}
    </div>}
    {aba === 'ranking' && equipe && <div className="card"><div className="tablewrap"><table className="t"><thead><tr><th>Posição</th><th>Vendedor</th><th className="num">Vendas</th><th className="num">Valor</th><th className="num">Ticket médio</th><th className="num">Módulos</th><th className="num">Comissão prevista</th><th className="num">OPs em andamento</th><th className="num">Ganhas</th><th className="num">Perdidas</th><th className="num">Conversão</th></tr></thead><tbody>
      {rk.map((r) => <tr key={r.vendedor}><td><b>{r.posicao}º</b></td><td>{r.vendedor}</td><td className="num">{r.vendas}</td><td className="num"><b>{brl(r.valor)}</b></td><td className="num">{r.ticket ? brl(r.ticket) : '–'}</td>
        <td className="num">{r.modulos || '–'}</td><td className="num">{brl(r.comissao)}</td><td className="num">{r.abertas}</td><td className="num">{r.ganhas}</td><td className="num">{r.perdidas}</td><td className="num">{pct(r.conversao)}</td></tr>)}
      {rk.length === 0 && <tr><td colSpan={11} className="muted">Sem vendas no período.</td></tr>}
    </tbody></table></div><div className="muted" style={{ marginTop: 8 }}>Mesmo número do Relatório comercial: projetos do Financeiro pela data de início; comissão pela regra de cada vendedor (Configurações comerciais). OPs: as abertas no CRM no período.</div></div>}
    {aba === 'vendas' && <div className="card"><div className="tablewrap"><table className="t"><thead><tr><th>Data</th><th>ID projeto</th><th>Cliente</th><th>Tipo</th><th>Empresa</th>{equipe && <th>Vendedor</th>}<th className="num">Valor</th><th className="num">Comissão</th><th>Origem</th></tr></thead><tbody>
      {doMes.map((v) => <tr key={v.tab + v.id}><td>{dateBR(v.data)}</td><td><b>{v.codigo || '–'}</b></td><td>{v.cliente}</td><td>{v.tipo_nome}</td><td>{v.empresa}</td>{equipe && <td>{v.vendedor}</td>}<td className="num">{brl(v.valor)}</td><td className="num">{brl(v.comissao)}</td>
        <td>{v.oportunidade_id ? (podeCrm ? <button className="link" onClick={() => { window.location.hash = `crm/op/${v.oportunidade_id}` }}>{v.op_numero || 'OP'}</button> : v.op_numero || 'CRM') : <span className="muted">lançada no Financeiro</span>}</td></tr>)}
      {doMes.length === 0 && <tr><td colSpan={9} className="muted">Nenhuma venda no período.</td></tr>}
    </tbody></table></div></div>}
  </div>
}

// --------------------------------------------------------------------- Status das obras
export function Obras() {
  const op = useOpcoes()
  const [setor, setSetor] = useState('kit'), [rows, setRows] = useState(null), [erro, setErro] = useState('')
  const [toast, setToast] = useToast()
  const load = () => api(`obras/painel?setor=${setor}`).then(setRows).catch((e) => setErro(e.message))
  useEffect(() => { setRows(null); load() }, [setor]) // eslint-disable-line
  async function mover(r, etapa) {
    try { await api('obras/status', { method: 'PUT', body: { vinc_tab: r.vinc_tab, vinc_ref: r.vinc_ref, setor, etapa } }); load() } catch (e) { setToast(e.message) }
  }
  if (!op) return <div className="card">Carregando…</div>
  return <div>
    {toast}
    <div className="card"><div className="toolbar"><Tabs tabs={[['kit', 'Entrega do kit'], ['instalacao', 'Instalação'], ['homologacao', 'Homologação']]} value={setor} onChange={setSetor} />
      <span className="muted" style={{ marginLeft: 'auto' }}>Arraste o cartão para mudar a etapa. Os projetos entram aqui quando a venda é registrada.</span></div>
      {erro && <div className="err">{erro}</div>}</div>
    {rows && <Quadro colunas={(op.setores[setor] || []).map((e) => [e, e.charAt(0) + e.slice(1).toLowerCase()])} rows={rows}
      chave={(r) => `${r.vinc_tab}-${r.vinc_ref}`} onMove={mover} vazio="Nenhum projeto nesta etapa"
      cartao={(r) => <>
        <div className="ktop"><div className="kid">{r.id_projeto || `${TAB_NOME[r.vinc_tab]} #${r.vinc_ref}`}</div><span className="muted">{r.empresa}</span></div>
        <div className="kcli">{r.cliente}</div>
        <div className="kmeta"><span>{dateBR(r.data)}</span>{r.vendedor && <span>{r.vendedor}</span>}</div>
        {r.por && <div className="kmeta muted">por {r.por} · {dateBR((r.atualizado_em || '').slice(0, 10))}</div>}
      </>} />}
  </div>
}

// --------------------------------------------------------------------- Protocolos
const PROT_VAZIO = { tipo: 'Homologação concessionária', numero: '', orgao: '', status: 'ABERTO', abertura: '', prazo: '', conclusao: '', obs: '', vinc_tab: 'instalacao', vinc_ref: '' }

export function Protocolos() {
  const op = useOpcoes()
  const [rows, setRows] = useState(null), [obras, setObras] = useState([]), [ed, setEd] = useState(null), [erro, setErro] = useState('')
  const [toast, setToast] = useToast()
  const load = () => api('obras/protocolos').then(setRows).catch((e) => setErro(e.message))
  useEffect(() => { load(); api('obras/painel?setor=instalacao').then(setObras).catch(() => {}) }, [])
  const u = (k) => (e) => setEd((x) => ({ ...x, [k]: e.target.value }))
  async function salvar() {
    try {
      if (ed.id) await api(`obras/protocolos/${ed.id}`, { method: 'PUT', body: ed })
      else await api('obras/protocolos', { method: 'POST', body: ed })
      setEd(null); setToast('Protocolo salvo.'); load()
    } catch (e) { setErro(e.message) }
  }
  async function excluir() {
    if (!window.confirm('Excluir este protocolo?')) return
    try { await api(`obras/protocolos/${ed.id}`, { method: 'DELETE' }); setEd(null); load() } catch (e) { setErro(e.message) }
  }
  async function mover(r, status) { try { await api(`obras/protocolos/${r.id}`, { method: 'PUT', body: { status } }); load() } catch (e) { setToast(e.message) } }
  if (!op || !rows) return <div className="card">{erro || 'Carregando…'}</div>
  return <div>
    {toast}
    <div className="card"><div className="toolbar"><button className="btn pri" onClick={() => setEd({ ...PROT_VAZIO })}>Novo protocolo</button>
      <span className="muted" style={{ marginLeft: 'auto' }}>{rows.filter((r) => r.atrasado).length} com prazo vencido</span></div></div>
    <Quadro colunas={op.status_protocolo.map((s) => [s, s.charAt(0) + s.slice(1).toLowerCase()])} rows={rows} onOpen={(r) => setEd({ ...PROT_VAZIO, ...r })} onMove={mover}
      cartao={(r) => <>
        <div className="ktop"><div className="kid">{r.tipo}</div>{r.atrasado && <Badge tone="bad">prazo vencido</Badge>}</div>
        <div className="kcli">{r.cliente || 'sem projeto'}</div>
        <div className="kmeta">{r.numero && <span>nº {r.numero}</span>}{r.orgao && <span>{r.orgao}</span>}{r.prazo && <span>prazo {dateBR(r.prazo)}</span>}</div>
      </>} />
    {ed && <Modal title={ed.id ? `Protocolo · ${ed.tipo}` : 'Novo protocolo'} onClose={() => setEd(null)} wide
      footer={<>{ed.id && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={excluir}>Excluir</button>}<button className="btn" onClick={() => setEd(null)}>Cancelar</button><button className="btn pri" onClick={salvar}>Salvar</button></>}>
      {erro && <div className="err">{erro}</div>}
      <div className="fields">
        <Field label="Projeto"><select value={ed.vinc_ref || ''} onChange={(e) => { const o = obras.find((x) => String(x.vinc_ref) === e.target.value && x.vinc_tab === 'instalacao'); setEd((x) => ({ ...x, vinc_tab: o ? o.vinc_tab : 'instalacao', vinc_ref: e.target.value })) }}>
          <option value="">–</option>{obras.filter((o) => o.vinc_tab === 'instalacao').map((o) => <option key={o.vinc_ref} value={o.vinc_ref}>{o.id_projeto || '#' + o.vinc_ref} · {o.cliente}</option>)}</select></Field>
        <Field label="Tipo"><select value={ed.tipo} onChange={u('tipo')}>{op.tipos_protocolo.map((t) => <option key={t}>{t}</option>)}</select></Field>
        <Field label="Número do protocolo"><input value={ed.numero || ''} onChange={u('numero')} /></Field>
        <Field label="Órgão / concessionária"><input value={ed.orgao || ''} onChange={u('orgao')} /></Field>
        <Field label="Situação"><select value={ed.status} onChange={u('status')}>{op.status_protocolo.map((s) => <option key={s}>{s}</option>)}</select></Field>
        <Field label="Abertura"><input type="date" value={ed.abertura || ''} onChange={u('abertura')} /></Field>
        <Field label="Prazo"><input type="date" value={ed.prazo || ''} onChange={u('prazo')} /></Field>
        <Field label="Conclusão"><input type="date" value={ed.conclusao || ''} onChange={u('conclusao')} /></Field>
        <Field label="Observação"><input value={ed.obs || ''} onChange={u('obs')} /></Field>
      </div>
    </Modal>}
  </div>
}

// --------------------------------------------------------------------- Comunicação
export function Avisos() {
  const op = useOpcoes()
  const [rows, setRows] = useState(null), [novo, setNovo] = useState({ titulo: '', texto: '', setor: 'GERAL' }), [filtro, setFiltro] = useState('ABERTO'), [erro, setErro] = useState('')
  const load = () => api(`avisos${filtro ? '?status=' + filtro : ''}`).then(setRows).catch((e) => setErro(e.message))
  useEffect(() => { load() }, [filtro]) // eslint-disable-line
  async function enviar() { try { await api('avisos', { method: 'POST', body: novo }); setNovo({ titulo: '', texto: '', setor: novo.setor }); load() } catch (e) { setErro(e.message) } }
  async function resolver(a) { try { await api(`avisos/${a.id}`, { method: 'PUT', body: { reabrir: a.status === 'RESOLVIDO' } }); load() } catch (e) { setErro(e.message) } }
  if (!op || !rows) return <div className="card">{erro || 'Carregando…'}</div>
  return <div>
    <div className="card"><h2>Novo aviso</h2>
      {erro && <div className="err">{erro}</div>}
      <div className="fields">
        <Field label="Para o setor"><select value={novo.setor} onChange={(e) => setNovo((n) => ({ ...n, setor: e.target.value }))}>{op.setores_aviso.map((s) => <option key={s}>{s}</option>)}</select></Field>
        <Field label="Título"><input value={novo.titulo} onChange={(e) => setNovo((n) => ({ ...n, titulo: e.target.value }))} /></Field>
        <Field label="Mensagem"><input value={novo.texto} onChange={(e) => setNovo((n) => ({ ...n, texto: e.target.value }))} /></Field>
      </div>
      <div className="toolbar" style={{ marginTop: 8 }}><button className="btn pri" disabled={!novo.titulo.trim()} onClick={enviar}>Publicar</button></div>
    </div>
    <div className="card"><div className="toolbar"><Tabs tabs={[['ABERTO', 'Em aberto'], ['RESOLVIDO', 'Resolvidos'], ['', 'Todos']]} value={filtro} onChange={setFiltro} /></div>
      <div className="tablewrap"><table className="t"><thead><tr><th>Data</th><th>Setor</th><th>Título</th><th>Mensagem</th><th>De</th><th>Situação</th></tr></thead><tbody>
        {rows.map((a) => <tr key={a.id}><td>{dateBR((a.criado_em || '').slice(0, 10))}</td><td>{a.setor}</td><td>{a.titulo}</td><td>{a.texto || '–'}</td><td>{a.criado_por}</td>
          <td><button className="btn sm" onClick={() => resolver(a)}>{a.status === 'RESOLVIDO' ? `Resolvido por ${a.resolvido_por} · reabrir` : 'Marcar resolvido'}</button></td></tr>)}
        {rows.length === 0 && <tr><td colSpan={6} className="muted">Nenhum aviso.</td></tr>}
      </tbody></table></div></div>
  </div>
}
