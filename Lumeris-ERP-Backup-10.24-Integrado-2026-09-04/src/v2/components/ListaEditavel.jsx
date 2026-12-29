// Campo com lista suspensa que também aceita digitar (29/12/2026): a seta mostra todas as opções,
// mesmo com o campo preenchido; o que não estiver na lista pode ser escrito.
import { useRef, useState } from 'react'

export const ESTRUTURAS = ['Colonial', 'Fibrocimento', 'Metálico', 'Laje', 'Solo', 'Carport']

export function ListaEditavel({ valor, opcoes, onChange, nome }) {
  const [aberta, setAberta] = useState(false), [marcada, setMarcada] = useState(-1)
  const campo = useRef(null)
  const atual = String(valor || '')
  const escolher = (x) => { onChange(x); setAberta(false); setMarcada(-1) }
  const abrir = () => { setAberta(true); setMarcada(opcoes.indexOf(atual)) }
  const tecla = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!aberta) return abrir()
      setMarcada((m) => (m + (e.key === 'ArrowDown' ? 1 : -1) + opcoes.length) % opcoes.length)
    } else if (e.key === 'Enter' && aberta && marcada >= 0) { e.preventDefault(); escolher(opcoes[marcada]) }
    else if (e.key === 'Escape' && aberta) { e.preventDefault(); e.stopPropagation(); setAberta(false) }
  }
  return <div className="lista-ed" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setAberta(false) }}>
    <input ref={campo} role="combobox" aria-label={nome} aria-expanded={aberta} autoComplete="off" placeholder="Escolha ou digite" value={atual}
      onClick={abrir} onKeyDown={tecla} onChange={(e) => { onChange(e.target.value); setAberta(true); setMarcada(-1) }} />
    <button type="button" tabIndex={-1} aria-label={`Ver opções de ${nome}`} onMouseDown={(e) => e.preventDefault()}
      onClick={() => { campo.current?.focus(); aberta ? setAberta(false) : abrir() }}>
      <svg width="12" height="8" viewBox="0 0 12 8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M1.5 1.5 6 6l4.5-4.5" /></svg></button>
    {aberta && <ul role="listbox" aria-label={nome}>{opcoes.map((x, i) => <li key={x} role="option" aria-selected={x === atual} className={i === marcada ? 'marcada' : ''}
      onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setMarcada(i)} onClick={() => escolher(x)}>{x}</li>)}</ul>}
  </div>
}
