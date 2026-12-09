/**
 * CRM — Kanban + lista de oportunidades (Lumeris Unificado)
 * Inspirado na App 1, integrado ao fluxo: Oportunidade → Projeto.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api } from '../lib'

const STATUS_LABEL = {
  aberta: 'Aberta',
  ganha: 'Ganha',
  perdida: 'Perdida',
  cancelada: 'Cancelada',
}

export default function Crm() {
  const [pipelines, setPipelines] = useState([])
  const [etapas, setEtapas] = useState([])
  const [oportunidades, setOportunidades] = useState([])
  const [resumo, setResumo] = useState(null)
  const [pipelineId, setPipelineId] = useState(1)
  const [busca, setBusca] = useState('')
  const [statusFiltro, setStatusFiltro] = useState('')
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState('')
  const [modal, setModal] = useState(null) // { modo: 'nova'|'editar'|'converter', item? }

  const carregar = useCallback(async () => {
    setLoading(true)
    setErro('')
    try {
      const [p, e, o, r] = await Promise.all([
        api('/api/crm/pipelines'),
        api(`/api/crm/etapas?pipeline_id=${pipelineId}`),
        api(`/api/crm/oportunidades?pipeline_id=${pipelineId}${busca ? `&busca=${encodeURIComponent(busca)}` : ''}${statusFiltro ? `&status=${statusFiltro}` : ''}`),
        api(`/api/crm/resumo?pipeline_id=${pipelineId}`),
      ])
      setPipelines(p.lista || p || [])
      setEtapas(e.lista || e || [])
      setOportunidades(o.lista || o || [])
      setResumo(r)
    } catch (err) {
      setErro(err.message || 'Falha ao carregar CRM')
    } finally {
      setLoading(false)
    }
  }, [pipelineId, busca, statusFiltro])

  useEffect(() => { carregar() }, [carregar])

  const porEtapa = useMemo(() => {
    const map = {}
    for (const et of etapas) map[et.id] = []
    for (const op of oportunidades) {
      const k = op.etapa_id
      if (!map[k]) map[k] = []
      map[k].push(op)
    }
    return map
  }, [etapas, oportunidades])

  async function mover(opId, etapaId) {
    try {
      await api(`/api/crm/oportunidades/${opId}/mover`, { method: 'POST', body: { etapa_id: etapaId } })
      carregar()
    } catch (err) {
      setErro(err.message || 'Falha ao mover')
    }
  }

  async function converter(op) {
    try {
      const r = await api(`/api/crm/oportunidades/${op.id}/converter`, {
        method: 'POST',
        body: { tab: 'instalacao' },
      })
      alert(r.ja_vinculado
        ? `Já vinculado ao projeto ${r.projeto_tab} #${r.projeto_id}`
        : `Projeto ${r.projeto_tab} #${r.projeto_id} criado`)
      carregar()
      setModal(null)
    } catch (err) {
      setErro(err.message || 'Falha ao converter')
    }
  }

  async function salvarNova(ev) {
    ev.preventDefault()
    const fd = new FormData(ev.target)
    const body = Object.fromEntries(fd.entries())
    body.pipeline_id = Number(pipelineId)
    body.valor = Number(body.valor || 0)
    body.etapa_id = Number(body.etapa_id || etapas[0]?.id)
    try {
      await api('/api/crm/oportunidades', { method: 'POST', body })
      setModal(null)
      carregar()
    } catch (err) {
      setErro(err.message || 'Falha ao salvar')
    }
  }

  return (
    <div className="crm-page">
      <header className="crm-toolbar">
        <h2>CRM</h2>
        <select value={pipelineId} onChange={(e) => setPipelineId(Number(e.target.value))}>
          {pipelines.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
        </select>
        <input
          type="search"
          placeholder="Cliente, telefone, código…"
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
        />
        <select value={statusFiltro} onChange={(e) => setStatusFiltro(e.target.value)}>
          <option value="">Todos os status</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <button type="button" className="primary-btn" onClick={() => setModal({ modo: 'nova' })}>
          Nova oportunidade
        </button>
        <button type="button" className="secondary-btn" onClick={carregar}>Atualizar</button>
      </header>

      {erro && <div className="erro-banner">{erro}</div>}
      {loading && <p>Carregando…</p>}

      {resumo?.etapas && (
        <div className="crm-kpis">
          {resumo.etapas.map((e) => (
            <article key={e.id} className="kpi">
              <strong>{e.nome}</strong>
              <span>{e.quantidade} · R$ {Number(e.valor_total || 0).toLocaleString('pt-BR')}</span>
            </article>
          ))}
        </div>
      )}

      <div className="crm-kanban">
        {etapas.map((et) => (
          <section key={et.id} className="crm-coluna" data-tipo={et.tipo}>
            <header style={{ borderTopColor: et.cor || '#64748b' }}>
              <h3>{et.nome}</h3>
              <span>{(porEtapa[et.id] || []).length}</span>
            </header>
            <div className="crm-cards">
              {(porEtapa[et.id] || []).map((op) => (
                <article key={op.id} className="crm-card">
                  <div className="crm-card-titulo">{op.titulo}</div>
                  <div className="crm-card-cliente">{op.cliente_nome || '—'}</div>
                  <div className="crm-card-meta">
                    <span>R$ {Number(op.valor || 0).toLocaleString('pt-BR')}</span>
                    <span>{op.responsavel || ''}</span>
                  </div>
                  {op.projeto_id && (
                    <div className="crm-card-projeto">
                      Projeto: {op.projeto_tab} #{op.projeto_id}
                    </div>
                  )}
                  <div className="crm-card-acoes">
                    {etapas.filter((x) => x.id !== et.id).slice(0, 3).map((x) => (
                      <button key={x.id} type="button" className="chip" onClick={() => mover(op.id, x.id)}>
                        → {x.nome}
                      </button>
                    ))}
                    {op.status === 'ganha' && !op.projeto_id && (
                      <button type="button" className="primary-btn" onClick={() => converter(op)}>
                        Criar projeto
                      </button>
                    )}
                    {op.status !== 'ganha' && et.tipo === 'ganha' && !op.projeto_id && (
                      <button type="button" className="primary-btn" onClick={() => converter(op)}>
                        Criar projeto
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          </section>
        ))}
      </div>

      {modal?.modo === 'nova' && (
        <div className="modal-overlay" onClick={() => setModal(null)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={salvarNova}>
            <h3>Nova oportunidade</h3>
            <label>Título <input name="titulo" required /></label>
            <label>Cliente <input name="cliente_nome" /></label>
            <label>Telefone <input name="telefone" /></label>
            <label>Cidade <input name="cidade" /></label>
            <label>Valor <input name="valor" type="number" step="0.01" min="0" /></label>
            <label>Responsável <input name="responsavel" /></label>
            <label>Etapa
              <select name="etapa_id" defaultValue={etapas[0]?.id}>
                {etapas.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
              </select>
            </label>
            <label>Observação <textarea name="observacao" rows={3} /></label>
            <div className="modal-acoes">
              <button type="button" onClick={() => setModal(null)}>Cancelar</button>
              <button type="submit" className="primary-btn">Salvar</button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
