// Status dos projetos (8/12/2026): um quadro só (kit -> instalação -> homologação) no lugar dos três status separados.
// O cartão abre a ficha do projeto (#obras/12): kit (fornecedor, valor, NF, datas), instalação e homologação.
// O servidor (projeto_status.py) leva o valor do kit e a homologação para o projeto do Financeiro (bonificação).
import { useEffect, useMemo, useState } from 'react'
import { api, brl, cap, dateBR } from '../lib'
import { Badge, Field, useToast } from '../components/ui'
import Quadro from '../components/Quadro'
import { casaCodigoCliente } from '../lib/codigoCliente'

// unificado (21/12/2026): sem hash (é da App 1). Quadro/ficha trocam por evento; Instalações e Protocolos abrem pelo menu.
const ir = (h) => {
  if (h.startsWith('obras')) { window.dispatchEvent(new CustomEvent('lumeris:v2-rota', { detail: { pagina: 'visaogeral', rota: h } })); window.scrollTo(0, 0); return }
  if (h.startsWith('instalacoes')) {
    window.LumerisSetView?.('v2-instalacoes')
    window.dispatchEvent(new CustomEvent('lumeris:v2-rota', { detail: { pagina: 'instalacoes', rota: h } }))
    return
  }
  if (h.startsWith('protocolos')) window.LumerisSetView?.('protocolos')
}
const NOME_GRUPO = { kit: 'Kit', instalacao: 'Instalação', homologacao: 'Homologação' }
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const nomeEtapa = (e) => e.charAt(0) + e.slice(1).toLowerCase()

function Ficha({ id, depois, consulta = false, voltar = () => ir('obras') }) {
  const [f, setF] = useState(null), [ed, setEd] = useState(null), [erro, setErro] = useState(''), [salvando, setSalvando] = useState(false)
  const carregar = () => api(`obras/projetos/${id}`).then((x) => { setF(x); setEd({ ...x.detalhes, compra_kit: x.projeto.compra_kit ?? '', etapa: x.etapa, data_homologacao: x.projeto.data_homologacao || '' }) }).catch((e) => setErro(e.message))
  useEffect(() => { carregar() }, [id]) // eslint-disable-line
  if (!f || !ed) return <div className="card">{erro || 'Carregando…'}</div>
  const p = f.projeto
  const u = (k) => (e) => setEd((x) => ({ ...x, [k]: e.target.value }))
  async function salvar() {
    setSalvando(true); setErro('')
    try {
      const body = { ...ed, compra_kit: ed.compra_kit === '' ? null : Number(ed.compra_kit) }
      if (body.etapa !== 'HOMOLOGADO') delete body.data_homologacao
      await api(`obras/projetos/${id}`, { method: 'PUT', body }); depois('Projeto salvo.'); await carregar()
    } catch (e) { setErro(e.message) } finally { setSalvando(false) }
  }
  const idx = f.etapas.indexOf(ed.etapa)
  // 21/12/2026: em Status Vendas a ficha é só consulta (fieldset desligado, sem Salvar)
  return <div className="sp-ficha">
    {consulta && <div className="card toolbar"><button className="btn" onClick={voltar}>← Voltar para o quadro</button><span className="muted">Só consulta. Para alterar, use Projetos › Status dos Projetos.</span></div>}
    <fieldset disabled={consulta} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
    <div className="card">
      <div className="prot-form-head">
        <div><h2>{p.id_projeto || `Projeto #${p.id}`} · {p.cliente}</h2>
          <small className="muted">{cap(p.empresa || '')}{p.vendedor ? ` · vendedor ${p.vendedor}` : ''} · início {dateBR(p.inicio)}{p.modulos ? ` · ${p.modulos} módulos` : ''} · status no Financeiro: <b>{p.status_projeto || '–'}</b></small></div>
        {!consulta && <button className="btn" onClick={voltar}>← Voltar para o quadro</button>}
      </div>
      {erro && <div className="err">{erro}</div>}
      <div className="sp-esteira">{f.etapas.map((e, i) => <button key={e} type="button" className={'sp-passo' + (i < idx ? ' feito' : i === idx ? ' atual' : '')} onClick={() => setEd((x) => ({ ...x, etapa: e }))}>
        <b>{i + 1}</b><span>{nomeEtapa(e)}</span></button>)}</div>
      <div className="muted" style={{ fontSize: 12 }}>Clique numa etapa para mudar e salve. Em <b>Homologado</b> o projeto fica “Homologado = Sim” no Financeiro (bonificação operacional); voltar desfaz.</div>
    </div>
    <div className="sp-blocos">
      <section className="card"><h3>1 · Kit</h3>
        <div className="sp-campos">
          <Field label="Fornecedor (onde comprou)"><input list="sp-fornecedores" value={ed.kit_fornecedor || ''} placeholder="Escolha do cadastro ou digite"
            onChange={(e) => { const v = e.target.value, fo = f.fornecedores.find((x) => (x.fantasia || x.nome) === v || x.nome === v); setEd((x) => ({ ...x, kit_fornecedor: v, kit_fornecedor_id: fo ? fo.id : null })) }} />
            <datalist id="sp-fornecedores">{f.fornecedores.map((x) => <option key={x.id} value={x.fantasia || x.nome} />)}</datalist></Field>
          <Field label="Valor do kit (R$)"><input type="number" min="0" step="0.01" value={ed.compra_kit ?? ''} onChange={u('compra_kit')} placeholder="0,00" /></Field>
          <Field label="NF do kit"><input value={ed.kit_nf || ''} onChange={u('kit_nf')} /></Field>
          <Field label="Data da compra"><input type="date" value={ed.kit_data_compra || ''} onChange={u('kit_data_compra')} /></Field>
          <Field label="Previsão de entrega"><input type="date" value={ed.kit_previsao || ''} onChange={u('kit_previsao')} /></Field>
          <Field label="Entregue em"><input type="date" value={ed.kit_entrega || ''} onChange={u('kit_entrega')} /></Field>
        </div>
        <small className="muted">O valor do kit vai para “Compra kit” do projeto no Financeiro (custo e DRE). Fornecedor sai do cadastro de Fornecedores.</small>
      </section>
      <section className="card"><h3>2 · Instalação</h3>
        <div className="sp-campos">
          <Field label="Data agendada"><input type="date" value={ed.inst_agendada || ''} onChange={u('inst_agendada')} /></Field>
          <Field label="Equipe / responsável"><input value={ed.inst_equipe || ''} onChange={u('inst_equipe')} placeholder={p.equipe || ''} /></Field>
          <Field label="Início"><input type="date" value={ed.inst_inicio || ''} onChange={u('inst_inicio')} /></Field>
          <Field label="Fim"><input type="date" value={ed.inst_fim || ''} onChange={u('inst_fim')} /></Field>
        </div>
        <div className="sp-lista"><b>Serviços em Instalações</b>
          {f.servicos.length ? f.servicos.map((s) => <button key={s.id} type="button" className="link" onClick={() => ir(`instalacoes/${s.id}`)}>#{s.id} · {s.status.replace(/_/g, ' ')}{s.data_prevista ? ` · ${dateBR(s.data_prevista)}` : ''}</button>)
            : <span className="muted">nenhum · <button type="button" className="link" onClick={() => ir(`instalacoes/novo?projeto=${p.id}`)}>agendar em Instalações</button></span>}</div>
        <small className="muted">Entrega técnica: {p.data_conclusao ? dateBR(p.data_conclusao) : 'ainda não feita'} (Instalação › Entrega técnica).</small>
      </section>
      <section className="card"><h3>3 · Homologação</h3>
        <div className="sp-campos">
          <Field label="Pedido à concessionária"><input type="date" value={ed.homol_pedido || ''} onChange={u('homol_pedido')} /></Field>
          <Field label="Nº do protocolo"><input value={ed.homol_protocolo || ''} onChange={u('homol_protocolo')} /></Field>
          <Field label="Data da homologação"><input type="date" value={ed.data_homologacao || ''} onChange={u('data_homologacao')} disabled={ed.etapa !== 'HOMOLOGADO'} title={ed.etapa !== 'HOMOLOGADO' ? 'Escolha a etapa Homologado para informar a data' : ''} /></Field>
          <Field label="Homologado no Financeiro"><input readOnly value={p.homologado === 'Sim' ? `Sim · ${dateBR(p.data_homologacao)}` : 'Não'} /></Field>
        </div>
        <div className="sp-lista"><b>Protocolos ligados</b>
          {f.protocolos.length ? f.protocolos.map((x) => <button key={x.id} type="button" className="link" onClick={() => ir(`protocolos/${x.id}`)}>{x.numero_interno} · {x.tipo} · {x.status}</button>)
            : <span className="muted">nenhum · <button type="button" className="link" onClick={() => ir('protocolos/novo')}>abrir protocolo</button></span>}</div>
        <small className="muted">Protocolo de homologação ligado a este projeto que chega a Concluído marca o projeto como homologado sozinho.</small>
      </section>
      <section className="card"><h3>Observações</h3>
        <textarea rows={4} value={ed.obs || ''} onChange={u('obs')} style={{ width: '100%' }} />
        {f.historico.length > 0 && <><h3 style={{ marginTop: 12 }}>Histórico de etapas</h3><ul className="sp-hist">{f.historico.map((h, i) => { let a = {}, d = {}; try { a = JSON.parse(h.antes || '{}'); d = JSON.parse(h.depois || '{}') } catch { /* ok */ }
          return <li key={i}><span className="muted">{dateBR(String(h.quando).slice(0, 10))} {String(h.quando).slice(11, 16)} · {h.papel}</span> {a.etapa ? nomeEtapa(a.etapa) : '–'} → <b>{d.etapa ? nomeEtapa(d.etapa) : '–'}</b>{d.origem ? <span className="muted"> ({d.origem})</span> : ''}</li> })}</ul></>}
      </section>
    </div>
    </fieldset>
    {!consulta && <div className="card toolbar"><span style={{ marginLeft: 'auto' }} /><button className="btn" onClick={voltar}>Cancelar</button><button className="btn pri" disabled={salvando} onClick={salvar}>{salvando ? 'Salvando…' : 'Salvar projeto'}</button></div>}
  </div>
}

// consulta (21/12/2026): Status Vendas abre este mesmo quadro só para ver; a ficha abre aqui mesmo, sem mudar de tela.
export default function StatusProjetos({ rota = 'obras', consulta = false }) {
  const [aberto, setAberto] = useState(null)
  const sub = consulta ? (aberto ? String(aberto) : '') : (rota.split('/')[1] || '')
  const [d, setD] = useState(null), [erro, setErro] = useState('')
  const [f, setF] = useState(() => { try { return { busca: '', empresa: '', vendedor: '', grupo: '', ocultar: true, ...JSON.parse(localStorage.getItem('spFiltros') || '{}') } } catch { return { busca: '', empresa: '', vendedor: '', grupo: '', ocultar: true } } })
  useEffect(() => { try { localStorage.setItem('spFiltros', JSON.stringify(f)) } catch { /* ok */ } }, [f])
  const [toast, setToast] = useToast()
  const load = () => api(`obras/projetos${f.ocultar ? '?ocultar_finalizados=1' : ''}`).then(setD).catch((e) => setErro(e.message))
  useEffect(() => { if (!/^\d+$/.test(sub)) load() }, [sub, f.ocultar]) // eslint-disable-line
  const lista = useMemo(() => {
    const q = semAcento(f.busca.trim())
    return (d?.projetos || []).filter((r) => (!q || casaCodigoCliente(f.busca, r) ||
      semAcento([r.id_projeto, r.cliente, r.cliente_codigo, r.vendedor, r.kit_fornecedor].join(' ')).includes(q))
      && (!f.empresa || r.empresa === f.empresa) && (!f.vendedor || r.vendedor === f.vendedor) && (!f.grupo || r.grupo === f.grupo))
  }, [d, f])
  if (/^\d+$/.test(sub)) return <>{toast}<Ficha id={Number(sub)} depois={setToast} consulta={consulta} voltar={consulta ? () => setAberto(null) : undefined} /></>
  if (!d) return <div className="card">{erro || 'Carregando…'}</div>
  const mover = async (r, etapa) => { try { await api(`obras/projetos/${r.vinc_ref}`, { method: 'PUT', body: { etapa } }); load() } catch (e) { setToast(e.message) } }
  const todos = d.projetos
  const vendedores = [...new Set(todos.map((r) => r.vendedor).filter(Boolean))].sort()
  const conta = (g) => todos.filter((r) => r.grupo === g).length
  return <div>
    {toast}
    <div className="card">
      <div className="panel-head"><div><h2>{consulta ? 'Status Vendas' : 'Status dos projetos'}</h2><small className="muted">{consulta ? 'Espelho do Status dos Projetos, só para consulta. Clique no cartão para ver a ficha.' : 'Kit → instalação → homologação num quadro só. Clique no cartão para abrir a ficha; arraste para mudar a etapa.'}</small></div></div>
      {erro && <div className="err">{erro}</div>}
      <div className="grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)', margin: '6px 0 12px' }}>
        {[['', 'Todos os projetos', todos.length, 'Projetos de instalação no quadro'], ['kit', 'Kit', conta('kit'), 'Aguardando compra, comprado ou entregue'],
          ['instalacao', 'Instalação', conta('instalacao'), 'Agendada, em instalação ou concluída'], ['homologacao', 'Homologação', conta('homologacao'), 'Em homologação ou homologado']].map(([g, l, n, h]) =>
          <button key={l} type="button" className={'prot-kpi' + (f.grupo === g ? ' on' : '')} onClick={() => setF((x) => ({ ...x, grupo: g }))}><span>{l}</span><b>{n}</b><small className="muted">{h}</small></button>)}
      </div>
      <div className="crm-filtros-grade">
        <Field label="Busca"><input type="search" value={f.busca} onChange={(e) => setF((x) => ({ ...x, busca: e.target.value }))} placeholder="Projeto, cliente, ID L001, vendedor, fornecedor" /></Field>
        <Field label="Unidade"><select value={f.empresa} onChange={(e) => setF((x) => ({ ...x, empresa: e.target.value }))}><option value="">Todas</option><option value="ILUMINAR">Iluminar</option><option value="LUMERIS">Lumeris</option></select></Field>
        <Field label="Vendedor"><select value={f.vendedor} onChange={(e) => setF((x) => ({ ...x, vendedor: e.target.value }))}><option value="">Todos</option>{vendedores.map((v) => <option key={v}>{v}</option>)}</select></Field>
        <label className="check" style={{ alignSelf: 'end', paddingBottom: 8 }}><input type="checkbox" checked={f.ocultar} onChange={(e) => setF((x) => ({ ...x, ocultar: e.target.checked }))} /> Esconder homologados já finalizados</label>
      </div>
    </div>
    <Quadro colunas={d.etapas.filter((e) => !f.grupo || d.grupos[e] === f.grupo).map((e) => [e, nomeEtapa(e)])} rows={lista} chave={(r) => r.vinc_ref}
      onOpen={(r) => (consulta ? setAberto(r.vinc_ref) : ir(`obras/${r.vinc_ref}`))} onMove={consulta ? undefined : mover} vazio="Nenhum projeto nesta etapa"
      cartao={(r) => <>
        <div className="ktop"><div className="kid">{r.id_projeto || `#${r.vinc_ref}`}</div><span className="muted">{NOME_GRUPO[r.grupo]}</span></div>
        <div className="kcli">{r.cliente}</div>
        <div className="kmeta">{r.vendedor && <span>{r.vendedor}</span>}{r.modulos ? <span>{r.modulos} mód.</span> : null}{r.dias_etapa !== null && <span>{r.dias_etapa}d na etapa</span>}</div>
        {(r.kit_fornecedor || r.compra_kit) && <div className="kmeta"><span>Kit: {r.kit_fornecedor || '–'}{r.compra_kit ? ` · ${brl(r.compra_kit)}` : ''}</span></div>}
        {r.inst_agendada && <div className="kmeta"><span>Instalação {dateBR(r.inst_agendada)}</span></div>}
        {r.protocolos.length > 0 && <div className="kmeta"><span title={r.protocolos.join('\n')}>{r.protocolos[0]}</span></div>}
        {r.homologado === 'Sim' && <div className="kmeta"><Badge tone="ok">Homologado {dateBR(r.data_homologacao)}</Badge></div>}
      </>} />
  </div>
}
