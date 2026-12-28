// Leitor da conta de energia (28/12/2026): titular, endereço da unidade, UC e consumo mês a mês, a partir do texto do PDF ou
// da foto. Modelos conferidos com faturas reais: CPFL (até 2025, DANF3E e grupo A), CETRIL (as duas versões) e Neoenergia
// Elektro (as duas versões). Nas outras distribuidoras lê o que reconhecer e avisa o que faltou.
// Nada é gravado aqui: devolve o que achou para a pessoa conferir antes de salvar.
// Entrada: paginas de lerNota.js = [ [ [[x, texto, largura, y], ...], ...linhas ], ...páginas ]
import MUNICIPIOS from './municipiosSP'

const MES = { JAN: 1, FEV: 2, FEB: 2, MAR: 3, ABR: 4, APR: 4, MAI: 5, MAY: 5, JUN: 6, JUL: 7, AGO: 8, AUG: 8, SET: 9, SEP: 9, OUT: 10, OCT: 10, NOV: 11, DEZ: 12, DEC: 12 }
const M = Object.keys(MES).join('|')
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
const limpo = (t) => String(t || '').replace(/\s+/g, ' ').trim()
export const chaveNome = (t) => limpo(semAcento(t)).toUpperCase()
const titulo = (t) => limpo(t).toLowerCase().replace(/(^|[\s'-])(\S)/g, (_, a, b) => a + b.toUpperCase()).replace(/ (D[aeo]s?) /g, (x) => x.toLowerCase())
const CIDADES = new Map(MUNICIPIOS.map((m) => [chaveNome(m), m]))
const nomeCidade = (t) => CIDADES.get(chaveNome(t)) || titulo(t)

const DISTRIBUIDORAS = [
  [/PIRATININGA DE FORCA|PIRATININGA FORCA|CPFL PIRATININGA|04\.172\.213\/0001/, 'CPFL Piratininga'],
  [/PAULISTA DE FORCA|CPFL PAULISTA|33\.050\.196\/0001/, 'CPFL Paulista'],
  [/JAGUARI DE ENERGIA|CPFL SANTA CRUZ|LUZ E FORCA SANTA CRUZ|53\.859\.112\/0001/, 'CPFL Santa Cruz'],
  [/ELETRIFICACAO DE IBIUNA|CETRIL/, 'CETRIL (Ibiúna)'],
  [/ELEKTRO|NEOENERGIA\.COM\/SP|02\.328\.280\/0001/, 'Neoenergia Elektro'],
  [/ELETROPAULO|ENEL DISTRIBUICAO/, 'Enel SP'],
  [/EDP SAO PAULO|BANDEIRANTE ENERGIA/, 'EDP SP'],
  [/ENERGISA/, 'Energisa'],
]
// a fatura da CPFL até 2025 não escreve qual das empresas é: nestas cidades é a Piratininga
const PIRATININGA = new Set(['ALUMINIO', 'ARACARIGUAMA', 'ARACOIABA DA SERRA', 'BOITUVA', 'CAMPO LIMPO PAULISTA', 'CAPELA DO ALTO', 'CUBATAO', 'IBIUNA', 'INDAIATUBA', 'IPERO', 'ITU', 'ITUPEVA', 'JUNDIAI', 'LOUVEIRA', 'MAIRINQUE', 'PORTO FELIZ', 'PRAIA GRANDE', 'SALTO', 'SALTO DE PIRAPORA', 'SANTOS', 'SAO ROQUE', 'SAO VICENTE', 'SOROCABA', 'VARZEA PAULISTA', 'VINHEDO', 'VOTORANTIM'])

const inteiro = (t) => Number(String(t).replace(/\./g, ''))
const decimal = (t) => Number(String(t).replace(/\./g, '').replace(',', '.'))
const chaveMes = (ano, m) => `${ano < 100 ? 2000 + ano : ano}-${String(m).padStart(2, '0')}`
const textoLinha = (l) => chaveNome(l.map((i) => i[1]).join(' ')).replace(/\bOCCT/g, 'OCT').replace(/\bOUTT/g, 'OUT')

/** Onde está a tabela de consumo numa fatura lida como imagem: [[página, [x0, y0, x1, y1]], ...] para reler ampliado. */
export function regioesConsumo(paginas) {
  const out = []
  ;(paginas || []).forEach((linhas, p) => {
    for (const l of linhas) {
      l.forEach((it, i) => {
        const t = chaveNome(l.slice(i, i + 4).map((x) => x[1]).join(' '))
        if (!/^\W*(CONSUMO ?\/? ?KWH|CONSUMO FATURADO|CONSUMO \W ?KWH|HISTORICO)\b/.test(t)) return
        const x = it[0], y = it[3]
        if (out.some(([q, r]) => q === p && Math.abs(r[1] - y) < 40 && Math.abs(r[0] - x) < 90)) return
        out.push([p, x > 380 ? [x - 50, y - 10, Math.max(595, x + 110), y + 125] : [Math.max(0, x - 60), y - 10, x + 270, y + 125]])
      })
    }
  })
  return out.slice(0, 3)
}

/** Os 12 meses do gráfico (jan a dez): de cada mês do ano vale a leitura mais recente; mês sem leitura fica null. */
export function dozeMeses(historico) {
  const out = Array(12).fill(null), de = Array(12).fill('')
  for (const h of historico || []) {
    const i = Number(h.mes.slice(5)) - 1
    if (h.mes > de[i]) { de[i] = h.mes; out[i] = h.kwh }
  }
  return out
}

/** Junta os meses de faturas diferentes da mesma unidade; no mês repetido vale o da primeira lista. */
export function juntarHistoricos(...listas) {
  const m = new Map()
  for (const l of listas) for (const h of l || []) if (!m.has(h.mes)) m.set(h.mes, h)
  return [...m.values()].sort((a, b) => a.mes.localeCompare(b.mes)).slice(-24)
}

// mês de referência da fatura: DEZ/2026, 12/2026, Dezembro/2024 ou a primeira data completa
function referencia(texto) {
  const a = texto.match(new RegExp(`\\b(${M})[A-Z]*\\/(20\\d{2})\\b`))
  if (a) return { ano: Number(a[2]), m: MES[a[1]] }
  const b = texto.match(/(?:^|[ \n])(0[1-9]|1[0-2])\/(20\d{2})\b/) || texto.match(/\b\d{2}\/(0[1-9]|1[0-2])\/(20\d{2})\b/)
  return b ? { ano: Number(b[2]), m: Number(b[1]) } : null
}

const SUJO = '(?:[^\\d\\s]\\S* ){0,4}'                         // barras do gráfico ("lllll") e a palavra "Lido"
const KWH = '(\\d{1,3}(?:\\.\\d{3})+|\\d+)', DIAS = '(\\d{1,2})(?= |$)'
const RE_MES_ANO = new RegExp(`(?:^|[ |])(${M})[ /-]?(20\\d{2}|\\d{2}) ${SUJO}${KWH} ${DIAS}`, 'g')
const RE_NUM_ANO = new RegExp(`(?:^|[ |])(0[1-9]|1[0-2])\\/(20\\d{2}) ${SUJO}${KWH} ${SUJO}${DIAS}`, 'g')
const RE_ANO_NA_FRENTE = new RegExp(`^(?:[^\\dA-Z] ?)?(?:(20\\d{2}) )?(${M}) ${SUJO}${KWH} ${DIAS}`)

function lerHistorico(paginas, ref) {
  const achados = new Map()
  const guardar = (mes, kwh, dias) => { if (Number.isFinite(kwh) && dias >= 5 && dias <= 75 && !achados.has(mes)) achados.set(mes, { mes, kwh, dias }) }
  const anoOk = (a) => { const n = a < 100 ? 2000 + a : a; return ref ? n >= ref.ano - 3 && n <= ref.ano + 1 : n >= 2015 && n <= 2099 }
  for (const linhas of paginas) {
    let ano = null, antes = null
    linhas.forEach((l, i) => {
      const t = textoLinha(l)
      // "JAN 26 37 29" é janeiro de 2026, 37 kWh em 29 dias; só sem o ano ao lado é que vale o ano da linha de cima
      const comAno = [...t.matchAll(RE_MES_ANO)].filter((m) => anoOk(Number(m[2])))
      const f = comAno.length ? null : t.match(RE_ANO_NA_FRENTE)
      if (f && Number(f[4]) >= 5) {
        // CPFL até 2025: "2024 JUL 10219 30", "JUN 10991 32", ... "2023 DEZ 14627 33"
        const m = MES[f[2]]
        // "JUL 25 16" sem o ano escrito acima: 25 pode ser o ano, com o consumo ilegível; melhor deixar o mês vazio
        if (!f[1] && ano === null && f[3].length === 2 && anoOk(Number(f[3]))) return
        if (f[1]) ano = Number(f[1])
        else if (ano === null) { if (!ref) return; ano = m <= ref.m ? ref.ano : ref.ano - 1 } else if (m > antes) ano -= 1
        antes = m
        guardar(chaveMes(ano, m), inteiro(f[3]), Number(f[4]))
        return
      }
      for (const m of comAno) guardar(chaveMes(Number(m[2]), MES[m[1]]), inteiro(m[3]), Number(m[4]))
      for (const m of t.matchAll(RE_NUM_ANO)) if (anoOk(Number(m[2]))) guardar(chaveMes(Number(m[2]), Number(m[1])), inteiro(m[3]), Number(m[4]))
      // Elektro até 2025: os meses numa linha e os valores na linha de cima, cada um sobre o seu mês
      const meses = l.map((it) => [it, limpo(semAcento(it[1])).toUpperCase().match(new RegExp(`^(${M})\\/(\\d{2})$`))]).filter(([, m]) => m)
      if (meses.length >= 4) {
        const nums = [linhas[i - 1], linhas[i + 1], linhas[i - 2]].filter(Boolean).find((v) => v.filter((it) => /^\d[\d.]*$/.test(limpo(it[1]))).length >= meses.length - 1) || []
        for (const [it, m] of meses) {
          const c = it[0] + it[2] / 2, v = nums.find((n) => /^\d[\d.]*$/.test(limpo(n[1])) && Math.abs(n[0] + n[2] / 2 - c) < 8)
          if (v) guardar(chaveMes(Number(m[2]), MES[m[1]]), inteiro(limpo(v[1])), 30)
        }
      }
    })
  }
  return [...achados.values()].sort((a, b) => a.mes.localeCompare(b.mes)).slice(-13)
}

// consumo do mês da própria fatura, somando ponta e fora ponta (itens TUSD em kWh; injetada, bandeira e reativo ficam fora)
function consumoDoMes(linhas, ref) {
  let soma = 0, mes = ''
  for (const l of linhas) {
    const t = textoLinha(l)
    if (!(/TUSD/.test(t) && /CONSUMO|CONS |FORNEC/.test(t)) && !/^CONSUMO KWH \d/.test(t)) continue
    if (/INJ|REAT|DEMANDA|BAND|CRED|KVR/.test(t)) continue
    const q = t.match(/ (\d[\d.]*,\d{3}) KWH/) || t.match(/KWH (\d[\d.]*(?:,\d+)?) /) || t.match(/TUSD (\d[\d.]*,\d{2}) /)
    if (!q) continue
    const m = t.match(new RegExp(`\\b(${M})\\/(\\d{2})\\b`))
    const deste = m ? chaveMes(Number(m[2]), MES[m[1]]) : ref ? chaveMes(ref.ano, ref.m) : ''
    if (mes && deste !== mes) continue
    mes = deste; soma += decimal(q[1])
  }
  return mes && soma > 0 ? { mes, kwh: Math.round(soma), dias: null } : null
}

function lerUc(linhas, texto, cpfl) {
  const itens = linhas.flat().map((i) => limpo(i[1]))
  // 9.999.999.999-99 ou 99.999.999-99; 000.000.000-00 é CPF
  const pontuada = itens.find((t) => /^\d{1,3}(\.\d{3}){2,4}-\d{2}$/.test(t) && !/^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(t))
  if (pontuada) return pontuada
  // instalação da CPFL: 10 dígitos começando por 20, 21 ou 40
  if (cpfl) { const c = itens.find((t) => /^(20|21|40)\d{8}$/.test(t)); if (c) return c }
  for (let i = 0; i < linhas.length; i++) {
    const r = linhas[i].find((it) => /^(UC|INSTALACAO|SEU CODIGO|CODIGO DA INSTALACAO|UNIDADE CONSUMIDORA|NUMERO DA UC)$/.test(chaveNome(it[1])))
    if (!r) continue
    const c = r[0] + r[2] / 2
    for (const l of linhas.slice(i + 1, i + 4)) {
      const v = l.find((it) => /^\d[\d.-]{4,18}\d$/.test(limpo(it[1])) && Math.abs(it[0] + it[2] / 2 - c) < 45)
      if (v) return limpo(v[1])
    }
  }
  const rotulo = texto.match(/(?:UNIDADE CONSUMIDORA|NUMERO DA UC|INSTALACAO|SEU CODIGO)\s*:?\s*(\d[\d.-]{5,18}\d)\b/)
  return rotulo ? rotulo[1] : ''
}

// trechos da coluna da esquerda, de cima para baixo (palavras próximas viram uma linha só, para o texto vindo de foto)
function colunaEsquerda(linhas, larg) {
  const out = []
  for (const l of linhas) {
    let bloco = null, fim = 0
    for (const i of l) {
      if (bloco && i[0] - fim < 12) bloco.t += ` ${i[1]}`
      else { if (bloco && bloco.x < larg * 0.34) out.push(limpo(bloco.t)); bloco = { x: i[0], t: String(i[1]) } }
      fim = i[0] + (i[2] || 0)
    }
    if (bloco && bloco.x < larg * 0.34) out.push(limpo(bloco.t))
  }
  return out.filter((t) => t && !/^(CPF|CNPJ|IE)\b/i.test(t) && !/^(ENDERECO|NOME|NOME DO CLIENTE|CLIENTE|TITULAR)\s*:?$/.test(chaveNome(t)))
}

const RE_NUMERO = /^(.+?),\s*(\d+\s?[A-Z]?|S\/?N[º°]?)(?=$|[\s,-])[\s,-]*(.*)$/i
const cepDe = (t) => String(t).replace(/\D/g, '').replace(/^(\d{5})(\d{3})$/, '$1-$2')

function lerEndereco(paginas, larg) {
  const blocos = []
  for (const linhas of paginas) {
    const esq = colunaEsquerda(linhas, larg)
    esq.forEach((t, i) => {
      let b = null, m
      if ((m = t.match(/^(\d{5}-?\d{3}) (.+?)\s*[-/]?\s+\/?([A-Z]{2})$/))) b = { cep: m[1], municipio: m[2], uf: m[3] }                     // 18051-290 SOROCABA - SP
      else if ((m = t.match(/^(?:(.+), ?)?([^,]+?) ?- ?([A-Z]{2}) ?- ?(?:CEP:? ?)?(\d{5}-?\d{3})$/))) b = { bairro: m[1], municipio: m[2], uf: m[3], cep: m[4] }   // CUPIM, Ibiúna - SP - 18150-000
      else if ((m = t.match(/^CEP: ?(\d{2} ?\d{3}-?\d{3})$/i)) && i) {                                                                 // BAIRRO / Cidade-SP  +  CEP: 18 150-000
        const a = esq[i - 1].match(/^(.*?)\s*\/\s*(.+?)\s*-\s*([A-Z]{2})$/)
        if (a) b = { cep: m[1], bairro: a[1], municipio: a[2], uf: a[3], acima: i - 2 }
      } else if ((m = t.match(/^(\d{5}-?\d{3})$/)) && i) {                                                                             // BAIRRO CIDADE - SP  +  18710-000
        const a = esq[i - 1].match(/^(.+?)\s*-\s*([A-Z]{2})$/)
        if (a) {
          const p = a[1].split(' ')
          let k = p.findIndex((_, j) => CIDADES.has(chaveNome(p.slice(j).join(' '))))
          if (k < 0) k = p.length - 1
          b = { cep: m[1], bairro: p.slice(0, k).join(' '), municipio: p.slice(k).join(' '), uf: a[2], acima: i - 2 }
        }
      }
      if (!b) return
      let j = b.acima ?? i - 1
      // a rua é a primeira linha para cima com "nome, número"; o que ficar no meio é o bairro
      const comNumero = [j, j - 1].find((k) => k >= 1 && RE_NUMERO.test(esq[k]))
      const rua = comNumero ?? (b.bairro ? j : j - 1)
      if (rua < 1) return
      if (!b.bairro && rua < j) b.bairro = esq[j]
      const titular = esq[rua - 1].replace(/\s*-\s*\d{2}\/\d{2}\/\d{4}.*$/, '')
      if (/^(COMPANHIA|CIA|COOPERATIVA|ELEKTRO|CPFL|DANF)\b/i.test(chaveNome(titular)) || !/[A-Z]{3}/i.test(titular)) return
      const n = esq[rua].match(RE_NUMERO) || esq[rua].match(/^(.+?\D)\s+(\d+)(?:\s+(.*))?$/)
      const out = { titular, logradouro: n ? limpo(n[1]) : esq[rua], numero: n ? limpo(n[2]) : '', complemento: n ? limpo(n[3]).replace(/[\s,-]+$/, '') : '',
        bairro: limpo(b.bairro), cep: cepDe(b.cep), municipio: nomeCidade(b.municipio), uf: b.uf }
      // Elektro: "RUA TAL, 10 - complemento - BAIRRO"
      if (!out.bairro && / - /.test(` ${out.complemento}`)) { const p = out.complemento.split(/\s*- /); out.bairro = limpo(p.pop()); out.complemento = limpo(p.join(' - ')) }
      else if (!out.bairro && n && /[A-Z]{3}/i.test(out.complemento)) { out.bairro = out.complemento; out.complemento = '' }
      // o bloco com a vírgula é o da unidade; o outro é o endereço de correspondência, que pode ser diferente
      blocos.push({ ...out, peso: (comNumero !== undefined ? 2 : 0) + (out.bairro ? 1 : 0) })
    })
    if (blocos.length) break
  }
  const vazio = { titular: '', logradouro: '', numero: '', complemento: '', bairro: '', cep: '', municipio: '', uf: '' }
  if (!blocos.length) return vazio
  const { peso, ...melhor } = blocos.reduce((a, b) => (b.peso > a.peso ? b : a))   // eslint-disable-line no-unused-vars
  if (!melhor.bairro) melhor.bairro = (blocos.find((b) => b.cep === melhor.cep && b.bairro) || {}).bairro || ''
  return { ...vazio, ...melhor }
}

/** { conta, faltou: [rótulos], avisos: [textos] } */
export function lerContaEnergia(paginas0) {
  const paginas = (paginas0 || []).filter((p) => p.length)
  const linhas = paginas.flat()
  const texto = linhas.map(textoLinha).join('\n').slice(0, 80000)
  const larg = Math.min(700, Math.max(400, ...linhas.flat().map((i) => i[0] + (i[2] || 0))))
  const ref = referencia(texto)
  const end = lerEndereco(paginas, larg)
  const cpfl = /CPFL/.test(texto)
  let distribuidora = (DISTRIBUIDORAS.find(([re]) => re.test(texto)) || [])[1] || ''
  if (!distribuidora && cpfl && PIRATININGA.has(chaveNome(end.municipio))) distribuidora = 'CPFL Piratininga'
  const atual = consumoDoMes(linhas, ref)
  let historico = lerHistorico(paginas, ref)
  const avisos = []
  const igual = atual && historico.find((h) => h.mes === atual.mes)
  if (historico.length < 3 && !igual) historico = []                 // um ou dois meses soltos só valem se baterem com a fatura (ligação nova)
  if (igual && Math.abs(igual.kwh - atual.kwh) > Math.max(2, atual.kwh * 0.02)) avisos.push(`O histórico traz ${igual.kwh} kWh no mês da fatura e os itens cobrados somam ${atual.kwh} kWh. Confira esse mês.`)
  if (historico.length && atual && !igual) historico = juntarHistoricos([atual], historico)
  if (!historico.length && atual) { historico = [atual]; avisos.push('Esta fatura não traz o histórico em texto: li só o consumo do próprio mês. Arraste as faturas dos outros meses para completar.') }
  if (/ENERGIA INJETADA|ENERG ATV INJ|ENERGIA ATV INJ|MICROGERACAO|CRED\.? ?SALDO GER/.test(texto)) avisos.push('Esta unidade já recebe créditos de energia solar. O consumo da fatura é o que veio da rede, não o consumo total do imóvel.')
  const lig = texto.match(/\b(MONOFASIC|BIFASIC|TRIFASIC)[OA]\b/)
  const conta = {
    ...end, distribuidora, uc: lerUc(linhas, texto, cpfl || /^CPFL/.test(distribuidora)),
    ligacao: lig ? { MONOFASIC: 'Monofásico', BIFASIC: 'Bifásico', TRIFASIC: 'Trifásico' }[lig[1]] : '',
    historico, consumo: dozeMeses(historico),
  }
  const faltou = [['titular', 'nome do titular'], ['logradouro', 'endereço'], ['municipio', 'cidade'], ['uc', 'número da UC'], ['distribuidora', 'distribuidora']]
    .filter(([k]) => !conta[k]).map(([, r]) => r)
  if (!historico.length) faltou.push('consumo dos meses')
  return { conta, faltou, avisos }
}
