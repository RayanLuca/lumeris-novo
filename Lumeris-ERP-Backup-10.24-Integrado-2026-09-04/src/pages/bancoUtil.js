// Funções de apoio das telas do bloco Banco (datas, períodos, CSV).
import { MESES_LONGOS } from '../lib'

export const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
export const hojeISO = () => iso(new Date())
export const add = (s, n) => { const [y, m, d] = s.split('-').map(Number); return iso(new Date(y, m - 1, d + n)) }
export const primeiroDia = (y, m) => iso(new Date(y, m - 1, 1))
export const ultimoDia = (y, m) => iso(new Date(y, m, 0))
export const rotuloMes = (y, m) => `${MESES_LONGOS[m - 1]} ${y}`

export function intervalo(modo, ref, de, ate) {
  const [y, m, d] = ref.split('-').map(Number)
  if (modo === 'dia') return [ref, ref]
  if (modo === 'semana') { const seg = add(ref, -((new Date(y, m - 1, d).getDay() + 6) % 7)); return [seg, add(seg, 6)] }
  if (modo === 'mes') return [primeiroDia(y, m), ultimoDia(y, m)]
  if (modo === 'ano') return [`${y}-01-01`, `${y}-12-31`]
  if (modo === 'intervalo') return [de || null, ate || null]
  return [null, null]
}
export function deslocar(modo, ref, n) {
  const [y, m] = ref.split('-').map(Number)
  if (modo === 'dia') return add(ref, n)
  if (modo === 'semana') return add(ref, 7 * n)
  if (modo === 'mes') return primeiroDia(y, m + n)
  return primeiroDia(y + n, 1)
}
export function rotuloPeriodo(modo, ref, ini, fim) {
  const [y, m] = ref.split('-').map(Number)
  if (modo === 'mes') return rotuloMes(y, m)
  if (modo === 'ano') return String(y)
  return ''
}

export function baixarCSV(nome, cabecalho, linhas) {
  const esc = (v) => { const s = v === null || v === undefined ? '' : String(v); return /[";\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s }
  const txt = '﻿' + [cabecalho, ...linhas].map((l) => l.map(esc).join(';')).join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' }))
  a.download = nome
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 2000)
}
export const num2 = (v) => (typeof v === 'number' ? v.toFixed(2).replace('.', ',') : '')

export const TOM_SIT = { Pago: 'ok', Recebido: 'ok', Transferido: 'info', Aplicação: 'info', Resgate: 'info', Depósito: 'info', Retirada: 'info', Vencido: 'bad', 'Em aberto': 'warn', 'Não conciliado': 'warn', 'A preencher': 'warn' }
