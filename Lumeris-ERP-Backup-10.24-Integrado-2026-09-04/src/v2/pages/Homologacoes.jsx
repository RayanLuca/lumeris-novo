// Homologações (21/12/2026, bloco Projetos): a solicitação de acesso na distribuidora, da documentação ao medidor
// trocado. Pode nascer antes da venda (lead de homologação) e depois ser ligada à oportunidade do CRM.
// O envio continua pelo portal de cada distribuidora: aqui ficam o checklist, o protocolo, as datas e o aviso de atraso.
import { useCallback, useEffect, useState } from 'react'
import { api, dateBR, enderecoPorCep } from '../lib'
import { Badge, Field, Modal, useToast } from '../components/ui'
import { casaCodigoCliente } from '../lib/codigoCliente'
import { filtraBusca } from '../lib/busca'

const n2 = (v) => (Number(v) || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 })   // kW e kWp com até 2 casas (2,25 kW; 4,96 kWp)
const TOM = { DOCUMENTOS: 'warn', SOLICITACAO: 'warn', PARECER: 'ok', VISTORIA: 'warn', MEDIDOR: 'warn', CONCLUIDA: 'ok', PENDENCIA: 'bad' }

function HomModal({ h, op, onClose, salvo }) {
  const [d, setD] = useState({ distribuidora: 'CPFL Piratininga', etapa: 'DOCUMENTOS', documentos: {}, datas: {}, ...h })
  const [erro, setErro] = useState('')
  const u = (k) => (e) => setD({ ...d, [k]: e.target.value })
  const portal = (op.distribuidoras.find((x) => x.nome === d.distribuidora) || {}).portal
  function ligarOp(e) {
    const o = op.oportunidades.find((x) => String(x.id) === e.target.value)
    setD({ ...d, oportunidade_id: o ? o.id : null, ...(o ? { cliente_nome: d.cliente_nome || o.cliente, cidade: d.cidade || o.cidade, id_projeto: o.id_projeto || d.id_projeto,
      // da conta de energia lida em Fotos e docs do CRM
      uc: d.uc || o.uc || '', endereco: d.endereco || o.endereco || '', ...(!d.cidade && !o.cidade && o.municipio ? { cidade: o.municipio } : {}),
      ...(!d.id && o.distribuidora ? { distribuidora: o.distribuidora } : {}), ...(o.uc ? { documentos: { ...d.documentos, conta: true } } : {}) } : {}) })
  }
  async function enderecoSaiu(e) {
    const r = await enderecoPorCep(e.target.value)
    if (r.erro) setErro('CEP: ' + r.erro)
    else if (r.endereco) { setErro(''); setD((x) => ({ ...x, endereco: `${r.endereco}, CEP ${r.cep}`, cidade: r.municipio || x.cidade })) }
  }
  async function salvar() {
    try {
      await api(d.id ? `homologacoes/${d.id}` : 'homologacoes', { method: d.id ? 'PUT' : 'POST', body: d })
      salvo(d.id ? 'Homologação atualizada.' : 'Homologação criada.'); onClose()
    } catch (e) { setErro(e.message) }
  }
  async function excluir() {
    if (!window.confirm(`Excluir a homologação de ${d.cliente_nome}?`)) return
    try { await api(`homologacoes/${d.id}`, { method: 'DELETE' }); salvo('Homologação excluída.'); onClose() } catch (e) { setErro(e.message) }
  }
  const prev = `${d.etapa}_previsto`
  return <Modal wide title={d.id ? `Homologação · ${d.cliente_nome}` : 'Nova homologação'} onClose={onClose}
    footer={<>{d.id && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={excluir}>Excluir</button>}
      {portal && <a className="btn" href={portal} target="_blank" rel="noreferrer">Abrir portal da {d.distribuidora.split(' ')[0]}</a>}
      <button className="btn" onClick={onClose}>Cancelar</button><button className="btn pri" onClick={salvar}>Salvar</button></>}>
    {erro && <div className="err">{erro}</div>}
    <div className="fields" style={{ gridTemplateColumns: '1.6fr 1fr 1fr' }}>
      <Field label="Oportunidade do CRM (se já existir)"><select value={d.oportunidade_id || ''} onChange={ligarOp}>
        <option value="">— lead de homologação, sem oportunidade —</option>
        {op.oportunidades.map((o) => <option key={o.id} value={o.id}>{o.id_projeto ? `${o.id_projeto} · ` : ''}{o.cliente}{o.cidade ? ` · ${o.cidade}` : ''}</option>)}</select></Field>
      <Field label="Cliente *"><input value={d.cliente_nome || ''} onChange={u('cliente_nome')} /></Field>
      <Field label="ID do projeto"><input value={d.id_projeto || ''} onChange={u('id_projeto')} placeholder="LE 1424-12-26" /></Field>
      <Field label="Endereço da instalação (ou digite só o CEP)"><input value={d.endereco || ''} onChange={u('endereco')} onBlur={enderecoSaiu} /></Field>
      <Field label="Cidade"><input value={d.cidade || ''} onChange={u('cidade')} /></Field>
      <Field label="Unidade consumidora (UC)"><input value={d.uc || ''} onChange={u('uc')} /></Field>
      <Field label="Distribuidora *"><select value={d.distribuidora} onChange={u('distribuidora')}>{op.distribuidoras.map((x) => <option key={x.nome}>{x.nome}</option>)}</select></Field>
      <Field label="Kit"><select value={d.kit_id || ''} onChange={(e) => setD({ ...d, kit_id: e.target.value ? Number(e.target.value) : null })}>
        <option value="">—</option>{op.kits.map((k) => <option key={k.id} value={k.id}>{k.nome} · {n2(k.kwp)} kWp</option>)}</select></Field>
      <Field label="Potência (kWp)"><input type="number" step="0.01" value={d.potencia_kwp ?? ''} onChange={u('potencia_kwp')} placeholder="vem do kit" /></Field>
    </div>
    <div className="fgrp" style={{ marginTop: 10 }}><h4>Andamento</h4>
      <div className="fields" style={{ gridTemplateColumns: '1.6fr 1fr 1fr 1fr' }}>
        <Field label="Etapa"><select value={d.etapa} onChange={u('etapa')}>{op.etapas.map((e) => <option key={e.chave} value={e.chave}>{e.nome}</option>)}</select></Field>
        <Field label="Nº do protocolo"><input value={d.protocolo || ''} onChange={u('protocolo')} /></Field>
        <Field label="Entrou nesta etapa em"><input type="date" value={d.datas[d.etapa] || ''} onChange={(e) => setD({ ...d, datas: { ...d.datas, [d.etapa]: e.target.value } })} /></Field>
        <Field label="Prazo previsto"><input type="date" value={d.datas[prev] || ''} onChange={(e) => setD({ ...d, datas: { ...d.datas, [prev]: e.target.value } })} title="Deixe vazio para usar o prazo de referência da etapa" /></Field>
        <Field label="Responsável"><input value={d.responsavel || ''} onChange={u('responsavel')} /></Field>
        <div style={{ gridColumn: 'span 3' }}><Field label="Observação"><input value={d.obs || ''} onChange={u('obs')} placeholder="Pendência, exigência da distribuidora…" /></Field></div>
      </div>
      <div className="muted" style={{ fontSize: 12 }}>Prazos de referência: {op.etapas.filter((e) => e.prazo_dias).map((e) => `${e.nome.toLowerCase()} ${e.prazo_dias} dias`).join(' · ')}. Se a distribuidora informar outra data, use o Prazo previsto.</div>
      {Object.keys(d.datas).some((k) => !k.endsWith('_previsto')) && <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
        {op.etapas.filter((e) => d.datas[e.chave]).map((e) => <Badge key={e.chave} tone={TOM[e.chave]}>{e.nome}: {dateBR(d.datas[e.chave])}</Badge>)}</div>}
    </div>
    <div className="fgrp"><h4>Documentos ({op.documentos.filter((x) => d.documentos[x.chave]).length} de {op.documentos.length})</h4>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '4px 16px' }}>
        {op.documentos.map((x) => <label key={x.chave} className="row" style={{ gap: 6 }}>
          <input type="checkbox" checked={!!d.documentos[x.chave]} onChange={(e) => setD({ ...d, documentos: { ...d.documentos, [x.chave]: e.target.checked } })} /> {x.nome}</label>)}
      </div></div>
  </Modal>
}

export default function Homologacoes() {
  const [lista, setLista] = useState(null), [op, setOp] = useState(null), [erro, setErro] = useState(''), [ed, setEd] = useState(null)
  const [q, setQ] = useState(''), [filtro, setFiltro] = useState('abertas')
  const [toast, setToast] = useToast()
  const carregar = useCallback(() => Promise.all([api('homologacoes'), api('homologacoes/opcoes')]).then(([l, o]) => { setLista(l); setOp(o); setErro('') }).catch((e) => setErro(e.message)), [])
  useEffect(() => { carregar() }, [carregar])
  if (erro) return <div className="err">{erro}</div>
  if (!lista || !op) return <div className="empty">Carregando…</div>
  const vis = filtraBusca(lista, q, (h) => [h.cliente_nome, h.cliente_codigo, h.protocolo, h.id_projeto, h.cidade, h.uc], (h) => casaCodigoCliente(q, h))
    .filter((h) => (filtro === 'todas' || (filtro === 'atrasadas' ? h.atrasada : filtro === 'concluidas' ? h.etapa === 'CONCLUIDA' : h.etapa !== 'CONCLUIDA')))
  const cont = (f) => lista.filter(f).length
  return <div className="grid" style={{ gap: 12 }}>
    {toast}
    {ed && <HomModal h={ed} op={op} onClose={() => setEd(null)} salvo={(m) => { setToast(m); carregar() }} />}
    <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
      {[['Em andamento', cont((h) => h.etapa !== 'CONCLUIDA')], ['Aguardando distribuidora', cont((h) => ['SOLICITACAO', 'VISTORIA', 'MEDIDOR'].includes(h.etapa))],
        ['Atrasadas', cont((h) => h.atrasada)], ['Homologadas', cont((h) => h.etapa === 'CONCLUIDA')]].map(([l, v]) =>
        <div key={l} className="card kpi"><div className="lab">{l}</div><div className={'val' + (l === 'Atrasadas' && v ? ' neg' : '')}>{v}</div></div>)}
    </div>
    <div className="card filtros"><div className="row">
      <input type="search" placeholder="Buscar: cliente, ID L001, protocolo, projeto, UC…" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: '1 1 260px' }} />
      <span className="seg" role="group" aria-label="Filtro">{[['abertas', 'Em andamento'], ['atrasadas', 'Atrasadas'], ['concluidas', 'Homologadas'], ['todas', 'Todas']].map(([k, l]) =>
        <button key={k} type="button" className={filtro === k ? 'on' : ''} onClick={() => setFiltro(k)}>{l}</button>)}</span>
      <button className="btn gold" onClick={() => setEd({})}>+ Nova homologação</button>
    </div></div>
    <div className="card">{vis.length === 0 ? <div className="empty">{lista.length ? 'Nenhuma homologação neste filtro.' : 'Nenhuma homologação. Clique em + Nova homologação (pode ser antes da venda).'}</div>
      : <div className="tablewrap"><table className="t">
        <thead><tr><th>Cliente</th><th>Projeto</th><th>Distribuidora</th><th className="num">kWp</th><th>Etapa</th><th>Protocolo</th><th>Documentos</th><th>Prazo</th></tr></thead>
        <tbody>{vis.map((h) => <tr key={h.id} style={{ cursor: 'pointer' }} onClick={() => setEd(h)}>
          <td><b>{h.cliente_nome}</b>{h.cidade && <div className="muted" style={{ fontSize: 12 }}>{h.cidade}</div>}</td>
          <td>{h.id_projeto || (h.oportunidade_id ? 'oportunidade' : <span className="muted">lead</span>)}</td>
          <td>{h.distribuidora}</td><td className="num">{h.potencia_kwp ? n2(h.potencia_kwp) : '–'}</td>
          <td><Badge tone={TOM[h.etapa]}>{h.etapa_nome}</Badge></td><td>{h.protocolo || '–'}</td>
          <td>{h.docs_ok}/{h.docs_total}</td>
          <td className={h.atrasada ? 'neg' : ''}>{h.previsto ? dateBR(h.previsto) + (h.atrasada ? ' · atrasada' : '') : '–'}</td>
        </tr>)}</tbody></table></div>}</div>
  </div>
}
