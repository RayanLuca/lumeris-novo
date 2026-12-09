/**
 * Protocolos — lista + filtros + histórico (Lumeris Unificado)
 * Vinculados a projetos; status alimenta o fluxo de execução.
 */
import { useCallback, useEffect, useState } from 'react'
import { api } from '../lib'

const STATUS = [
  { id: 'aberto', label: 'Aberto' },
  { id: 'em_andamento', label: 'Em andamento' },
  { id: 'aguardando', label: 'Aguardando' },
  { id: 'aprovado', label: 'Aprovado' },
  { id: 'rejeitado', label: 'Rejeitado' },
  { id: 'cancelado', label: 'Cancelado' },
]

export default function Protocolos() {
  const [lista, setLista] = useState([])
  const [tipos, setTipos] = useState([])
  const [empresas, setEmpresas] = useState([])
  const [resumo, setResumo] = useState([])
  const [filtros, setFiltros] = useState({ status: '', busca: '' })
  const [loading, setLoading] = useState(true)
  const [erro, setErro] = useState('')
  const [modal, setModal] = useState(null)
  const [historico, setHistorico] = useState([])

  const carregar = useCallback(async () => {
    setLoading(true)
    setErro('')
    try {
      const qs = new URLSearchParams()
      if (filtros.status) qs.set('status', filtros.status)
      if (filtros.busca) qs.set('busca', filtros.busca)
      const [l, t, e, r] = await Promise.all([
        api(`/api/protocolos?${qs}`),
        api('/api/protocolos/tipos'),
        api('/api/protocolos/empresas'),
        api('/api/protocolos/resumo'),
      ])
      setLista(l.lista || l || [])
      setTipos(t.lista || t || [])
      setEmpresas(e.lista || e || [])
      setResumo(r.lista || r || [])
    } catch (err) {
      setErro(err.message || 'Falha ao carregar protocolos')
    } finally {
      setLoading(false)
    }
  }, [filtros])

  useEffect(() => { carregar() }, [carregar])

  async function mudarStatus(p, status) {
    try {
      await api(`/api/protocolos/${p.id}`, {
        method: 'PATCH',
        body: { status },
      })
      carregar()
    } catch (err) {
      setErro(err.message || 'Falha ao atualizar status')
    }
  }

  async function verHistorico(p) {
    try {
      const h = await api(`/api/protocolos/${p.id}/historico`)
      setHistorico(h.lista || h || [])
      setModal({ modo: 'historico', item: p })
    } catch (err) {
      setErro(err.message || 'Falha ao carregar histórico')
    }
  }

  async function salvarNovo(ev) {
    ev.preventDefault()
    const fd = new FormData(ev.target)
    const body = Object.fromEntries(fd.entries())
    body.tipo_id = body.tipo_id ? Number(body.tipo_id) : null
    body.empresa_id = body.empresa_id ? Number(body.empresa_id) : null
    body.projeto_ref = body.projeto_ref ? Number(body.projeto_ref) : null
    try {
      await api('/api/protocolos', { method: 'POST', body })
      setModal(null)
      carregar()
    } catch (err) {
      setErro(err.message || 'Falha ao salvar')
    }
  }

  return (
    <div className="protocolos-page">
      <header className="crm-toolbar">
        <h2>Protocolos</h2>
        <input
          type="search"
          placeholder="Projeto, cliente, código…"
          value={filtros.busca}
          onChange={(e) => setFiltros((f) => ({ ...f, busca: e.target.value }))}
        />
        <select
          value={filtros.status}
          onChange={(e) => setFiltros((f) => ({ ...f, status: e.target.value }))}
        >
          <option value="">Todos os status</option>
          {STATUS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
        <button type="button" className="primary-btn" onClick={() => setModal({ modo: 'novo' })}>
          Novo protocolo
        </button>
        <button type="button" className="secondary-btn" onClick={carregar}>Atualizar</button>
      </header>

      {erro && <div className="erro-banner">{erro}</div>}

      <div className="crm-kpis">
        {resumo.map((r) => (
          <article key={r.status} className="kpi">
            <strong>{STATUS.find((s) => s.id === r.status)?.label || r.status}</strong>
            <span>{r.qtd}</span>
          </article>
        ))}
      </div>

      {loading ? <p>Carregando…</p> : (
        <table className="tabela-protocolos">
          <thead>
            <tr>
              <th>Código</th>
              <th>Projeto</th>
              <th>Cliente</th>
              <th>Tipo</th>
              <th>Empresa</th>
              <th>Status</th>
              <th>Abertura</th>
              <th>Previsão</th>
              <th>Responsável</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {lista.map((p) => (
              <tr key={p.id}>
                <td>{p.codigo || p.id}</td>
                <td>
                  {p.projeto_nome || (p.projeto_tab ? `${p.projeto_tab} #${p.projeto_ref}` : '—')}
                </td>
                <td>{p.cliente_nome || '—'}</td>
                <td>{p.tipo_nome || '—'}</td>
                <td>{p.empresa_nome || '—'}</td>
                <td>
                  <select
                    value={p.status}
                    onChange={(e) => mudarStatus(p, e.target.value)}
                  >
                    {STATUS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                  </select>
                </td>
                <td>{p.data_abertura || '—'}</td>
                <td>{p.data_previsao || '—'}</td>
                <td>{p.responsavel || '—'}</td>
                <td>
                  <button type="button" className="chip" onClick={() => verHistorico(p)}>
                    Histórico
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {modal?.modo === 'novo' && (
        <div className="modal-overlay" onClick={() => setModal(null)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={salvarNovo}>
            <h3>Novo protocolo</h3>
            <label>Código <input name="codigo" /></label>
            <label>Projeto (aba)
              <select name="projeto_tab" defaultValue="instalacao">
                <option value="instalacao">Instalação</option>
                <option value="manutencao">Manutenção</option>
                <option value="continua">Contínua</option>
                <option value="preventiva">Preventiva</option>
              </select>
            </label>
            <label>ID do projeto <input name="projeto_ref" type="number" /></label>
            <label>Nome do projeto <input name="projeto_nome" /></label>
            <label>Cliente <input name="cliente_nome" /></label>
            <label>Tipo
              <select name="tipo_id">
                <option value="">—</option>
                {tipos.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
              </select>
            </label>
            <label>Empresa / Concessionária
              <select name="empresa_id">
                <option value="">—</option>
                {empresas.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
              </select>
            </label>
            <label>Responsável <input name="responsavel" /></label>
            <label>Protocolo externo <input name="protocolo_externo" /></label>
            <label>Observação <textarea name="observacao" rows={3} /></label>
            <div className="modal-acoes">
              <button type="button" onClick={() => setModal(null)}>Cancelar</button>
              <button type="submit" className="primary-btn">Salvar</button>
            </div>
          </form>
        </div>
      )}

      {modal?.modo === 'historico' && (
        <div className="modal-overlay" onClick={() => setModal(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3>Histórico — protocolo #{modal.item?.id}</h3>
            <ul className="historico-lista">
              {historico.map((h) => (
                <li key={h.id}>
                  <strong>{h.data}</strong> {h.status_anterior || '—'} → {h.status_novo}
                  <div>{h.descricao}</div>
                  <small>{h.usuario}</small>
                </li>
              ))}
            </ul>
            <button type="button" onClick={() => setModal(null)}>Fechar</button>
          </div>
        </div>
      )}
    </div>
  )
}
