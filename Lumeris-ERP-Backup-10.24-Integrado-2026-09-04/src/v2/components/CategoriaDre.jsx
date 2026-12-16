// Categoria de contas a pagar/receber = linha da DRE (substitui as categorias do Conta Azul).
// O valor escolhido grava o código da DRE, o nome da linha como categoria e, em "Fora da DRE", marca "só pagamento".
// 2/12/2026: subcategorias (Banco › Configurações) aparecem logo abaixo da linha, só nas despesas. O valor do <select>
// fica "codigo|subcategoria"; grava codigo = linha (a DRE soma por ele) e categoria = nome da subcategoria.
import { useApp } from '../lib'

export const FORA_DRE = 'Fora da DRE (só pagamento)'
const RECEITA = new Set([1, 2, 3, 4, 5, 6, 64, 49, 52, 53, 54, 55, 68])

// campos a gravar a partir do valor do <select>
export function camposCategoria(valor, plano) {
  if (valor === 'fora') return { codigo: null, categoria: FORA_DRE, so_pagamento: 1 }
  if (valor === '') return { codigo: null, categoria: null, so_pagamento: null }
  const [cod, sub] = String(valor).split('|')
  const c = plano.find((p) => p.codigo === Number(cod))
  return { codigo: Number(cod), categoria: sub || (c ? c.nome : null), so_pagamento: null }
}

// valor do <select> a partir de um registro (codigo / so_pagamento / categoria)
export function valorCategoria(r, plano = [], subs = []) {
  if (r.codigo !== null && r.codigo !== undefined && r.codigo !== '') {
    const s = subs.find((x) => x.nome === r.categoria && x.codigo === Number(r.codigo))
    return s ? `${s.codigo}|${s.nome}` : String(r.codigo)
  }
  if (Number(r.so_pagamento) === 1 || r.categoria === FORA_DRE) return 'fora'
  const c = plano.find((p) => p.nome === r.categoria)        // receitas avulsas guardam só o nome da linha
  return c ? String(c.codigo) : ''
}

export default function CategoriaDre({ value, onChange, receita = false, autoFocus }) {
  const { meta } = useApp()
  const plano = (meta?.plano || []).filter((p) => (receita ? RECEITA.has(p.codigo) : !RECEITA.has(p.codigo)))
  const subs = receita ? [] : (meta?.subcategorias || [])
  const grupos = []
  for (const p of plano) {
    let g = grupos.find((x) => x.nome === p.grupo)
    if (!g) grupos.push((g = { nome: p.grupo, itens: [] }))
    g.itens.push(p)
  }
  return (
    <select value={value} autoFocus={autoFocus} onChange={(e) => onChange(camposCategoria(e.target.value, meta?.plano || []), e.target.value)}>
      <option value="">Escolha a linha da DRE…</option>
      {grupos.map((g) => (
        <optgroup key={g.nome} label={g.nome}>
          {g.itens.flatMap((p) => [
            <option key={p.codigo} value={p.codigo}>{p.codigo} · {p.nome}</option>,
            ...subs.filter((s) => s.codigo === p.codigo).map((s) => <option key={p.codigo + '|' + s.nome} value={`${p.codigo}|${s.nome}`}>{'    '}↳ {s.nome}</option>)])}
        </optgroup>))}
      <optgroup label="Sem DRE"><option value="fora">{FORA_DRE}</option></optgroup>
    </select>
  )
}
