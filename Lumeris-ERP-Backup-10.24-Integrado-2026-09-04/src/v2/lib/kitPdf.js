// Leitura de kit a partir do texto de um PDF de fornecedor (28/12/2026, pedido do Rayan):
// arrastar o PDF na tela Cadastro Kits Proposta preenche o modelo do kit para conferência.
// Parser tolerante a layouts diferentes: procura rótulos comuns em pt-BR, valores em R$,
// potência em Wp/kWp e quantidades. Nada é gravado aqui: devolve os campos achados e a
// lista do que faltou, para a pessoa completar na prévia editável antes de salvar.

const semAcento = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const limpo = (t) => String(t || '').replace(/\s+/g, ' ').trim()

// "12.345,67" / "12345.67" / "1.234" -> número
export function numeroBR(v) {
  if (v === null || v === undefined) return null
  let t = String(v).replace(/[R$\s]/g, '').replace(';', ',')   // OCR às vezes lê a vírgula decimal como ;
  if (!t) return null
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '')
  const n = Number(t)
  return Number.isFinite(n) ? n : null
}

const MARCAS_MODULO = ['DAH', 'JA Solar', 'Jinko', 'Trina', 'Canadian', 'Longi', 'Risen', 'Hanwha', 'Qcells', 'OSDA', 'ZNSHINE', 'Honor', 'Sirius', 'Belenergy', 'Intelbras', 'WEG', 'Era Solar', 'Sunova', 'TCL', 'Astronergy', 'Seraphim', 'Leapton', 'TSUN', 'Ronma Solar', 'Ronma']
const MARCAS_INVERSOR = ['Auxsol', 'Growatt', 'Deye', 'Solis', 'Huawei', 'Fronius', 'SMA', 'GoodWe', 'Hoymiles', 'APsystems', 'Enphase', 'Intelbras', 'WEG', 'Chint', 'Sungrow', 'FoxESS', 'Kehua', 'Saj', 'Livoltek', 'Epever', 'Must', 'Renac', 'TSUN', 'AresWatt']

function marcaEm(linha, marcas) {
  // vale a marca que aparece primeiro no trecho: na cotação BelEnergy o módulo é
  // "RONMA SOLAR" na linha do produto, e "BELENERGY" (distribuidora) aparece depois
  // nas ferragens — pela ordem da lista, a distribuidora roubava a marca do módulo.
  const l = semAcento(linha)
  let melhor = null
  for (const m of marcas) {
    const i = l.indexOf(semAcento(m))
    if (i >= 0 && (!melhor || i < melhor.i || (i === melhor.i && m.length > melhor.m.length))) melhor = { m, i }
  }
  return melhor ? (melhor.m === 'DAH' ? 'DAH Solar' : melhor.m) : ''
}

// quantidade na linha seguinte à do produto, formato BelEnergy: "4 PC", "1PC", "3JG", "8M"
function qtdLinhaSeguinte(linhas, idx) {
  for (let j = idx + 1; j <= Math.min(idx + 3, linhas.length - 1); j++) {
    const m = linhas[j].match(/^(\d{1,4})\s*(?:pc|jg|pt|un|unidades?)\b/i)
    if (m) return Number(m[1])
    if (!/^c[óo]d/i.test(linhas[j])) break
  }
  return null
}

// quantidade no começo da linha: "12x", "12 un", "12 unidades", "Qtd: 12"
function qtdEm(linha) {
  const m = limpo(linha).match(/^(?:qtd\.?|quantidade)?\s*:?\s*(\d{1,4})\s*(?:x|un\.?|unidades?|p[çc]s?|pe[çc]as?)?\b/i)
  return m ? Number(m[1]) : null
}

function valorRS(linha) {
  const m = String(linha).match(/R\$\s*([\d.]+(?:[,;]\d{1,2})?)/i)
  return m ? numeroBR(m[1]) : null
}

const ESTRUTURAS = [
  [/colonial|cer[âa]mica|telha/i, 'Colonial'],
  [/fibrocimento/i, 'Fibrocimento'],
  [/met[áa]lic/i, 'Metálico'],
  [/laje/i, 'Laje'],
  [/carport|garagem/i, 'Carport'],
  [/\bsolo\b/i, 'Solo'],
]

/**
 * linhas: array de strings (texto do PDF, uma linha por item).
 * Devolve { kit, faltando, achou } — kit nos mesmos campos da tela, faltando com os
 * rótulos do que não foi encontrado (para completar na mão), achou = quantos campos vieram.
 */
export function kitDoTexto(linhasBrutas) {
  const linhas = (linhasBrutas || []).map(limpo).filter(Boolean)
  const texto = linhas.join('\n')
  const kit = { nome: '', modulo_marca: '', modulo_wp: '', modulo_qtd: '', inversores: [],
    estrutura: '', cabos: '', inclusos: '', custo: '', frete: '', seguro: '', custo_final: '', preco_promocional: '',
    garantia_modulo: '', garantia_inversor: '', garantia_servico: '', ativo: true }

  // ---- módulo: linha com "módulo/painel/placa" + Wp, ou Wp solto com quantidade
  for (let idx = 0; idx < linhas.length; idx++) {
    const linha = linhas[idx]
    const l = semAcento(linha)
    const wp = linha.match(/(\d{3,4})\s*(?:wp|w)\b/i)
    if (!wp) continue
    const ehModulo = /modulo|painel|placa|fotovolta/.test(l)
    const wpNum = Number(wp[1])
    if (wpNum < 100 || wpNum > 1000) continue
    if (!ehModulo && kit.modulo_wp) continue
    if (ehModulo || !kit.modulo_wp) {
      kit.modulo_wp = wpNum
      const q = qtdEm(linha) || (linha.match(/(\d{1,4})\s*(?:modulos?|paineis|placas)/i) || [])[1] ||
        (linha.match(/(\d{1,4})\s*(?:unidades?|un\.?|p[çc]s?)\b/i) || [])[1] || qtdLinhaSeguinte(linhas, idx)
      if (q) kit.modulo_qtd = Number(q)
      const marca = marcaEm(linha, MARCAS_MODULO)
      if (marca) kit.modulo_marca = marca
      if (ehModulo && kit.modulo_qtd) break
    }
  }
  if (!kit.modulo_qtd) {
    const m = texto.match(/(\d{1,4})\s*(?:m[óo]dulos?|pain[ée]is|placas)/i)
    if (m) kit.modulo_qtd = Number(m[1])
  }
  if (!kit.modulo_marca) kit.modulo_marca = marcaEm(texto, MARCAS_MODULO)

  // ---- inversores / microinversores: linha com a palavra + kW
  for (let idx = 0; idx < linhas.length; idx++) {
    const linha = linhas[idx]
    const l = semAcento(linha)
    if (!/inversor/.test(l)) continue
    const kw = linha.match(/(\d+(?:[.,]\d+)?)\s*kw\b/i)
    if (!kw) continue
    const tipo = /micro/.test(l) ? 'micro' : 'string'
    const q = Number((linha.match(/(?:qtd\.?|quantidade)\s*:?\s*(\d{1,4})/i) || [])[1] || qtdEm(linha) || qtdLinhaSeguinte(linhas, idx) || 1)
    const marca = marcaEm(linha, MARCAS_INVERSOR)
    const modeloM = linha.match(new RegExp((marca ? marca.split(' ')[0] : 'inversor') + '\\s+([A-Z0-9][A-Z0-9\\-./]{2,20})', 'i'))
    const inv = { marca, modelo: modeloM && !/^\d+(?:[.,]\d+)?kw$/i.test(modeloM[1]) ? modeloM[1] : '', tipo, kw: numeroBR(kw[1]), qtd: q }
    if (!kit.inversores.some((i) => i.kw === inv.kw && i.tipo === inv.tipo && i.marca === inv.marca)) kit.inversores.push(inv)
  }

  // ---- estrutura, cabos, inclusos
  for (const [re, nome] of ESTRUTURAS) if (re.test(texto)) { kit.estrutura = nome; break }
  const cabo = texto.match(/cabos?\s*(?:solar\s*)?(?:de\s*)?(\d+(?:[.,]\d+)?)\s*mm[²2]?/i)
  if (cabo) kit.cabos = `${cabo[1]}mm² - kit`
  const inclusos = []
  if (/monitoramento/i.test(texto)) inclusos.push('Monitoramento')
  if (/aterramento/i.test(texto)) inclusos.push('aterramento')
  if (/string ?box|prote[çc][ãa]o/i.test(texto)) inclusos.push('string box ou proteção')
  if (/homologa[çc][ãa]o/i.test(texto)) inclusos.push('homologação')
  if (inclusos.length) kit.inclusos = inclusos.join(' / ')

  // ---- valores: produtos, frete e seguro separados; valor final = soma dos três
  // (28/12/2026, pedido do Rayan: frete e seguro constam no valor final do kit).
  // Rótulo pode vir com o valor na mesma linha ou na seguinte (OCR quebra a linha).
  const valorRotulado = (re) => {
    for (let i = 0; i < linhas.length; i++) {
      if (!re.test(semAcento(linhas[i]))) continue
      const v = valorRS(linhas[i])
      if (v !== null) return v
      const m = linhas[i].match(/[:=]\s*([\d.]+(?:[,;]\d{1,2})?)\s*$/)
      if (m) return numeroBR(m[1])
      if (i + 1 < linhas.length) { const vn = valorRS(linhas[i + 1]); if (vn !== null) return vn }
    }
    return null
  }
  const frete = valorRotulado(/\bfrete\b|valor da entrega|custo de entrega/)
  if (frete !== null) kit.frete = frete
  const seguro = valorRotulado(/\bseguro\b/)
  if (seguro !== null) kit.seguro = seguro
  // custo (produtos) = "Total de Produtos" quando existe, senão maior R$ rotulado
  const totalProdutos = valorRotulado(/total de produtos/)
  let melhor = totalProdutos ? { v: totalProdutos, peso: Infinity } : null
  for (const linha of linhas) {
    const v = valorRS(linha)
    if (!v || v < 100) continue
    const l = semAcento(linha)
    if (/promocional|promo[çc][ãa]o|por apenas|pre[çc]o especial/.test(l)) { kit.preco_promocional = v; continue }
    if (/parcela|entrada|mensal|financiamento|frete|seguro/.test(l)) continue
    const rotulado = /total|valor|custo|pre[çc]o|investimento|kit/.test(l)
    const peso = (rotulado ? 1e12 : 0) + v
    if (!melhor || peso > melhor.peso) melhor = { v, peso }
  }
  if (melhor) kit.custo = melhor.v
  if (kit.custo) kit.custo_final = Math.round((kit.custo + (kit.frete || 0) + (kit.seguro || 0)) * 100) / 100
  if (kit.preco_promocional && kit.custo_final && kit.preco_promocional >= kit.custo_final) kit.preco_promocional = ''

  // ---- garantias
  const gar = (re) => { const m = texto.match(re); return m ? limpo(m[1]) : '' }
  kit.garantia_modulo = gar(/garantia[^.\n]{0,30}m[óo]dulo[^0-9]{0,20}(\d+\s*anos?(?:\s*\/\s*\d+\s*anos?)?)/i)
  kit.garantia_inversor = gar(/garantia[^.\n]{0,30}inversor[^0-9]{0,20}(\d+\s*anos?)/i)
  kit.garantia_servico = gar(/garantia[^.\n]{0,30}(?:servi[çc]o|instala[çc][ãa]o)[^0-9]{0,20}(\d+\s*(?:meses|anos?))/i)

  // ---- nome: linha de título do kit/orçamento, senão monta da composição
  const titulo = linhas.find((l) => /kit|or[çc]amento|proposta/i.test(l) && l.length >= 8 && l.length <= 90 && !/R\$/.test(l) &&
    l.split(' ').length <= 9 && !/observa|responsab|mercadoria|prazo|garantir|necessidade|presentes nesse/i.test(semAcento(l)))
  const kwp = kit.modulo_wp && kit.modulo_qtd ? (kit.modulo_wp * kit.modulo_qtd) / 1000 : null
  kit.nome = titulo ? titulo.replace(/\s*[-–—]\s*$/, '') :
    kwp ? `Kit ${kwp.toLocaleString('pt-BR', { maximumFractionDigits: 2 })} kWp${kit.modulo_qtd ? ` · ${kit.modulo_qtd} módulos` : ''}${kit.estrutura ? ' ' + kit.estrutura.toLowerCase() : ''}` : ''

  const faltando = []
  if (!kit.nome) faltando.push('nome do kit')
  if (!kit.modulo_wp) faltando.push('potência do módulo (Wp)')
  if (!kit.modulo_qtd) faltando.push('quantidade de módulos')
  if (!kit.inversores.length) faltando.push('inversor')
  if (!kit.custo) faltando.push('custo do kit')
  const achou = [kit.nome, kit.modulo_marca, kit.modulo_wp, kit.modulo_qtd, kit.inversores.length,
    kit.estrutura, kit.custo].filter(Boolean).length
  return { kit, faltando, achou }
}

/** Converte o retorno de extrairTextoPdf (paginas de itens [x, texto, largura, y]) em linhas de texto. */
export function linhasDoPdf(paginas) {
  const out = []
  for (const pagina of paginas || []) {
    for (const linha of pagina || []) {
      const t = (linha || []).map((item) => (Array.isArray(item) ? item[1] : item)).join(' ')
      if (limpo(t)) out.push(limpo(t))
    }
  }
  return out
}
