// Componentes do kit na NF-e: a nota guarda um texto ("1 INVERSOR 7,5KW;" por linha), a tela mostra uma linha por item.
export const linhasDoTexto = (texto) => String(texto || '').split(/\r?\n/).filter((l) => l.trim()).map((l) => {
  const t = l.trim().replace(/;+$/, '').trim(), m = t.match(/^(\d+(?:[.,]\d+)?)\s+(.+)$/)
  return m ? { qtd: m[1], descricao: m[2] } : { qtd: '', descricao: t }
})
export const textoDasLinhas = (linhas) => linhas.map((l) => ({ q: String(l.qtd || '').trim(), d: String(l.descricao || '').trim().replace(/;+$/, '').trim() }))
  .filter((l) => l.d).map((l) => `${l.q ? l.q + ' ' : ''}${l.d};`).join('\n')
