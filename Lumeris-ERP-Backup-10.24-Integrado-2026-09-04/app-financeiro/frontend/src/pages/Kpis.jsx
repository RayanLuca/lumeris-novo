import { useEffect, useState } from 'react'
import { api, brl, dec, download, isNum, MESES, MESES_LONGOS, money0, pct, useApp } from '../lib'
import { Badge, Icon, statusTone, useToast } from '../components/ui'

function fmt(unit, v) {
  if (!isNum(v)) return ''
  if (unit === '%') return pct(v)
  if (unit === 'R$') return money0(v)
  if (unit === 'Qntd') return money0(v)
  return dec(v)
}

export default function Kpis() {
  const { visao, ano, refreshKey, bump } = useApp()
  const [d, setD] = useState(null)
  const [metas, setMetas] = useState({})
  const [erro, setErro] = useState('')
  const [toast, setToast] = useToast()
  useEffect(() => {
    api(`kpis?visao=${visao}&ano=${ano}`).then((r) => {
      setD(r)
      const m = {}
      r.itens.forEach((i) => { m[i.chave] = { meta: i.meta ?? '', direcao: i.direcao } })
      setMetas(m)
    }).catch((e) => setErro(e.message))
  }, [visao, ano, refreshKey])
  if (erro) return <div className="err">{erro}</div>
  if (!d) return <div className="empty">Carregando…</div>
  const mi = d.mes_fechamento - 1

  async function salvar() {
    await api('kpis/metas', { method: 'PUT', body: metas })
    setToast('Metas salvas.'); bump()
  }
  let grupo = null
  return (
    <div>
      <div className="row noprint" style={{ marginBottom: 12 }}>
        <div className="note info" style={{ flex: 1 }}>Fechamento: <b>{MESES_LONGOS[mi]}/{d.ano}</b>. O status compara o mês de fechamento com a meta (verde = atingiu, amarelo = até 10% da meta, vermelho = fora). Metas em branco ficam sem status.</div>
        <button className="btn pri" onClick={salvar}>Salvar metas</button>
        <button className="btn" onClick={() => download(`export/relatorio.xlsx?visao=${visao}&ano=${ano}`)}><Icon n="down" /> Excel</button>
        <button className="btn" onClick={() => window.print()}><Icon n="print" /> PDF</button>
      </div>
      <div className="tablewrap">
        <table className="t">
          <thead>
            <tr>
              <th className="sticky">Indicador</th><th>Unid.</th>
              {MESES.map((m, i) => <th key={m} className="num" style={i === mi ? { background: 'var(--gold-soft)' } : null}>{m}</th>)}
              <th className="num">Acum. ano</th><th className="num">Mês de fechamento</th>
              <th className="num">Meta</th><th>Melhor quando</th><th>Status</th>
            </tr>
          </thead>
          <tbody>
            {d.itens.map((it) => {
              const head = it.grupo !== grupo ? (grupo = it.grupo) : null
              return [
                head && <tr key={'g' + head} className="dre"><td colSpan={19} style={{ background: '#efefe8', fontWeight: 650 }}>{head}</td></tr>,
                <tr key={it.chave}>
                  <td className="sticky" style={{ minWidth: 340 }}>{it.nome}</td>
                  <td style={{ color: 'var(--muted)' }}>{it.unidade}</td>
                  {it.valores.map((v, i) => <td key={i} className="num" style={i === mi ? { background: 'rgba(251,191,7,.10)' } : null}>{fmt(it.unidade, v)}</td>)}
                  <td className="num"><b>{fmt(it.unidade, it.acum)}</b></td>
                  <td className="num"><b>{fmt(it.unidade, it.fechamento)}</b></td>
                  <td className="num"><input type="number" step="any" style={{ width: 96 }} aria-label={'Meta de ' + it.nome}
                    value={metas[it.chave]?.meta ?? ''} onChange={(e) => setMetas((m) => ({ ...m, [it.chave]: { ...m[it.chave], meta: e.target.value } }))} /></td>
                  <td><select value={metas[it.chave]?.direcao || 'maior'} onChange={(e) => setMetas((m) => ({ ...m, [it.chave]: { ...m[it.chave], direcao: e.target.value } }))}><option value="maior">Maior</option><option value="menor">Menor</option></select></td>
                  <td>{it.status ? <Badge tone={statusTone(it.status) || (it.status === 'Atenção' ? 'warn' : '')}>{it.status}</Badge> : ''}</td>
                </tr>,
              ]
            })}
          </tbody>
        </table>
      </div>
      <div style={{ color: 'var(--muted)', fontSize: 12.5, marginTop: 10 }}>
        {d.notas.map((n, i) => <div key={i}>• {n}</div>)}
        <div>• Leads e propostas vêm do relatório Comercial; o estoque, do módulo Estoque.</div>
      </div>
      {toast}
    </div>
  )
}
