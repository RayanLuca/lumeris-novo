// Leitura de nota fiscal no navegador: tira o texto do PDF (direto, ou por OCR quando o PDF é imagem) e entrega em linhas
// para o servidor interpretar (backend/lumeris/nfe.py). XML vai como texto. Tudo roda neste computador, sem internet:
// o pdf.js e o OCR (tesseract.js, com o idioma português) vão empacotados no próprio
// build (assets gerados pelo Vite) e só são baixados quando o OCR é usado — 28/12/2026:
// antes apontava para web/ocr/, pasta que não existia, e o OCR nunca funcionou.
// Formato: paginas = [ [ [[x, texto, largura, y], ...], ...linhas ], ...páginas ]

const MAX_PAGINAS = 6
const ESCALA = 3                                   // ~216 dpi: suficiente para o OCR ler os números do DANFE
const CHAVES = /DANFE|FISCAL|VALOR|CNPJ|EMISS|DESTINAT|PRODUTO|ICMS|TOTAL|NATUREZA/gi
const r1 = (v) => Math.round(v * 10) / 10

function emLinhas(palavras, tol, desc) {
  palavras.sort((a, b) => (desc ? b.y - a.y : a.y - b.y) || a.x - b.x)
  const linhas = []
  for (const w of palavras) {
    const l = linhas[linhas.length - 1]
    if (l && Math.abs(l.y - w.y) <= tol) l.itens.push(w)
    else linhas.push({ y: w.y, itens: [w] })
  }
  return linhas.map((l) => l.itens.sort((a, b) => a.x - b.x).map((i) => [r1(i.x), i.s, r1(i.w), r1(l.y)]))
}

function girar(cv, graus) {
  if (!graus) return cv
  const lado = graus % 180 !== 0
  const n = document.createElement('canvas')
  n.width = lado ? cv.height : cv.width
  n.height = lado ? cv.width : cv.height
  const c = n.getContext('2d')
  c.translate(n.width / 2, n.height / 2)
  c.rotate((graus * Math.PI) / 180)
  c.drawImage(cv, -cv.width / 2, -cv.height / 2)
  return n
}

let ocrWorker = null
async function ocr() {
  if (ocrWorker) return ocrWorker
  const [{ createWorker }, workerUrl, coreUrl] = await Promise.all([
    import('tesseract.js'),
    import('tesseract.js/dist/worker.min.js?url').then((m) => m.default),
    import('tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url').then((m) => m.default),
  ])
  // idioma com nome fixo no build (plugin no vite.config.js): o tesseract busca
  // "<langPath>/por.traineddata.gz"; worker e core vão com nome do Vite (?url)
  const langPath = `${import.meta.env.BASE_URL}assets/ocr`
  const w = await createWorker('por', 1, { workerPath: workerUrl, corePath: coreUrl, langPath, gzip: true, workerBlobURL: false })
  await w.setParameters({ tessedit_pageseg_mode: '11', preserve_interword_spaces: '1' })   // texto esparso: pega cada campo do formulário
  ocrWorker = w
  return w
}

async function lerImagem(cv, escala = ESCALA) {
  const w = await ocr()
  const { data } = await w.recognize(cv, {}, { blocks: true })
  const palavras = []
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) for (const x of l.words || []) {
    if (x.text && x.text.trim()) palavras.push({ s: x.text, x: x.bbox.x0 / escala, y: (x.bbox.y0 + x.bbox.y1) / 2 / escala, w: (x.bbox.x1 - x.bbox.x0) / escala })
  }
  return { palavras, nota: ((data.text || '').match(CHAVES) || []).length }
}

async function lerPdf(file, aviso, rotulo = 'A nota é uma imagem', tentarGiro = true) {
  const pdfjs = await import('pdfjs-dist')
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise
  const paginas = []
  let usouOcr = false, giro = 0
  const total = Math.min(pdf.numPages, MAX_PAGINAS)
  for (let p = 1; p <= total; p++) {
    const pg = await pdf.getPage(p)
    const tc = await pg.getTextContent()
    const itens = tc.items.filter((i) => i.str && i.str.trim())
    if (itens.length >= 20) {                       // PDF com texto: leitura exata
      paginas.push(emLinhas(itens.map((i) => ({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width })), 2.5, true))
      continue
    }
    usouOcr = true
    aviso(`${rotulo}: reconhecendo o texto da página ${p} de ${total} por OCR (leva alguns segundos)…`)
    // cotação em A3 em escala 3 viraria canvas de 3573px: limita a largura a ~2000px
    const escala = Math.min(ESCALA, 2000 / pg.getViewport({ scale: 1 }).width)
    const vp = pg.getViewport({ scale: escala })
    const cv = document.createElement('canvas')
    cv.width = Math.ceil(vp.width); cv.height = Math.ceil(vp.height)
    // intent 'print': desenha sem depender da tela (continua mesmo se a pessoa trocar de aba durante a leitura)
    await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp, canvas: cv, intent: 'print' }).promise
    let r = await lerImagem(girar(cv, giro), escala)
    if (tentarGiro && r.nota < 6) {                               // página deitada ou de cabeça para baixo: tenta as outras posições
      for (const g of [90, 270, 180]) {
        aviso('A página parece estar girada: tentando outra posição…')
        const t = await lerImagem(girar(cv, g), escala)
        if (t.nota > r.nota) { r = t; giro = g }
        if (r.nota >= 6) break
      }
    }
    paginas.push(emLinhas(r.palavras, 3, false))
  }
  return { paginas, ocr: usouOcr, cortado: pdf.numPages > MAX_PAGINAS }
}

/**
 * Texto de um PDF, no mesmo formato de linhas. PDF com texto: leitura exata.
 * PDF só-imagem (ex.: cotação de fornecedor gerada como imagem): com
 * { comOcr: true } cai para OCR e devolve ocr: true; sem, erro claro.
 */
export async function extrairTextoPdf(file, aviso = () => {}, { comOcr = false } = {}) {
  if (!/\.pdf$/i.test(file.name || '') && file.type !== 'application/pdf') throw new Error('Envie o PDF.')
  const pdfjs = await import('pdfjs-dist')
  pdfjs.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise
  const paginas = []
  for (let p = 1; p <= Math.min(pdf.numPages, 30); p++) {
    const tc = await (await pdf.getPage(p)).getTextContent()
    paginas.push(emLinhas(tc.items.filter((i) => i.str && i.str.trim()).map((i) => ({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width })), 2.5, true))
  }
  if (paginas.some((p) => p.length)) return { paginas, arquivo: file.name, ocr: false }
  if (!comOcr) throw new Error('Este PDF não tem texto (é imagem). Peça à contabilidade o PDF original.')
  const r = await lerPdf(file, aviso, 'Este PDF é uma imagem', false)
  if (!r.paginas.some((p) => p.length)) throw new Error('Não consegui ler nenhum texto neste PDF, nem por OCR. Confira se o arquivo abre e está legível, ou cadastre na mão.')
  return { paginas: r.paginas, arquivo: file.name, ocr: true }
}

/** Devolve o corpo para POST estoque/nf/ler: { xml } ou { paginas, ocr }, sempre com `arquivo`. */
export async function extrairNota(file, aviso = () => {}) {
  const nome = file.name || 'nota'
  const ehXml = /\.xml$/i.test(nome) || /xml/i.test(file.type || '')
  if (ehXml) return { xml: await file.text(), arquivo: nome }
  if (!/\.pdf$/i.test(nome) && file.type !== 'application/pdf') throw new Error('Envie o PDF (DANFE) ou o XML da nota fiscal.')
  if (file.size > 25 * 1024 * 1024) throw new Error('Arquivo grande demais para uma nota fiscal (limite de 25 MB).')
  aviso('Abrindo o PDF…')
  const r = await lerPdf(file, aviso)
  if (!r.paginas.some((p) => p.length)) throw new Error('Não consegui ler nenhum texto neste PDF. Se tiver o XML da nota, use-o.')
  return { ...r, arquivo: nome }
}
