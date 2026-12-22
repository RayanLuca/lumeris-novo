// Linhas da planilha de controle de estoque (aba Base_Estoque) para a
// importação com prévia da tela de Estoque. Só mapeia colunas: quem valida
// número, duplicidade e casamento com o cadastro é o servidor, para a
// prévia mostrar linha ignorada/divergência em vez de travar no navegador.
export function normalizeStockHeader(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
}

function columnIndexes(headerRow) {
  const headers = (headerRow || []).map(normalizeStockHeader)
  const find = (...names) => {
    const targets = new Set(names.map(normalizeStockHeader))
    return headers.findIndex((header) => targets.has(header))
  }
  return {
    codigo: find('CÓDIGO', 'CODIGO', 'CÓDIGO ITEM', 'CODIGO ITEM', 'COD ITEM', 'SKU', 'REFERÊNCIA', 'REFERENCIA'),
    nome: find('ITEM', 'DESCRIÇÃO', 'DESCRICAO', 'PRODUTO', 'NOME DO ITEM', 'NOME'),
    categoria: find('CATEGORIA', 'CATEGORIA DO ITEM', 'GRUPO'),
    minimo: find('MÍN', 'MIN', 'MÍNIMO', 'MINIMO', 'ESTOQUE MINIMO', 'QUANTIDADE MINIMA'),
    maximo: find('MÁX', 'MAX', 'MÁXIMO', 'MAXIMO', 'ESTOQUE MAXIMO', 'QUANTIDADE MAXIMA'),
    saldo: find('SALDO ATUAL', 'SALDO', 'QUANTIDADE', 'ESTOQUE ATUAL', 'QTD ATUAL', 'QUANTIDADE ATUAL'),
    custo: find('CUSTO MÉDIO (R$)', 'CUSTO MEDIO (R$)', 'CUSTO MÉDIO', 'CUSTO MEDIO', 'CUSTO UNITARIO', 'VALOR UNITARIO', 'PREÇO UNITÁRIO', 'PRECO UNITÁRIO'),
    unidade: find('UNIDADE', 'UN', 'UNID'),
  }
}

export function parseStockSpreadsheetRows(rows, fileName = '') {
  if (!Array.isArray(rows) || !rows.length) {
    throw new Error('A planilha não contém linhas. Confira se o arquivo .xlsx tem a aba Base_Estoque.')
  }
  let headerIndex = -1
  let columns = null
  for (let i = 0; i < Math.min(rows.length, 20); i += 1) {
    const candidate = columnIndexes(rows[i])
    if (candidate.nome >= 0 && candidate.saldo >= 0) {
      headerIndex = i
      columns = candidate
      break
    }
  }
  if (headerIndex < 0 || !columns) {
    throw new Error('Formato não reconhecido: a aba Base_Estoque precisa ter as colunas ITEM e SALDO ATUAL (e, no formato atual, CÓDIGO, CATEGORIA, MÍN, MÁX e CUSTO MÉDIO).')
  }
  const cell = (row, index) => (index >= 0 ? row[index] ?? null : null)
  const linhas = []
  rows.slice(headerIndex + 1).forEach((row, offset) => {
    if (!Array.isArray(row) || !row.some((value) => String(value ?? '').trim() !== '')) return
    const nome = String(cell(row, columns.nome) ?? '').trim()
    const unidadePlanilha = String(cell(row, columns.unidade) ?? '').trim()
    linhas.push({
      linha: headerIndex + offset + 2,
      codigo: String(cell(row, columns.codigo) ?? '').trim() || null,
      nome,
      categoria: String(cell(row, columns.categoria) ?? '').trim() || null,
      minimo: cell(row, columns.minimo),
      maximo: cell(row, columns.maximo),
      saldo: cell(row, columns.saldo),
      custo: cell(row, columns.custo),
      unidade: unidadePlanilha || (/\bMETROS?\b/i.test(nome) ? 'METRO' : 'UNIDADE'),
    })
  })
  if (!linhas.length) throw new Error('Nenhum item foi encontrado abaixo do cabeçalho da aba Base_Estoque.')
  return { arquivo: fileName || 'planilha de estoque', linhas }
}
