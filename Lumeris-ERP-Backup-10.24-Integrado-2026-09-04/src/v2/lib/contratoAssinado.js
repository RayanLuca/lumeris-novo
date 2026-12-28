// Lê um contrato já assinado (28/12/2026) e tira dele o que se repete em todo contrato: representante, fornecedora e conta.
const UFS = { 'sao paulo': 'SP', 'minas gerais': 'MG', parana: 'PR', 'rio de janeiro': 'RJ' }
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
const so = (t) => String(t || '').replace(/\D/g, '')
const limpo = (t) => String(t || '').replace(/\s+/g, ' ').replace(/^[\s,.-]+|[\s,.-]+$/g, '')

export function lerContratoAssinado(linhas) {
  const t = linhas.join(' ').replace(/\s+/g, ' ')
  const pega = (re, onde = t) => limpo((onde.match(re) || [])[1])
  const i = t.search(/de outro lado/i), fim = t.search(/simplesmente denominad[ao] CONTRATADA/i)
  const nossa = i >= 0 ? t.slice(i, fim > i ? fim : i + 1500) : ''
  const r = { empresa: /ILUMINAR/i.test(nossa.slice(0, 120)) ? 'ILUMINAR' : 'LUMERIS', representante: null, fornecedor: null, conta: null }
  const cpf = pega(/CPF(?:\/MF)?\s*n?\W{0,3}\s*(\d[\d.\- ]{9,15}\d)/i, nossa)
  const nome = pega(/representad[ao][^,]*,?\s*Sra?\.?\s*([^,]+),/i, nossa)
  if (nome && so(cpf).length === 11) {
    const end = nossa.match(/domiciliad[ao]\s+n[ao]\s+(.+?),?\s*Munic[ií]pio de\s+([^,]+),\s*(?:no\s+)?Estado d[eoa]\s+([^,]+),\s*CEP:?\s*(\d{2}\.?\d{3}-?\s?\d{3})/i) || []
    const cep = so(end[4])
    r.representante = { nome, rg: pega(/identidade(?:\s+RG)?\s*n?\W{0,3}\s*([\d.xX-]+)/i, nossa), documento: cpf.replace(/\s/g, ''),
      endereco: limpo(end[1]), cidade: limpo(end[2]), uf: UFS[semAcento(end[3])] || '', cep: cep.length === 8 ? cep.slice(0, 5) + '-' + cep.slice(5) : '' }
  }
  const f = t.match(/adquirid[oa]s?\s+junto\s+[àa]\s+(.{3,90}?)\s*[-–]\s*CNPJ:?\s*(\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\s?\d{2}),?\s*(.{5,200}?)\s*Telefone:?\s*([\d() -]{8,20}\d)/i)
  if (f) r.fornecedor = { nome: limpo(f[1]), documento: f[2].replace(/\s/g, ''), endereco: limpo(f[3]), telefone: limpo(f[4]) }
  // os dados bancários vêm um por linha
  const linha = (re) => { for (const l of linhas) { const m = l.match(re); if (m) return limpo(m[1]) } return '' }
  const j = linhas.findIndex((l) => /^\s*Banco:/i.test(l))
  if (j >= 0) {
    const bloco = linhas.slice(j, j + 14), b = (re) => { for (const l of bloco) { const m = l.match(re); if (m) return limpo(m[1]) } return '' }
    let banco = linha(/^\s*Banco:\s*(.+)/i).replace(/\bS\.A$/i, 'S.A.')
    if (/\binter\b/i.test(banco) && !/pagseguro/i.test(banco)) banco = '077 - Banco Inter S.A.'   // há contrato antigo com o código errado (007)
    const conta = b(/conta:\s*([\d.\- ]+\d)/i), pix = b(/PIX:\s*(\S+)/i)
    if (conta || pix) r.conta = { empresa: r.empresa, banco, agencia: b(/Ag[êe]ncia:\s*([\d-]+)/i), conta, tipo: b(/^\s*Tipo:\s*(.+)/i), documento: b(/CNPJ:\s*([\d./-]+)/i), titular: b(/^\s*Nome:\s*(.+)/i), pix, padrao: false }
  }
  return r
}

/** Junta o que foi lido aos Dados do contrato: só preenche o vazio e só acrescenta conta que ainda não existe. */
export function juntaContrato(config, lido) {
  const c = { ...config, contas: [...config.contas] }, achou = []
  const rep = lido.representante
  if (rep && !c.representante.nome) { c.representante = rep; achou.push('representante') }
  else if (rep && lido.empresa === 'ILUMINAR' && so(rep.documento) !== so(c.representante.documento) && !c.representante_iluminar?.nome) { c.representante_iluminar = rep; achou.push('representante da Iluminar') }
  if (lido.fornecedor && !c.fornecedor.nome) { c.fornecedor = lido.fornecedor; achou.push('fornecedora') }
  const n = lido.conta
  if (n && !c.contas.some((x) => x.empresa === n.empresa && ((n.conta && so(x.conta) === so(n.conta)) || (n.pix && x.pix === n.pix)))) {
    // o Inter é a conta padrão escolhida pelo usuário; as outras só quando a empresa ainda não tem nenhuma
    const daEmpresa = c.contas.filter((x) => x.empresa === n.empresa), inter = /inter s/i.test(n.banco) && !/pagseguro/i.test(n.banco)
    const vira = !daEmpresa.length || (inter && !daEmpresa.some((x) => x.padrao && /banco inter/i.test(x.banco)))
    if (vira) c.contas = c.contas.map((x) => (x.empresa === n.empresa ? { ...x, padrao: false } : x))
    c.contas.push({ ...n, padrao: vira }); achou.push(`conta ${n.banco}`)
  }
  return { config: c, achou }
}
