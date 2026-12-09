// Quadro por coluna (ERP único, 7/12/2026): mesmo visual do Kanban dos projetos, para listas que não são tabelas
// editáveis (oportunidades do CRM, status das obras, protocolos). Arrastar o cartão chama onMove(linha, coluna).
import { useState } from 'react'

export default function Quadro({ colunas, rows, chave = (r) => r.id, cartao, onOpen, onMove, total, vazio = 'Arraste um cartão para cá' }) {
  const [sobre, setSobre] = useState(null)
  const colDe = (r) => (colunas.some(([k]) => k === r.coluna) ? r.coluna : colunas[0][0])
  return (
    <div className="kanban">
      {colunas.map(([k, titulo]) => {
        const lista = rows.filter((r) => colDe(r) === k)
        return (
          <section key={k} className={'kcol' + (sobre === k ? ' over' : '')}
            onDragOver={(e) => { if (onMove) { e.preventDefault(); setSobre(k) } }} onDragLeave={() => setSobre(null)}
            onDrop={(e) => {
              e.preventDefault(); setSobre(null)
              const id = e.dataTransfer.getData('text/plain'); const r = rows.find((x) => String(chave(x)) === id)
              if (r && colDe(r) !== k) onMove(r, k)
            }}>
            <header><b>{titulo}</b><span>{lista.length}</span>{total && <small>{total(lista)}</small>}</header>
            <div className="kcards">
              {lista.map((r) => (
                <article key={chave(r)} className="kcard" draggable={!!onMove} onDragStart={(e) => e.dataTransfer.setData('text/plain', String(chave(r)))}
                  onClick={() => onOpen && onOpen(r)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onOpen && onOpen(r)}>
                  {cartao(r)}
                </article>
              ))}
              {lista.length === 0 && <div className="kvazio">{vazio}</div>}
            </div>
          </section>
        )
      })}
    </div>
  )
}
