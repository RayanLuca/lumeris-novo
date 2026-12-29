// Leitura da conta de energia no próprio celular, com o mesmo leitor do CRM. Nada é gravado aqui.
import { extrairTextoImagem, extrairTextoPdf } from '@erp/lerNota'
import { lerContaEnergia, regioesConsumo } from '@erp/contaEnergia'

const ehPdf = (f) => /\.pdf$/i.test(f.name || '') || f.type === 'application/pdf'
export async function lerConta(f, aviso) {
  const { paginas, ocr, ampliar } = await (ehPdf(f) ? extrairTextoPdf(f, aviso, { comOcr: true }) : extrairTextoImagem(f, aviso))
  let lida = lerContaEnergia(paginas)
  if (ocr && lida.conta.historico.length < 12) {
    const extras = []   // a tabela de consumo tem letra miúda: relê só esse pedaço, ampliado
    for (const [p, regiao] of regioesConsumo(paginas)) {
      aviso('Lendo a tabela de consumo…')
      extras.push(await ampliar(p, regiao))
      const nova = lerContaEnergia([...extras, ...paginas])
      if (nova.conta.historico.length > lida.conta.historico.length) lida = nova
      if (lida.conta.historico.length >= 12) break
    }
  }
  return lida.conta
}
export function mediaConsumo(consumo) {
  const l = (consumo || []).filter((v) => v !== null && v !== undefined && v !== '').map(Number)
  return l.some((v) => v > 0) ? Math.round(l.reduce((a, b) => a + b, 0) / l.length) : null
}
/** Arquivo para o CRM: a foto do celular vai reduzida; o PDF, como veio. */
export async function paraAnexo(f) {
  let blob = f, nome = f.name || 'conta-de-energia'
  if (!ehPdf(f)) {
    const bmp = await createImageBitmap(f, { imageOrientation: 'from-image' }), k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height))
    const cv = document.createElement('canvas')
    cv.width = Math.round(bmp.width * k); cv.height = Math.round(bmp.height * k)
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height)
    blob = await new Promise((ok) => cv.toBlob(ok, 'image/jpeg', 0.85))
    nome = nome.replace(/\.[^.]*$/, '') + '.jpg'
  }
  if (blob.size > 10 * 1024 * 1024) throw new Error('Arquivo grande demais (máximo de 10 MB).')
  const base64 = await new Promise((ok, falha) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = falha; r.readAsDataURL(blob) })
  return { nome, base64 }
}
