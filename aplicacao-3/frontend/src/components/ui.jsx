import { useEffect, useState } from 'react'
import { isNum } from '../lib'

const P = {
  resumo: 'M3 12l9-8 9 8M5 10v10h5v-6h4v6h5V10',
  dre: 'M4 5h16M4 10h16M4 15h10M4 20h7',
  kpi: 'M4 20V10m6 10V4m6 16v-7m4 7H2',
  caixa: 'M3 7h18v10H3zM3 11h18M7 15h3',
  proj: 'M4 20h16M6 20V9l6-5 6 5v11M10 20v-5h4v5',
  manut: 'M14 6a4 4 0 00-5 5l-6 6 3 3 6-6a4 4 0 005-5l-3 2-2-2z',
  cont: 'M4 12a8 8 0 0114-5l2-2v6h-6l2.3-2.3A5 5 0 007 12M20 12a8 8 0 01-14 5l-2 2v-6h6l-2.3 2.3A5 5 0 0017 12',
  seg: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  custo: 'M12 3v18M16 7c-1-1.5-8-2-8 1.8 0 4 8 2.2 8 6.4 0 3.2-7 3-8 1',
  oper: 'M4 20h4v-7H4zm6 0h4V4h-4zm6 0h4v-11h-4z',
  conc: 'M5 12l4 4L19 6M4 20h16',
  param: 'M5 6h14M5 12h14M5 18h14M9 4v4m6 2v4M8 16v4',
  dados: 'M12 4c4.4 0 8 1.1 8 2.5S16.4 9 12 9 4 7.9 4 6.5 7.6 4 12 4zM4 6.5v11C4 18.9 7.6 20 12 20s8-1.1 8-2.5v-11M4 12c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5',
  plus: 'M12 5v14M5 12h14',
  x: 'M6 6l12 12M18 6L6 18',
  down: 'M12 4v11m-5-4l5 5 5-5M5 20h14',
  print: 'M7 9V4h10v5M7 17H4v-7h16v7h-3M7 14h10v6H7z',
  cols: 'M4 5h4v14H4zM10 5h4v14h-4zM16 5h4v14h-4z',
  box: 'M3 7l9-4 9 4-9 4-9-4zM3 7v10l9 4 9-4V7M12 11v10',
  nota: 'M7 3h7l5 5v13H7zM14 3v5h5M10 12h6M10 15h6M10 18h4',
  cal: 'M4 6h16v14H4zM4 10h16M8 3v5M16 3v5M8 14h2M12 14h2M8 17h2',
  recolher: 'M11 17l-5-5 5-5M18 17l-5-5 5-5',
  users: 'M9 11a4 4 0 100-8 4 4 0 000 8zM2 21v-1a6 6 0 0112 0v1M16 3.5a4 4 0 010 7.5M22 21v-1a6 6 0 00-4-5.6',
}
export const Icon = ({ n }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={P[n]} /></svg>
)

export function Badge({ children, tone }) {
  return <span className={'badge ' + (tone || '')}>{children}</span>
}

export function statusTone(s) {
  if (!s) return ''
  const u = String(s).toUpperCase()
  if (u.startsWith('CONCILIADO') || u === 'OK' || u === 'FINALIZADO' || u === 'PAGO' || u === 'EMITIDA') return 'ok'
  if (u.includes('NEGATIVO') || u.includes('ATRASADO') || u.startsWith('Nº') || u.includes('VERIFICAR') || u.includes('FORA DA META') || u === 'NÃO EMITIDA') return u === 'NÃO EMITIDA' ? 'warn' : 'bad'
  if (u.includes('ABERTO') || u.includes('ANDAMENTO') || u.includes('ATENÇÃO') || u.includes('SÓ NO BANCO') || u.includes('FORA DO PERÍODO') || u === 'A INICIAR') return 'warn'
  if (u === 'EXECUTADO') return 'info'
  return ''
}

export function Modal({ title, onClose, children, footer, wide }) {
  useEffect(() => {
    const h = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={'modal' + (wide ? ' wide' : '')} role="dialog" aria-modal="true" aria-label={title}>
        <header><h3>{title}</h3><button className="btn sm" onClick={onClose} aria-label="Fechar"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d={P.x} /></svg></button></header>
        <div className="body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  )
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map(([k, label]) => (
        <button key={k} role="tab" aria-selected={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{label}</button>
      ))}
    </div>
  )
}

export function Kpi({ label, value, hint, small, neg }) {
  const isNeg = neg ?? (isNum(value) && value < 0)
  return (
    <div className={'card kpi' + (small ? ' small' : '')}>
      <div className="lab">{label}</div>
      <div className={'val' + (isNeg ? ' neg' : '')}>{value ?? '–'}</div>
      {hint && <div className="hint">{hint}</div>}
    </div>
  )
}

export function Empty({ title, children }) {
  return <div className="empty"><b>{title}</b>{children}</div>
}

export function Field({ label, children }) {
  // rótulo + caixa do campo: com a grade (subgrid do styles.css) todas as caixas de uma linha começam na mesma altura
  return <div className="field"><label>{label}</label><div className="field-c">{children}</div></div>
}

export function useToast() {
  const [msg, setMsg] = useState(null)
  useEffect(() => { if (msg) { const t = setTimeout(() => setMsg(null), 3600); return () => clearTimeout(t) } }, [msg])
  return [msg ? <div className="toast" role="status">{msg}</div> : null, setMsg]
}

export function ChartTip({ active, payload, label, fmt }) {
  if (!active || !payload || !payload.length) return null
  return (
    <div className="chart-tip">
      <b>{label}</b>
      {payload.map((p) => (
        <div key={p.dataKey}><span><i style={{ display: 'inline-block', width: 8, height: 8, background: p.color || p.fill, marginRight: 6, borderRadius: 2 }} />{p.name}</span><span className="num">{fmt ? fmt(p.value, p.dataKey) : p.value}</span></div>
      ))}
    </div>
  )
}

export function Legend({ items }) {
  return <div className="legend">{items.map(([c, l]) => <span key={l}><i style={{ background: c }} />{l}</span>)}</div>
}

// Cores dos gráficos: ouro da marca (barras), grafite e azul-ardósia (linhas). Validadas para daltonismo pelo formato + legenda.
export const COLORS = { gold: '#E9A800', ink: '#14130F', slate: '#2F5D7C', grid: '#E6E7E0', pos: '#26774A', neg: '#B3261E' }
