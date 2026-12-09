// Painel executivo: desenho em SVG/HTML puro dentro de um Shadow DOM (o estilo fica isolado do resto do sistema).
// montarPainel(host) devolve { render(D, visao, mes, onMes) }. D é montado em pages/Painel.jsx a partir das APIs.
const CSS = `
:host { display: block; color: var(--ink); font: 14px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif;
  --card: #ffffff; --ink: #14130f; --ink2: #52514e; --muted: #898781; --grid: #e6e5de; --axis: #c3c2b7;
  --border: rgba(11,11,11,.10); --gold: #fbbf07; --gold-soft: rgba(251,191,7,.16);
  --s1: #2a78d6; --s2: #eb6834; --s3: #1baf7a; --s4: #eda100; --s5: #e87ba4;
  --up: #2a78d6; --down: #e34948; --total: #3b3a35;
  --good: #0ca30c; --warn: #fab219; --crit: #d03b3b; --good-ink: #006300; --crit-ink: #b02a2a; --warn-ink: #7a5600;
  --good-bg: #e6f5e6; --warn-bg: #fff4d6; --crit-bg: #fbe6e6; --info-bg: #e8f0fb; }
/* visual do ERP oficial (8/12/2026): mesma fonte e mesmos cantos do resto do sistema; tema escuro pelo botão lua/sol */
:host { font-family: "Montserrat", "Segoe UI", system-ui, sans-serif; }
.card { border-radius: 13px !important; }
:host-context(html[data-theme="dark"]) {
  --card: #282828; --ink: #ffffff; --ink2: #e6e6e6; --muted: #c4c4c4; --grid: #414141; --axis: #5a5a5a;
  --border: #414141; --gold: #f5c400; --gold-soft: rgba(245,196,0,.22); --total: #d0d0d0;
  --good-ink: #4ade80; --crit-ink: #ff7b72; --warn-ink: #fbbf24;
  --good-bg: #14532d; --warn-bg: #713f12; --crit-bg: #7f1d1d; --info-bg: #1e3a5f;
  color: #fff; }
:host-context(html[data-theme="dark"]) #tip { background: #303030; border: 1px solid #414141; }
@media print { :host-context(html[data-theme="dark"]) { --card: #fff; --ink: #14130f; --ink2: #52514e; --muted: #898781; --grid: #e6e5de; --border: rgba(11,11,11,.10); color: #14130f; } }
* { box-sizing: border-box; }
h2.sec { font-size: 13px; letter-spacing: .08em; text-transform: uppercase; color: var(--ink2); margin: 26px 0 10px; display: flex; gap: 10px; align-items: center; }
h2.sec:first-child { margin-top: 4px; }
h2.sec::after { content: ""; flex: 1; height: 1px; background: var(--grid); }
.grid { display: grid; gap: 14px; }
.g5 { grid-template-columns: repeat(5, minmax(0,1fr)); } .g4 { grid-template-columns: repeat(4, minmax(0,1fr)); }
.g3 { grid-template-columns: repeat(3, minmax(0,1fr)); } .g2 { grid-template-columns: repeat(2, minmax(0,1fr)); }
.g21 { grid-template-columns: minmax(0,2fr) minmax(0,1fr); } .g12 { grid-template-columns: minmax(0,1fr) minmax(0,2fr); }
:host(.estreito) .g5, :host(.estreito) .g4 { grid-template-columns: repeat(2, minmax(0,1fr)); }
:host(.estreito) .g3, :host(.estreito) .g2, :host(.estreito) .g21, :host(.estreito) .g12, :host(.estreito) .ins { grid-template-columns: minmax(0,1fr); }
.card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 16px 18px; min-width: 0; }
.card h3 { margin: 0; font-size: 15px; } .card .sub { color: var(--ink2); font-size: 12.5px; margin: 2px 0 10px; }
.tile .lab { color: var(--ink2); font-size: 12.5px; display: flex; justify-content: space-between; gap: 6px; }
.tile.clic { cursor: pointer; } .tile.clic:hover, .tile.clic:focus-visible { border-color: var(--gold); box-shadow: 0 0 0 2px var(--gold-soft); outline: none; }
.tile .ver { color: var(--muted); font-size: 11.5px; white-space: nowrap; } .tile.clic:hover .ver { color: var(--ink); }
@media print { .tile .ver { display: none; }
  .card, .tile, .in { break-inside: avoid; }
  .scroll { max-height: none !important; overflow: visible !important; }
  tr { break-inside: avoid; } thead { display: table-header-group; } }
.tile .val { font-size: 25px; font-weight: 650; margin: 2px 0 2px; letter-spacing: -.01em; white-space: nowrap; }
.tile .val.neg { color: var(--crit-ink); }
.tile .linha { display: flex; justify-content: space-between; align-items: flex-end; gap: 8px; }
.tile .hint { color: var(--muted); font-size: 12px; }
.delta { font-size: 12.5px; font-weight: 600; white-space: nowrap; } .delta.up { color: var(--good-ink); } .delta.dn { color: var(--crit-ink); } .delta.nt { color: var(--muted); font-weight: 400; }
.legend { display: flex; gap: 14px; flex-wrap: wrap; font-size: 12.5px; color: var(--ink2); margin-bottom: 6px; }
.legend i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 5px; vertical-align: -1px; }
.legend i.ln { height: 3px; width: 14px; vertical-align: 3px; border-radius: 2px; }
svg text { font: 11px system-ui, -apple-system, "Segoe UI", sans-serif; fill: var(--muted); font-variant-numeric: tabular-nums; }
svg text.v { fill: var(--ink2); } svg text.vb { fill: var(--ink); font-weight: 600; }
#tip { position: fixed; pointer-events: none; background: var(--ink); color: #fff; padding: 8px 10px; border-radius: 8px; font-size: 12.5px; z-index: 50; display: none; max-width: 300px; box-shadow: 0 4px 16px rgba(0,0,0,.25); }
#tip b { display: block; margin-bottom: 3px; } #tip .r { display: flex; justify-content: space-between; gap: 14px; white-space: nowrap; }
#tip i { display: inline-block; width: 8px; height: 8px; border-radius: 2px; margin-right: 5px; }
.hb { display: grid; grid-template-columns: minmax(110px, 46%) 1fr auto; gap: 7px 10px; align-items: center; font-size: 12.5px; }
.hb .n { line-height: 1.25; } .hb .n small { color: var(--muted); display: block; }
.hb .t { height: 14px; position: relative; } .hb .t span { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 0 4px 4px 0; min-width: 2px; }
.hb .x { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.scroll { max-height: 330px; overflow: auto; padding-right: 4px; }
.ins { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 10px; }
.in { border-radius: 10px; padding: 10px 12px; display: flex; gap: 10px; align-items: flex-start; font-size: 13px; }
.in .ic { font-weight: 700; width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; flex: none; color: #fff; font-size: 12px; }
.in.crit { background: var(--crit-bg); } .in.crit .ic { background: var(--crit); }
.in.warn { background: var(--warn-bg); } .in.warn .ic { background: var(--warn); color: #14130f; }
.in.good { background: var(--good-bg); } .in.good .ic { background: var(--good); }
.in.info { background: var(--info-bg); } .in.info .ic { background: var(--s1); }
.in b { display: block; }
.chip { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; padding: 1px 8px; border-radius: 99px; white-space: nowrap; }
.chip.good { background: var(--good-bg); color: var(--good-ink); } .chip.warn { background: var(--warn-bg); color: var(--warn-ink); } .chip.crit { background: var(--crit-bg); color: var(--crit-ink); }
.chip i { width: 8px; height: 8px; border-radius: 50%; } .chip.good i { background: var(--good); } .chip.warn i { background: var(--warn); } .chip.crit i { background: var(--crit); }
table { border-collapse: collapse; width: 100%; font-size: 12.5px; } th, td { padding: 6px 8px; border-bottom: 1px solid var(--grid); text-align: left; }
th { color: var(--ink2); font-weight: 600; position: sticky; top: 0; background: var(--card); } td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
tr.sel td { background: var(--gold-soft); }
details summary { cursor: pointer; color: var(--ink2); font-size: 13px; }
.badge { background: var(--gold); color: #14130f; font-size: 11.5px; font-weight: 600; border-radius: 99px; padding: 1px 9px; text-transform: none; letter-spacing: 0; }
.dist { display: flex; height: 12px; border-radius: 6px; overflow: hidden; gap: 2px; margin: 8px 0 6px; } .dist span { min-width: 3px; }
`

const MES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']
const MESL = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
const brl = (v) => v == null ? '–' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const brl0 = (v) => v == null ? '–' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
const nf = (v, d) => v.toLocaleString('pt-BR', { maximumFractionDigits: d })
const cmp = (v, rs = true) => { if (v == null) return '–'; const a = Math.abs(v), s = v < 0 ? '−' : '', p = rs ? 'R$ ' : ''; return a >= 1e6 ? s + p + nf(a / 1e6, 2) + ' mi' : a >= 1e3 ? s + p + nf(a / 1e3, a >= 1e5 ? 0 : 1) + ' mil' : s + p + nf(a, 0) }
const pct = (v) => v == null ? '–' : nf(v * 100, 1) + '%'
const dBR = (s) => s ? s.slice(8, 10) + '/' + s.slice(5, 7) : '–'
const NS = 'http://www.w3.org/2000/svg'
function S(tag, at, parent, txt) { const e = document.createElementNS(NS, tag); for (const k in at) e.setAttribute(k, at[k]); if (txt != null) e.textContent = txt; if (parent) parent.appendChild(e); return e }
function passo(r) { if (r <= 0) return 1; const p = Math.pow(10, Math.floor(Math.log10(r))), f = r / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p }
function escala(min, max, n = 4) { if (max === min) max = min + 1; const st = passo((max - min) / n), lo = Math.floor(min / st) * st, hi = Math.ceil(max / st) * st, t = []; for (let v = lo; v <= hi + st / 2; v += st) t.push(Math.abs(v) < st / 1e6 ? 0 : v); return { lo, hi, t } }
function barra(x, y0, y1, w, r) { // retângulo com a ponta do dado arredondada
  const top = Math.min(y0, y1), bot = Math.max(y0, y1), h = bot - top; r = Math.min(r, h, w / 2)
  if (y1 <= y0) return `M${x},${bot}V${top + r}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}V${bot}Z`
  return `M${x},${top}V${bot - r}q0,${r} ${r},${r}h${w - 2 * r}q${r},0 ${r},${-r}V${top}Z`
}
const pTot = (o, i) => o.series.reduce((a, s) => a + Math.max(s.values[i] || 0, 0), 0), qTot = (o, i) => o.series.reduce((a, s) => a + Math.min(s.values[i] || 0, 0), 0)
function spark(vals, sel, cor) {
  const w = 96, h = 30, v = vals.map((x) => x ?? 0), mx = Math.max(...v, 0), mn = Math.min(...v, 0), X = (i) => 3 + i * (w - 6) / Math.max(v.length - 1, 1), Y = (x) => h - 3 - (x - mn) / ((mx - mn) || 1) * (h - 6)
  return `<svg width="${w}" height="${h}" aria-hidden="true">${mn < 0 ? `<line x1="0" x2="${w}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--axis)" stroke-width="1"/>` : ''}<polyline fill="none" stroke="${cor}" stroke-width="2" stroke-linejoin="round" points="${v.map((x, i) => X(i) + ',' + Y(x)).join(' ')}"/><circle cx="${X(sel)}" cy="${Y(v[sel])}" r="3.5" fill="${cor}" stroke="var(--card)" stroke-width="1.5"/></svg>`
}
function hbars(items, fmt, cor) {
  const mx = Math.max(...items.map((i) => Math.abs(i.v)), 1)
  return `<div class="hb">` + items.map((i) => `<div class="n">${esc(i.n)}${i.s ? ` <small>${esc(i.s)}</small>` : ''}</div><div class="t"><span style="width:${Math.abs(i.v) / mx * 100}%;background:${i.c || cor}"></span></div><div class="x">${i.x || fmt(i.v)}</div>`).join('') + `</div>`
}
const legend = (its) => `<div class="legend">${its.map(([c, n, ln]) => `<span><i class="${ln ? 'ln' : ''}" style="background:${c}"></i>${esc(n)}</span>`).join('')}</div>`
const COD_RECEITA = new Set([1, 2, 3, 4, 5, 6, 64, 49, 52, 53, 54, 55, 68])
const FORA_RESULTADO = new Set([69, 71, 72])   // dívidas, investimentos e participação: abaixo do lucro (3/12/2026)
function delta(v, ant, tipo) {
  if (v == null || ant == null) return '<span class="delta nt">sem mês anterior</span>'
  if (tipo === 'pp') { const d = (v - ant) * 100; if (Math.abs(d) < 0.05) return '<span class="delta nt">igual ao mês anterior</span>'; return `<span class="delta ${d > 0 ? 'up' : 'dn'}">${d > 0 ? '▲' : '▼'} ${nf(Math.abs(d), 1)} p.p.</span>` }
  if (!ant) return '<span class="delta nt">–</span>'
  const d = (v - ant) / Math.abs(ant); if (Math.abs(d) < 0.0005) return '<span class="delta nt">igual ao mês anterior</span>'
  return `<span class="delta ${d > 0 ? 'up' : 'dn'}">${d > 0 ? '▲' : '▼'} ${nf(Math.abs(d) * 100, Math.abs(d) >= 1 ? 0 : 1)}%</span>`
}
const faixa = (dias) => dias == null ? 5 : dias < 0 ? 0 : dias <= 7 ? 1 : dias <= 30 ? 2 : dias <= 60 ? 3 : 4
const FAIXAS = ['Vencido', 'Até 7 dias', '8 a 30 dias', '31 a 60 dias', 'Mais de 60 dias', 'Sem data']
const statusMargem = (m) => m > 0.30 ? ['good', 'Boa'] : m > 0.20 ? ['warn', 'Atenção'] : ['crit', 'Baixa']

export function montarPainel(host) {
  const root = host.shadowRoot || host.attachShadow({ mode: 'open' })
  root.innerHTML = `<style>${CSS}</style><div id="app"></div><div id="tip"></div>`
  const $ = (s) => root.querySelector(s), tipEl = $('#tip')
  function tip(html, e) { tipEl.innerHTML = html; tipEl.style.display = 'block'; const r = tipEl.getBoundingClientRect(); let x = e.clientX + 14, y = e.clientY + 14; if (x + r.width > innerWidth - 8) x = e.clientX - r.width - 14; if (y + r.height > innerHeight - 8) y = e.clientY - r.height - 14; tipEl.style.left = x + 'px'; tipEl.style.top = y + 'px' }
  const untip = () => { tipEl.style.display = 'none' }
  const tipRows = (t, rows) => `<b>${esc(t)}</b>` + rows.map(([c, n, v]) => `<div class="r"><span>${c ? `<i style="background:${c}"></i>` : ''}${esc(n)}</span><span>${v}</span></div>`).join('')

  function base(el, h, m, min, max, fmtY) {
    el.innerHTML = ''; const w = Math.max(280, el.clientWidth), svg = S('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}`, role: 'img' }, el)
    const sc = escala(min, max), iw = w - m.l - m.r, ih = h - m.t - m.b, y = (v) => m.t + ih - (v - sc.lo) / (sc.hi - sc.lo) * ih
    sc.t.forEach((v) => { S('line', { x1: m.l, x2: w - m.r, y1: y(v), y2: y(v), stroke: v === 0 ? 'var(--axis)' : 'var(--grid)', 'stroke-width': 1 }, svg); S('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end' }, svg, fmtY(v)) })
    return { svg, w, iw, ih, y, sc }
  }
  function gBarras(el, o) {
    const m = { l: 52, r: 8, t: 10, b: 22 }, n = o.labels.length; let max = 0, min = 0
    for (let i = 0; i < n; i++) {
      if (o.stacked) { max = Math.max(max, pTot(o, i)); min = Math.min(min, qTot(o, i)) } else o.series.forEach((s) => { const v = s.values[i] || 0; max = Math.max(max, v); min = Math.min(min, v) })
      if (o.line && o.line.values[i] != null) max = Math.max(max, o.line.values[i])
    }
    const c = base(el, o.h || 240, m, min, max, (v) => cmp(v, false)), band = c.iw / n, fmt = o.fmt || brl
    const gw = Math.min(band * 0.68, o.stacked ? 34 : 22 * o.series.length), bw = o.stacked ? gw : gw / o.series.length
    for (let i = 0; i < n; i++) {
      const x0 = m.l + band * i, cx = x0 + band / 2
      if (i === o.sel) S('rect', { x: x0 + 1, y: m.t, width: band - 2, height: c.ih, fill: 'var(--gold-soft)', rx: 4 }, c.svg)
      S('text', { x: cx, y: m.t + c.ih + 15, 'text-anchor': 'middle', class: i === o.sel ? 'vb' : '' }, c.svg, o.labels[i])
      let p = 0, q = 0
      o.series.forEach((s, k) => {
        const v = s.values[i] || 0; if (!v) return
        let a, b; if (o.stacked) { if (v >= 0) { a = p; p += v; b = p } else { a = q; q += v; b = q } } else { a = 0; b = v }
        const gap = o.stacked && a !== 0 ? (v >= 0 ? -1 : 1) : 0, ponta = !o.stacked || Math.abs(b) >= Math.abs(v >= 0 ? pTot(o, i) : qTot(o, i)) - 1e-6
        S('path', { d: barra(o.stacked ? cx - gw / 2 : cx - gw / 2 + bw * k + 1, c.y(a) + gap, c.y(b), o.stacked ? gw : bw - 2, ponta ? 4 : 0), fill: s.color }, c.svg)
      })
    }
    if (o.line) {
      let d = ''; o.line.values.forEach((v, i) => { if (v == null) return; d += (d ? 'L' : 'M') + (m.l + band * i + band / 2) + ',' + c.y(v) })
      if (d) S('path', { d, fill: 'none', stroke: o.line.color, 'stroke-width': 2, 'stroke-dasharray': '5 4' }, c.svg)
      o.line.values.forEach((v, i) => v != null && S('circle', { cx: m.l + band * i + band / 2, cy: c.y(v), r: 3, fill: o.line.color, stroke: 'var(--card)', 'stroke-width': 1.5 }, c.svg))
    }
    for (let i = 0; i < n; i++) {
      const r = S('rect', { x: m.l + band * i, y: m.t, width: band, height: c.ih + 20, fill: 'transparent', style: o.onSel ? 'cursor:pointer' : '' }, c.svg)
      r.addEventListener('mousemove', (e) => { const rows = o.series.map((s) => [s.color, s.name, fmt(s.values[i] || 0)]); if (o.stacked && o.series.length > 1) rows.push(['', 'Total', fmt(o.series.reduce((a, s) => a + (s.values[i] || 0), 0))]); if (o.line) rows.push([o.line.color, o.line.name, o.line.values[i] == null ? '–' : fmt(o.line.values[i])]); tip(tipRows(o.tips ? o.tips[i] : o.labels[i], rows), e) })
      r.addEventListener('mouseleave', untip); if (o.onSel) r.addEventListener('click', () => o.onSel(i))
    }
  }
  function gLinhas(el, o) {
    const m = { l: 52, r: 12, t: 10, b: 22 }, n = o.labels.length, all = o.series.flatMap((s) => s.values.filter((v) => v != null))
    const fy = o.pct ? (v) => Math.round(v * 100) + '%' : (v) => cmp(v, false), fmt = o.fmt || (o.pct ? pct : brl)
    const c = base(el, o.h || 240, m, Math.min(0, ...all), Math.max(o.pct ? 0.1 : 1, ...all), fy), band = c.iw / n, X = (i) => m.l + band * i + band / 2
    if (o.sel != null) S('rect', { x: m.l + band * o.sel + 1, y: m.t, width: band - 2, height: c.ih, fill: 'var(--gold-soft)', rx: 4 }, c.svg)
    const passoX = Math.ceil(n / Math.max(1, Math.floor(c.iw / 46)))
    o.labels.forEach((l, i) => i % passoX === 0 && S('text', { x: X(i), y: m.t + c.ih + 15, 'text-anchor': 'middle', class: i === o.sel ? 'vb' : '' }, c.svg, l))
    o.series.forEach((s) => {
      let d = '', pen = false; s.values.forEach((v, i) => { if (v == null) { pen = false; return } d += (pen ? 'L' : 'M') + X(i) + ',' + c.y(v); pen = true })
      if (d) S('path', { d, fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round' }, c.svg)
      s.values.forEach((v, i) => v != null && n <= 14 && S('circle', { cx: X(i), cy: c.y(v), r: 3, fill: s.color, stroke: 'var(--card)', 'stroke-width': 1.5 }, c.svg))
    })
    const cr = S('line', { y1: m.t, y2: m.t + c.ih, stroke: 'var(--axis)', 'stroke-width': 1, visibility: 'hidden' }, c.svg)
    for (let i = 0; i < n; i++) {
      const r = S('rect', { x: m.l + band * i, y: m.t, width: band, height: c.ih + 20, fill: 'transparent', style: o.onSel ? 'cursor:pointer' : '' }, c.svg)
      r.addEventListener('mousemove', (e) => { cr.setAttribute('x1', X(i)); cr.setAttribute('x2', X(i)); cr.setAttribute('visibility', 'visible'); tip(tipRows(o.tips ? o.tips[i] : o.labels[i], o.series.map((s) => [s.color, s.name, s.values[i] == null ? '–' : fmt(s.values[i])])), e) })
      r.addEventListener('mouseleave', () => { cr.setAttribute('visibility', 'hidden'); untip() }); if (o.onSel) r.addEventListener('click', () => o.onSel(i))
    }
  }
  function gCascata(el, passos) {
    const m = { l: 52, r: 8, t: 20, b: 36 }; let cum = 0, max = 0, min = 0
    const ps = passos.map((p) => { let a, b; if (p.total) { a = 0; b = p.v; cum = p.v } else { a = cum; cum += p.v; b = cum } max = Math.max(max, a, b); min = Math.min(min, a, b); return { ...p, a, b } })
    const c = base(el, 290, m, min, max * 1.06, (v) => cmp(v, false)), band = c.iw / ps.length, bw = Math.min(band * 0.62, 56)
    ps.forEach((p, i) => {
      const x = m.l + band * i + (band - bw) / 2, cor = p.total ? 'var(--total)' : p.v >= 0 ? 'var(--up)' : 'var(--down)'
      if (i < ps.length - 1) S('line', { x1: x + bw, x2: m.l + band * (i + 1) + (band - bw) / 2, y1: c.y(p.b), y2: c.y(p.b), stroke: 'var(--axis)', 'stroke-width': 1, 'stroke-dasharray': '2 3' }, c.svg)
      if (Math.abs(p.b - p.a) > 0) S('path', { d: barra(x, c.y(p.a), c.y(p.b), bw, 4), fill: cor }, c.svg); else S('line', { x1: x, x2: x + bw, y1: c.y(p.a), y2: c.y(p.a), stroke: 'var(--axis)', 'stroke-width': 2 }, c.svg)
      S('text', { x: x + bw / 2, y: Math.min(c.y(p.a), c.y(p.b)) - 5, 'text-anchor': 'middle', class: p.total ? 'vb' : 'v' }, c.svg, (p.total || !p.v ? '' : p.v > 0 ? '+' : '') + cmp(p.v, false))
      p.label.split('|').forEach((t, k) => S('text', { x: x + bw / 2, y: m.t + c.ih + 14 + k * 12, 'text-anchor': 'middle', class: p.total ? 'vb' : '' }, c.svg, t))
      const r = S('rect', { x: m.l + band * i, y: m.t, width: band, height: c.ih + 30, fill: 'transparent' }, c.svg)
      r.addEventListener('mousemove', (e) => tip(tipRows(p.label.replace('|', ' '), [['', p.total ? 'Valor' : p.v >= 0 ? 'Soma' : 'Reduz', brl(p.v)], ...(p.total ? [] : [['', 'Resultado até aqui', brl(p.b)]]), ...(p.rb ? [['', '% da receita bruta', pct(Math.abs(p.v) / p.rb)]] : [])]), e))
      r.addEventListener('mouseleave', untip)
    })
  }

  function render(D, visao, m, onMes) {
    host.classList.toggle('estreito', host.clientWidth < 980)
    const v = D.v, R = v.resumo, K = v.kpis, ult = D.mesFech - 1, rotMes = `${MESL[m]}/${D.ano}`
    const vazio = Array(12).fill(0), kv = (k) => (K[k] || { v: vazio }).v, kf = (k, c = 'fech') => (K[k] || {})[c]
    const linha = (trecho) => (v.dre.find((l) => l.n.includes(trecho)) || { v: vazio }).v.map((x) => x || 0)
    const conta = (c) => (v.dre.find((l) => l.c === c) || { v: vazio }).v.map((x) => x || 0)
    const daVisao = (x) => visao === 'TOTAL' || x.emp === visao
    const rb = linha('(=) Receita bruta'), rl = linha('RECEITA LÍQUIDA'), lb = linha('LUCRO BRUTO'), eb = linha('(=) EBITDA'), ll = linha('LUCRO LÍQUIDO'), mb = linha('Margem bruta %'), ml = linha('Margem líquida %'), meb = linha('Margem EBITDA %')
    const hoje = new Date(D.hoje + 'T00:00:00'), andamento = m === ult && hoje.getFullYear() === D.ano && hoje.getMonth() === ult && hoje.getDate() < 28
    const ac = (a) => a.slice(0, m + 1).reduce((s, x) => s + (x || 0), 0)
    const tile = (lab, val, neg, d, hint, sp, det) => `<div class="card tile${det ? ' clic' : ''}"${det ? ` data-det="${det}" role="button" tabindex="0" title="Clique para ver a conta e os projetos que somam este valor"` : ''}><div class="lab">${lab}${det ? '<span class="ver">ver detalhes ›</span>' : ''}</div><div class="linha"><div><div class="val${neg ? ' neg' : ''}">${val}</div>${d}</div>${sp || ''}</div><div class="hint">${hint}</div></div>`
    const ant = (a) => m > 0 ? a[m - 1] : null
    const soma = (a, f = (x) => x.v) => a.reduce((s, x) => s + (f(x) || 0), 0)

    // pontos de atenção
    const ins = [], pe = kv('ponto_equilibrio')[m], ctAb = D.contas.filter(daVisao), recV = ctAb.filter((c) => c.tipo === 'receber' && c.st === 'Vencido').sort((a, b) => b.v - a.v), pagV = ctAb.filter((c) => c.tipo === 'pagar' && c.st === 'Vencido')
    if (ll[m] < 0) ins.push(['crit', `Prejuízo de ${brl0(-ll[m])} em ${MESL[m].toLowerCase()}`, andamento ? 'O mês ainda está em andamento: as receitas entram conforme os projetos são concluídos.' : `Margem líquida de ${pct(ml[m])}.`])
    else if (rb[m] > 0) ins.push(['good', `Lucro de ${brl0(ll[m])} em ${MESL[m].toLowerCase()}`, `Margem líquida de ${pct(ml[m])} sobre a receita líquida.`])
    if (pe && rb[m] < pe) ins.push(['warn', 'Receita abaixo do ponto de equilíbrio', `Receita bruta de ${brl0(rb[m])} contra ${brl0(pe)} necessários; faltam ${brl0(pe - rb[m])}.`])
    else if (pe) ins.push(['good', 'Receita acima do ponto de equilíbrio', `${brl0(rb[m])} contra ${brl0(pe)} necessários.`])
    if (recV.length) ins.push(['crit', `${brl0(soma(recV))} a receber vencidos`, `${recV.length} título(s) de clientes passaram do vencimento. Maior: ${esc(recV[0].cli || recV[0].d)}.`])
    if (pagV.length) ins.push(['warn', `${brl0(soma(pagV))} a pagar vencidos`, `${pagV.length} conta(s) a pagar sem baixa após o vencimento.`])
    const bancos = D.bancos.filter(daVisao), pend = soma(bancos, (b) => b.pend)
    if (pend) ins.push(['warn', `${pend} linha(s) de banco sem conciliar`, bancos.filter((b) => b.pend).map((b) => `${esc(b.nome)}: ${b.pend}`).join(' · ')])
    const projs = D.projetos.filter(daVisao), baixa = projs.filter((p) => p.st !== 'FINALIZADO' && p.margem != null && p.margem <= 0.20).sort((a, b) => a.margem - b.margem)
    if (baixa.length) ins.push(['warn', `${baixa.length} projeto(s) em aberto com margem até 20%`, baixa.slice(0, 3).map((p) => `${esc(p.id)} (${pct(p.margem)})`).join(' · ')])
    if (R.sem_nf_qtd) ins.push(['info', `${R.sem_nf_qtd} projeto(s) concluído(s) sem NF`, `Somam ${brl0(R.sem_nf_valor)} em vendas ainda sem nota emitida.`])
    const ms = v.fluxo.menor_saldo; if (ms) ins.push([ms.saldo < 0 ? 'crit' : 'info', `Menor saldo previsto: ${brl0(ms.saldo)}`, `Na semana de ${dBR(ms.inicio)} a ${dBR(ms.fim)}, nas próximas 13 semanas.`])
    const ICO = { crit: '!', warn: '!', good: '✓', info: 'i' }

    // cascata do resultado
    const R0 = rb[m] || null, casc = [
      { label: 'Receita|bruta', v: rb[m], total: true }, { label: 'Impostos e|deduções', v: -linha('Total de deduções')[m], rb: R0 }, { label: 'CMV|equipamentos', v: -linha('Total CMV')[m], rb: R0 },
      { label: 'Instalação|e serviços', v: -linha('Total custos de instalação')[m], rb: R0 }, { label: 'Lucro|bruto', v: lb[m], total: true },
      { label: 'Despesas|comerciais', v: -linha('Total despesas comerciais')[m], rb: R0 }, { label: 'Despesas|administrativas', v: -linha('Total despesas administrativas')[m], rb: R0 },
      { label: 'Outras|operacionais', v: linha('Total outras operacionais')[m], rb: R0 }, { label: 'Financeiro|e IR', v: linha('Resultado financeiro líquido')[m] - linha('Total IRPJ')[m], rb: R0 }, { label: 'Lucro|líquido', v: ll[m], total: true }]
    const desp = v.dre.filter((l) => l.t === 'conta' && l.c >= 7 && !COD_RECEITA.has(l.c) && !FORA_RESULTADO.has(l.c) && l.v[m] > 0).map((l) => ({ n: l.n, v: l.v[m], s: rb[m] ? pct(l.v[m] / rb[m]) + ' da receita' : '' })).sort((a, b) => b.v - a.v)
    const top = desp.slice(0, 9), resto = soma(desp.slice(9)); if (resto > 0) top.push({ n: `Outras ${desp.length - 9} contas`, v: resto, c: 'var(--axis)' })

    // caixa e contas
    const rec = ctAb.filter((c) => c.tipo === 'receber'), pag = ctAb.filter((c) => c.tipo === 'pagar')
    const porFaixa = (a) => { const o = FAIXAS.map((n) => ({ n, v: 0, q: 0 })); a.forEach((c) => { const f = faixa(c.data ? Math.round((new Date(c.data + 'T00:00:00') - hoje) / 864e5) : null); o[f].v += c.v; o[f].q++ }); return o.filter((x, i) => i < 5 || x.q).map((x, i) => ({ n: x.n, s: `${x.q} título(s)`, v: x.v, c: i === 0 ? 'var(--down)' : null })) }
    const maiores = rec.slice().sort((a, b) => b.v - a.v).slice(0, 8), caixa = soma(bancos, (b) => b.saldo)

    // projetos
    const ORD = ['A INICIAR', 'EM ANDAMENTO', 'ATRASADO', 'EXECUTADO', 'FINALIZADO'], funil = ORD.map((s) => { const a = projs.filter((p) => p.st === s); return { n: s.charAt(0) + s.slice(1).toLowerCase(), s: `${a.length} projeto(s)`, v: soma(a, (p) => p.venda), c: s === 'ATRASADO' ? 'var(--down)' : null } }).filter((x) => x.v > 0)
    const comM = projs.filter((p) => p.margem != null && p.st !== 'FINALIZADO').sort((a, b) => a.margem - b.margem), dist = { good: 0, warn: 0, crit: 0 }; comM.forEach((p) => dist[statusMargem(p.margem)[0]]++)
    const dso = kf('dso')

    $('#app').innerHTML = `
  <h2 class="sec">Resultado de ${rotMes} ${andamento ? '<span class="badge">mês em andamento</span>' : ''}</h2>
  <div class="grid g5">
    ${tile('Receita bruta', brl0(rb[m]), false, delta(rb[m], ant(rb)), `Acumulado no ano: ${cmp(ac(rb))}`, spark(rb.slice(0, ult + 1), m, 'var(--s1)'), 'rb')}
    ${tile('Lucro bruto', brl0(lb[m]), lb[m] < 0, delta(lb[m], ant(lb)), `Margem bruta ${pct(mb[m])}`, spark(lb.slice(0, ult + 1), m, 'var(--s1)'), 'lb')}
    ${tile('EBITDA', brl0(eb[m]), eb[m] < 0, delta(eb[m], ant(eb)), `Margem EBITDA ${pct(meb[m])}`, spark(eb.slice(0, ult + 1), m, 'var(--s1)'), 'ebitda')}
    ${tile('Lucro líquido', brl0(ll[m]), ll[m] < 0, delta(ll[m], ant(ll)), `Acumulado no ano: ${cmp(ac(ll))}`, spark(ll.slice(0, ult + 1), m, 'var(--s1)'), 'll')}
    ${tile('Margem líquida', pct(ml[m]), ml[m] < 0, delta(ml[m], ant(ml), 'pp'), `Custos fixos do mês: ${cmp(kv('custos_fixos')[m])}`, spark(ml.slice(0, ult + 1), m, 'var(--s1)'), 'ml')}
  </div>
  <div class="card" style="margin-top:14px"><h3>O que merece atenção</h3><div class="sub">Gerado automaticamente a partir dos números de ${rotMes} e da posição de hoje.</div>
    <div class="ins">${ins.map(([n, t, x]) => `<div class="in ${n}"><div class="ic">${ICO[n]}</div><div><b>${t}</b>${x}</div></div>`).join('')}</div></div>
  <div class="grid g21" style="margin-top:14px">
    <div class="card"><h3>Como a receita virou resultado em ${MESL[m].toLowerCase()}</h3><div class="sub">Da receita bruta ao lucro líquido: cada barra mostra quanto cada grupo consumiu.</div>
      ${legend([['var(--total)', 'Subtotal'], ['var(--down)', 'Reduz o resultado'], ['var(--up)', 'Aumenta o resultado']])}<div id="g-casc"></div></div>
    <div class="card"><h3>Maiores custos e despesas do mês</h3><div class="sub">Contas da DRE em ${MESL[m].toLowerCase()}, com o peso sobre a receita bruta.</div>${top.length ? hbars(top, cmp, 'var(--s1)') : '<p class="sub">Sem custos lançados no mês.</p>'}</div>
  </div>
  <div class="grid g2" style="margin-top:14px">
    <div class="card"><h3>Receita bruta por linha de negócio</h3><div class="sub">De onde vem a receita em cada mês de ${D.ano}.</div>
      ${legend([['var(--s1)', 'Instalação'], ['var(--s2)', 'Manutenção'], ['var(--s3)', 'Manutenção preventiva'], ['var(--s4)', 'Energia (GD)'], ['var(--s5)', 'Monitoramento e seguros']])}<div id="g-rec"></div></div>
    <div class="card"><h3>Receita bruta × ponto de equilíbrio</h3><div class="sub">O mês paga os custos fixos quando a barra passa da linha tracejada.</div>
      ${legend([['var(--s1)', 'Receita bruta'], ['var(--total)', 'Ponto de equilíbrio', 1]])}<div id="g-pe"></div></div>
  </div>
  <div class="grid g2" style="margin-top:14px">
    <div class="card"><h3>Margens</h3><div class="sub">Margem bruta, EBITDA e líquida sobre a receita líquida.</div>
      ${legend([['var(--s1)', 'Margem bruta', 1], ['var(--s2)', 'Margem EBITDA', 1], ['var(--s3)', 'Margem líquida', 1]])}<div id="g-mar"></div></div>
    <div class="card"><h3>Vendas contratadas × receita reconhecida</h3><div class="sub">O que foi vendido em cada mês e o que já virou receita (obra concluída).</div>
      ${legend([['var(--s1)', 'Vendas contratadas'], ['var(--s2)', 'Receita bruta']])}<div id="g-ven"></div></div>
  </div>

  <h2 class="sec">Caixa e contas · posição de hoje</h2>
  <div class="grid g4">
    ${tile('Saldo em contas', brl0(caixa), caixa < 0, '', `${bancos.filter((b) => b.saldo).length} conta(s) com saldo`)}
    ${tile('A receber em aberto', brl0(soma(rec)), false, '', `${rec.length} título(s) · vencido ${cmp(soma(recV))}`)}
    ${tile('A pagar em aberto', brl0(soma(pag)), false, '', `${pag.length} conta(s) · vencido ${cmp(soma(pagV))}`)}
    ${tile('Prazo médio de recebimento', dso == null ? '–' : nf(dso, 0) + ' dias', false, '', `Inadimplência: ${pct(kf('inadimplencia'))} do contas a receber`)}
  </div>
  <div class="grid g12" style="margin-top:14px">
    <div class="card"><h3>Saldo por conta</h3><div class="sub">Saldo de cada conta financeira e pendências de conciliação.</div>${hbars(bancos.filter((b) => b.saldo || b.pend).sort((a, b) => b.saldo - a.saldo).map((b) => ({ n: b.nome, s: b.pend ? `${b.pend} a conciliar` : '', v: Math.max(b.saldo, 0), x: cmp(b.saldo) })), cmp, 'var(--s1)')}</div>
    <div class="card"><h3>Fluxo de caixa previsto · próximas 13 semanas</h3><div class="sub">Entradas e saídas já programadas (contas a receber e a pagar) e o saldo resultante.</div>
      <div class="grid g2"><div>${legend([['var(--s1)', 'Entradas'], ['var(--s2)', 'Saídas']])}<div id="g-fx"></div></div><div>${legend([['var(--s3)', 'Saldo previsto', 1]])}<div id="g-sal"></div></div></div></div>
  </div>
  <div class="grid g3" style="margin-top:14px">
    <div class="card"><h3>A receber por vencimento</h3><div class="sub">Títulos de clientes em aberto.</div>${hbars(porFaixa(rec), cmp, 'var(--s1)')}</div>
    <div class="card"><h3>A pagar por vencimento</h3><div class="sub">Contas a pagar em aberto.</div>${hbars(porFaixa(pag), cmp, 'var(--s2)')}</div>
    <div class="card"><h3>Maiores valores a receber</h3><div class="sub">Os 8 maiores títulos em aberto.</div><div class="scroll"><table><tbody>${maiores.map((c) => `<tr><td>${esc(c.cli || c.d)}<br><span style="color:var(--muted)">${esc(c.d)}</span></td><td class="num">${brl0(c.v)}<br><span style="color:${c.st === 'Vencido' ? 'var(--crit-ink)' : 'var(--muted)'}">${c.st === 'Vencido' ? 'vencido ' : ''}${dBR(c.data)}</span></td></tr>`).join('')}</tbody></table></div></div>
  </div>

  <h2 class="sec">Projetos</h2>
  <div class="grid g4">
    ${tile('Carteira a instalar', brl0(kf('backlog')), false, '', `${R.a_faturar_qtd} projeto(s) ainda não entregues`)}
    ${tile('Vendas contratadas no ano', brl0(kf('bookings', 'acum')), false, '', `Ticket médio de venda: ${cmp(kf('ticket_venda', 'acum'))}`)}
    ${tile('Obras concluídas no mês', String(R.mensal[m].obras_concluidas), false, '', `No ano: ${R.mensal.reduce((s, x) => s + x.obras_concluidas, 0)} obras`)}
    <div class="card tile"><div class="lab">Margem dos projetos em aberto</div><div class="dist">${['good', 'warn', 'crit'].map((k) => dist[k] ? `<span style="flex:${dist[k]};background:var(--${k})"></span>` : '').join('')}</div>
      <div style="display:flex;gap:6px;flex-wrap:wrap"><span class="chip good"><i></i>${dist.good} acima de 30%</span><span class="chip warn"><i></i>${dist.warn} entre 20 e 30%</span><span class="chip crit"><i></i>${dist.crit} até 20%</span></div></div>
  </div>
  <div class="grid g12" style="margin-top:14px">
    <div class="card"><h3>Projetos por situação</h3><div class="sub">Valor de venda em cada etapa.</div>${hbars(funil, cmp, 'var(--s1)')}</div>
    <div class="card"><h3>Margem por projeto em aberto</h3><div class="sub">Do menor para o maior. Mesma regra do Kanban: acima de 30% boa, 20 a 30% atenção, até 20% baixa.</div>
      <div class="scroll"><table><thead><tr><th>Projeto</th><th>Cliente</th><th>Situação</th><th class="num">Venda</th><th class="num">Margem</th><th></th></tr></thead><tbody>
      ${comM.map((p) => { const [k, t] = statusMargem(p.margem); return `<tr><td>${esc(p.id)}</td><td>${esc((p.cli || '').slice(0, 38))}</td><td>${esc(p.st.charAt(0) + p.st.slice(1).toLowerCase())}</td><td class="num">${brl0(p.venda)}</td><td class="num">${pct(p.margem)}</td><td><span class="chip ${k}"><i></i>${t}</span></td></tr>` }).join('') || '<tr><td colspan="6">Nenhum projeto em aberto com margem calculada.</td></tr>'}
      </tbody></table></div></div>
  </div>

  <div class="card" style="margin-top:18px"><details><summary>Ver os números mensais em tabela</summary><div style="overflow:auto;margin-top:10px"><table>
    <thead><tr><th>Mês</th><th class="num">Receita bruta</th><th class="num">Receita líquida</th><th class="num">Lucro bruto</th><th class="num">EBITDA</th><th class="num">Lucro líquido</th><th class="num">Margem bruta</th><th class="num">Ponto de equilíbrio</th><th class="num">Vendas contratadas</th><th class="num">Obras</th></tr></thead>
    <tbody>${MES.slice(0, ult + 1).map((n, i) => `<tr class="${i === m ? 'sel' : ''}"><td>${n}</td><td class="num">${brl(rb[i])}</td><td class="num">${brl(rl[i])}</td><td class="num">${brl(lb[i])}</td><td class="num">${brl(eb[i])}</td><td class="num">${brl(ll[i])}</td><td class="num">${pct(mb[i])}</td><td class="num">${kv('ponto_equilibrio')[i] ? brl(kv('ponto_equilibrio')[i]) : '–'}</td><td class="num">${brl(R.mensal[i].vendas_contratadas)}</td><td class="num">${R.mensal[i].obras_concluidas}</td></tr>`).join('')}</tbody></table></div></details></div>`

    const lab = MES.slice(0, ult + 1), cut = (a) => a.slice(0, ult + 1), tips = lab.map((_, i) => `${MESL[i]}/${D.ano}`), onSel = onMes
    gCascata($('#g-casc'), casc)
    gBarras($('#g-rec'), { labels: lab, tips, sel: m, onSel, stacked: true, series: [['Instalação', 1, 's1'], ['Manutenção', 2, 's2'], ['Manutenção preventiva', 3, 's3'], ['Energia (GD)', 4, 's4']].map(([n, c, k]) => ({ name: n, color: `var(--${k})`, values: cut(conta(c)) })).concat([{ name: 'Monitoramento e seguros', color: 'var(--s5)', values: cut(conta(5)).map((x, i) => x + conta(6)[i]) }, { name: 'Venda de mercadorias', color: 'var(--s6, #8a6d3b)', values: cut(conta(64)) }].filter((x, i) => i < 5 || x.values.some((v) => v))) })
    gBarras($('#g-pe'), { labels: lab, tips, sel: m, onSel, series: [{ name: 'Receita bruta', color: 'var(--s1)', values: cut(rb) }], line: { name: 'Ponto de equilíbrio', color: 'var(--total)', values: cut(kv('ponto_equilibrio')).map((x) => x || null) } })
    gLinhas($('#g-mar'), { labels: lab, tips, sel: m, onSel, pct: true, series: [{ name: 'Margem bruta', color: 'var(--s1)', values: cut(mb).map((x, i) => rl[i] ? x : null) }, { name: 'Margem EBITDA', color: 'var(--s2)', values: cut(meb).map((x, i) => rl[i] ? x : null) }, { name: 'Margem líquida', color: 'var(--s3)', values: cut(ml).map((x, i) => rl[i] ? x : null) }] })
    gBarras($('#g-ven'), { labels: lab, tips, sel: m, onSel, series: [{ name: 'Vendas contratadas', color: 'var(--s1)', values: R.mensal.slice(0, ult + 1).map((x) => x.vendas_contratadas) }, { name: 'Receita bruta', color: 'var(--s2)', values: cut(rb) }] })
    const sem = v.fluxo.semanas || [], sl = sem.map((s) => dBR(s.inicio)), st = sem.map((s) => `Semana de ${dBR(s.inicio)} a ${dBR(s.fim)}`)
    if (sem.length) {
      gBarras($('#g-fx'), { h: 210, labels: sl.map((x, i) => i % 2 ? '' : x), tips: st, series: [{ name: 'Entradas', color: 'var(--s1)', values: sem.map((s) => s.entradas) }, { name: 'Saídas', color: 'var(--s2)', values: sem.map((s) => s.saidas) }] })
      gLinhas($('#g-sal'), { h: 210, labels: sl, tips: st, series: [{ name: 'Saldo previsto', color: 'var(--s3)', values: sem.map((s) => s.saldo) }] })
    }
  }
  return { render }
}
