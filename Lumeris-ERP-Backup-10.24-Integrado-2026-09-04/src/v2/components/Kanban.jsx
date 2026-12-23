import { useState } from 'react'
import { brl, dateBR, isNum } from '../lib'
import { Badge, statusTone } from './ui'
import { extrairCodigoProjeto } from '../lib/codigoProjeto'

// Margem oficial do projeto (resultado com impostos ÷ venda, igual à DRE do projeto): verde acima de 30%, amarelo de 20,1% a 30%, vermelho até 20% (conta com 1 casa decimal)
function Margem({ v, sim }) {
  if (!isNum(v)) return <span className="kmargem" title="Sem margem calculada ainda (sem venda ou sem recebimento)">Margem — <i className="kdot" /></span>
  const p = Math.round(v * 1000) / 10
  const cor = p > 30 ? 'verde' : p > 20 ? 'amarelo' : 'vermelho'
  return <span className="kmargem" title="Margem do projeto: resultado já com os impostos da empresa (PIS/COFINS ou Simples) ÷ venda. É o mesmo número da DRE do projeto.">Margem {sim ? 'simulada ' : ''}{p.toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% <i className={'kdot ' + cor} /></span>
}

// Quadro por status: cada coluna é um status; arrastar o cartão muda o status do cadastro.
export default function Kanban({ rows: todas, schema, onOpen, onMove, onDre, onRenovar }) {
  const kb = schema.kanban
  const rows = kb.ocultar ? todas.filter((r) => !kb.ocultar.includes(String(r[kb.k] || '').toUpperCase())) : todas
  const [sobre, setSobre] = useState(null)
  const idK = schema.cols[0].k === 'data' ? schema.cols[1].k : schema.cols[0].k
  const valorK = schema.cols.find((c) => c.k === 'venda_valor' || c.k === 'valor')?.k
  const norm = (v) => String(v || '').trim().toUpperCase()
  // status que existem nos dados mas não estão na lista padrão (ex.: ATRASADO) ganham coluna própria
  const extras = [...new Set(rows.map((r) => norm(r[kb.k])).filter((v) => v && !kb.cols.some(([k]) => k === v)))].map((v) => [v, v])
  const colunas = [...kb.cols, ...extras]
  const colDe = (r) => {
    const v = norm(r[kb.k])
    return colunas.some(([k]) => k === v) ? v : kb.cols[0][0]
  }
  return (
    <div className="kanban">
      {colunas.map(([k, titulo]) => {
        const lista = rows.filter((r) => colDe(r) === k)
        const total = valorK ? lista.reduce((a, r) => a + (isNum(r[valorK]) ? r[valorK] : 0), 0) : null
        return (
          <section key={k || 'vazio'} className={'kcol' + (sobre === k ? ' over' : '')}
            onDragOver={(e) => { e.preventDefault(); setSobre(k) }} onDragLeave={() => setSobre(null)}
            onDrop={(e) => { e.preventDefault(); setSobre(null); const id = Number(e.dataTransfer.getData('text/plain')); const r = rows.find((x) => x.id === id); if (r && colDe(r) !== k) onMove(r, k) }}>
            <header><b>{titulo}</b><span>{lista.length}</span>{total !== null && <small>{brl(total)}</small>}</header>
            <div className="kcards">
              {lista.map((r) => { const ident = extrairCodigoProjeto(r[idK], r.cliente); return (
                <article key={r.id} className="kcard" draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', String(r.id))} onClick={() => onOpen(r)} tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && onOpen(r)}>
                  <div className="ktop">
                    <div className="kid">{ident.codigo || ident.nome || r[idK]}</div>
                    {kb.margem && <Margem v={r.margem} sim={r.impostos_simulados} />}
                  </div>
                  <div className="kcli">{ident.nome}</div>
                  <div className="kmeta">
                    {valorK && <span>{brl(r[valorK])}</span>}
                    {kb.data && r[kb.data] && <span>{kb.dataRot ? kb.dataRot + ' ' : ''}{dateBR(r[kb.data])}</span>}
                  </div>
                  {schema.vigencia && (r.renovado_para || (k === 'RENOVACAO' && isNum(r.dias_para_fim)) || r.nf_faltando > 0 || onRenovar) && <div className="kmeta">
                    {r.renovado_para ? <Badge tone="ok">Renovado · novo período cadastrado</Badge>
                      : k === 'RENOVACAO' && isNum(r.dias_para_fim) ? <Badge tone="warn">{r.dias_para_fim > 0 ? `vence em ${r.dias_para_fim} dia(s)` : 'vence hoje'}</Badge> : null}
                    {r.nf_faltando > 0 && <Badge tone="warn" title="Parcelas recebidas sem o nº da NF">{r.nf_faltando} sem NF</Badge>}
                    {onRenovar && !r.renovado_para && ['RENOVACAO', 'FINALIZADO'].includes(k) && <button className="btn sm gold" style={{ marginLeft: 'auto' }} onClick={(e) => { e.stopPropagation(); onRenovar(r) }}>Renovar</button>}
                  </div>}
                  <div className="kmeta">
                    {r.status_nf && <Badge tone={statusTone(r.status_nf)}>NF {r.status_nf.toLowerCase()}</Badge>}
                    {isNum(r.a_receber) && r.a_receber > 0.005 && <span className="muted">a receber {brl(r.a_receber)}</span>}
                    {onDre && <button className="btn sm" style={{ marginLeft: 'auto' }} onClick={(e) => { e.stopPropagation(); onDre(r) }}>DRE</button>}
                  </div>
                </article>
              )})}
              {lista.length === 0 && <div className="kvazio">{schema.vigencia && k === 'RENOVACAO' ? 'Os contratos chegam aqui sozinhos, 30 dias antes do fim da vigência' : 'Arraste um cartão para cá'}</div>}
            </div>
          </section>
        )
      })}
    </div>
  )
}
