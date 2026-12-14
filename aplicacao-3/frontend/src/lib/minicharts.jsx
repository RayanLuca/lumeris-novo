// Gráficos próprios (SVG) com a mesma interface do subconjunto do recharts usado no painel.
// Usado na versão já compilada que acompanha o zip; ao rodar COMPILAR.bat o recharts real assume (ver vite.config.js).
import React, { Children, cloneElement, isValidElement, useLayoutEffect, useRef, useState } from 'react'

const Nulo = () => null
export const Bar = (p) => Nulo(p)
export const Line = (p) => Nulo(p)
export const Cell = (p) => Nulo(p)
export const XAxis = (p) => Nulo(p)
export const YAxis = (p) => Nulo(p)
export const CartesianGrid = (p) => Nulo(p)
export const ReferenceLine = (p) => Nulo(p)
export const Tooltip = (p) => Nulo(p)

export function ResponsiveContainer({ children }) {
  const ref = useRef(null)
  const [sz, setSz] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const med = () => { const r = el.getBoundingClientRect(); setSz((o) => (Math.abs(o.w - r.width) < 1 && Math.abs(o.h - r.height) < 1 ? o : { w: r.width, h: r.height })) }
    med()
    if (typeof ResizeObserver !== 'undefined') { const ro = new ResizeObserver(med); ro.observe(el); return () => ro.disconnect() }
    window.addEventListener('resize', med)
    return () => window.removeEventListener('resize', med)
  }, [])
  const filho = Children.only(children)
  return <div ref={ref} style={{ width: '100%', height: '100%', position: 'relative' }}>{sz.w > 0 && sz.h > 0 ? cloneElement(filho, { width: sz.w, height: sz.h }) : null}</div>
}

function bonito(min, max, n = 5) {
  if (min === max) { if (max === 0) return [0, 1]; min -= Math.abs(min) * 0.1; max += Math.abs(max) * 0.1 }
  const bruto = (max - min) / (n - 1)
  const mag = Math.pow(10, Math.floor(Math.log10(bruto)))
  const f = bruto / mag
  const passo = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * mag
  const a = Math.floor(min / passo + 1e-9) * passo
  const b = Math.ceil(max / passo - 1e-9) * passo
  const ticks = []
  for (let v = a; v <= b + passo / 2; v += passo) ticks.push(Math.abs(v) < passo / 1e6 ? 0 : +v.toFixed(10))
  return ticks
}
const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null)

function topoArredondado(x, y, w, h, r) {
  r = Math.max(0, Math.min(r, w / 2, h))
  return `M${x},${y + h}L${x},${y + r}Q${x},${y} ${x + r},${y}L${x + w - r},${y}Q${x + w},${y} ${x + w},${y + r}L${x + w},${y + h}Z`
}

function Grafico({ data = [], margin = {}, width, height, children }) {
  const [hover, setHover] = useState(null)
  const m = { top: 5, right: 5, left: 5, bottom: 5, ...margin }
  const filhos = Children.toArray(children).filter(isValidElement)
  const por = (T) => filhos.filter((c) => c.type === T)
  const xa = por(XAxis)[0]?.props || {}
  const ya = por(YAxis)[0]?.props || {}
  const grade = por(CartesianGrid)[0]?.props
  const tip = por(Tooltip)[0]?.props
  const refs = por(ReferenceLine).map((c) => c.props)
  const series = filhos.filter((c) => c.type === Bar || c.type === Line)
  const barras = series.filter((c) => c.type === Bar)
  const n = data.length
  const yw = ya.width ?? 60
  const xh = 24
  const L = m.left + yw, R = width - m.right, T = m.top, B = height - m.bottom - xh
  const pw = Math.max(10, R - L), ph = Math.max(10, B - T)
  const banda = n ? pw / n : pw

  // domínio
  let mn = 0, mx = 0, temLinha = false
  const pilhas = {}
  barras.forEach((b, i) => { const k = b.props.stackId ?? `__${i}`; (pilhas[k] = pilhas[k] || []).push(b) })
  const grupos = Object.values(pilhas)
  data.forEach((d) => {
    grupos.forEach((gr) => {
      let pos = 0, neg = 0
      gr.forEach((b) => { const v = num(d[b.props.dataKey]); if (v == null) return; if (v >= 0) pos += v; else neg += v })
      mx = Math.max(mx, pos); mn = Math.min(mn, neg)
    })
    series.filter((c) => c.type === Line).forEach((l) => { const v = num(d[l.props.dataKey]); if (v != null) { temLinha = true; mx = Math.max(mx, v); mn = Math.min(mn, v) } })
  })
  refs.forEach((r) => { if (num(r.y) != null) { mx = Math.max(mx, r.y); mn = Math.min(mn, r.y) } })
  let ticks = bonito(mn, mx)
  if (ya.allowDecimals === false) ticks = ticks.filter((t) => Number.isInteger(t))
  if (!ticks.length) ticks = [0, 1]
  const dmin = ticks[0], dmax = ticks[ticks.length - 1]
  const Y = (v) => T + ph - ((v - dmin) / (dmax - dmin || 1)) * ph
  const X = (i) => L + banda * i + banda / 2
  const fmtY = ya.tickFormatter || ((v) => String(v))
  const tickY = ya.tick || {}
  const tickX = xa.tick || {}
  const tamX = tickX.fontSize || 12

  // rótulos do eixo X
  const rotulos = data.map((d) => String(d[xa.dataKey] ?? ''))
  const larg = Math.max(1, ...rotulos.map((s) => s.length)) * (tamX * 0.56) + 8
  let passoX = typeof xa.interval === 'number' ? xa.interval + 1 : Math.max(1, Math.ceil(larg / (banda || 1)))

  // posição das barras
  const g = Math.max(1, grupos.length)
  const maxW = Math.max(1, ...barras.map((b) => b.props.maxBarSize || 1e9))
  const slot = (banda * 0.8) / g
  const bw = Math.max(2, Math.min(slot * 0.9, barras.length ? Math.min(...barras.map((b) => b.props.maxBarSize || 1e9)) : slot))
  void maxW

  const aoMover = (e) => {
    const r = e.currentTarget.getBoundingClientRect()
    const px = e.clientX - r.left
    const i = Math.floor((px - L) / (banda || 1))
    setHover(i >= 0 && i < n ? { i, px, py: e.clientY - r.top } : null)
  }

  const elementos = []
  grupos.forEach((gr, gi) => {
    const cx0 = (i) => X(i) - (g * slot) / 2 + gi * slot + (slot - bw) / 2
    data.forEach((d, i) => {
      let pos = 0, neg = 0
      gr.forEach((b, bi) => {
        const v = num(d[b.props.dataKey]); if (v == null || v === 0) return
        const ini = v >= 0 ? pos : neg
        const fim = ini + v
        if (v >= 0) pos = fim; else neg = fim
        const y1 = Y(Math.max(ini, fim)), y2 = Y(Math.min(ini, fim))
        const h = Math.max(0, y2 - y1)
        const cells = Children.toArray(b.props.children).filter((c) => isValidElement(c) && c.type === Cell)
        const cor = (cells[i] && cells[i].props.fill) || b.props.fill || '#999'
        const topo = (v >= 0 && bi === gr.length - 1) || (v >= 0 && gr.length === 1)
        const rad = Array.isArray(b.props.radius) ? b.props.radius[0] : 0
        elementos.push(topo && rad && gr.length === 1
          ? <path key={`b${gi}-${bi}-${i}`} d={topoArredondado(cx0(i), y1, bw, h, rad)} fill={cor} />
          : <rect key={`b${gi}-${bi}-${i}`} x={cx0(i)} y={y1} width={bw} height={h} fill={cor} />)
      })
    })
  })

  const linhas = series.filter((c) => c.type === Line).map((l, li) => {
    const p = l.props
    let d = '', aberto = false
    const pts = []
    data.forEach((row, i) => {
      const v = num(row[p.dataKey])
      if (v == null) { if (!p.connectNulls) aberto = false; return }
      d += `${aberto ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; aberto = true; pts.push([X(i), Y(v)])
    })
    const r = p.dot && typeof p.dot === 'object' ? p.dot.r ?? 3 : 0
    return <g key={`l${li}`}><path d={d} fill="none" stroke={p.stroke} strokeWidth={p.strokeWidth || 1.5} strokeDasharray={p.strokeDasharray} strokeLinejoin="round" />{r ? pts.map(([x, y], k) => <circle key={k} cx={x} cy={y} r={r} fill="#fff" stroke={p.stroke} strokeWidth={p.strokeWidth || 1.5} />) : null}</g>
  })

  let tooltip = null, cursor = null
  if (hover && tip) {
    const row = data[hover.i]
    const payload = series.map((s) => {
      const cells = Children.toArray(s.props.children).filter((c) => isValidElement(c) && c.type === Cell)
      const cor = s.type === Bar ? ((cells[hover.i] && cells[hover.i].props.fill) || s.props.fill) : s.props.stroke
      return { dataKey: s.props.dataKey, name: s.props.name || s.props.dataKey, value: row[s.props.dataKey], color: cor, fill: cor, stroke: cor, payload: row }
    }).filter((p) => p.value != null)
    const dir = hover.px > width / 2
    cursor = <rect x={L + banda * hover.i} y={T} width={banda} height={ph} fill={(tip.cursor && tip.cursor.fill) || 'rgba(0,0,0,.05)'} />
    const conteudo = tip.content && isValidElement(tip.content) ? cloneElement(tip.content, { active: true, payload, label: rotulos[hover.i] }) : null
    tooltip = <div style={{ position: 'absolute', top: Math.max(0, hover.py - 20), [dir ? 'right' : 'left']: dir ? width - hover.px + 14 : hover.px + 14, pointerEvents: 'none', zIndex: 5 }}>{conteudo}</div>
  }

  return (
    <div style={{ position: 'relative', width, height }}>
      <svg width={width} height={height} onMouseMove={aoMover} onMouseLeave={() => setHover(null)} style={{ display: 'block', fontFamily: 'inherit' }}>
        {cursor}
        {grade && ticks.map((t) => <line key={t} x1={L} x2={R} y1={Y(t)} y2={Y(t)} stroke={grade.stroke || '#ddd'} />)}
        {ticks.map((t) => <text key={'t' + t} x={L - 8} y={Y(t)} textAnchor="end" dominantBaseline="middle" fontSize={tickY.fontSize || 12} fill={tickY.fill || '#666'}>{fmtY(t)}</text>)}
        {xa.axisLine !== false && <line x1={L} x2={R} y1={B} y2={B} stroke={(xa.axisLine && xa.axisLine.stroke) || '#ccc'} />}
        {rotulos.map((s, i) => (i % passoX === 0 || (typeof xa.interval !== 'number' && i === n - 1 && (n - 1) % passoX > passoX / 2)) ? <text key={'x' + i} x={X(i)} y={B + 16} textAnchor="middle" fontSize={tamX} fill={tickX.fill || '#666'}>{s}</text> : null)}
        {elementos}
        {refs.map((r, i) => num(r.y) != null ? <line key={'r' + i} x1={L} x2={R} y1={Y(r.y)} y2={Y(r.y)} stroke={r.stroke || '#999'} strokeDasharray={r.strokeDasharray} /> : null)}
        {linhas}
        {temLinha ? null : null}
      </svg>
      {tooltip}
    </div>
  )
}
export const ComposedChart = Grafico
export const BarChart = Grafico
export const LineChart = Grafico
