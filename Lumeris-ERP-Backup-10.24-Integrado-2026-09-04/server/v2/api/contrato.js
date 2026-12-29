"use strict";
/* Contrato de instalação fotovoltaica (28/12/2026, pedido do Rayan):
 * preenchimento direto pelo CRM e pelo Lumerinho a partir do modelo
 * MODELO_CONTRATO_LUMERIS__CONFERIR.docx enviado por ele. O modelo é de
 * INSTALAÇÃO (LE): não cobre LMN (manutenção) nem LSS (seguro), que
 * seguem sem modelo de contrato próprio.
 *
 * O texto das cláusulas é reproduzido fielmente do modelo (inclusive a
 * numeração repetida "CLÁUSULA TERCEIRA" do original); só os campos
 * variáveis são preenchidos: contratante, endereço de instalação, itens
 * do sistema, fornecedora, valor, pagamento, prazos, garantias, data e
 * assinaturas. Dado que não existe no cadastro NÃO é inventado: volta
 * como faltante para a prévia editável (CRM) ou pergunta (Lumerinho).
 * Gerar contrato não emite nota/boleto nem baixa pagamento. */
const fs = require("fs");
const path = require("path");
const { query, one, all, transacao } = require("../core/database");
const { lerConta, enderecoLinha } = require("../core/conta-energia");
const { ApiError } = require("../core/auth-util");
const { s, str, asMap, hojeIso } = require("./_util");
const { parcelasDoContrato } = require("../core/pagamento-contrato");
const { configContrato, linhasConta } = require("./contrato-config");

const num = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  const t = String(v == null ? "" : v).trim();
  const n = Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
  return Number.isFinite(n) ? n : 0;
};
const round2 = (v) => Math.round((v + Number.EPSILON) * 100) / 100;
const texto = (v, max = 300) => String(v == null ? "" : v).trim().slice(0, max);
const brl = (v) => "R$ " + Number(v || 0).toLocaleString("pt-BR",
  { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const jsonMapa = (v) => {
  if (v && typeof v === "object") return v;
  try { const x = JSON.parse(String(v || "{}")); return x && typeof x === "object" ? x : {}; }
  catch { return {}; }
};
function fmtDoc(c) {
  const d = String(c || "").replace(/\D/g, "");
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  return texto(c, 40);
}

/* Valor por extenso em pt-BR (reais e centavos), para a cláusula do
 * valor e dos itens de pagamento, como no modelo. */
const UNIDADES = ["zero", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove",
  "dez", "onze", "doze", "treze", "quatorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"];
const DEZENAS = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
const CENTENAS = ["", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos", "seiscentos",
  "setecentos", "oitocentos", "novecentos"];
function extensoAte999(n) {
  if (n === 0) return "";
  if (n === 100) return "cem";
  const partes = [];
  const c = Math.floor(n / 100), resto = n % 100;
  if (c) partes.push(CENTENAS[c]);
  if (resto) {
    if (resto < 20) partes.push(UNIDADES[resto]);
    else {
      const d = Math.floor(resto / 10), u = resto % 10;
      partes.push(DEZENAS[d] + (u ? " e " + UNIDADES[u] : ""));
    }
  }
  return partes.join(" e ");
}
function extensoInteiro(n) {
  n = Math.trunc(Math.abs(n));
  if (n === 0) return "zero";
  const grupos = [
    [1000000000, "bilhão", "bilhões"], [1000000, "milhão", "milhões"], [1000, "mil", "mil"],
  ];
  const partes = [];
  let resto = n;
  for (const [base, singular, plural] of grupos) {
    const q = Math.floor(resto / base);
    if (q) {
      partes.push(base === 1000 && q === 1 ? "mil"
        : `${extensoAte999(q)} ${q === 1 ? singular : plural}`);
      resto -= q * base;
    }
  }
  if (resto) partes.push(extensoAte999(resto));
  if (partes.length === 1) return partes[0];
  return partes.slice(0, -1).join(", ") + " e " + partes[partes.length - 1];
}
function valorExtenso(v) {
  const total = round2(Math.abs(num(v)));
  const reais = Math.floor(total);
  const centavos = Math.round((total - reais) * 100);
  const partes = [];
  if (reais || !centavos) partes.push(`${extensoInteiro(reais)} ${reais === 1 ? "real" : "reais"}`);
  if (centavos) partes.push(`${extensoInteiro(centavos)} ${centavos === 1 ? "centavo" : "centavos"}`);
  return partes.join(" e ").toUpperCase();
}
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho",
  "agosto", "setembro", "outubro", "novembro", "dezembro"];
function dataExtenso(iso) {
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return texto(iso, 40);
  return `${Number(m[3])} de ${MESES[Number(m[2]) - 1]} de ${m[1]}`;
}

/* Campos do contrato: rótulo da prévia, pergunta do Lumerinho e se é
 * obrigatório para gerar o arquivo. */
const CAMPOS = [
  ["contratante_nome", "Nome do contratante", true],
  ["contratante_documento", "CPF/CNPJ do contratante", true],
  ["contratante_endereco", "Endereço do contratante (rua e número)", true],
  ["contratante_cep", "CEP do contratante", true],
  ["contratante_cidade", "Cidade do contratante", true],
  ["contratante_uf", "UF do contratante", true],
  ["instalacao_endereco", "Endereço de instalação (rua e número)", true],
  ["instalacao_cep", "CEP da instalação", true],
  ["instalacao_cidade", "Cidade da instalação", true],
  ["instalacao_uf", "UF da instalação", true],
  ["itens", "Itens do sistema (um por linha)", true],
  ["fornecedor_nome", "Fornecedora/distribuidora do sistema", true],
  ["fornecedor_documento", "CNPJ da fornecedora", true],
  ["fornecedor_endereco", "Endereço completo da fornecedora", true],
  ["fornecedor_telefone", "Telefone da fornecedora", false],
  ["valor_total", "Valor total do contrato (R$)", true],
  ["pagamento", "Forma de pagamento (um item por linha)", true],
  ["conta_recebimento", "Conta para receber (uma informação por linha)", false],
  ["prazo_instalacao_dias", "Prazo de instalação (dias úteis de sol)", true],
  ["garantia_servico_meses", "Garantia do serviço (meses)", true],
  ["garantia_modulos_anos", "Garantia dos módulos (anos)", true],
  ["garantia_inversor_anos", "Garantia do inversor (anos)", true],
  ["contratada_nome", "Nome da contratada", true],
  ["contratada_documento", "CNPJ da contratada", true],
  ["contratada_endereco", "Endereço da contratada (rua e número)", true],
  ["contratada_cep", "CEP da contratada", true],
  ["contratada_cidade", "Cidade da contratada", true],
  ["contratada_uf", "UF da contratada", true],
  ["representante_nome", "Representante da contratada", true],
  ["representante_rg", "RG do representante", true],
  ["representante_documento", "CPF do representante", true],
  ["representante_endereco", "Endereço do representante (rua e número)", true],
  ["representante_cep", "CEP do representante", true],
  ["representante_cidade", "Cidade do representante", true],
  ["representante_uf", "UF do representante", true],
  ["cidade_assinatura", "Cidade da assinatura", true],
  ["data", "Data do contrato", true],
];
const PERGUNTAS = {
  contratante_documento: "Qual é o CPF/CNPJ do contratante?",
  contratante_endereco: "Qual é o endereço do contratante? Rua e número.",
  contratante_cep: "Qual é o CEP do contratante?",
  contratante_cidade: "Qual é a cidade do contratante?",
  contratante_uf: "Qual é a UF do contratante? Ex.: SP",
  instalacao_endereco: "Qual é o endereço de instalação? Rua e número.",
  instalacao_cep: "Qual é o CEP da instalação?",
  instalacao_cidade: "Qual é a cidade da instalação?",
  instalacao_uf: "Qual é a UF da instalação? Ex.: SP",
  itens: "Quais são os itens do sistema? Um por linha. Ex.: 10 MÓDULO FOTOVOLTAICO 620 Watts",
  fornecedor_nome: "Qual é a fornecedora/distribuidora do sistema?",
  fornecedor_documento: "Qual é o CNPJ da fornecedora?",
  fornecedor_endereco: "Qual é o endereço completo da fornecedora?",
  valor_total: "Qual é o valor total do contrato? Ex.: 17500",
  pagamento: "Como fica o pagamento? Um item por linha. Ex.: R$ 7.500,00 no cartão de crédito no aceite da proposta",
  contratada_documento: "Qual é o CNPJ da contratada?",
  contratada_endereco: "Qual é o endereço da contratada? Rua e número.",
  contratada_cep: "Qual é o CEP da contratada?",
  contratada_cidade: "Qual é a cidade da contratada?",
  contratada_uf: "Qual é a UF da contratada? Ex.: SP",
  representante_nome: "Quem representa a contratada no contrato?",
  representante_rg: "Qual é o RG do representante?",
  representante_documento: "Qual é o CPF do representante?",
  representante_endereco: "Qual é o endereço do representante? Rua e número.",
  representante_cep: "Qual é o CEP do representante?",
  representante_cidade: "Qual é a cidade do representante?",
  representante_uf: "Qual é a UF do representante? Ex.: SP",
};

function enderecoDe(d) {
  return [`${texto(d.logradouro)} ${texto(d.numero)}`.trim(),
    texto(d.complemento), texto(d.bairro)].filter(Boolean).join(", ");
}
const prazoKit = (entrada, campo, re) =>
  Number((texto(asMap(asMap(entrada).kit_snap)[campo], 60).match(re) || [])[1]) || 0;
function itensDoKit(entrada, resultado) {
  const e = asMap(entrada), kit = asMap(e.kit_snap);
  const itens = [];
  const modulos = Math.trunc(num(e.modulos || kit.modulo_qtd));
  const wp = num(e.wp || kit.modulo_wp);
  if (modulos > 0) {
    itens.push(`${modulos} MÓDULO FOTOVOLTAICO${wp ? ` ${String(wp).replace(".", ",")} Watts` : ""}` +
      (kit.modulo_marca ? ` ${texto(kit.modulo_marca, 60).toUpperCase()}` : ""));
  }
  const invs = Array.isArray(kit.inversores) ? kit.inversores : [];
  for (const inv of invs) {
    const qtd = Math.trunc(num(inv.qtd)) || 1;
    const kw = num(inv.kw);
    const tipo = { micro: "MICRO INVERSORES SOLARES", hibrido: "INVERSOR SOLAR HÍBRIDO" }[inv.tipo] || "INVERSOR SOLAR";
    itens.push(`${qtd} ${tipo}${kw ? ` (${String(kw).replace(".", ",")}KW)` : ""}` +
      ([texto(inv.marca, 60), texto(inv.modelo, 60)].filter(Boolean).length
        ? " " + [texto(inv.marca, 60), texto(inv.modelo, 60)].filter(Boolean).join(" ").toUpperCase() : ""));
  }
  if (!invs.length && num(resultado && resultado.inversor_kw) > 0) {
    itens.push(`1 INVERSOR SOLAR (${String(num(resultado.inversor_kw)).replace(".", ",")}KW)`);
  }
  for (const b of (Array.isArray(kit.baterias) ? kit.baterias : []).filter((x) => x.marca || x.modelo || num(x.kwh))) {
    const qtd = Math.trunc(num(b.qtd)) || 1, nome = [texto(b.marca, 60), texto(b.modelo, 60)].filter(Boolean).join(" ").toUpperCase();
    itens.push(`${qtd} ${qtd > 1 ? "BATERIAS" : "BATERIA"} DE LÍTIO${num(b.kwh) ? ` (${String(num(b.kwh)).replace(".", ",")}KWH)` : ""}${nome ? " " + nome : ""}`);
  }
  if (kit.estrutura) itens.push(`1 ESTRUTURA DE FIXAÇÃO ${texto(kit.estrutura, 80).toUpperCase()}`);
  if (kit.cabos) itens.push(`1 KIT CABO SOLAR ${texto(kit.cabos, 40).toUpperCase()}`);
  const inclusos = Array.isArray(kit.inclusos) ? kit.inclusos.map((x) => texto(x, 80)).filter(Boolean) : [];
  itens.push(inclusos.length
    ? inclusos.join("/ ").toUpperCase()
    : "MONITORAMENTO/ ATERRAMENTO/ STRING BOX OU PROTEÇÃO/ HOMOLOGAÇÃO");
  return itens;
}

const LISTAS = ["itens", "pagamento", "conta_recebimento"];
/* Uma linha por pagamento: as parcelas escolhidas na proposta ou, sem elas, a forma de pagamento inteira. */
function linhasPagamento(valor, forma, descricao, pagamento, email) {
  if (!valor || !descricao) return [];
  const linha = (v, resto) => `${brl(v)} (${valorExtenso(v)}), ${resto}`;
  if (forma === "financiamento") {
    return [linha(valor, "a serem pagos por meio de financiamento bancário, ficando a conclusão do contrato condicionada à aprovação e homologação do sistema fotovoltaico junto à concessionária de energia elétrica.")];
  }
  const modelo = forma === "avista" ? texto(asMap(pagamento).modelo, 20) : "";
  if (!modelo) return [linha(valor, `a serem pagos ${descricao}.`)];
  const { parcelas, erro } = parcelasDoContrato(valor, pagamento);
  if (erro) return [];   // parcela incompleta volta como falta, não sai errada no contrato
  return parcelas.map((x) => linha(x.valor, x.vencimento
    ? `a serem pagos por boleto bancário com vencimento em ${x.vencimento.split("-").reverse().join("/")}${texto(email, 120) ? `, enviado ao e-mail ${texto(email, 120)}` : ""}.`
    : `a serem pagos ${x.quando}.`));
}

const FORMAS_CONTRATO = { avista: "à vista, por PIX ou boleto", financiamento: "por financiamento bancário",
  cartao: "no cartão de crédito, com juros do parcelamento por conta do cliente" };
/* Valor combinado no CRM (29/12/2026): o contrato já gerado recebe o novo valor e refaz as linhas de pagamento. */
async function valorNoContrato(tx, prec, valor, { forma, pagamento }) {
  const c = await tx.one("SELECT id, numero, dados FROM contratos WHERE precificacao_id=$1 FOR UPDATE", [prec.id]);
  if (!c) return null;
  const dados = jsonMapa(c.dados);
  const op = prec.oportunidade_id ? await tx.one("SELECT email, cliente_id FROM crm_oportunidades WHERE id=$1", [prec.oportunidade_id]) : null;
  const t = op && op.cliente_id ? await tx.one("SELECT dados FROM fiscal_tomadores WHERE id=$1", [op.cliente_id]) : null;
  const linhas = linhasPagamento(valor, forma, FORMAS_CONTRATO[forma], pagamento, (op && op.email) || jsonMapa(t && t.dados).email);
  dados.valor_total = round2(valor);
  dados.pagamento = linhas.length ? linhas : [`${brl(valor)} (${valorExtenso(valor)}).`];
  await tx.query("UPDATE contratos SET dados=$1, valor=$2, atualizado_em=$3 WHERE id=$4", [JSON.stringify(dados), dados.valor_total, new Date().toISOString(), c.id]);
  return { numero: await numeroDoContrato(tx, prec.id, c.id, c.numero) };
}

/* Monta os dados do contrato a partir da proposta salva (LE), da
 * oportunidade, do cadastro do cliente e da empresa; `extra` são os
 * campos editados na prévia ou respondidos no Lumerinho. Devolve
 * { dados, faltantes } — faltante nunca é inventado. */
function montarDados({ prec, op, tom, emp, anterior, config, extra } = {}) {
  const cfg = asMap(config);   // Dados do contrato: fornecedora padrão, representante, contas e prazo
  const p = asMap(prec), o = asMap(op), t = asMap(tom), em = asMap(emp);
  const entrada = asMap(p.entrada), resultado = asMap(p.resultado);
  const opcao = asMap(asMap(resultado.opcoes)[p.opcao] || asMap(resultado.opcoes).completa);
  const valor = num(opcao.preco) || num(p.preco);
  const forma = texto(resultado.forma || entrada.forma, 40);
  // a empresa escolhida no CRM manda; sem oportunidade, a da proposta
  const empresa = String(o.empresa || p.empresa || "LUMERIS").toUpperCase();
  const deles = asMap(cfg.representante_iluminar), cfgRep = empresa === "ILUMINAR" && deles.nome ? deles : asMap(cfg.representante), rep = cfgRep.nome ? { ...cfgRep, logradouro: cfgRep.endereco } : asMap(em.representante || em.responsavel);
  const forn = [asMap(asMap(entrada.kit_snap).fornecedor), asMap(cfg.fornecedor)].find((f) => f.nome) || {};
  const contas = (Array.isArray(cfg.contas) ? cfg.contas : []).filter((c) => c.empresa === empresa);
  const contaReceber = contas.find((c) => c.padrao) || contas[0];
  const ant = asMap(anterior);   // representante do último contrato desta empresa
  const dados = {
    modelo: "LE", empresa,
    contratante_nome: texto(p.cliente || o.cliente_nome || t.nome, 200),
    contratante_documento: fmtDoc(t.cpf_cnpj || o.cpf_cnpj),
    contratante_endereco: enderecoDe(t),
    contratante_cep: texto(t.cep, 12).replace(/^(\d{5})(\d{3})$/, "$1-$2"),
    contratante_cidade: texto(t.municipio || o.cidade, 80),
    contratante_uf: texto(t.uf, 2).toUpperCase(),
    instalacao_endereco: "", instalacao_cep: "", instalacao_cidade: "", instalacao_uf: "",
    itens: itensDoKit(entrada, resultado),
    fornecedor_nome: texto(forn.nome), fornecedor_documento: fmtDoc(forn.documento), fornecedor_endereco: texto(forn.endereco),
    fornecedor_telefone: texto(forn.telefone, 40),
    valor_total: valor ? round2(valor) : "",
    pagamento: linhasPagamento(valor, forma, FORMAS_CONTRATO[forma], entrada.pagamento, o.email || t.email),
    // no financiamento quem paga é o banco: o contrato sai sem conta
    conta_recebimento: contaReceber && forma !== "financiamento" ? linhasConta({ ...contaReceber, documento: fmtDoc(contaReceber.documento) }) : [],
    prazo_instalacao_dias: Math.trunc(num(entrada.prazo_instalacao_dias)) || Math.trunc(num(cfg.prazo_dias)) || 20,
    // garantias do kit ("15 anos / 30 anos" = 15); sem kit, o padrão do modelo
    garantia_servico_meses: prazoKit(entrada, "garantia_servico", /(\d+)\s*m[eê]s/i) || 12,
    garantia_modulos_anos: prazoKit(entrada, "garantia_modulo", /(\d+)\s*ano/i) || 15,
    garantia_inversor_anos: prazoKit(entrada, "garantia_inversor", /(\d+)\s*ano/i) || 10,
    contratada_nome: texto(em.razao || em.fantasia ||
      (empresa === "LUMERIS" ? "LUMERIS ENGENHARIA LTDA" : ""), 200),
    contratada_documento: fmtDoc(em.cnpj),
    contratada_endereco: enderecoDe(em),
    contratada_cep: texto(em.cep, 12),
    contratada_cidade: texto(em.municipio, 80),
    contratada_uf: texto(em.uf, 2).toUpperCase(),
    representante_nome: texto(rep.nome || em.representante_nome || em.responsavel_nome || ant.representante_nome, 200),
    representante_rg: texto(rep.rg || em.representante_rg || ant.representante_rg, 30),
    representante_documento: fmtDoc(rep.cpf || rep.documento || em.representante_cpf || ant.representante_documento),
    representante_endereco: enderecoDe(rep) || texto(em.representante_endereco || ant.representante_endereco, 200),
    representante_cep: texto(rep.cep || em.representante_cep || ant.representante_cep, 12),
    representante_cidade: texto(rep.municipio || rep.cidade || em.representante_cidade || ant.representante_cidade, 80),
    representante_uf: texto(rep.uf || em.representante_uf || ant.representante_uf, 2).toUpperCase(),
    cidade_assinatura: texto(em.municipio || "Sorocaba", 80),
    data: hojeIso(),
  };
  for (const [k, v] of Object.entries(asMap(extra))) {
    if (v === undefined || v === null || v === "" || k === "empresa") continue;
    if (LISTAS.includes(k)) {
      dados[k] = (Array.isArray(v) ? v : String(v).split(/\r?\n/))
        .map((x) => texto(x, 300)).filter(Boolean);
    } else if (k === "valor_total") dados[k] = round2(num(v)) || "";
    else if (["prazo_instalacao_dias", "garantia_servico_meses",
      "garantia_modulos_anos", "garantia_inversor_anos"].includes(k)) {
      dados[k] = Math.trunc(num(v)) || dados[k];
    } else if (k.endsWith("_documento")) dados[k] = fmtDoc(v);
    else if (k.endsWith("_uf")) dados[k] = texto(v, 2).toUpperCase();
    else if (Object.prototype.hasOwnProperty.call(dados, k)) dados[k] = texto(v, 300);
  }
  // a obra é no endereço da conta de energia lida no CRM; sem ela, no endereço do cliente
  const conta = lerConta(o.conta_energia);
  if (conta && conta.logradouro && !dados.instalacao_endereco && !dados.instalacao_cep) {
    dados.instalacao_endereco = texto(enderecoLinha(conta), 200);
    dados.instalacao_cep = texto(conta.cep, 12);
    if (!dados.instalacao_cidade) dados.instalacao_cidade = texto(conta.municipio, 80);
    if (!dados.instalacao_uf) dados.instalacao_uf = texto(conta.uf, 2).toUpperCase();
  }
  if (!dados.instalacao_endereco) dados.instalacao_endereco = dados.contratante_endereco;
  if (!dados.instalacao_cep) dados.instalacao_cep = dados.contratante_cep;
  if (!dados.instalacao_cidade) dados.instalacao_cidade = dados.contratante_cidade;
  if (!dados.instalacao_uf) dados.instalacao_uf = dados.contratante_uf;
  const faltantes = CAMPOS
    .filter(([campo, , obrigatorio]) => obrigatorio &&
      // "nº ___" é o endereço vindo do CEP, ainda sem o número
      (Array.isArray(dados[campo]) ? !dados[campo].length : !dados[campo] || String(dados[campo]).includes("___") ||
        // número no lugar da rua (já saiu um CPF como endereço num contrato assinado)
        (campo.endsWith("_endereco") && !/[a-zà-ú]{3}/i.test(dados[campo]))))
    .map(([campo, rotulo]) => ({ campo, rotulo, pergunta: PERGUNTAS[campo] || `Qual é: ${rotulo}?` }));
  return { dados, faltantes };
}

const romano = (n) => ["", "X", "XX", "XXX", "XL", "L", "LX"][Math.floor(n / 10)] + ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX"][n % 10];
/* Negrito do contrato, como no modelo assinado (29/12/2026): o começo das cláusulas, parágrafos e itens, e tudo o que
 * o sistema preenche. n() marca o trecho; linhas = [[{ t, b }]] é o que o PDF e o Word desenham; texto sai sem marcas. */
const MARCAS = /[\x01\x02]/g;
const n = (v) => { const x = String(v ?? "").replace(MARCAS, ""); return x ? `\x01${x}\x02` : ""; };
const ROTULO = /^(CLÁUSULA (?:[^:]*:|.*$)|Parágrafo [^:]{3,24}:|Item [IVXL]+ ?[-–.]|TESTEMUNHAS:)/;
function linhasMarcadas(tipo, marcado) {
  let x = marcado;
  if (tipo === "titulo") x = n(x);
  // "R$ 10,00 (dez reais)": o parêntese entre dois dados acompanha o negrito
  x = x.replace(/\x02 \(\x01([^\x01\x02]*)\x02\)/g, " ($1)\x02");
  const rot = tipo === "titulo" ? null : x.match(ROTULO);
  if (rot && !/[\x01\x02]/.test(rot[0])) x = n(rot[0]) + x.slice(rot[0].length);
  let b = false;
  return x.split("\n").map((linha) => {
    const partes = [];
    for (const t of linha.split(/([\x01\x02])/)) {
      if (t === "\x01") b = true; else if (t === "\x02") b = false; else if (t) partes.push({ t, b });
    }
    return partes;
  });
}
/* Parágrafos do contrato, fiéis ao modelo enviado. { tipo, texto }:
 * titulo, corpo, item, assinatura. */
function paragrafos(d) {
  const doc = String(d.contratante_documento || "").replace(/\D/g, "");
  const tipoPessoa = doc.length === 14 ? "pessoa Jurídica" : "pessoa Física";
  const docRotulo = doc.length === 14 ? "CNPJ" : "CPF";
  const itens = (Array.isArray(d.itens) ? d.itens : []).map((x, i) => `${i + 1}- ${n(x)};`);
  const pagamento = (Array.isArray(d.pagamento) ? d.pagamento : [])
    .map((x, i) => `Item ${romano(i + 1)}. ${n(x)}`);
  const fornecedor = `${d.fornecedor_nome}` +
    (d.fornecedor_documento ? ` - CNPJ ${d.fornecedor_documento}` : "") +
    (d.fornecedor_endereco ? `, ${d.fornecedor_endereco}` : "") +
    (d.fornecedor_telefone ? ` Telefone: ${d.fornecedor_telefone}` : "");
  const P = [];
  const poe = (tipo, marcado, mais) => P.push({ tipo, texto: marcado.replace(MARCAS, ""), linhas: linhasMarcadas(tipo, marcado), ...mais });
  const titulo = (textoP) => poe("titulo", textoP);
  const corpo = (textoP) => poe("corpo", textoP);
  const item = (textoP) => poe("item", textoP);

  titulo("INSTRUMENTO PARTICULAR DE INSTALAÇÃO E ACOMPANHAMENTO DE SISTEMA FOTOVOLTAICO E OUTRAS AVENÇAS QUE AS PARTES CELEBRAM, EM CARÁTER DEFINITIVO, IRREVOGÁVEL E IRRETRATÁVEL, NA FORMA ABAIXO DESCRITA:");
  corpo("Os signatários, que celebram amigavelmente nas qualidades indicadas neste instrumento, têm entre si ajustados o presente instrumento particular de prestação de serviço, para instalação de sistema fotovoltaico e outras avenças, em caráter definitivo, irrevogável e irretratável, mediante as cláusulas e condições a seguir descritas na presente:");
  corpo(`Pelo presente instrumento particular, de um lado ${n(d.contratante_nome)}, ${tipoPessoa}, inscrito no ${docRotulo} sob nº.${n(d.contratante_documento)}, Localizado em ${n(d.contratante_endereco)}, CEP: ${n(d.contratante_cep)}, no município ${n(d.contratante_cidade)}, no Estado de ${n(d.contratante_uf)}, doravante simplesmente denominado CONTRATANTE e de outro lado, ${n(d.contratada_nome)} empresa individual, inscrito no CNPJ nº ${n(d.contratada_documento)} , com sede na ${n(d.contratada_endereco)}, no Município de ${n(d.contratada_cidade)}, no Estado de ${n(d.contratada_uf)}, CEP: ${n(d.contratada_cep)}, neste ato representada seu proprietário, Sr. ${n(String(d.representante_nome || "").toUpperCase())}, portador da cédula de identidade RG nº ${n(d.representante_rg)} SSP/${n(d.representante_uf || "SP")}, inscrito no CPF/MF nº ${n(d.representante_documento)}, residente e domiciliado na ${n(d.representante_endereco)}, Município de ${n(d.representante_cidade)}, Estado de ${n(d.representante_uf)}, CEP: ${n(d.representante_cep)}, doravante simplesmente denominada ${n("CONTRATADA")} têm entre si justo e acertado o presente ${n("CONTRATO DE PRESTAÇÃO DE SERVIÇOS")}, que se regerá pelas disposições do Código Civil Brasileiro e demais cláusulas:`);
  corpo("CLÁUSULA PRIMEIRA - DO OBJETO: Constitui objeto do presente contrato a prestação de serviços para desenvolvimento de projeto, assessoria de compra e instalação de Sistema Fotovoltaico, cuja finalidade é a produção de energia solar.");
  corpo("Parágrafo primeiro: A contratada após a aquisição pela contratante do sistema de geração de energia fotovoltaica, realizará no local melhor indicado à captação de energia, a instalação do sistema de geração de energia fotovoltaica.");
  corpo(`Parágrafo segundo: A contratada desenvolverá o projeto adequado e instalará para a Contratante – no endereço localizado ${n(d.instalacao_endereco)}, CEP: ${n(d.instalacao_cep)}, no município ${n(d.instalacao_cidade)}, no Estado de ${n(d.instalacao_uf)} o sistema de energia fotovoltaico por ela adquiridos, composto pelos seguintes itens:`);
  itens.forEach(item);
  corpo("Parágrafo terceiro: Os itens acima descritos, caso não disponível no fornecedor eleito pelo Contratante, poderão ser alterados, a critério da Contratada, desde que a potência nominal seja igual ou superior a descrita no item ‘1’.");
  corpo("Parágrafo quarto: Os itens serão entregues pelo fornecedor no endereço do Contratante, cabendo ao fornecedor a responsabilidade.");
  corpo("Parágrafo quinto: Caberá à Contratada o fornecimento de:");
  item("1 - MONITORAMENTO WI-FI;");
  item("2 - PROJETO ELÉTRICO, APROVAÇÃO E HOMOLOGAÇÃO DO PROJETO JUNTO A CONCESSIONÁRIA LOCAL DE ENERGIA;");
  item("3 – MÃO DE OBRA PARA INSTALAÇÃO DO SISTEMA SOLAR ACIMA ESPECIFICADO.");
  corpo(`CLÁUSULA SEGUNDA – DO PRAZO: O prazo para instalação do sistema objeto do presente instrumento é de até ${n(d.prazo_instalacao_dias)} (${n(extensoInteiro(num(d.prazo_instalacao_dias)))}) dias uteis de sol, a contar da data de chegada do kit.`);
  corpo("Parágrafo único: O prazo para instalação do sistema não se confunde com a data de funcionamento, visto que este último depende da aprovação e cumprimento das exigências das concessionárias de serviço.");
  corpo("CLÁUSULA TERCEIRA – DO PRAZO DE GARANTIA DO SERVIÇO E DE FÁBRICA:");
  item(`Item I - A garantia pelo serviço realizado pela Contratada, será de ${n(d.garantia_servico_meses)} (${n(extensoInteiro(num(d.garantia_servico_meses)))}) meses;`);
  item(`Item II - A garantia de ${n(d.garantia_servico_meses)} meses passa a contar da data da efetiva instalação do sistema;`);
  item(`Item III - A garantia dos painéis fotovoltaicos é ofertada pela fabricante, e será de ${n(d.garantia_modulos_anos)} (${n(extensoInteiro(num(d.garantia_modulos_anos)))}) anos, contra defeitos de fabricação;`);
  item(`Item IV - A garantia dos inversores é de ${n(d.garantia_inversor_anos)} (${n(extensoInteiro(num(d.garantia_inversor_anos)).toUpperCase())}) anos, ofertada pela fabricante;`);
  item("Item V – A fabricante resguarda uma capacidade de geração das placas em até 90% da capacidade inicial de produção de energia fotovoltaica;");
  corpo("Parágrafo primeiro: Durante o prazo de garantia supra, a contratada não se responsabilizará/garantirá por serviços de terceiros em seus produtos/instalação, por exemplo, manutenção, adaptação, ampliação.");
  corpo("Parágrafo segundo: A contratante não se responsabilizará/garantirá por danos aos equipamentos e instalações, em razão de caso fortuito e/ou força maior.");
  corpo(`Parágrafo terceiro: A GARANTIA DOS EQUIPAMENTOS SERÁ FORNECIDA DIRETAMENTE PELA FORNECEDORA elegida pelo Contratante, o sistema de energia fotovoltaico por ela adquiridos junto à ${n(fornecedor)}.`);
  corpo(`CLÁUSULA TERCEIRA - DO VALOR E FORMA DE PAGAMENTO: O valor total, incluindo a aquisição do Sistema, o projeto, a mão de obra e assessoria para instalação do produto soma a importância de ${n(brl(d.valor_total))} (${n(valorExtenso(d.valor_total))}), os quais serão pagos, conforme descrito nos itens seguintes:`);
  pagamento.forEach(item);
  if (Array.isArray(d.conta_recebimento) && d.conta_recebimento.length) item(d.conta_recebimento.map(n).join("\n"));
  corpo("Parágrafo primeiro: Os pagamentos a serem realizados pela Contratante em favor da Contratada deverão ser realizados nas datas de vencimento, sob pena de acréscimo de multa não compensatória de 10% (dez por cento) sobre o valor total, juros moratórios de 1% (um por cento) ao mês, correção monetária pelo IPCA, até a data do efetivo pagamento, bem como o vencimento antecipado das parcelas vincendas, quando a inadimplência superar 30 dias.");
  corpo("Parágrafo Segundo: Os pagamentos realizados por intermédio de financiamento bancário deverão ser tratados exclusivamente com os correspondentes bancários ou instituições responsáveis, visto que a atividade da Contratada não se confunde com a das financiadoras, estando impossibilitada de emitir boleto, antecipar pagamento, negociar taxas, etc.");
  corpo("Parágrafo Terceiro: O Contratante autoriza a contrata a repassar o valor necessário para aquisição do produto à fornecedora/distribuidora responsável pela venda do sistema de geração fotovoltaico.");
  corpo("CLÁUSULA QUARTA – DAS OBRIGAÇÕES DA CONTRATADA:");
  corpo("Parágrafo primeiro: A Contratada se obriga a assessorar a compra e instalar o sistema mencionado na " + n("CLÁUSULA PRIMEIRA") + " no " + n("PARÁGRAFO SEGUNDO") + ", observando as normas técnicas.");
  corpo("Parágrafo segundo: Feito o pagamento da entrada, a Contratada procederá com a aquisição dos módulos fotovoltaicos e todos os demais itens necessários para instalação e funcionamento, perante o fornecedor escolhido pela Contratante.");
  corpo("Parágrafo terceiro: A Contratada obriga-se a entregar o sistema instalado em condições de funcionamento no prazo de " + n(d.prazo_instalacao_dias) + " dias uteis de sol, a contar da chegada do kit.");
  corpo("Parágrafo quarto: A entrega do sistema fotovoltaico é de exclusiva reponsabilidade da fornecedora, identificada na " + n("CLÁUSULA TERCEIRA – PARÁGRAFO TERCEIRO") + " e poderá sofrer atrasos em razão de instabilidade no setor produtor, importador, alfandegário.");
  corpo("Parágrafo quinto: A Contratada obriga-se a cumprir todas legislações, civis, comerciais, trabalhistas e fiscais, que lhe são atribuídas pela lei em face de seus subordinados, não havendo qualquer vínculo trabalhista com a Contratante.");
  corpo("Parágrafo sexto: A Contratada deve atender além das obrigações citadas nas cláusulas acima, como também, todas as demais pertinentes a sua atividade, nas esferas municipal, estadual e federal, como alvarás, licenças e demais obrigações.");
  item("Item I – A contratada não se responsabilizará pelo trâmite burocrático no que tange a aprovação do financiamento junto a instituição financeira.");
  corpo("Parágrafo sétimo: É de responsabilidade da Contratante, eventuais custos decorrentes de adaptações que se fizerem necessárias para a conexão, instalação ou operação do SISTEMA DE GERAÇÃO FOTOVOLTAICA, bem como de quaisquer outros custos eventualmente exigidos pela concessionária de distribuição relacionados ao SISTEMA DE MICROGERAÇÃO.");
  corpo("Parágrafo oitavo: A Contratada não será responsável por danos verificados em decorrência de variações de fornecimento de energia elétrica ou da qualidade de referido fornecimento pela concessionária de distribuição de energia local, inclusive os danos causados ao sistema elétrico interno da propriedade, bens móveis e equipamentos da Contratante.");
  corpo("Parágrafo nono: A Contratada não será responsável por eventuais alterações na legislação ou regulamentação vigente que resultem na impossibilidade de compensação de energia elétrica com a concessionária de distribuição local.");
  corpo("Parágrafo décimo: A Contratada não se responsabiliza por eventual negativa da concessionária em substituir o medidor de energia, bem como pela necessidade de alteração de transformadores, poste padrão, disjuntor ou outros itens, que não estejam previstos neste contrato, se limitando a orientar o Contratante quanto aos meios necessários para alcançar o efetivo funcionamento e instalação do sistema de geração de energia.");
  corpo("Parágrafo décimo primeiro: A Contratada não se responsabilizará pelos danos advindos da inclusão de armações e estruturas no telhado em condição diversa daquela sugerida pela Contratada ou seus fornecedores, sendo de total responsabilidade da Contratante todo e qualquer problema proveniente destas alterações.");
  corpo("Parágrafo décimo segundo: A Contratada não se responsabiliza pelo pagamento de contas de energia elétrica no período que ultrapassar o prazo de instalação do sistema de geração fotovoltaico.");
  corpo("CLÁUSULA QUINTA – DAS OBRIGAÇÕES DA CONTRATANTE");
  corpo("Parágrafo Primeiro: Operar o Sistema de Geração Fotovoltaica após a data de instalação em conformidade com as instruções da Contratada.");
  corpo("Parágrafo Segundo: Fornecer procuração em favor da Contratada ou quem esta indicar e toda documentação solicitada, para possibilitar a realização do pedido de homologação do Sistema de Geração Fotovoltaica perante a Concessionária de Energia Elétrica Local, observando as exigências tal como, que a procuração tenha firma reconhecida do titular da conta de energia elétrica, que contenha poderes para representá-lo perante a concessionária de distribuição de energia elétrica e");
  corpo("Parágrafo Terceiro: A Contratante deverá disponibilizar sinal Wi-Fi (internet) no local onde será instalado o inversor, para garantir o funcionamento do monitoramento da geração de energia do SISTEMA DE GERAÇÃO FOTOVOLTAICA, ficando ciente que o serviço de monitoramento somente funcionará se houver sinal Wi-Fi (internet).");
  corpo("Parágrafo quarto: Arcar com os custos relativos ao reforço do telhado e/ou estrutura de suportes às placas do SISTEMA DE GERAÇÃO FOTOVOLTAICA, atendendo às exigências realizadas pela Contratada.");
  corpo("CLÁUSULA SEXTA – DA INFRAÇÃO CONTRATUAL: Em caso de descumprimento de qualquer das cláusulas pactuadas, a parte que der causa ao descumprimento, deverá pagar uma multa de 10% (dez por cento) sobre o valor total do contrato à outra parte.");
  corpo("Parágrafo único: Caso haja necessidade de interpelação judicial para dirimir a questão, a parte que der causa, deverá ainda, arcar com as despesas extrajudiciais ou judiciais dependendo do caso, que serão, exigíveis juntamente com a obrigação não satisfeita, nos termos do artigo 1.533 do Código Civil e artigo 784, do Código de Processo Civil.");
  corpo("CLÁUSULA SÉTIMA – DA RESERVA DE DOMÍNIO E DA RESCISÃO CONTRATUAL: Para garantia do presente contrato entres as partes, transfere-se automaticamente a posse precária dos painéis à Contratante, ficando reservada a propriedade do Sistema de Geração Fotovoltaica à Contratada até o cumprimento efetivo do pagamento.");
  corpo("Parágrafo Primeiro: O contrato poderá ser rescindido:");
  item("Item I – Por qualquer das partes, em caso de descumprimento de qualquer obrigação ou dever contratual pela outra parte, desde que precedida de notificação, por escrito, que tenha conferido à parte inadimplente o prazo de 10 (dez) dias, contados do recebimento, para regularização e inequívoca comprovação do cumprimento.");
  item("Item II – Por qualquer das partes, sem penalidade, antes da data de instalação, em decorrência do não cumprimento ou atraso ocasionado por caso fortuito ou força maior que impeça a continuidade da execução deste contrato por prazo superior a 60 (sessenta) dias.");
  item("Item III – Caso, por qualquer outro motivo que não sejam aqueles inseridos nos incisos “I” e “II” acima descritos, houver desistência de qualquer das partes em dar continuidade a este negócio jurídico, no prazo compreendido entre a assinatura do contrato e a instalação do Sistema de Geração Fotovoltaica, haverá a incidência de multa de 20% (vinte por cento), a ser calculada sobre o valor total do contrato, a ser pago pela parte desistente.");
  item("Item IV– A desistência, operada pela Contratante, pela necessidade de realização de adequações na rede elétrica, não constitui justo motivo para rescisão contratual e implica na incidência de multa de 20% (vinte por cento).");
  corpo("Parágrafo Segundo: A rescisão decorrente de inadimplência da Contratante quanto ao pagamento de uma ou mais parcelas, ocorrida após a instalação do sistema de geração fotovoltaica, implicará na incidência de multa de 30% (trinta por cento) do valor total do contrato e, ainda, responsabilidade pelos custos da remoção do sistema fotovoltaico.");
  corpo("CLÁUSULA OITAVA – DAS DISPOSIÇÕES GERAIS: O não exercício pela Contratante de qualquer dos direitos que lhe asseguram este contrato e a lei não constituirá causa de alteração ou novação das cláusulas e condições do mesmo, bem como não prejudicará o exercício de seus direitos em época subsequente ou em idêntica ocorrência posterior, nem criará direitos para a Contratada que possam ser alegados a qualquer tempo.");
  corpo("Parágrafo primeiro: Toda a correspondência trocada entre as partes, vinculada a este contrato, inclusive avisos, notificações ou intimações de qualquer natureza, será considerada eficazmente entregue desde que comprovada a sua postagem, feita pela parte ou em nome dela por advogado ou Cartório de Registro de Títulos e Documentos, nos Correios, para os endereços mencionados neste contrato. A parte que venha mudar-se no curso do contrato obriga-se a comunicar o novo endereço à outra, imediatamente e por escrito, sob pena de perder todo e qualquer direito de alegar desconhecimento do");
  corpo("Parágrafo segundo: Obrigam-se ao cumprimento de todas as cláusulas constantes deste instrumento, todos os herdeiros e sucessores, no caso de falecimento de qualquer uma das partes.");
  corpo("Parágrafo terceiro: Todo e qualquer ajuste entre as partes, para integrar o presente contrato, deverá ser feita por escrito, em forma de aditivo.");
  corpo("CLÁUSULA NONA – DO FORO: Para as questões oriundas do presente contrato fica eleito desde já o foro da cidade e comarca de Sorocaba, Estado de São Paulo, com renúncia expressa de qualquer outro por mais privilegiado que seja ou venha a ser.");
  // daqui até o fim fica na mesma página: assinatura não sai em folha sem texto do contrato
  poe("corpo", "E, assim, por estarem justos e contratos, assinam o presente instrumento em 03 (três) vias de igual teor e forma, que a seguir vai assinado por 02 (duas) testemunhas presenciais, para que surta seus jurídicos e legais efeitos.", { fecho: true });
  poe("corpo", `${n(d.cidade_assinatura)}, ${n(dataExtenso(d.data))}`, { centro: true });
  poe("assinatura", "____________________________\n" + n("CONTRATANTE"), { centro: true });
  poe("assinatura", "____________________________\n" + n("CONTRATADA"), { centro: true });
  corpo("TESTEMUNHAS:");
  for (let i = 0; i < 2; i++) {
    poe("assinatura", "____________________________\nNome:\nCPF:");
  }
  return P;
}
const textoContrato = (dados) => paragrafos(dados).map((p) => p.texto).join("\n\n");

/* Logo do modelo, no alto à direita de toda página, no tamanho e na
 * posição do cabeçalho do Word (131 x 76 pt, a 11 pt do topo). */
const lerLogo = (d) => fs.readFileSync(path.join(__dirname, "marca", d.empresa === "ILUMINAR" ? "iluminar-claro.png" : "logo-contrato.png"));
// cabe no espaço do cabeçalho sem deformar (largura e altura ficam nos bytes 16 a 23 do PNG)
function caixaLogo(png) {
  const w = png.readUInt32BE(16), h = png.readUInt32BE(20), e = Math.min(LOGO.w / w, LOGO.h / h);
  return { w: Math.round(w * e * 100) / 100, h: Math.round(h * e * 100) / 100 };
}
const LOGO = { w: 131.35, h: 76, topo: 11.2, corpo: 92 };

/* PDF A4 com o mesmo pdf-lib das propostas; texto justificado simples,
 * rodapé com endereço da contratada como no modelo. */
async function gerarPdf(dados, numero, imprimir) {
  const PDFLib = require(path.resolve(__dirname, "../../../public/assets/vendor/pdf-lib.min.js"));
  const doc = await PDFLib.PDFDocument.create();
  const regular = await doc.embedFont(PDFLib.StandardFonts.TimesRoman);
  const bold = await doc.embedFont(PDFLib.StandardFonts.TimesRomanBold);
  const W = 595.28, H = 841.89, margem = 56, largura = W - margem * 2;
  const limpo = (t) => String(t).replace(/[“”]/g, '"').replace(/[‘’]/g, "'")
    .replace(/[–—]/g, "-").replace(/[^\x00-\xFF]/g, "");
  let pagina = doc.addPage([W, H]);
  const png = lerLogo(dados), cx = caixaLogo(png), logo = await doc.embedPng(png);
  let y = H - LOGO.corpo;
  const rodape = () => {
    pagina.drawImage(logo, { x: W - margem - cx.w, y: H - LOGO.topo - (LOGO.h + cx.h) / 2, width: cx.w, height: cx.h });
    const linha = `Endereço: ${dados.contratada_endereco} - Cep: ${dados.contratada_cep} / ${dados.contratada_cidade}-${dados.contratada_uf}`;
    pagina.drawLine({ start: { x: margem, y: 44 }, end: { x: W - margem, y: 44 },
      thickness: 0.5, color: PDFLib.rgb(0.4, 0.4, 0.4) });
    pagina.drawText(limpo(linha).slice(0, 110), { x: margem, y: 32, size: 8,
      font: regular, color: PDFLib.rgb(0.3, 0.3, 0.3) });
    if (numero) pagina.drawText(limpo(`Contrato ${numero}`), { x: margem, y: H - 34,
      size: 8, font: regular, color: PDFLib.rgb(0.3, 0.3, 0.3) });
  };
  rodape();
  // soma letra por letra: a medida da biblioteca desconta o encaixe entre letras (AV, TA), que o desenho não aplica
  const letras = new Map();
  const medir = (t, b, tamanho) => {
    let soma = 0;
    for (const c of t) {
      const k = (b ? "b" : "r") + c;
      if (!letras.has(k)) letras.set(k, (b ? bold : regular).widthOfTextAtSize(c, 1000) / 1000);
      soma += letras.get(k);
    }
    return soma * tamanho;
  };
  // quebra em linhas guardando o negrito de cada pedaço; cada linha = { partes: [{ t, b }], larg, vaos, ultima }
  const quebrar = (partes, tamanho, larguraMax) => {
    const palavras = [[]];
    for (const { t, b } of partes) {
      for (const x of limpo(t).split(/(\s+)/)) {
        if (!x) continue;
        if (/^\s+$/.test(x)) { if (palavras.at(-1).length) palavras.push([]); }
        else palavras.at(-1).push({ t: x, b });
      }
    }
    if (!palavras.at(-1).length) palavras.pop();
    const larg = (ps) => ps.reduce((s0, x) => s0 + medir(x.t, x.b, tamanho), 0);
    const linhas = [];
    let atual = null;
    for (const p of palavras) {
      // o espaço fica em negrito só entre dois pedaços em negrito
      const vao = atual ? { t: " ", b: atual.partes.at(-1).b && p[0].b } : null, soma = atual ? larg([vao, ...p]) : 0;
      if (atual && atual.larg + soma <= larguraMax) { atual.partes.push(vao, ...p); atual.larg += soma; atual.vaos += 1; }
      else { atual = { partes: [...p], larg: larg(p), vaos: 0, ultima: false }; linhas.push(atual); }
    }
    if (atual) atual.ultima = true;
    return linhas;
  };
  const desenhar = (linha, p, x0, larguraMax, tamanho) => {
    const justifica = !linha.ultima && !p.centro && linha.vaos > 0;
    const extra = justifica ? (larguraMax - linha.larg) / linha.vaos : 0;
    let x = p.centro ? x0 + (larguraMax - linha.larg) / 2 : x0;
    const inicio = x, juntas = [];
    for (const q of linha.partes) { const u = juntas.at(-1); if (u && u.b === q.b) u.t += q.t; else juntas.push({ ...q }); }
    pagina.pushOperators(PDFLib.setWordSpacing(extra));
    for (const { t, b } of juntas) {
      const fonte = b ? bold : regular;
      pagina.drawText(t, { x, y, size: tamanho, font: fonte, color: PDFLib.rgb(0, 0, 0) });
      x += medir(t, b, tamanho) + extra * (t.split(" ").length - 1);
    }
    pagina.pushOperators(PDFLib.setWordSpacing(0));
    if (p.tipo === "titulo") pagina.drawLine({ start: { x: inicio, y: y - 1.6 }, end: { x, y: y - 1.6 }, thickness: 0.7, color: PDFLib.rgb(0, 0, 0) });
  };
  const prontos = paragrafos(dados).map((p) => {
    const tamanho = p.tipo === "titulo" ? 11 : 10.5, recuo = p.tipo === "item" ? 18 : 0;
    const linhas = p.linhas.flatMap((partes) => (partes.length ? quebrar(partes, tamanho, largura - recuo) : [null]));
    return { p, tamanho, recuo, linhas, altura: linhas.length * (tamanho + 4) + 8 };
  });
  for (const [i, { p, tamanho, recuo, linhas, altura: propria }] of prontos.entries()) {
    const altura = p.fecho ? prontos.slice(i).reduce((s0, x) => s0 + x.altura, 0) : propria;
    if (y - altura < margem + 14 && altura < H - LOGO.corpo - margem) {
      pagina = doc.addPage([W, H]); y = H - LOGO.corpo; rodape();
    }
    for (const linha of linhas) {
      if (y < margem + 14) { pagina = doc.addPage([W, H]); y = H - LOGO.corpo; rodape(); }
      if (linha) desenhar(linha, p, margem + recuo, largura - recuo, tamanho);
      y -= tamanho + 4;
    }
    y -= 8;
  }
  // aberto para imprimir: o leitor de PDF já abre a janela de impressão
  if (imprimir) doc.catalog.set(PDFLib.PDFName.of("OpenAction"), doc.context.obj({ Type: "Action", S: "Named", N: "Print" }));
  return Buffer.from(await doc.save());
}

/* DOCX editável mínimo (fflate já é dependência do projeto), mesmo
 * texto do PDF, para ajuste fino antes de assinar. */
function gerarDocx(dados, numero) {
  const { zipSync, strToU8 } = require("fflate");
  const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;")
    .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const fonteXml = '<w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>';   // a mesma do PDF
  const ps = paragrafos(dados), fecho = ps.findIndex((p) => p.fecho);
  const corpoXml = ps.map((p, ip) => {
    const junto = ip >= fecho && ip < ps.length - 1 ? "<w:keepNext/>" : "";
    const recuo = p.tipo === "item" ? '<w:ind w:left="360"/>' : "";
    // quebra de linha dentro do parágrafo (conta, assinatura) não pode esticar: alinhado à esquerda
    const alinhamento = p.centro ? '<w:jc w:val="center"/>' : `<w:jc w:val="${p.linhas.length > 1 ? "left" : "both"}"/>`;
    const runs = p.linhas.map((partes, i) => (i ? "<w:r><w:br/></w:r>" : "") + partes.map(({ t, b }) =>
      `<w:r><w:rPr>${fonteXml}${b ? "<w:b/>" : ""}<w:sz w:val="21"/>${p.tipo === "titulo" ? '<w:u w:val="single"/>' : ""}</w:rPr>` +
      `<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`).join("")).join("");
    return `<w:p><w:pPr>${junto}<w:keepLines/><w:spacing w:after="160"/>${recuo}${alinhamento}</w:pPr>${runs}</w:p>`;
  }).join("");
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>` +
    corpoXml +
    `<w:sectPr><w:headerReference w:type="default" r:id="rId1"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1843" w:right="1134" w:bottom="1134" w:left="1134" w:header="224" w:footer="421" w:gutter="0"/></w:sectPr>` +
    `</w:body></w:document>`;
  const png = lerLogo(dados), cx = caixaLogo(png), nomeLogo = dados.empresa === "ILUMINAR" ? "Iluminar" : "Lumeris Engenharia";
  const emu = (pt) => Math.round(pt * 12700);
  const headerXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
    `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    // o ID fica no alto à esquerda, na altura do logo, como no PDF
    `${numero ? `<w:p><w:pPr><w:framePr w:w="4800" w:wrap="around" w:vAnchor="page" w:hAnchor="margin" w:x="1" w:y="560"/><w:spacing w:after="0"/></w:pPr><w:r><w:rPr>${fonteXml}<w:sz w:val="16"/></w:rPr><w:t xml:space="preserve">${esc(`Contrato ${numero}`)}</w:t></w:r></w:p>` : ""}` +
    `<w:p><w:pPr><w:spacing w:after="0"/><w:jc w:val="right"/></w:pPr><w:r><w:drawing>` +
    `<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${emu(cx.w)}" cy="${emu(cx.h)}"/><wp:docPr id="1" name="Logo" descr="${nomeLogo}"/>` +
    `<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr>` +
    `<pic:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${emu(cx.w)}" cy="${emu(cx.h)}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p></w:hdr>`;
  const relDe = (tipo, alvo) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/${tipo}" Target="${alvo}"/></Relationships>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>` +
    `<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>` +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  return Buffer.from(zipSync({
    "[Content_Types].xml": strToU8(contentTypes),
    "_rels/.rels": strToU8(rels),
    "word/document.xml": strToU8(documentXml),
    "word/_rels/document.xml.rels": strToU8(relDe("header", "header1.xml")),
    "word/header1.xml": strToU8(headerXml),
    "word/_rels/header1.xml.rels": strToU8(relDe("image", "media/logo.png")),
    "word/media/logo.png": new Uint8Array(png),
  }, { level: 6 }));
}

/* ------------------------------------------------------------ banco */
/* O cadastro ligado à oportunidade costuma ter só o nome. O que falta
 * (documento, endereço, contato) é procurado no resto do sistema: outros
 * cadastros e notas emitidas do MESMO cliente. Só completa o vazio, e só
 * com certeza de quem é: mesmo CPF/CNPJ, ou mesmo nome completo (três
 * palavras ou mais, ou o mesmo telefone) com um único documento. */
const ENDERECO = ["cep", "logradouro", "numero", "complemento", "bairro", "municipio", "cod_municipio", "uf"];
const digitos = (v) => String(v == null ? "" : v).replace(/\D/g, "");
const chaveNome = (v) => String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toUpperCase().trim().split(/\s+/).join(" ");
async function completarCliente(tom, op) {
  const base = { ...tom };
  const nome = chaveNome(base.nome || (op && op.cliente_nome));
  if (!base.cpf_cnpj && op && op.cpf_cnpj) base.cpf_cnpj = op.cpf_cnpj;
  const falta = () => !digitos(base.cpf_cnpj) || !base.logradouro || !base.cep;
  if (!falta() || !nome) return { cliente: base, fonte: null };
  const fone = digitos(base.telefone || (op && op.telefone)).slice(-8);
  const doc = digitos(base.cpf_cnpj);
  const mesmo = (c) => {
    const d = digitos(c.cpf_cnpj);
    if (doc && d) return doc === d;
    if (chaveNome(c.nome) !== nome) return false;
    return nome.split(" ").length >= 3 || (fone.length === 8 && digitos(c.telefone).slice(-8) === fone);
  };
  const achados = [];
  for (const t of await all("SELECT id, nome, cpf_cnpj, dados FROM fiscal_tomadores ORDER BY atualizado_em DESC")) {
    if (op && String(t.id) === String(op.cliente_id)) continue;
    const c = { ...jsonMapa(t.dados), nome: t.nome, cpf_cnpj: t.cpf_cnpj };
    if (mesmo(c)) achados.push([c, "outro cadastro do mesmo cliente"]);
  }
  for (const n of await all("SELECT tomador FROM fiscal_notas WHERE tomador IS NOT NULL ORDER BY id DESC").catch(() => [])) {
    const c = jsonMapa(n.tomador);
    if (mesmo(c)) achados.push([c, "nota fiscal emitida para ele"]);
  }
  // dois documentos diferentes com o mesmo nome: não dá para saber qual é
  if (new Set(achados.map(([c]) => digitos(c.cpf_cnpj)).filter(Boolean)).size > 1) return { cliente: base, fonte: null };
  const usadas = new Set();
  for (const [c, fonte] of achados) {
    if (!digitos(base.cpf_cnpj) && digitos(c.cpf_cnpj)) { base.cpf_cnpj = c.cpf_cnpj; usadas.add(fonte); }
    // endereço entra inteiro de uma fonte só, nunca rua de uma e CEP de outra
    if (!base.logradouro && c.logradouro && (!digitos(base.cep) || digitos(base.cep) === digitos(c.cep))) {
      for (const k of ENDERECO) base[k] = c[k] || "";
      usadas.add(fonte);
    }
    for (const k of ["telefone", "email"]) if (!base[k] && c[k]) base[k] = c[k];
  }
  return { cliente: base, fonte: usadas.size ? [...usadas].join(" e ") : null };
}
/* Fornecedores do cadastro (Estoque › Fornecedores) para escolher no
 * contrato; o endereço vem da consulta do CNPJ na tela. */
async function fornecedoresContrato() {
  return all(`SELECT id, nome, fantasia, cnpj, telefone FROM estoque_fornecedores
    WHERE COALESCE(ativo,1)<>0 AND COALESCE(cnpj,'')<>'' ORDER BY lower(nome), id`);
}
async function clienteDaOportunidade(op) {
  let tom = {};
  if (op && op.cliente_id) {
    const t0 = await one("SELECT nome, cpf_cnpj, codigo_lumeris, dados FROM fiscal_tomadores WHERE id=$1",
      [op.cliente_id]);
    if (t0) tom = { ...jsonMapa(t0.dados), nome: t0.nome, cpf_cnpj: t0.cpf_cnpj, codigo_lumeris: t0.codigo_lumeris };
  }
  return completarCliente(tom, op);
}
async function contextoContrato(precId) {
  const prec = await one("SELECT * FROM precificacoes WHERE id=$1", [precId]);
  if (!prec) throw new ApiError("Proposta não encontrada.");
  prec.entrada = jsonMapa(prec.entrada);
  prec.resultado = jsonMapa(prec.resultado);
  const modelo = require("./proposta-modelos")
    .normalizarModelo(asMap(prec.entrada).modelo) || "LE";
  if (modelo !== "LE") {
    throw new ApiError(`O modelo de contrato enviado é de instalação (LE); ` +
      `a proposta ${modelo} ainda não tem modelo de contrato próprio.`);
  }
  // mesmos equipamentos que saem no PDF da proposta
  prec.entrada = { ...asMap(prec.entrada), kit_snap: await require("./kits-homologacoes").equipamentosDaProposta(prec.entrada) };
  const op = prec.oportunidade_id ? await one(
    "SELECT * FROM crm_oportunidades WHERE id=$1", [prec.oportunidade_id]) : null;
  const { cliente, fonte } = await clienteDaOportunidade(op);
  const empresa = String((op && op.empresa) || prec.empresa || "LUMERIS").toUpperCase();
  let emp = {};
  const fe = await one("SELECT dados FROM fiscal_empresas WHERE empresa=$1",
    [empresa]).catch(() => null);
  if (fe) emp = jsonMapa(fe.dados);
  const anterior = await one(
    `SELECT c.dados FROM contratos c JOIN precificacoes p ON p.id=c.precificacao_id
     WHERE COALESCE(NULLIF(c.dados::jsonb->>'empresa',''),NULLIF(p.empresa,''),'LUMERIS')=$1 AND c.precificacao_id<>$2
     ORDER BY c.atualizado_em DESC LIMIT 1`,
    [empresa, precId]).catch(() => null);
  return { prec, op, empresa, tom: cliente, fonteCliente: fonte, emp, config: await configContrato(),
    anterior: anterior ? jsonMapa(anterior.dados) : {} };
}
/* O contrato leva o ID do projeto (29/12/2026, pedido do usuário), o mesmo da pasta: o da venda, o da oportunidade ou o
 * da proposta. Lido na hora, para acompanhar quando o ID é corrigido. Segunda proposta do mesmo projeto: "LE 1-12-26 (2)".
 * Sem ID nenhum, fica o CTR-0001-MM-AA. */
const RE_ID_PROJETO = /^[A-Z]{2,4}[\s-]*\d+-\d{1,2}-\d{2,4}$/i;
async function numeroDoContrato(q, precId, contratoId, reserva) {
  const r = await q.one(`SELECT p.numero_proposta, p.oportunidade_id, o.numero,
      (SELECT v.id_projeto FROM vendas v WHERE v.oportunidade_id=o.id AND v.id_projeto IS NOT NULL ORDER BY v.id DESC LIMIT 1) AS vendido
    FROM precificacoes p LEFT JOIN crm_oportunidades o ON o.id=p.oportunidade_id WHERE p.id=$1`, [precId]);
  const id = r && [r.vendido, r.numero, r.numero_proposta].map((x) => String(x || "").trim()).find((x) => RE_ID_PROJETO.test(x));
  if (!id) return reserva;
  const antes = r.oportunidade_id ? num((await q.one("SELECT COUNT(*) AS n FROM contratos c JOIN precificacoes p ON p.id=c.precificacao_id WHERE p.oportunidade_id=$1 AND c.id<$2",
    [r.oportunidade_id, contratoId])).n) : 0;
  return antes ? `${id} (${antes + 1})` : id;
}
async function contratoSalvo(precId) {
  const r = await one("SELECT * FROM contratos WHERE precificacao_id=$1", [precId])
    .catch(() => null);
  if (!r) return null;
  return { ...r, numero: await numeroDoContrato({ one }, precId, r.id, r.numero), dados: jsonMapa(r.dados) };
}
async function previaContrato(precId, extra) {
  const ctx = await contextoContrato(precId);
  const salvo = await contratoSalvo(precId);
  let base = salvo && !extra ? salvo.dados : null;
  // a empresa mudou depois de gerar: o que é dela vem de novo do cadastro
  if (base && base.empresa && base.empresa !== ctx.empresa) {
    base = Object.fromEntries(Object.entries(base).filter(([k]) => !/^(contratada_|representante_|conta_recebimento|cidade_assinatura)/.test(k)));
  }
  const { dados, faltantes } = montarDados({ ...ctx, extra: { ...(base || {}), ...asMap(extra) } });
  // cadastro para completar na própria tela; o documento só vai se nenhum outro cadastro já o tem
  const cid = ctx.op && ctx.op.cliente_id;
  const docCli = digitos(ctx.tom.cpf_cnpj);
  const outro = cid && docCli ? await one(
    "SELECT id FROM fiscal_tomadores WHERE cpf_cnpj=$1 AND id<>$2", [docCli, cid]) : null;
  const cliente = cid ? { ...ctx.tom, id: cid, ...(outro ? { cpf_cnpj: "" } : {}) } : null;
  const contas = ctx.config.contas.filter((c) => c.empresa === ctx.empresa)
    .map((c) => ({ nome: [c.banco, c.conta && `conta ${c.conta}`].filter(Boolean).join(" · "), linhas: linhasConta({ ...c, documento: fmtDoc(c.documento) }) }));
  return { dados, faltantes, contas, empresa: ctx.empresa, empresa_proposta: String(ctx.prec.empresa || ctx.empresa).toUpperCase(), cliente, fonte_cliente: ctx.fonteCliente, campos: CAMPOS.map(([campo, rotulo, obrigatorio]) =>
      ({ campo, rotulo, obrigatorio })),
    contrato: salvo ? { id: salvo.id, numero: salvo.numero, status: salvo.status,
      atualizado_em: salvo.atualizado_em } : null,
    proposta: { id: ctx.prec.id, cliente: ctx.prec.cliente,
      numero_proposta: ctx.prec.numero_proposta || null,
      oportunidade_id: ctx.prec.oportunidade_id || null } };
}
/* Salva (ou regera) o contrato da proposta: um por proposta, com o ID do
 * projeto; regerar atualiza os dados e acompanha o ID corrigido. */
async function salvarContrato(precId, extra, quem) {
  const ctx = await contextoContrato(precId);
  const { dados, faltantes } = montarDados({ ...ctx, extra });
  if (faltantes.length) {
    const e = new ApiError("Faltam dados do contrato: " +
      faltantes.map((f) => f.rotulo).join("; ") + ".");
    e.faltantes = faltantes;
    throw e;
  }
  const agora = new Date().toISOString();
  return transacao(async (tx) => {
    // o índice do banco não aceita dois contratos com o mesmo número: se outro já usa, fica a reserva
    const numerar = async (id, reserva) => {
      const numero = await numeroDoContrato(tx, precId, id, reserva);
      const livre = !(await tx.one("SELECT 1 AS ok FROM contratos WHERE numero=$1 AND id<>$2", [numero, id]));
      await tx.query("UPDATE contratos SET numero=$1 WHERE id=$2", [livre ? numero : reserva, id]);
      return numero;
    };
    const existente = await tx.one(
      "SELECT id, numero FROM contratos WHERE precificacao_id=$1", [precId]);
    if (existente) {
      await tx.query(
        "UPDATE contratos SET dados=$1, valor=$2, cliente_nome=$3, atualizado_em=$4 WHERE id=$5",
        [JSON.stringify(dados), dados.valor_total, dados.contratante_nome, agora, existente.id]);
      return { id: existente.id, numero: await numerar(existente.id, existente.numero), dados };
    }
    const r = await tx.one(
      "INSERT INTO contratos (precificacao_id, oportunidade_id, cliente_id, cliente_nome, " +
      "modelo, dados, valor, status, criado_por, criado_em, atualizado_em) " +
      "VALUES ($1,$2,$3,$4,'LE',$5,$6,'GERADO',$7,$8,$8) RETURNING id",
      [precId, ctx.prec.oportunidade_id || null,
        ctx.op && ctx.op.cliente_id ? ctx.op.cliente_id : null,
        dados.contratante_nome, JSON.stringify(dados), dados.valor_total,
        texto(quem, 120) || null, agora]);
    const reserva = `CTR-${String(r.id).padStart(4, "0")}-${dados.data.slice(5, 7)}-${dados.data.slice(2, 4)}`;
    return { id: r.id, numero: await numerar(r.id, reserva), dados };
  });
}
async function arquivoContrato(precId, formato, imprimir) {
  const salvo = await contratoSalvo(precId);
  if (!salvo) throw new ApiError("Gere o contrato antes de baixar o arquivo.");
  const nomeBase = `Contrato ${salvo.numero} - ${salvo.cliente_nome || ""}`
    .replace(/[\\/:*?"<>|]+/g, "-").slice(0, 120);
  if (formato === "docx") {
    return { contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      nome: nomeBase + ".docx", buffer: gerarDocx(salvo.dados, salvo.numero) };
  }
  return { contentType: "application/pdf", nome: nomeBase + ".pdf", abrir: !!imprimir,
    buffer: await gerarPdf(salvo.dados, salvo.numero, imprimir) };
}
/* O que falta para o contrato, por etapa do CRM (só os nomes dos campos). Antes da proposta, confere só o cliente. */
const ETAPA = [[/^contratante_/, "dados"], [/^instalacao_/, "arquivos"], [/^(contratada|representante)_/, "config"], [/./, "precificacao"]];
async function faltasDoContrato(opId) {
  const op = await one("SELECT * FROM crm_oportunidades WHERE id=$1", [opId]);
  if (!op) throw new ApiError("Oportunidade não encontrada.", 404);
  const props = await all("SELECT id, entrada FROM precificacoes WHERE oportunidade_id=$1 ORDER BY id DESC", [opId]);
  const le = props.find((p) => (require("./proposta-modelos").normalizarModelo(jsonMapa(p.entrada).modelo) || "LE") === "LE");
  let r;
  if (le) r = await previaContrato(le.id);
  else {
    const { cliente } = await clienteDaOportunidade(op);
    r = montarDados({ op, tom: cliente, prec: { cliente: op.cliente_nome } });
    r.faltantes = r.faltantes.filter((f) => f.campo.startsWith("contratante_"));
  }
  const nomes = new Set(r.faltantes.map((f) => f.campo));
  return { proposta: !!le, contrato: (r.contrato && r.contrato.numero) || null, faltas: r.faltantes
    // sem conta de energia, o local da obra acompanha o endereço do cliente: não cobra duas vezes
    .filter((f) => !(f.campo.startsWith("instalacao_") && nomes.has(f.campo.replace("instalacao_", "contratante_"))))
    .map((f) => ({ etapa: ETAPA.find(([re]) => re.test(f.campo))[1], rotulo: f.rotulo.replace(/ \(.*\)$/, "") })) };
}
/* Proposta LE mais recente do cliente (nome ou ID L001), para o
 * Lumerinho achar o que contratar sem chutar entre várias. */
async function propostaLeDoCliente(termo) {
  let nome = texto(termo, 200);
  try {
    const cli = await require("./cliente-codigo").clientePorCodigo(all, nome);
    if (cli && cli.nome) nome = cli.nome;
  } catch { /* vale o nome dito */ }
  const rows = await all(
    `SELECT p.id, p.cliente, p.numero_proposta, p.preco, p.criado_em, p.entrada
     FROM precificacoes p WHERE p.cliente ILIKE $1 ORDER BY p.id DESC LIMIT 20`,
    ["%" + nome.replace(/[%_]/g, "") + "%"]);
  const les = rows.filter((r) => {
    const modelo = require("./proposta-modelos")
      .normalizarModelo(asMap(jsonMapa(r.entrada)).modelo) || "LE";
    return modelo === "LE";
  });
  return { nome, propostas: les };
}

module.exports = { CAMPOS, montarDados, paragrafos, textoContrato, gerarPdf,
  gerarDocx, numeroDoContrato, valorNoContrato, valorExtenso, previaContrato, salvarContrato, arquivoContrato,
  propostaLeDoCliente, fornecedoresContrato, completarCliente, faltasDoContrato };
