"use strict";
// Fase 3 — Fiscal: regras puras (sem banco e sem arquivo).
// Porte de fiscal/FiscalRegras.java + trechos puros de FiscalProdutos.java
// (limpar/resolver/pendencias/aliqIcmsOperacao/padraoPisCofins) da
// Aplicação 2. Usado por fiscal.js.
//
// NÃO copia CADASTRO_NOTAS do Java (CNPJ/endereço/e-mails reais das
// empresas): a configuração fiscal começa vazia e as pendências aparecem
// até preencher em Configuração fiscal (decisão registrada no relatório).
const { truthy, ou, s, str, num, asList, asMap } = require("./_util");

const EMPRESAS = ["ILUMINAR", "LUMERIS"];
const SERVICOS = ["nfse", "nfe", "recebimento"];
const STATUS = {
  rascunho: "Rascunho", pronta: "Pronta para emitir", enviada: "Enviada (aguardando)",
  autorizada: "Autorizada", emitida_fora: "Emitida no site", rejeitada: "Rejeitada",
  cancelada: "Cancelada",
};
const EMITIDAS = ["autorizada", "emitida_fora"];
const ABERTAS = ["rascunho", "pronta", "rejeitada"];
const MANIFESTACOES = {
  pendente: "Sem manifestação", ciencia: "Ciência da operação", confirmada: "Confirmada",
  desconhecida: "Desconhecida", nao_realizada: "Operação não realizada",
};
const PROVEDORES = {
  manual: { nome: "Sem integração (emitir no site e registrar aqui)", servicos: ["nfse", "nfe"], precisa: [] },
  sorocaba: { nome: "Prefeitura de Sorocaba – web service da NFS-e", servicos: ["nfse"], precisa: ["certificado"], padrao: "municipal" },
  nacional: { nome: "NFS-e Padrão Nacional (Sefin / ADN)", servicos: ["nfse", "recebimento"], precisa: ["certificado"], padrao: "nacional" },
  sefaz: { nome: "SEFAZ direto (NF-e e Distribuição DF-e)", servicos: ["nfe", "recebimento"], precisa: ["certificado"] },
  focus: { nome: "Focus NFe", servicos: ["nfse", "nfe", "recebimento"], precisa: ["token"], webhook: true },
  nfeio: { nome: "NFE.io", servicos: ["nfse", "nfe", "recebimento"], precisa: ["token"], webhook: true },
  plugnotas: { nome: "PlugNotas (TecnoSpeed)", servicos: ["nfse", "nfe"], precisa: ["token"], webhook: true },
  qive: { nome: "Qive (antigo Arquivei)", servicos: ["recebimento"], precisa: ["token"], webhook: true },
  sieg: { nome: "SIEG", servicos: ["recebimento"], precisa: ["token"], webhook: true },
  xml: { nome: "Importar XML (manual / e-mail)", servicos: ["recebimento"], precisa: [] },
};
const PADRAO_EMPRESA = {
  ILUMINAR: { regime: "Lucro Real", crt: "3", nfse_padrao: "municipal", nfse_aliq_iss: 5.0, retencoes: {} },
  LUMERIS: { regime: "Simples Nacional", crt: "1", nfse_padrao: "nacional", nfse_aliq_iss: 0.0, retencoes: {} },
};
const CAMPOS_EMPRESA = ["razao", "fantasia", "cnpj", "ie", "im", "regime", "crt", "cnae", "cep",
  "logradouro", "numero", "complemento", "bairro", "municipio", "cod_municipio", "uf", "telefone", "email", "ambiente",
  "nfse_padrao", "nfse_serie", "nfse_proximo", "nfse_cod_servico", "nfse_cod_trib_nacional", "nfse_aliq_iss",
  "nfse_descricao", "cadastro_rev", "nfe_operacoes", "nfe_serie", "nfe_proximo", "nfe_natureza", "nfe_cfop_dentro", "nfe_cfop_fora", "nfe_cst",
  "nfe_aliq_icms", "nfe_p_cred_sn", "nfse_p_tot_trib_sn", "retencoes", "cbs_pct", "ibs_pct", "ciencia_auto", "emitir_sistema",
  "ibs_cbs_por_fora", "cbs_pct_2027", "sn_p_cbs", "sn_p_ibs", "sn_cativ", "nfe_contingencia", "difal_uf", "pis_cofins_saldo"];

// Py.round / f"{x:.Nf}" do Python: arredonda o valor binário EXATO do double,
// empate meio-para-par. A versão anterior multiplicava por 10^casas antes e
// errava casos como round(8000.005, 2), que no Python (notebook) dá 8000.01.
function pyFmt(x, casas = 0) {
  const v = Number(x);
  if (!Number.isFinite(v)) return String(v);
  if (v === 0) return (0).toFixed(casas);
  const neg = v < 0;
  const exato = Math.abs(v).toFixed(Math.min(100, casas + 60));
  const [int, frac = ""] = exato.split(".");
  const manter = frac.slice(0, casas), resto = frac.slice(casas);
  let subir;
  if (resto[0] > "5") subir = true;
  else if (resto[0] < "5") subir = false;
  else if (/[1-9]/.test(resto.slice(1))) subir = true;
  else subir = Number((casas ? manter : int).slice(-1)) % 2 === 1;
  let txt = (BigInt(int + manter) + (subir ? 1n : 0n)).toString().padStart(casas + 1, "0");
  txt = casas ? `${txt.slice(0, -casas)}.${txt.slice(-casas)}` : txt;
  return (neg && /[1-9]/.test(txt) ? "-" : "") + txt;
}
function pyRound(v, casas = 0) {
  return Number(pyFmt(v, casas)) + 0.0;
}
const r2 = (v) => pyRound(v + 0.0, 2);
const dig = (v) => s(v).replace(/\D/g, "");
const vazio = (x) => x === null || x === undefined || x === "";
const up = (x) => s(x).toUpperCase();
const corta = (x, n) => s(x).slice(0, n);
const fatia = (x, a, b) => s(x).slice(a, b === undefined ? undefined : b);
const ascii = (x) => s(x).normalize("NFKD").replace(/[^\x00-\x7F]/g, "");
// F.title: título palavra a palavra (Python str.title aproximado).
function title(o) {
  return s(o).toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
}
// F.g: %g do Python (6 dígitos significativos).
function g(x) {
  if (!Number.isFinite(x)) return String(x);
  if (x === 0) return "0";
  const exp = Math.floor(Math.log10(Math.abs(x)));
  if (exp < -4 || exp >= 6) {
    const m = x / 10 ** exp;
    return `${parseFloat(m.toPrecision(6))}e${exp < 0 ? "-" : "+"}${String(Math.abs(exp)).padStart(2, "0")}`;
  }
  return String(parseFloat(x.toPrecision(6)));
}
const cat = (x) => up(ascii(x).trim());

// ------------------------------------------------------------------ DIFAL
const DIFAL_SUGERIDO = {
  AC: [19, 0], AL: [19, 1], AM: [20, 0], AP: [18, 0], BA: [20.5, 0], CE: [20, 0], DF: [20, 0],
  ES: [17, 0], GO: [19, 0], MA: [23, 0], MG: [18, 0], MS: [17, 0], MT: [17, 0], PA: [19, 0],
  PB: [20, 0], PE: [20.5, 0], PI: [22.5, 0], PR: [19.5, 0], RJ: [20, 2], RN: [20, 0], RO: [19.5, 0],
  RR: [20, 0], RS: [17, 0], SC: [17, 0], SE: [19, 1], TO: [20, 0],
};
function difalUf(cfg, ufo) {
  const uf = up(ufo);
  const sug = DIFAL_SUGERIDO[uf] || [0, 0];
  const conf = asMap(asMap(cfg.difal_uf)[uf]);
  return {
    uf,
    interna: !vazio(conf.interna) ? num(conf.interna) : sug[0],
    fcp: !vazio(conf.fcp) ? num(conf.fcp) : sug[1],
    base_dupla: truthy(conf.base_dupla), confirmada: truthy(conf.confirmada),
  };
}
function difalItem(base, aliqInter, d) {
  const inter = num(aliqInter), interna = num(d.interna), fcp = num(d.fcp);
  const bDest = truthy(d.base_dupla)
    ? pyRound((base - base * inter / 100) / (1 - (interna + fcp) / 100), 2)
    : pyRound(base, 2);
  const vDest = pyRound(Math.max(bDest * interna / 100 - base * inter / 100, 0), 2);
  return {
    vBCUFDest: bDest, pFCPUFDest: fcp, pICMSUFDest: interna, pICMSInter: inter,
    vFCPUFDest: pyRound(bDest * fcp / 100, 2), vICMSUFDest: vDest,
  };
}

// ------------------------------------------------------------------ IBS/CBS por ano
const ANO_COBRANCA = 2027;
const CBS_PROVISORIA = 11.2;
function aliquotasIbsCbs(cfg, dataIso) {
  const ano = dataIso ? Number(String(dataIso).slice(0, 4)) : new Date().getFullYear();
  const simples = s(cfg.crt) === "1";
  const porFora = truthy(cfg.ibs_cbs_por_fora);
  const out = {
    ano, teste: ano < ANO_COBRANCA, provisoria: false, simples_das: false,
    cobrado: false, pis_cofins: ano < ANO_COBRANCA,
  };
  if (ano < ANO_COBRANCA) {
    out.cbs = !vazio(cfg.cbs_pct) ? num(cfg.cbs_pct) : 0.9;
    out.ibs_uf = !vazio(cfg.ibs_pct) ? num(cfg.ibs_pct) : 0.1;
    out.ibs_mun = 0.0;
  } else {
    const informada = !vazio(cfg.cbs_pct_2027) ? num(cfg.cbs_pct_2027) : 0.0;
    out.cbs = informada !== 0 ? informada : CBS_PROVISORIA;
    out.ibs_uf = 0.05;
    out.ibs_mun = 0.05;
    out.provisoria = informada === 0;
    out.futuro = ano > 2028;
    if (simples && !porFora) {
      out.simples_das = true;
      out.sn_cbs = num(cfg.sn_p_cbs);
      out.sn_ibs = num(cfg.sn_p_ibs);
    } else out.cobrado = true;
  }
  out.ibs = pyRound(num(out.ibs_uf) + num(out.ibs_mun), 4);
  return out;
}
const b = (a, k) => truthy(a[k]);
const CST_PIS_COFINS_EXTINTO = "08";
function pisCofinsItem(item, pad, a, simples) {
  if (!b(a, "pis_cofins") && !simples)
    return [CST_PIS_COFINS_EXTINTO, 0.0, CST_PIS_COFINS_EXTINTO, 0.0];
  const doi = (k) => (!vazio(item[k]) ? item[k] : pad[k]);
  const pc = dig(doi("pis_cst")), cc = dig(doi("cofins_cst"));
  return [pc === "" ? "49" : pc, num(doi("pis_aliq")), cc === "" ? "49" : cc, num(doi("cofins_aliq"))];
}
const valorPc = (base, cst, aliq) =>
  ["04", "05", "06", "07", "08", "09"].includes(cst) ? 0.0 : pyRound(base * aliq / 100, 2);

function destinoNfe(nota, cfg) {
  const t = asMap(nota.tomador);
  const op = nota.servico != null ? operacaoDaNota(nota, cfg) : { tp: 1, fin: 1 };
  return {
    uf: ou(ou(t.uf, cfg.uf), "SP"),
    ind_ie: truthy(t.ind_ie) ? str(t.ind_ie) : "9",
    saida: Number(op.tp) === 1 && Number(op.fin) === 1,
  };
}
function temDifal(cfg, destino) {
  if (!destino || Object.keys(destino).length === 0 || s(cfg.crt) === "1" || !truthy(destino.saida)) return false;
  return up(ou(destino.uf, "SP")) !== up(ou(cfg.uf, "SP")) && s(ou(destino.ind_ie, "9")) === "9";
}
function itensNfe(itens, frete0, desc0, cfg, dataIso, pad, destino) {
  const a = aliquotasIbsCbs(cfg, dataIso);
  const simples = s(cfg.crt) === "1";
  if (!pad) {
    pad = {
      pis_cst: simples ? "49" : "01", pis_aliq: simples ? 0.0 : 1.65,
      cofins_cst: simples ? "49" : "01", cofins_aliq: simples ? 0.0 : 7.6,
    };
  }
  const frete = num(frete0), desc = num(desc0);
  const difal = temDifal(cfg, destino);
  const destUf = difal ? difalUf(cfg, destino.uf) : null;
  let totalProd = 0;
  for (const i of itens) totalProd += pyRound(num(i.qtd) * num(i.v_unit), 2);
  if (totalProd === 0) totalProd = 1;
  let restoF = frete, restoD = desc;
  const out = [];
  itens.forEach((i, idx) => {
    const k = idx + 1;
    const vprod = pyRound(num(i.qtd) * num(i.v_unit), 2);
    const vf = k < itens.length ? pyRound(frete * vprod / totalProd, 2) : pyRound(restoF, 2);
    const vd = k < itens.length ? pyRound(desc * vprod / totalProd, 2) : pyRound(restoD, 2);
    restoF -= vf; restoD -= vd;
    const cst = dig(i.cst);
    const bcIcms = pyRound(vprod + vf - vd, 2);
    const vicms = (!simples && cst === "00") ? pyRound(bcIcms * num(i.aliq_icms) / 100, 2) : 0.0;
    const pc = pisCofinsItem(i, pad, a, simples);
    const vpis = valorPc(vprod - vd, pc[0], pc[1]);
    const vcof = valorPc(vprod - vd, pc[2], pc[3]);
    let dif = null;
    if (difal && cst === "00" && num(i.aliq_icms) > 0) dif = difalItem(bcIcms, i.aliq_icms, destUf);
    const vDif = dif ? num(dif.vICMSUFDest) + num(dif.vFCPUFDest) : 0.0;
    const base = pyRound(vprod + vf - vd - (b(a, "teste") ? 0 : vicms + vpis + vcof + vDif), 2);
    const x = {
      vprod, vf, vd, bc_icms: bcIcms, icms: vicms, pis: vpis, cofins: vcof,
      pis_cst: pc[0], pis_aliq: pc[1], cofins_cst: pc[2], cofins_aliq: pc[3],
      base_ibs_cbs: base, ibs_uf: 0.0, ibs_mun: 0.0, cbs: 0.0, sn_ibs: 0.0, sn_cbs: 0.0, difal: dif,
    };
    if (b(a, "simples_das")) {
      const receita = pyRound(vprod + vf - vd, 2);
      x.base_ibs_cbs = receita;
      x.sn_ibs = pyRound(receita * num(a.sn_ibs) / 100, 2);
      x.sn_cbs = pyRound(receita * num(a.sn_cbs) / 100, 2);
    } else {
      x.ibs_uf = pyRound(base * num(a.ibs_uf) / 100, 2);
      x.ibs_mun = pyRound(base * num(a.ibs_mun) / 100, 2);
      x.cbs = pyRound(base * num(a.cbs) / 100, 2);
    }
    out.push(x);
  });
  return { a, xs: out };
}

// ------------------------------------------------------------------ operações e modelos
const TEXTO_ISENCAO_SP = "PRODUTO ISENTO DE ICMS CONFORME ARTIGO 29 DO ANEXO I DO RICMS/SP (DECRETO 45.490/2000) E CONVENIO ICMS 101/1997";
const TEXTO_ISENCAO_PR = "PRODUTO ISENTO DE ICMS CONFORME ITEM 65, ANEXO V, RICMS-PR/2017 E CONVENIO ICMS 101/1997";
const v = (rotulo, dentro, fora, extra) => ({ rotulo, dentro, fora, ...(extra || {}) });
const op = (nome, natureza, tp, fin, ref, receita, variantes) => {
  const m = { nome, natureza, tp, fin, ref };
  if (receita !== null && receita !== undefined) m.receita = receita;
  m.variantes = variantes;
  return m;
};
const OPERACOES_NFE = {
  venda: op("Venda", "Venda de Mercadorias / Produtos", 1, 1, false, true,
    [v("Mercadoria de terceiros", "5102", "6102"), v("Consumidor final não contribuinte", "5102", "6108")]),
  compra: op("Compra", "Compra de mercadorias", 0, 1, false, null,
    [v("Para comercialização", "1102", "2102"), v("Uso e consumo", "1556", "2556"), v("Ativo imobilizado", "1551", "2551")]),
  remessa: op("Remessa", "Remessa de mercadorias", 1, 1, false, null,
    [v("Doação / brinde", "5910", "6910"), v("Conserto", "5915", "6915"), v("Industrialização", "5901", "6901"),
     v("Demonstração", "5912", "6912")]),
  retorno: op("Retorno", "Retorno de mercadorias", 1, 1, true, null,
    [v("Conserto", "5916", "6916"), v("Consignação", "5918", "6918"), v("Industrialização", "5902", "6902"),
     v("Feira (entrada)", "1914", "2914", { tp: 0 })]),
  complementar: op("Complementar", "Nota complementar", 1, 2, true, null,
    [v("ICMS / ICMS-ST / IPI / frete / valor (CFOP da nota original)", "", "")]),
  debito_ibscbs: op("Nota de débito de IBS/CBS", "Nota de débito de IBS/CBS", 1, 6, true, null,
    [v("Conforme a nota original", "", "")]),
  credito_ibscbs: op("Nota de crédito de IBS/CBS", "Nota de crédito de IBS/CBS", 1, 5, true, null,
    [v("Conforme a nota original", "", "")]),
  devolucao_venda: op("Devolução de venda", "Devolução de venda", 0, 4, true, null,
    [v("Devolução de venda", "1202", "2202")]),
  devolucao_compra: op("Devolução de compra", "Devolução de compra", 1, 4, true, null,
    [v("Devolução de compra", "5202", "6202")]),
  venda_consignada: op("Venda consignada", "Venda consignada", 1, 1, false, null,
    [v("Remessa em consignação", "5917", "6917"), v("Venda da mercadoria consignada", "5115", "6115", { ref: true, receita: true })]),
  venda_industrializacao: op("Venda de industrialização", "Venda de produção do estabelecimento", 1, 1, false, true,
    [v("Produção do estabelecimento", "5101", "6101")]),
  entrega_futura: op("Venda para entrega futura", "Venda para entrega futura", 1, 1, false, null,
    [v("Faturamento (simples faturamento)", "5922", "6922", { receita: true }), v("Remessa da mercadoria", "5117", "6117", { ref: true })]),
  suframa: op("Venda Suframa", "Venda para Zona Franca de Manaus / ALC", 1, 1, false, true,
    [v("Zona Franca / Área de Livre Comércio", "", "6110")]),
  venda_ordem: op("Venda à ordem", "Venda à ordem", 1, 1, false, null,
    [v("Remessa por conta e ordem", "5923", "6923", { ref: true }), v("Venda ao adquirente originário", "5119", "6119", { receita: true })]),
};
const FINALIDADES = { 1: "Normal", 2: "Complementar", 4: "Devolução", 5: "Crédito IBS/CBS", 6: "Débito IBS/CBS" };
const CATEGORIAS_VENDA = ["ELETRICA", "MODULOS", "ESTRUTURA"];
const CENTRO_VENDA = "Venda de mercadorias (NF-e)";
const copia = (m) => JSON.parse(JSON.stringify(m));

function operacoesNfe(cfg) {
  const ops = copia(OPERACOES_NFE);
  for (const [chave, valor] of Object.entries(asMap(cfg.nfe_operacoes))) {
    if (!ops[chave]) continue;
    const o = asMap(valor);
    const alvo = ops[chave];
    if (truthy(o.natureza)) alvo.natureza = o.natureza;
    const vs = asList(alvo.variantes);
    asList(o.variantes).forEach((nova, i) => {
      if (i < vs.length) {
        const vv = asMap(nova);
        for (const c of ["dentro", "fora"]) if (c in vv) vs[i][c] = corta(dig(vv[c]), 4);
      }
    });
  }
  return ops;
}
function operacaoDaNota(nota, cfg) {
  const serv = asMap(nota.servico);
  const ops = operacoesNfe(cfg);
  let oper = asMap(ops[s(ou(serv.operacao, "venda"))]);
  if (Object.keys(oper).length === 0) oper = asMap(ops.venda);
  const vs = asList(oper.variantes);
  const vi = Math.trunc(num(serv.variante));
  const variante = asMap(vi >= 0 && vi < vs.length ? vs[vi] : vs[0]);
  const out = { ...oper, ...variante };
  out.tp = "tp" in variante ? variante.tp : oper.tp;
  out.ref = "ref" in variante ? variante.ref : oper.ref;
  out.chave = ou(serv.operacao, "venda");
  return out;
}
const TEXTO_SIMPLES = "DOCUMENTO EMITIDO POR ME OU EPP OPTANTE PELO SIMPLES NACIONAL. NAO GERA DIREITO A CREDITO FISCAL DE IPI.";
const MODELO_NFE_LUMERIS = {
  empresa: "LUMERIS", tipo: "NFE", nome: "Venda de kit gerador fotovoltaico (Simples Nacional)",
  dados: {
    natureza: "Venda de Mercadorias / Produtos", serie: "1", cod_produto: "KITGE7",
    descricao: "KIT GERADOR FOTOVOLTAICO", ncm: "85013220", cfop_dentro: "5102", cfop_fora: "6102",
    origem: "2", cst: "400", un: "QT", aliq_icms: 0, frete_mod: "9", info_legal: TEXTO_SIMPLES,
    operacao: "venda", variante: 0,
  },
};
const MODELOS_INICIAIS = [
  { empresa: "ILUMINAR", tipo: "NFE", nome: "Venda de kit gerador fotovoltaico", dados: {
    natureza: "Venda de Mercadorias / Produtos", serie: "1", cod_produto: "KITGE7",
    descricao: "KIT GERADOR FOTOVOLTAICO", ncm: "85013220", cfop_dentro: "5102", cfop_fora: "6102",
    origem: "2", cst: "40", un: "QT", aliq_icms: 0, frete_mod: "9", info_legal: "",
    operacao: "venda", variante: 0 } },
  { empresa: "ILUMINAR", tipo: "NFSE", nome: "Instalação e manutenção elétrica (Prefeitura de Sorocaba)", dados: {
    servico_nome: "INSTALACAO E MANUTENCAO ELETRICA", cod_trib: "14.01.01.044", nbs: "1.2002.90.00", serie: "00001",
    descricao: "SERVIÇO DE INSTALAÇÃO E MANUTENÇÃO DE SISTEMA FOTOVOLTAICO", desc_cliente: false,
    local_prestacao: "tomador", incidencia_municipio: "Sorocaba", incidencia_cod: "3552205",
    trib_iss: "Operação tributável", aliq_iss: 5.0, iss_retido: false, pis_pct: 1.65, cofins_pct: 7.6,
    retencao_desc: "PIS/COFINS/CSLL não retidos", ibs_cst: "000", cclasstrib: "000001", ind_operacao: "050102",
    ibs_pct: 0.1, cbs_pct: 0.9, base_ibs_cbs: "liquida" } },
  { empresa: "LUMERIS", tipo: "NFSE", nome: "Instalação e manutenção elétrica (Portal Nacional)", dados: {
    servico_nome: "INSTALACAO E MANUTENCAO ELETRICA", cod_trib: "14.01.01.044", nbs: "1.2002.90.00", serie: "70000",
    descricao: "Serviço de Instalação e Manutenção de Sistemas Fotovoltaicos", desc_cliente: true,
    local_prestacao: "tomador", incidencia_municipio: "Sorocaba", incidencia_cod: "3552205",
    trib_iss: "Operação tributável", aliq_iss: 0.0, iss_retido: false, pis_pct: 0.0, cofins_pct: 0.0,
    retencao_desc: "PIS/COFINS/CSLL não retidos", ibs_cst: "000", cclasstrib: "000001", ind_operacao: "050102",
    ibs_pct: 0.1, cbs_pct: 0.9, base_ibs_cbs: "cheia" } },
  MODELO_NFE_LUMERIS,
];

// ------------------------------------------------------------------ documentos
function dv(base, pesos) {
  let soma = 0;
  for (let i = 0; i < Math.min(base.length, pesos.length); i++) soma += (base.charCodeAt(i) - 48) * pesos[i];
  soma %= 11;
  return soma < 2 ? "0" : String(11 - soma);
}
const umSo = (d) => new Set(d.split("")).size === 1;
function cnpjOk(v) {
  const d = dig(v);
  if (d.length !== 14 || umSo(d)) return false;
  return d[12] === dv(d.slice(0, 12), [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]) &&
    d[13] === dv(d.slice(0, 13), [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
}
function cpfOk(v) {
  const d = dig(v);
  if (d.length !== 11 || umSo(d)) return false;
  for (const n of [9, 10]) {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += (d.charCodeAt(i) - 48) * (n + 1 - i);
    soma %= 11;
    if (d[n] !== String(soma < 2 ? 0 : 11 - soma)) return false;
  }
  return true;
}
function docOk(v) {
  const d = dig(v);
  return d.length === 14 ? cnpjOk(d) : d.length === 11 && cpfOk(d);
}
function pendenciasEmpresa(cfg, servico) {
  const obrig = {
    razao: "Razão social", cnpj: "CNPJ", logradouro: "Endereço", numero: "Número", bairro: "Bairro",
    cep: "CEP", cod_municipio: "Código IBGE do município", uf: "UF",
  };
  if (servico === "nfse") {
    if (cfg.nfse_padrao === "municipal") {
      obrig.im = "Inscrição municipal";
      obrig.nfse_cod_servico = "Código do serviço (item da LC 116)";
    } else obrig.nfse_cod_trib_nacional = "Código de tributação nacional";
  }
  if (servico === "nfe") {
    obrig.ie = "Inscrição estadual"; obrig.cnae = "CNAE"; obrig.nfe_natureza = "Natureza da operação";
  }
  return Object.entries(obrig).filter(([k]) => s(cfg[k]).trim() === "").map(([, rotulo]) => rotulo);
}
function fiscalProduto(d) {
  if (!d || Object.keys(d).length === 0) return null;
  const emp = { ...asMap(d.empresas) };
  if (truthy(d.cst) && !("ILUMINAR" in emp)) emp.ILUMINAR = { cst: d.cst, aliq_icms: d.aliq_icms };
  return { ncm: d.ncm, un: d.un, origem: d.origem, empresas: emp, cst: d.cst, aliq_icms: d.aliq_icms };
}

// ------------------------------------------------------------------ cálculo da nota
function reforma(a, cbs, ibs, snCbs, snIbs) {
  const m = {
    cbs_pct: a.cbs, ibs_pct: a.ibs, ibs_cbs_ano: a.ano, ibs_cbs_teste: a.teste,
    ibs_cbs_cobrado: a.cobrado,
    cbs_provisoria: b(a, "provisoria") && (b(a, "cobrado") || b(a, "simples_das")),
    ibs_cbs_por_fora: b(a, "cobrado") ? pyRound(cbs + ibs, 2) : 0.0,
  };
  if (b(a, "simples_das")) {
    m.sn_cbs = pyRound(snCbs, 2);
    m.sn_ibs = pyRound(snIbs, 2);
  }
  return m;
}
const pega = (nota, serv, k, k2) => (!vazio(nota[k]) ? nota[k] : serv[k2 || k]);

// padraoPisCofins injetado por fiscal.js (FiscalProdutos) p/ não duplicar;
// aqui fica a versão pura, idêntica.
function padraoPisCofins(cfg) {
  const simp = s(cfg.crt) === "1";
  return {
    pis_cst: ou(cfg.nfe_pis_cst, simp ? "49" : "01"),
    pis_aliq: !vazio(cfg.nfe_pis_aliq) ? num(cfg.nfe_pis_aliq) : (simp ? 0.0 : 1.65),
    cofins_cst: ou(cfg.nfe_cofins_cst, simp ? "49" : "01"),
    cofins_aliq: !vazio(cfg.nfe_cofins_aliq) ? num(cfg.nfe_cofins_aliq) : (simp ? 0.0 : 7.6),
  };
}

function calcular(nota, cfg, dataIso) {
  const a = aliquotasIbsCbs(cfg, dataIso);
  if (nota.tipo === "NFE") {
    const itens = asList(nota.itens).map(asMap);
    let prod = 0;
    for (const i of itens) prod += num(i.qtd) * num(i.v_unit);
    let icms = 0.0;
    for (const i of itens) {
      const base = num(i.qtd) * num(i.v_unit);
      if (["00", "20", "90", "101", "201", "900"].includes(s(i.cst))) icms += base * num(i.aliq_icms) / 100;
    }
    const serv = asMap(nota.servico);
    const frete = num(pega(nota, serv, "frete")), desc = num(pega(nota, serv, "desconto", "desconto_nfe"));
    const outras = num(pega(nota, serv, "outras"));
    const pad = itens.length ? padraoPisCofins(cfg) : null;
    const { xs } = itensNfe(itens, frete, desc, cfg, dataIso, pad, destinoNfe(nota, cfg));
    if (s(cfg.crt) !== "1") {
      icms = 0;
      for (const x of xs) icms += num(x.icms);
    }
    let cbs = 0, ibs = 0, snc = 0, sni = 0, bib = 0;
    for (const x of xs) {
      cbs += num(x.cbs);
      ibs += num(x.ibs_uf) + num(x.ibs_mun);
      snc += num(x.sn_cbs);
      sni += num(x.sn_ibs);
      bib += num(x.base_ibs_cbs);
    }
    const rf = reforma(a, cbs, ibs, snc, sni);
    const vnf = r2(prod + frete + outras - desc);
    const dif = xs.filter((x) => x.difal).map((x) => x.difal);
    if (dif.length) {
      rf.difal = r2(dif.reduce((t, d) => t + num(d.vICMSUFDest), 0));
      rf.difal_fcp = r2(dif.reduce((t, d) => t + num(d.vFCPUFDest), 0));
    }
    let parc = 0;
    for (const p of asList(serv.parcelas).map(asMap)) parc += num(p.valor);
    const out = {
      total_produtos: r2(prod), frete: r2(frete), desconto: r2(desc), outras: r2(outras),
      icms: r2(icms), base_ibs_cbs: r2(bib), cbs: r2(cbs), ibs: r2(ibs), ...rf,
    };
    out.vnf = vnf;
    out.total = r2(vnf + num(rf.ibs_cbs_por_fora));
    out.parcelas = r2(parc);
    return out;
  }
  const serv = asMap(nota.servico);
  const fz = asMap(serv.fiscal);
  const valor = num(serv.valor), ded = num(serv.deducoes), desc = num(serv.desconto);
  const base = Math.max(valor - ded - desc, 0);
  const aliq = !vazio(serv.aliq_iss) ? num(serv.aliq_iss)
    : !vazio(fz.aliq_iss) ? num(fz.aliq_iss) : num(cfg.nfse_aliq_iss);
  const iss = r2(base * aliq / 100);
  const ret = {};
  for (const [k, val] of Object.entries(asMap(serv.retencoes))) {
    if (!(val === null || val === undefined || num(val) === 0) && (b(a, "pis_cofins") || !["pis", "cofins"].includes(k)))
      ret[k] = r2(valor * num(val) / 100);
  }
  const somaRet = Object.values(ret).reduce((t, x) => t + num(x), 0);
  if (Object.keys(fz).length) {
    const pis = b(a, "pis_cofins") ? r2(base * num(fz.pis_pct) / 100) : 0.0;
    const cofins = b(a, "pis_cofins") ? r2(base * num(fz.cofins_pct) / 100) : 0.0;
    const excl = fz.base_ibs_cbs === "liquida" ? r2(iss + pis + cofins) : 0.0;
    const baseIbs = r2(base - excl);
    let pctCbs, pctIbs;
    if (b(a, "teste")) {
      pctCbs = !vazio(fz.cbs_pct) ? num(fz.cbs_pct) : num(cfg.cbs_pct);
      pctIbs = !vazio(fz.ibs_pct) ? num(fz.ibs_pct) : num(cfg.ibs_pct);
    } else if (b(a, "simples_das")) { pctCbs = 0.0; pctIbs = 0.0; }
    else { pctCbs = num(a.cbs); pctIbs = num(a.ibs); }
    const cbs = r2(baseIbs * pctCbs / 100), ibs = r2(baseIbs * pctIbs / 100);
    const rf = reforma(a, cbs, ibs,
      baseIbs * num(ou(a.sn_cbs, 0)) / 100, baseIbs * num(ou(a.sn_ibs, 0)) / 100);
    const retido = serv.iss_retido === null || serv.iss_retido === undefined ? fz.iss_retido : serv.iss_retido;
    const issRet = truthy(retido) ? iss : 0.0;
    const out = {
      valor_servicos: r2(valor), deducoes: r2(ded), desconto: r2(desc), base_iss: r2(base),
      aliq_iss: aliq, iss, iss_retido: r2(issRet), retencoes: ret,
      total_retencoes: r2(somaRet + issRet), pis_proprio: pis, cofins_proprio: cofins,
      exclusoes_ibs_cbs: excl, base_ibs_cbs: baseIbs, cbs, ibs, ...rf,
    };
    out.cbs_pct = pctCbs;
    out.ibs_pct = pctIbs;
    out.liquido = r2(valor - desc - somaRet - issRet + num(rf.ibs_cbs_por_fora));
    out.total = r2(valor + num(rf.ibs_cbs_por_fora));
    return out;
  }
  const issRet = truthy(serv.iss_retido) ? iss : 0.0;
  let cbs, ibs;
  if (b(a, "teste")) { cbs = base * num(cfg.cbs_pct) / 100; ibs = base * num(cfg.ibs_pct) / 100; }
  else if (b(a, "simples_das")) { cbs = 0.0; ibs = 0.0; }
  else { cbs = base * num(a.cbs) / 100; ibs = base * num(a.ibs) / 100; }
  const rf = reforma(a, r2(cbs), r2(ibs),
    base * num(ou(a.sn_cbs, 0)) / 100, base * num(ou(a.sn_ibs, 0)) / 100);
  const out = {
    valor_servicos: r2(valor), deducoes: r2(ded), desconto: r2(desc), base_iss: r2(base),
    aliq_iss: aliq, iss: r2(iss), iss_retido: r2(issRet), retencoes: ret,
    total_retencoes: r2(somaRet + issRet), cbs: r2(cbs), ibs: r2(ibs), ...rf,
  };
  out.liquido = r2(valor - desc - somaRet - issRet + num(rf.ibs_cbs_por_fora));
  out.total = r2(valor + num(rf.ibs_cbs_por_fora));
  return out;
}

// ------------------------------------------------------------------ produtos/regras (FiscalProdutos puro)
const GERAIS = ["ncm", "cest", "un", "origem", "gtin", "valor_venda"];
const REGRA = ["cst", "aliq_icms", "pis_cst", "pis_aliq", "cofins_cst", "cofins_aliq", "cfop_dentro",
  "cfop_fora", "cbenef", "ibs_cst", "cclasstrib", "cativ_sn"];
const CST_COM_BENEFICIO = ["20", "40"];
const NUMERICOS = ["aliq_icms", "pis_aliq", "cofins_aliq", "valor_venda"];
const CST_ST = ["10", "30", "60", "70", "201", "202", "203", "500"];
const CST_COM_ALIQ = ["00", "20"];
const ROTULOS = {
  ncm: "NCM", cest: "CEST", un: "unidade", origem: "origem", gtin: "GTIN",
  valor_venda: "valor de venda", cst: "CST/CSOSN do ICMS", aliq_icms: "alíquota do ICMS",
  pis_cst: "CST do PIS", pis_aliq: "alíquota do PIS", cofins_cst: "CST da COFINS",
  cofins_aliq: "alíquota da COFINS", cfop_dentro: "CFOP dentro de SP",
  cfop_fora: "CFOP fora de SP", cbenef: "código de benefício fiscal (cBenef)",
  ibs_cst: "CST do IBS/CBS", cclasstrib: "cClassTrib do IBS/CBS",
  cativ_sn: "atividade do Simples (cAtivSN)",
};
const vazioProd = (v) => v === null || v === undefined || str(v).trim() === "";
const simplesCfg = (cfg) => s(cfg.crt) === "1";
const SUL_SUDESTE_SEM_ES = new Set(["SP", "RJ", "MG", "PR", "SC", "RS"]);
function aliqIcmsOperacao(aliqInterna, ufEmit0, ufDest0, origem) {
  const ufEmit = up(ou(ufEmit0, "SP"));
  const ufDest = up(ou(ou(ufDest0, ufEmit0), "SP"));
  if (ufEmit === ufDest) return num(aliqInterna);
  if (["1", "2", "3", "8"].includes(s(ou(origem, "0")))) return 4.0;
  if (SUL_SUDESTE_SEM_ES.has(ufEmit) && !SUL_SUDESTE_SEM_ES.has(ufDest)) return 7.0;
  return 12.0;
}
// Valor normalizado do campo, ou Error com a explicação. Vazio devolve null.
// simplesEmp: null = não sabe. (Sem as tabelas oficiais RTC: ibs_cst/
// cclasstrib só têm o formato conferido — ver fiscal.js.)
function limparCampo(campo, val, simplesEmp) {
  if (vazioProd(val)) return null;
  const nome = ROTULOS[campo];
  if (NUMERICOS.includes(campo)) {
    const x = num(val);
    if (x < 0 || (campo !== "valor_venda" && x > 100))
      throw new Error(`${nome[0].toUpperCase()}${nome.slice(1)}: valor inválido (${str(val)}).`);
    return x;
  }
  if (campo === "un") return corta(up(str(val).trim()), 6);
  if (campo === "cbenef") {
    const c = up(str(val).replace(/\s/g, ""));
    if (!/^[A-Z]{2}[A-Z0-9]{6}$/.test(c))
      throw new Error("Código de benefício fiscal (cBenef): 8 caracteres, ex.: SP010300.");
    return c;
  }
  const d = dig(val);
  if (campo === "ncm" && d.length !== 8) throw new Error("NCM deve ter 8 dígitos.");
  if (campo === "cest" && (d.length !== 7 || d.replace(/^0+|0+$/g, "") === ""))
    throw new Error("CEST deve ter 7 dígitos (e não pode ser 0000000).");
  if (campo === "origem" && (d.length !== 1 || d === "9"))
    throw new Error("Origem da mercadoria: use um dígito de 0 a 8 (0 = nacional).");
  if (campo === "gtin" && ![8, 12, 13, 14].includes(d.length))
    throw new Error("GTIN (código de barras) deve ter 8, 12, 13 ou 14 dígitos.");
  if (campo === "cst") {
    if (simplesEmp === true && d.length !== 3)
      throw new Error("Empresa do Simples usa CSOSN (3 dígitos, ex.: 102 ou 500).");
    if (simplesEmp === false && d.length !== 2)
      throw new Error("Empresa do regime normal usa CST do ICMS (2 dígitos, ex.: 00 ou 60).");
  }
  if (campo === "ibs_cst" && d.length !== 3)
    throw new Error("CST do IBS/CBS: 3 dígitos (ex.: 000 tributação integral, 200 com redução).");
  if (campo === "cclasstrib" && d.length !== 6)
    throw new Error("cClassTrib: 6 dígitos (ex.: 000001), da tabela da NT 2025.002.");
  if (campo === "cativ_sn" && !["01", "02", "03", "04", "90"].includes(d))
    throw new Error("Atividade do Simples (cAtivSN): 01, 02, 03, 04 ou 90.");
  if ((campo === "pis_cst" || campo === "cofins_cst") && d.length !== 2)
    throw new Error(`${nome}: 2 dígitos (ex.: 01, 04, 06, 49).`);
  if (campo === "cfop_dentro" || campo === "cfop_fora") {
    if (d.length !== 4) throw new Error(`${nome}: 4 dígitos.`);
    if (campo === "cfop_dentro" && d[0] !== "5")
      throw new Error(`CFOP dentro de SP começa com 5 (ex.: 5102, 5405); ${d} não serve.`);
    if (campo === "cfop_fora" && d[0] !== "6")
      throw new Error(`CFOP fora de SP começa com 6 (ex.: 6102, 6404); ${d} não serve.`);
  }
  return d;
}
function limparRegra(d, simplesEmp) {
  const out = {};
  for (const k of REGRA) if (k in d) out[k] = limparCampo(k, d[k], simplesEmp);
  return out;
}
function normalizarProduto(d0) {
  const d = { ...asMap(d0) };
  const emp = {};
  for (const [k, val] of Object.entries(asMap(d.empresas))) emp[k] = { ...asMap(val) };
  if (truthy(d.cst) && !truthy(asMap(emp.ILUMINAR).cst)) {
    if (!emp.ILUMINAR) emp.ILUMINAR = {};
    emp.ILUMINAR.cst = d.cst;
    emp.ILUMINAR.aliq_icms = d.aliq_icms;
  }
  d.empresas = emp;
  return d;
}
function regrasNcm(ncm0, lista) {
  const ncm = dig(ncm0);
  return lista
    .filter((r) => ncm !== "" && ncm.startsWith(s(r.ncm)))
    .sort((a2, b2) => s(b2.ncm).length - s(a2.ncm).length);
}
function pendenciasProduto(v, simplesEmp) {
  const falta = [];
  if (dig(v.ncm).length !== 8) falta.push("NCM");
  const cst = dig(v.cst);
  if (cst === "") falta.push(simplesEmp ? "CSOSN do ICMS" : "CST do ICMS");
  else if (cst.length !== (simplesEmp ? 3 : 2)) falta.push(simplesEmp ? "CSOSN de 3 dígitos" : "CST de 2 dígitos");
  if (CST_COM_ALIQ.includes(cst) && num(v.aliq_icms) <= 0) falta.push("alíquota do ICMS");
  if (CST_ST.includes(cst) && dig(v.cest).length !== 7) falta.push("CEST (obrigatório com substituição tributária)");
  if (!simplesEmp && CST_COM_BENEFICIO.includes(cst) && s(v.cbenef).trim() === "")
    falta.push("código de benefício fiscal (cBenef, ex.: SP010300 p/ módulo FV)");
  return falta;
}
function resolverProduto(dados0, emp, cfg, listaRegras) {
  const dados = normalizarProduto(dados0);
  const exc = {};
  for (const [k, val] of Object.entries(asMap(asMap(dados.empresas)[emp])))
    if (!vazioProd(val)) exc[k] = val;
  const daEmp = listaRegras.filter((r) => r.empresa === emp);
  const rns = regrasNcm(dados.ncm, daEmp);
  const pad = padraoPisCofins(cfg);
  const val = {}, fonte = {};
  for (const k of GERAIS) val[k] = dados[k] === undefined ? null : dados[k];
  val.un = ou(val.un, "UN");
  val.origem = vazioProd(val.origem) ? "0" : val.origem;
  for (const k of REGRA) {
    const rn = rns.find((r) => !vazioProd(asMap(r.dados)[k]));
    if (k in exc) { val[k] = exc[k]; fonte[k] = "produto"; }
    else if (rn) { val[k] = asMap(rn.dados)[k]; fonte[k] = `NCM ${rn.ncm}`; }
    else if (k in pad) { val[k] = pad[k]; fonte[k] = "empresa"; }
    else val[k] = null;
  }
  return {
    valores: val, fonte, regra_ncm: rns.length ? rns[0].id : null,
    pendencias: pendenciasProduto(val, simplesCfg(cfg)),
  };
}

module.exports = {
  EMPRESAS, SERVICOS, STATUS, EMITIDAS, ABERTAS, MANIFESTACOES, PROVEDORES,
  PADRAO_EMPRESA, CAMPOS_EMPRESA, DIFAL_SUGERIDO, ANO_COBRANCA, CBS_PROVISORIA,
  OPERACOES_NFE, FINALIDADES, CATEGORIAS_VENDA, CENTRO_VENDA,
  TEXTO_ISENCAO_SP, TEXTO_ISENCAO_PR, TEXTO_SIMPLES, MODELO_NFE_LUMERIS, MODELOS_INICIAIS,
  GERAIS, REGRA, CST_COM_BENEFICIO, NUMERICOS, CST_ST, CST_COM_ALIQ, ROTULOS,
  pyRound, pyFmt, r2, dig, vazio, up, corta, fatia, ascii, title, g, cat, copia,
  difalUf, difalItem, aliquotasIbsCbs, itensNfe, destinoNfe, temDifal,
  operacoesNfe, operacaoDaNota, cnpjOk, cpfOk, docOk, pendenciasEmpresa,
  fiscalProduto, calcular, padraoPisCofins, simplesCfg, aliqIcmsOperacao,
  limparCampo, limparRegra, normalizarProduto, regrasNcm, pendenciasProduto,
  resolverProduto, vazioProd,
};
