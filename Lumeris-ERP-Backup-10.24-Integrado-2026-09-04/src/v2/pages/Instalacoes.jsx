// Instalações (8/12/2026): agenda e desempenho dos serviços de campo, no padrão do ERP oficial e melhorada.
// Cada indicador é clicável: filtra a lista e mostra o que o número conta. #instalacoes/novo e #instalacoes/12 abrem o
// serviço em página inteira. Servidor: instalacoes.py ("Instalação de projeto" avança o Status dos projetos).
import { useEffect, useMemo, useState } from 'react'
import { api, brl, cacheTela, dateBR, useApp } from '../lib'
import { Badge, Field, useToast } from '../components/ui'
import { casaCodigoCliente } from '../lib/codigoCliente'
import { filtraBusca } from '../lib/busca'

const ir = (h) => { window.dispatchEvent(new CustomEvent('lumeris:v2-rota', { detail: { pagina: 'instalacoes', rota: h } })) } // unificado: sem hash, quem troca a sub-rota é o V2App
const hojeIso = () => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}` }
const TOM_ST = { concluida: 'ok', cancelada: 'bad', em_andamento: 'warn', programada: 'warn', pendente: 'bad' }
const FILTRO_VAZIO = { de: '', ate: '', tipo: '', status: '', busca: '', kpi: '' }
const VAZIO = { vinc: '', cliente: '', tipo: 'instalacao_projeto', equipe_tipo: '', responsavel: '', status: 'sem_programacao', data_entrada: '', prazo_limite: '', data_prevista: '', data_certa: 0, data_conclusao: '', placas: '', custo_terceiro: '', posvenda_prazo: '', posvenda_feito: '', obs: '', conclusao: '' }
const dentro = (d, de, ate) => !!d && (!de || d >= de) && (!ate || d <= ate)

// os indicadores: o número, a explicação e o filtro que aplicam na lista
const KPIS = [
  ['entradas', 'Entradas no período', (r, f) => dentro(r.data_entrada, f.de, f.ate), 'Serviços que entraram (data de entrada) no período escolhido.', ''],
  ['realizados', 'Realizados no período', (r, f) => r.status === 'concluida' && dentro(r.data_conclusao, f.de, f.ate), 'Serviços concluídos com data de conclusão no período.', 'ok'],
  ['posvenda', 'Pós-venda pendente', (r) => r.posvenda_pendente, 'Concluídos sem o contato de pós-venda registrado. Prazo: 2 dias úteis depois da conclusão.', 'warn'],
  ['atraso', 'Em atraso', (r) => r.atrasado, 'Abertos com o prazo limite vencido (15 dias úteis da entrada, se não foi informado outro).', 'bad'],
  ['andamento', 'Em andamento', (r) => r.status === 'em_andamento', 'Execução aberta (status Em andamento).', 'warn'],
  ['liberacao', 'Falta liberação', (r) => r.status.startsWith('aguardando_'), 'Aguardando projeto, material, cliente, concessionária, fabricante, instalação ou entrega técnica para programar.', 'warn'],
  ['sem_prog', 'Sem programação', (r) => r.sem_programacao, 'Abertos sem data prevista e sem responsável definidos.', 'warn'],
]

function Formulario({ id, op, rows, depois, projetoInicial }) {
  const atual = id ? rows.find((r) => r.id === id) : null
  const [ed, setEd] = useState(() => {
    if (atual) return { ...VAZIO, ...atual, vinc: atual.vinc_tab ? `${atual.vinc_tab}:${atual.vinc_ref}` : '', placas: atual.placas ?? '', custo_terceiro: atual.custo_terceiro ?? '' }
    const p = projetoInicial && op.projetos.find((x) => x.vinc_tab === 'instalacao' && String(x.vinc_ref) === String(projetoInicial))
    return { ...VAZIO, data_entrada: hojeIso(), vinc: p ? `instalacao:${p.vinc_ref}` : '', cliente: p ? p.cliente : '' }
  })
  const [erro, setErro] = useState(''), [salvando, setSalvando] = useState(false)
  if (id && !atual) return <div className="card"><div className="err">Serviço não encontrado.</div><button className="btn" onClick={() => ir('instalacoes')}>Voltar</button></div>
  const u = (k) => (e) => setEd((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? (e.target.checked ? 1 : 0) : e.target.value }))
  function projeto(e) {
    const p = op.projetos.find((x) => `${x.vinc_tab}:${x.vinc_ref}` === e.target.value)
    setEd((x) => ({ ...x, vinc: e.target.value, cliente: x.cliente || (p && p.cliente) || '' }))
  }
  async function salvar(e) {
    e.preventDefault(); setSalvando(true); setErro('')
    const [vt, vr] = ed.vinc ? ed.vinc.split(':') : [null, null]
    const body = { ...ed, vinc_tab: vt, vinc_ref: vr }
    delete body.vinc
    try {
      if (id) await api(`obras/servicos/${id}`, { method: 'PUT', body }); else await api('obras/servicos', { method: 'POST', body })
      depois('Serviço salvo.'); ir('instalacoes')
    } catch (e2) { setErro(e2.message) } finally { setSalvando(false) }
  }
  async function excluir() {
    if (!window.confirm('Excluir este serviço? Fica registrado na trilha.')) return
    try { await api(`obras/servicos/${id}`, { method: 'DELETE' }); depois('Serviço excluído.'); ir('instalacoes') } catch (e) { setErro(e.message) }
  }
  const proprio = atual?.custo_proprio || 0, terc = Number(ed.custo_terceiro) || 0
  return <form className="card prot-form" onSubmit={salvar}>
    <div className="prot-form-head">
      <div><h2>{id ? `Serviço #${id}` : 'Novo serviço / instalação'}</h2><small className="muted">{id ? `aberto por ${atual.criado_por || '–'} em ${dateBR(String(atual.criado_em || '').slice(0, 10))}` : `Prazo padrão: ${op.prazo_dias_uteis} dias úteis da entrada; pós-venda: ${op.posvenda_dias_uteis} dias úteis depois da conclusão.`}</small></div>
      <button type="button" className="btn" onClick={() => ir('instalacoes')}>← Voltar para instalações</button>
    </div>
    {erro && <div className="err">{erro}</div>}
    <div className="prot-grade">
      <Field label="Projeto"><select value={ed.vinc} onChange={projeto}><option value="">Sem projeto</option>{op.projetos.map((p) => <option key={`${p.vinc_tab}:${p.vinc_ref}`} value={`${p.vinc_tab}:${p.vinc_ref}`}>{p.codigo || `#${p.vinc_ref}`} · {p.cliente}</option>)}</select></Field>
      <Field label="Cliente"><input value={ed.cliente || ''} onChange={u('cliente')} /></Field>
      <Field label="Tipo de serviço"><select value={ed.tipo} onChange={u('tipo')}>{Object.entries(op.tipos).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
      <Field label="Tipo de equipe"><select value={ed.equipe_tipo || ''} onChange={u('equipe_tipo')}><option value="">–</option>{Object.entries(op.equipes).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
      <Field label="Status"><select value={ed.status} onChange={u('status')}>{Object.entries(op.status).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
      <Field label="Responsável pelo serviço"><input list="inst-resp" value={ed.responsavel || ''} onChange={u('responsavel')} placeholder="Técnico, parceiro ou responsável" /><datalist id="inst-resp">{op.responsaveis.map((n) => <option key={n} value={n} />)}</datalist></Field>
      <Field label="Data de entrada"><input type="date" value={ed.data_entrada || ''} onChange={u('data_entrada')} /></Field>
      <Field label="Prazo limite"><input type="date" value={ed.prazo_limite || ''} onChange={u('prazo_limite')} title="Vazio = 15 dias úteis da entrada" /></Field>
      <Field label="Data prevista / agenda"><input type="date" value={ed.data_prevista || ''} onChange={u('data_prevista')} /></Field>
      <Field label="Situação da data"><select value={ed.data_certa ? 1 : 0} onChange={(e) => setEd((x) => ({ ...x, data_certa: Number(e.target.value) }))}><option value={0}>A confirmar</option><option value={1}>Confirmada</option></select></Field>
      <Field label="Data de conclusão"><input type="date" value={ed.data_conclusao || ''} onChange={u('data_conclusao')} /></Field>
      <Field label="Quantidade de placas"><input type="number" min="0" step="1" value={ed.placas} onChange={u('placas')} /></Field>
      <Field label="Custo da mão de obra terceirizada / referência (R$)"><input type="number" min="0" step="0.01" value={ed.custo_terceiro} onChange={u('custo_terceiro')} placeholder="0,00" /></Field>
      <Field label="Prazo contato pós-venda"><input type="date" value={ed.posvenda_prazo || ''} onChange={u('posvenda_prazo')} /></Field>
      <Field label="Contato pós-venda realizado"><input type="date" value={ed.posvenda_feito || ''} onChange={u('posvenda_feito')} /></Field>
      <Field label="Custo da equipe própria (presença)"><input readOnly value={id ? brl(proprio) : 'calculado depois de salvar'} title="Dias lançados neste projeto no Controle de presença" /></Field>
      {id && terc > 0 && <Field label="Eficiência (terceirizada − própria)"><input readOnly value={brl(terc - proprio)} /></Field>}
      <div className="full"><Field label="Observações"><textarea rows={3} value={ed.obs || ''} onChange={u('obs')} /></Field></div>
      <div className="full"><Field label="Conclusão (o que foi feito)"><textarea rows={3} value={ed.conclusao || ''} onChange={u('conclusao')} /></Field></div>
    </div>
    <div className="toolbar prot-form-acoes">
      {id && <button type="button" className="btn danger" onClick={excluir}>Excluir</button>}
      <span style={{ marginLeft: 'auto' }} />
      <button type="button" className="btn" onClick={() => ir('instalacoes')}>Cancelar</button>
      <button className="btn pri" disabled={salvando}>{salvando ? 'Salvando…' : 'Salvar serviço'}</button>
    </div>
  </form>
}

export default function Instalacoes({ rota = 'instalacoes' }) {
  const { refreshKey } = useApp()
  const [sub0, qs] = (rota.split('/')[1] || '').split('?')
  const sub = sub0 || ''
  const [d, setD] = useState(() => cacheTela.get('instalacoes')?.d || null), [op, setOp] = useState(() => cacheTela.get('instalacoes')?.op || null), [erro, setErro] = useState('')
  const [f, setF] = useState(() => { try { return { ...FILTRO_VAZIO, ...JSON.parse(localStorage.getItem('instFiltros') || '{}') } } catch { return FILTRO_VAZIO } })
  useEffect(() => { try { localStorage.setItem('instFiltros', JSON.stringify(f)) } catch { /* ok */ } }, [f])
  const [toast, setToast] = useToast()
  const load = () => Promise.all([api('obras/servicos'), api('obras/servicos-opcoes')]).then(([a, b]) => { cacheTela.set('instalacoes', { d: a, op: b }); setD(a); setOp(b) }).catch((e) => setErro(e.message))
  useEffect(() => { load() }, [sub, refreshKey]) // eslint-disable-line
  const rows = d?.servicos || []
  const doPeriodo = useMemo(() => rows.filter((r) => !(f.de || f.ate) || [r.data_entrada, r.data_prevista, r.data_conclusao].some((x) => dentro(x, f.de, f.ate))), [rows, f.de, f.ate])
  const lista = useMemo(() => {
    const k = KPIS.find(([c]) => c === f.kpi)
    return filtraBusca(doPeriodo, f.busca, (r) => [r.cliente, r.cliente_codigo, r.projeto, r.responsavel, op?.status[r.status]], (r) => casaCodigoCliente(f.busca, r))
      .filter((r) => (!f.tipo || r.tipo === f.tipo) && (!f.status || r.status === f.status)
      && (!k || k[2](r, f)))
  }, [doPeriodo, f, op])
  if (!d || !op) return <div className="card">{erro || 'Carregando…'}</div>
  const depois = (msg) => { setToast(msg); load() }
  if (sub === 'novo') return <>{toast}<Formulario key="novo" op={op} rows={rows} depois={depois} projetoInicial={new URLSearchParams(qs || '').get('projeto')} /></>
  if (/^\d+$/.test(sub)) return <>{toast}<Formulario key={sub} id={Number(sub)} op={op} rows={rows} depois={depois} /></>
  const kpiAtual = KPIS.find(([c]) => c === f.kpi)
  const efic = doPeriodo.filter((r) => r.status === 'concluida' && (r.custo_terceiro || r.custo_proprio))
  const terc = efic.reduce((a, r) => a + (r.custo_terceiro || 0), 0), prop = efic.reduce((a, r) => a + (r.custo_proprio || 0), 0)
  const periodo = f.de || f.ate ? `${f.de ? dateBR(f.de) : 'sem início'} até ${f.ate ? dateBR(f.ate) : 'hoje'}` : 'todo o histórico'
  const filtrando = JSON.stringify(f) !== JSON.stringify(FILTRO_VAZIO)
  async function criar(p) { try { await api('obras/servicos', { method: 'POST', body: { tipo: 'instalacao_projeto', vinc_tab: p.vinc_tab, vinc_ref: p.vinc_ref } }); depois(`Serviço criado para ${p.id_projeto || p.cliente}.`) } catch (e) { setErro(e.message) } }
  return <div className="inst-pagina">
    {toast}
    <div className="card">
      <div className="panel-head"><div><h2>Agenda e desempenho</h2><small className="muted">Serviços de campo: instalações, manutenções, retrabalho e pós-venda. Clique num indicador para ver na lista o que ele conta.</small></div>
        <div className="toolbar" style={{ marginLeft: 'auto' }}><button className="btn pri" onClick={() => ir('instalacoes/novo')}>Novo serviço / instalação</button></div></div>
      {erro && <div className="err">{erro}</div>}
      <div className="inst-kpis">
        {KPIS.map(([c, l, fn, expl, tom]) => { const n = doPeriodo.filter((r) => fn(r, f)).length
          return <button key={c} type="button" className={'prot-kpi ' + (n ? tom : 'ok') + (f.kpi === c ? ' on' : '')} title={expl} onClick={() => setF((x) => ({ ...x, kpi: x.kpi === c ? '' : c }))}>
            <span>{l}</span><b>{n}</b><small className="muted">{c === 'posvenda' ? `${doPeriodo.filter((r) => r.posvenda_atrasado).length} fora do prazo` : c === 'atraso' ? 'prazo vencido' : periodo}</small></button> })}
        <div className={'prot-kpi ' + (terc - prop >= 0 ? 'ok' : 'bad')} title="Concluídos no período: custo de referência da terceirizada menos o custo da equipe própria (presença)">
          <span>Eficiência da mão de obra</span><b>{brl(terc - prop)}</b><small className="muted">Terceirizada {brl(terc)} − própria {brl(prop)}</small></div>
      </div>
      {kpiAtual && <div className="inst-explica"><b>{kpiAtual[1]}:</b> {kpiAtual[3]} <button className="link" onClick={() => setF((x) => ({ ...x, kpi: '' }))}>tirar este filtro</button></div>}
    </div>

    {d.projetos_sem_servico.length > 0 && <div className="card inst-sem">
      <div className="panel-head"><div><h3 style={{ margin: 0 }}>Projetos de instalação sem serviço agendado ({d.projetos_sem_servico.length})</h3><small className="muted">Vendas já registradas que ainda não entraram na agenda. “Criar serviço” abre um serviço “Instalação de projeto” sem programação.</small></div></div>
      <div className="inst-sem-lista">{d.projetos_sem_servico.slice(0, 12).map((p) => <div key={p.vinc_ref} className="inst-sem-item"><span><b>{p.id_projeto || `#${p.vinc_ref}`}</b> · {p.cliente}<small className="muted"> · início {dateBR(p.inicio)}{p.modulos ? ` · ${p.modulos} módulos` : ''}</small></span><button className="btn sm" onClick={() => criar(p)}>Criar serviço</button></div>)}</div>
    </div>}

    <div className="card">
      <div className="prot-filtros">
        <Field label="De"><input type="date" value={f.de} onChange={(e) => setF((x) => ({ ...x, de: e.target.value }))} /></Field>
        <Field label="Até"><input type="date" value={f.ate} onChange={(e) => setF((x) => ({ ...x, ate: e.target.value }))} /></Field>
        <Field label="Tipo de serviço"><select value={f.tipo} onChange={(e) => setF((x) => ({ ...x, tipo: e.target.value }))}><option value="">Todos</option>{Object.entries(op.tipos).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
        <Field label="Status"><select value={f.status} onChange={(e) => setF((x) => ({ ...x, status: e.target.value }))}><option value="">Todos</option>{Object.entries(op.status).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field>
        <Field label="Busca"><input type="search" value={f.busca} onChange={(e) => setF((x) => ({ ...x, busca: e.target.value }))} placeholder="Cliente, ID L001, projeto, equipe, status" /></Field>
        <div className="prot-filtros-fim"><button className="btn" disabled={!filtrando} onClick={() => setF(FILTRO_VAZIO)}>Limpar filtros</button><span className="muted">{lista.length} de {rows.length}</span></div>
      </div>
    </div>

    <div className="card"><div className="tablewrap"><table className="t prot-tabela"><thead><tr><th>Status</th><th>Tipo</th><th>Projeto</th><th>Cliente</th><th>Responsável</th><th>Entrada</th><th>Prazo limite</th><th>Agenda</th><th>Conclusão</th><th>Pós-venda</th><th className="num">Placas</th></tr></thead><tbody>
      {lista.map((r) => <tr key={r.id} className="click" onClick={() => ir(`instalacoes/${r.id}`)}>
        <td><Badge tone={TOM_ST[r.status] || (r.status.startsWith('aguardando') ? 'warn' : '')}>{op.status[r.status]}</Badge>{r.atrasado && <> <Badge tone="bad">em atraso</Badge></>}</td>
        <td>{op.tipos[r.tipo]}</td><td>{r.projeto || '–'}</td><td>{r.cliente || '–'}</td><td>{r.responsavel || <span className="muted">sem responsável</span>}</td>
        <td>{dateBR(r.data_entrada)}</td><td>{dateBR(r.prazo_limite)}</td>
        <td>{r.data_prevista ? <>{dateBR(r.data_prevista)} <small className="muted">{r.data_certa ? 'confirmada' : 'a confirmar'}</small></> : <span className="muted">sem data</span>}</td>
        <td>{dateBR(r.data_conclusao)}</td>
        <td>{r.posvenda_feito ? `feito ${dateBR(r.posvenda_feito)}` : r.posvenda_pendente ? <span className={r.posvenda_atrasado ? 'neg' : ''}>até {dateBR(r.posvenda_prazo)}</span> : '–'}</td>
        <td className="num">{r.placas ?? '–'}</td></tr>)}
      {lista.length === 0 && <tr><td colSpan={11} className="muted">{rows.length ? 'Nenhum serviço com estes filtros.' : 'Nenhum serviço ainda. Clique em “Novo serviço / instalação” ou em “Criar serviço” num projeto acima.'}</td></tr>}
    </tbody></table></div></div>
  </div>
}
