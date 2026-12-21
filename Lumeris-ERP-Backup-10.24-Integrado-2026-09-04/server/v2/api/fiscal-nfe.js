"use strict";
// Emissão de NF-e 4.00 na SEFAZ-SP — porte do nfe_emissao.py do
// Financeiro do notebook (montagem do XML, chave, envio síncrono,
// recuperação, consulta, cancelamento e CC-e). A montagem é conferida
// contra o Python (server/tests-v3/fiscal-paridade.test.js).
// A comunicação SOAP (mTLS com o A1) fica em fiscal-soap.js; aqui só
// entra pelo `ctx.soap` que fiscal.js passa quando a empresa tem
// "Emitir por este sistema" ligado.
const R = require("./fiscal-regras");
const { esc, tag, fmt, v2, dig, isoLocal } = require("./fiscal-nfse");
const { num, truthy } = require("./_util");

const NS = "http://www.portalfiscal.inf.br/nfe";
const UF_SP = "35";
const VERSAO_APP = "Lumeris-ERP";
const NOME_HOMOLOGACAO = "NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL";
const CST_NORMAL = new Set(["00", "40", "41", "50", "60"]);
const CSOSN = new Set(["101", "102", "103", "300", "400", "500"]);
// fiscal_regras.py do notebook (15/12/2026: 8501.72 entra como gerador fotovoltaico)
const TEXTOS_BENEFICIO = {
  SP010300: "PRODUTO ISENTO DE ICMS CONFORME ARTIGO 30 DO ANEXO I DO RICMS/SP (DECRETO 45.490/2000) E CONVENIO ICMS 101/1997",
};
const NCM_CONV_101 = ["854142", "854143", "850172", "85013220"];

const v4 = (x) => fmt(x, 4);
const r2 = (x) => R.pyRound(x, 2);
const semAcento = (t) => String(t === null || t === undefined ? "" : t).normalize("NFKD").replace(/[^\x00-\x7F]/g, "");
const tpAmb = (ambiente) => (ambiente === "producao" ? "1" : "2");
const get = (o, k, padrao) => (o && Object.prototype.hasOwnProperty.call(o, k) ? o[k] : padrao);
const corta = (t, n) => Array.from(String(t)).slice(0, n).join("");

function dvChave(chave43) {
  let soma = 0, peso = 2;
  for (const c of chave43.split("").reverse()) {
    soma += Number(c) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const r = soma % 11;
  return r < 2 ? "0" : String(11 - r);
}

/** dataIso "AAAA-MM-DD..." */
function montarChave(cuf, dataIso, cnpj, modelo, serie, numero, tpEmis, cnf) {
  const base = `${cuf}${dataIso.slice(2, 4)}${dataIso.slice(5, 7)}${dig(cnpj).padStart(14, "0")}${modelo}`
    + `${String(parseInt(serie, 10)).padStart(3, "0")}${String(parseInt(numero, 10)).padStart(9, "0")}${tpEmis}`
    + `${String(parseInt(cnf, 10)).padStart(8, "0")}`;
  return base + dvChave(base);
}

const pCredSn = (item, cfg) => num(item.p_cred_sn) || num((cfg || {}).nfe_p_cred_sn);

function textosIsencao(itens) {
  const out = [];
  for (const i of itens) {
    if (!["40", "400"].includes(dig(i.cst))) continue;
    const cb = String(truthy(i.cbenef) ? i.cbenef : "").trim().toUpperCase()
      || (NCM_CONV_101.some((p) => dig(i.ncm).startsWith(p)) ? "SP010300" : "");
    const t = TEXTOS_BENEFICIO[cb];
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

// f"{valor:,.2f}" com troca de separadores para o padrão brasileiro
function textoCreditoSn(valor, pct) {
  const [int, dec] = fmt(valor, 2).split(".");
  const milhar = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const br = `${milhar}.${dec}`.replace(/,/g, "X").replace(/\./g, ",").replace(/X/g, ".");
  return `PERMITE O APROVEITAMENTO DO CREDITO DE ICMS NO VALOR DE R$ ${br}`
    + `; CORRESPONDENTE A ALIQUOTA DE ${fmt(pct, 2)}`.replace(/\./g, ",")
    + "%, NOS TERMOS DO ART. 23 DA LEI COMPLEMENTAR 123/2006.";
}

function stRetido(item, contribuinte) {
  if (!contribuinte) return "";
  return `<vBCSTRet>${v2(item.v_bc_st_ret)}</vBCSTRet><pST>${v4(item.p_st)}</pST>`
    + `<vICMSSubstituto>${v2(item.v_icms_substituto)}</vICMSSubstituto><vICMSSTRet>${v2(item.v_icms_st_ret)}</vICMSSTRet>`;
}

function icmsXml(item, simples, cfg, contribuinte, base) {
  const cst = dig(item.cst), orig = dig(item.origem) || "0";
  if (base === null || base === undefined) base = num(item.qtd) * num(item.v_unit);
  if (simples) {
    if (!CSOSN.has(cst))
      throw new Error(`CSOSN ${cst} não é emitido automaticamente (use 101, 102, 103, 300 ou 400) — emita esta nota no site.`);
    if (cst === "101") {
      const p = pCredSn(item, cfg);
      if (p <= 0) throw new Error("CSOSN 101: falta o % de crédito do Simples (Configuração fiscal > NF-e da Lumeris).");
      return [`<ICMSSN101><orig>${orig}</orig><CSOSN>101</CSOSN><pCredSN>${v4(p)}</pCredSN>`
        + `<vCredICMSSN>${v2(base * p / 100)}</vCredICMSSN></ICMSSN101>`, 0, 0];
    }
    if (cst === "500")
      return [`<ICMSSN500><orig>${orig}</orig><CSOSN>500</CSOSN>${stRetido(item, contribuinte)}</ICMSSN500>`, 0, 0];
    return [`<ICMSSN102><orig>${orig}</orig><CSOSN>${cst}</CSOSN></ICMSSN102>`, 0, 0];
  }
  if (!CST_NORMAL.has(cst))
    throw new Error(`CST ${cst} não é emitido automaticamente (use 00, 40, 41, 50 ou 60) — emita esta nota no site.`);
  if (cst === "60") return [`<ICMS60><orig>${orig}</orig><CST>60</CST>${stRetido(item, contribuinte)}</ICMS60>`, 0, 0];
  if (cst === "00") {
    const p = num(item.aliq_icms);
    const v = r2(base * p / 100);
    return [`<ICMS00><orig>${orig}</orig><CST>00</CST><modBC>3</modBC><vBC>${v2(base)}</vBC><pICMS>${v4(p)}</pICMS>`
      + `<vICMS>${v2(v)}</vICMS></ICMS00>`, base, v];
  }
  return [`<ICMS40><orig>${orig}</orig><CST>${cst}</CST></ICMS40>`, 0, 0];
}

function pisCofins(nome, base, cst0, aliq) {
  const cst = dig(cst0) || "49";
  if (cst === "01" || cst === "02") {
    const v = r2(base * aliq / 100);
    return [`<${nome}><${nome}Aliq><CST>${cst}</CST><vBC>${v2(base)}</vBC><p${nome}>${v4(aliq)}</p${nome}><v${nome}>${v2(v)}</v${nome}>`
      + `</${nome}Aliq></${nome}>`, v];
  }
  if (["04", "05", "06", "07", "08", "09"].includes(cst)) return [`<${nome}><${nome}NT><CST>${cst}</CST></${nome}NT></${nome}>`, 0];
  const v = r2(base * aliq / 100);
  return [`<${nome}><${nome}Outr><CST>${cst}</CST><vBC>${v2(aliq ? base : 0)}</vBC><p${nome}>${v4(aliq)}</p${nome}>`
    + `<v${nome}>${v2(v)}</v${nome}></${nome}Outr></${nome}>`, v];
}

function ibscbsXml(item, a, x) {
  const cst = dig(item.ibs_cst) || "000";
  const ctrib = dig(item.cclasstrib) || "000001";
  if (truthy(a.simples_das)) {
    const sn = (a.sn_ibs ? `<gIBSSN><pIBSSN>${v4(a.sn_ibs)}</pIBSSN><vIBSSN>${v2(x.sn_ibs)}</vIBSSN></gIBSSN>` : "")
      + `<gCBSSN><pCBSSN>${v4(a.sn_cbs)}</pCBSSN><vCBSSN>${v2(x.sn_cbs)}</vCBSSN></gCBSSN>`;
    return `<IBSCBS><CST>${cst}</CST><cClassTrib>${ctrib}</cClassTrib><gTribSN>${sn}</gTribSN></IBSCBS>`;
  }
  return `<IBSCBS><CST>${cst}</CST><cClassTrib>${ctrib}</cClassTrib><gIBSCBS><vBC>${v2(x.base_ibs_cbs)}</vBC>`
    + `<gIBSUF><pIBSUF>${v4(a.ibs_uf)}</pIBSUF><vIBSUF>${v2(x.ibs_uf)}</vIBSUF></gIBSUF>`
    + `<gIBSMun><pIBSMun>${v4(a.ibs_mun)}</pIBSMun><vIBSMun>${v2(x.ibs_mun)}</vIBSMun></gIBSMun>`
    + `<vIBS>${v2(x.ibs_uf + x.ibs_mun)}</vIBS>`
    + `<gCBS><pCBS>${v4(a.cbs)}</pCBS><vCBS>${v2(x.cbs)}</vCBS></gCBS></gIBSCBS></IBSCBS>`;
}

function ibscbsTot(tot, a) {
  const z = "0.00";
  const g = (k) => get(tot, k, 0);
  if (truthy(a.simples_das))
    return `<IBSCBSTot><vBCIBSCBS>${v2(g("bc_ibscbs"))}</vBCIBSCBS>`
      + `<gTribSN><vIBSSN>${v2(g("sn_ibs"))}</vIBSSN><vCBSSN>${v2(g("sn_cbs"))}</vCBSSN></gTribSN></IBSCBSTot>`;
  const ibs = g("ibsuf") + g("ibsmun");
  return `<IBSCBSTot><vBCIBSCBS>${v2(g("bc_ibscbs"))}</vBCIBSCBS>`
    + `<gIBS><gIBSUF><vDif>${z}</vDif><vDevTrib>${z}</vDevTrib><vIBSUF>${v2(g("ibsuf"))}</vIBSUF></gIBSUF>`
    + `<gIBSMun><vDif>${z}</vDif><vDevTrib>${z}</vDevTrib><vIBSMun>${v2(g("ibsmun"))}</vIBSMun></gIBSMun>`
    + `<vIBS>${v2(ibs)}</vIBS><vCredPres>${z}</vCredPres><vCredPresCondSus>${z}</vCredPresCondSus></gIBS>`
    + `<gCBS><vDif>${z}</vDif><vDevTrib>${z}</vDevTrib><vCBS>${v2(g("cbs"))}</vCBS><vCredPres>${z}</vCredPres>`
    + `<vCredPresCondSus>${z}</vCredPresCondSus></gCBS></IBSCBSTot>`;
}

function endereco(prefixo, d, codMunPadrao) {
  return `<${prefixo}>` + tag("xLgr", d.logradouro, true, 60) + tag("nro", truthy(d.numero) ? d.numero : "SN", true, 60)
    + tag("xCpl", d.complemento, false, 60) + tag("xBairro", d.bairro, true, 60)
    + tag("cMun", dig(d.cod_municipio) || codMunPadrao || null) + tag("xMun", d.municipio, true, 60)
    + tag("UF", String(truthy(d.uf) ? d.uf : "SP").toUpperCase()) + tag("CEP", dig(d.cep), false)
    + "<cPais>1058</cPais><xPais>BRASIL</xPais>" + tag("fone", dig(d.telefone), false)
    + `</${prefixo}>`;
}

function contingencia(cfg) {
  const c = cfg.nfe_contingencia || {};
  return truthy(c.ativa) && String(truthy(c.motivo) ? c.motivo : "").trim().length >= 15 && truthy(c.desde) ? c : null;
}

// datetime.fromisoformat(desde) (+ fuso local se não tiver) .replace(microsecond=0).isoformat()
function isoDesde(desde) {
  const t = String(desde).trim();
  const m = t.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/);
  if (m && m[3]) {
    const hora = m[2].length === 5 ? `${m[2]}:00` : m[2];
    const fuso = m[3] === "Z" ? "+00:00" : (m[3].includes(":") ? m[3] : `${m[3].slice(0, 3)}:${m[3].slice(3)}`);
    return `${m[1]}T${hora}${fuso}`;
  }
  const d = new Date(m ? `${m[1]}T${m[2]}` : `${t}T00:00:00`);
  return isoLocal(d);
}

/**
 * Monta a NF-e (sem assinatura). Igual a nfe_emissao.montar.
 * ctx opcional: {agora, cnf, cont, notaReferenciada(chave) -> {data_emissao, itens, servico} | null,
 *                stRetido(item) -> item}
 * @returns {{chave: string, xml: string}}
 */
function montar(n, cfg, numero, serie, ambiente, ctx = {}) {
  const agora = ctx.agora || isoLocal(new Date());
  const hoje = agora.slice(0, 10);
  const ano = Number(agora.slice(0, 4));
  const op = R.operacaoDaNota(n, cfg);
  if (Number(op.fin) !== 1 && Number(op.fin) !== 4)
    throw new Error(`"${op.nome}" ainda não é emitida automaticamente (nota complementar ou de débito/crédito de `
      + "IBS/CBS): emita no site da SEFAZ e use “Registrar emitida”.");
  let s = n.servico || {};
  const t = n.tomador || {};
  const simples = cfg.crt === "1";
  const tp = tpAmb(ambiente);
  const cnf = ctx.cnf || String(1 + Math.floor(Math.random() * 99999999)).padStart(8, "0");
  const cont = ctx.cont || null;
  const tpEmis = cont ? "6" : "1";
  const chave = montarChave(UF_SP, hoje, cfg.cnpj, "55", serie, numero, tpEmis, cnf);
  let contXml = "";
  if (cont) contXml = `<dhCont>${isoDesde(cont.desde)}</dhCont>` + tag("xJust", semAcento(cont.motivo).trim(), true, 256);
  const docDest = dig(t.cpf_cnpj);
  const mesmaUf = String(truthy(t.uf) ? t.uf : "SP").toUpperCase() === String(truthy(cfg.uf) ? cfg.uf : "SP").toUpperCase();
  const indIe = String(truthy(t.ind_ie) ? t.ind_ie : "9");
  const indFinal = indIe === "9" ? "1" : "0";
  const ref = dig(s.ref_chave);
  const fz0 = s.fiscal || {};

  const ide = `<ide><cUF>${UF_SP}</cUF><cNF>${cnf}</cNF>`
    + tag("natOp", s.natureza || fz0.natureza || op.natureza, true, 60)
    + `<mod>55</mod><serie>${parseInt(serie, 10)}</serie><nNF>${parseInt(numero, 10)}</nNF><dhEmi>${agora}</dhEmi>`
    + `<tpNF>${Number(op.tp)}</tpNF><idDest>${mesmaUf ? "1" : "2"}</idDest><cMunFG>${dig(cfg.cod_municipio) || "3552205"}</cMunFG>`
    + `<tpImp>1</tpImp><tpEmis>${tpEmis}</tpEmis><cDV>${chave.slice(-1)}</cDV><tpAmb>${tp}</tpAmb><finNFe>${Number(op.fin)}</finNFe>`
    + `<indFinal>${indFinal}</indFinal><indPres>${dig(fz0.ind_pres) || "9"}</indPres>`
    + `<indIntermed>0</indIntermed><procEmi>0</procEmi><verProc>${VERSAO_APP}</verProc>${contXml}`
    + (ref ? `<NFref><refNFe>${ref}</refNFe></NFref>` : "") + "</ide>";
  const emit = "<emit>" + tag("CNPJ", dig(cfg.cnpj)) + tag("xNome", cfg.razao, true, 60)
    + tag("xFant", cfg.fantasia, false, 60) + endereco("enderEmit", cfg, "3552205")
    + tag("IE", dig(cfg.ie)) + `<CRT>${cfg.crt || "3"}</CRT>`
    + (simples && truthy(cfg.ibs_cbs_por_fora) && ano >= 2027 ? "<tpRegimeIBSCBS>1</tpRegimeIBSCBS>" : "")
    + "</emit>";
  const nomeDest = tp === "2" ? NOME_HOMOLOGACAO : t.nome;
  const dest = "<dest>" + (docDest.length === 14 ? tag("CNPJ", docDest) : tag("CPF", docDest)) + tag("xNome", nomeDest, true, 60)
    + endereco("enderDest", t) + `<indIEDest>${indIe}</indIEDest>`
    + (indIe === "1" ? tag("IE", dig(t.ie)) : "") + tag("email", t.email, false, 60) + "</dest>";

  let itens = n.itens || [];
  const frete = num(s.frete), desc = num(s.desconto_nfe);
  const pad = R.padraoPisCofins(cfg);
  let dataRef = hoje, origItens = [];
  if (Number(op.fin) === 4 && ref && ctx.notaReferenciada) {
    const o = ctx.notaReferenciada(ref);
    if (o && truthy(o.data_emissao)) {
      dataRef = String(o.data_emissao).slice(0, 10);
      origItens = o.itens || [];
      const ofz = (o.servico || {}).fiscal || {};
      s = { ...s, fiscal: { ...ofz, ...(s.fiscal || {}) } };
    }
  }
  if (origItens.length) {
    const chaveItem = (x) => String(x.codigo || x.item_id || x.descricao);
    const porCod = {};
    for (const x of origItens) porCod[chaveItem(x)] = x;
    itens = itens.map((i) => {
      const extra = {};
      for (const c of ["ibs_cst", "cclasstrib", "cativ_sn"]) {
        const v = (porCod[chaveItem(i)] || {})[c];
        if (truthy(v) && !truthy(i[c])) extra[c] = v;
      }
      return { ...i, ...extra };
    });
  }
  const destino = { uf: truthy(t.uf) ? t.uf : "SP", ind_ie: indIe, saida: Number(op.tp) === 1 && Number(op.fin) === 1 };
  if (R.temDifal(cfg, destino) && !R.difalUf(cfg, destino.uf).confirmada) {
    const U = String(destino.uf).toUpperCase();
    throw new Error(`Venda a consumidor de ${U}: confirme a alíquota interna/FCP de ${U} em `
      + "Configuração fiscal › NF-e › DIFAL antes de emitir (o DIFAL vai na nota e se paga por GNRE).");
  }
  const { a, xs: calc } = R.itensNfe(itens, frete, desc, cfg, dataRef, pad, destino);
  const comIbscbs = !simples || !truthy(a.teste);
  if (simples && truthy(a.simples_das) && a.sn_cbs <= 0)
    throw new Error("Simples Nacional em 2027: preencha as alíquotas efetivas de CBS e IBS do DAS (contabilidade) em "
      + "Configuração fiscal › NF-e — a NF-e leva a composição do DAS (NT 2026.005).");
  const dets = [];
  const tot = { bc: 0, icms: 0, prod: 0, pis: 0, cofins: 0, frete: 0, desc: 0 };
  const fz = s.fiscal || {};
  itens.forEach((i0, idx) => {
    const k = idx + 1;
    const x = calc[k - 1];
    let i = { ...i0 };
    for (const c of ["ibs_cst", "cclasstrib", "cativ_sn"]) if (!truthy(i0[c]) && truthy(fz[c])) i[c] = fz[c];
    const { vprod, vf, vd } = x;
    if (simples && dig(i.cst) === "101" && indIe === "9") i = { ...i, cst: "102" };
    if (indFinal === "0" && ["60", "500"].includes(dig(i.cst)) && ctx.stRetido) i = ctx.stRetido(i, idx);
    const [icms, bc, vicms] = icmsXml(i, simples, cfg, indFinal === "0", x.bc_icms);
    if (simples && dig(i.cst) === "101") {
      const pct = pCredSn(i, cfg);
      tot.cred_sn = get(tot, "cred_sn", 0) + r2(num(i.qtd) * num(i.v_unit) * pct / 100);
      tot.pct_sn = pct;
    }
    const basePc = vprod - vd;
    const [pis, vpis] = pisCofins("PIS", basePc, x.pis_cst, x.pis_aliq);
    const [cof, vcof] = pisCofins("COFINS", basePc, x.cofins_cst, x.cofins_aliq);
    const un = corta(truthy(i.un) ? i.un : "UN", 6);
    const gtin = [8, 12, 13, 14].includes(dig(i.gtin).length) ? dig(i.gtin) : "SEM GTIN";
    const cest = dig(i.cest);
    const cbenef = String(truthy(i.cbenef) ? i.cbenef : "").trim();
    const prod = "<prod>" + tag("cProd", i.codigo || i.item_id || k, true, 60) + `<cEAN>${gtin}</cEAN>`
      + tag("xProd", i.descricao, true, 120) + tag("NCM", dig(i.ncm))
      + (cest.length === 7 ? `<CEST>${cest}</CEST>` : "")
      + (cbenef ? tag("cBenef", String(i.cbenef).trim().toUpperCase()) : "")
      + tag("CFOP", dig(i.cfop))
      + tag("uCom", un) + `<qCom>${v4(i.qtd)}</qCom><vUnCom>${fmt(num(i.v_unit), 10)}</vUnCom><vProd>${v2(vprod)}</vProd>`
      + `<cEANTrib>${gtin}</cEANTrib>` + tag("uTrib", un) + `<qTrib>${v4(i.qtd)}</qTrib><vUnTrib>${fmt(num(i.v_unit), 10)}</vUnTrib>`
      + (vf ? `<vFrete>${v2(vf)}</vFrete>` : "") + (vd ? `<vDesc>${v2(vd)}</vDesc>` : "") + "<indTot>1</indTot>"
      + (simples && comIbscbs ? `<cAtivSN>${dig(i.cativ_sn || cfg.sn_cativ) || "01"}</cAtivSN>` : "")
      + "</prod>";
    const ibscbs = comIbscbs ? ibscbsXml(i, a, x) : "";
    const vItem = r2(vprod + vf - vd + (truthy(a.cobrado) ? x.ibs_uf + x.ibs_mun + x.cbs : 0));
    const dif = x.difal;
    let difXml = "";
    if (dif) {
      difXml = `<ICMSUFDest><vBCUFDest>${v2(dif.vBCUFDest)}</vBCUFDest><vBCFCPUFDest>${v2(dif.vBCUFDest)}</vBCFCPUFDest>`
        + `<pFCPUFDest>${v4(dif.pFCPUFDest)}</pFCPUFDest><pICMSUFDest>${v4(dif.pICMSUFDest)}</pICMSUFDest>`
        + `<pICMSInter>${fmt(num(dif.pICMSInter), 2)}</pICMSInter><pICMSInterPart>100.0000</pICMSInterPart>`
        + `<vFCPUFDest>${v2(dif.vFCPUFDest)}</vFCPUFDest><vICMSUFDest>${v2(dif.vICMSUFDest)}</vICMSUFDest>`
        + "<vICMSUFRemet>0.00</vICMSUFRemet></ICMSUFDest>";
      tot.difal = get(tot, "difal", 0) + dif.vICMSUFDest;
      tot.difal_fcp = get(tot, "difal_fcp", 0) + dif.vFCPUFDest;
    }
    dets.push(`<det nItem="${k}">${prod}<imposto><ICMS>${icms}</ICMS>${pis}${cof}${difXml}${ibscbs}</imposto>`
      + (truthy(a.cobrado) ? `<vItem>${v2(vItem)}</vItem>` : "") + "</det>");
    for (const [c, v] of [["bc", bc], ["icms", vicms], ["prod", vprod], ["pis", vpis], ["cofins", vcof], ["frete", vf], ["desc", vd],
      ["bc_ibscbs", x.base_ibs_cbs], ["ibsuf", x.ibs_uf], ["ibsmun", x.ibs_mun], ["cbs", x.cbs],
      ["sn_ibs", x.sn_ibs], ["sn_cbs", x.sn_cbs], ["vitem", vItem]]) tot[c] = get(tot, c, 0) + v;
  });
  const vnf = r2(tot.prod + tot.frete - tot.desc);
  const vCobrar = truthy(a.cobrado) ? r2(tot.vitem) : vnf;
  const totDif = "difal" in tot ? `<vFCPUFDest>${v2(tot.difal_fcp)}</vFCPUFDest><vICMSUFDest>${v2(tot.difal)}</vICMSUFDest>`
    + "<vICMSUFRemet>0.00</vICMSUFRemet>" : "";
  const total = `<total><ICMSTot><vBC>${v2(tot.bc)}</vBC><vICMS>${v2(tot.icms)}</vICMS><vICMSDeson>0.00</vICMSDeson>${totDif}<vFCP>0.00</vFCP>`
    + `<vBCST>0.00</vBCST><vST>0.00</vST><vFCPST>0.00</vFCPST><vFCPSTRet>0.00</vFCPSTRet><vProd>${v2(tot.prod)}</vProd>`
    + `<vFrete>${v2(tot.frete)}</vFrete><vSeg>0.00</vSeg><vDesc>${v2(tot.desc)}</vDesc><vII>0.00</vII><vIPI>0.00</vIPI>`
    + `<vIPIDevol>0.00</vIPIDevol><vPIS>${v2(tot.pis)}</vPIS><vCOFINS>${v2(tot.cofins)}</vCOFINS><vOutro>0.00</vOutro>`
    + `<vNF>${v2(vnf)}</vNF></ICMSTot>` + (comIbscbs ? ibscbsTot(tot, a) : "")
    + (truthy(a.cobrado) ? `<vNFTot>${v2(vCobrar)}</vNFTot>` : "") + "</total>";
  const transp = `<transp><modFrete>${dig(fz.frete_mod) || "9"}</modFrete></transp>`;
  const parcelas = s.parcelas || [];
  let cobr = "";
  if (parcelas.length && Number(op.fin) === 1) {
    const dups = parcelas.map((p, ix) => `<dup><nDup>${String(ix + 1).padStart(3, "0")}</nDup><dVenc>${p.vencimento}</dVenc>`
      + `<vDup>${v2(p.valor)}</vDup></dup>`).join("");
    cobr = `<cobr><fat><nFat>${parseInt(numero, 10)}</nFat><vOrig>${v2(vCobrar)}</vOrig><vDesc>0.00</vDesc><vLiq>${v2(vCobrar)}</vLiq></fat>${dups}</cobr>`;
  }
  let pag;
  if (Number(op.fin) === 4 || ["remessa", "retorno"].includes(op.chave))
    pag = "<pag><detPag><tPag>90</tPag><vPag>0.00</vPag></detPag></pag>";
  else
    pag = `<pag><detPag><indPag>${parcelas.length ? "1" : "0"}</indPag><tPag>99</tPag><xPag>Conforme fatura</xPag>`
      + `<vPag>${v2(vCobrar)}</vPag></detPag></pag>`;
  let inf = esc(n.info_adicional || "");
  const junta = (txt) => (inf + (!inf || inf.endsWith(".") ? "" : ".") + " " + txt).trim();
  for (const txt of textosIsencao(itens)) if (!inf.includes(txt)) inf = junta(txt);
  if (truthy(tot.cred_sn) && !inf.toUpperCase().replace(/É/g, "E").includes("APROVEITAMENTO DO CREDITO"))
    inf = junta(textoCreditoSn(tot.cred_sn, tot.pct_sn));
  inf = corta(inf, 5000);
  const adic = inf ? `<infAdic><infCpl>${inf}</infCpl></infAdic>` : "";
  const xml = `<NFe xmlns="${NS}"><infNFe versao="4.00" Id="NFe${chave}">${ide}${emit}${dest}${dets.join("")}${total}${transp}`
    + `${cobr}${pag}${adic}</infNFe></NFe>`;
  return { chave, xml };
}

// ------------------------------------------------------------------ envio, consulta, cancelamento e CC-e
// ctx = {nota, cfg, ambiente, cred, soap (fiscal-soap), reservarNumero() -> [numero, serie],
//        liberarNumero(), guardarTentativa(obj|null), notaReferenciada, stRetido, executar? (testes)}
const SOAP = () => require("./fiscal-soap");
const O_QUE_FAZER = {
  204: "Esta nota já foi autorizada antes. Use “Consultar situação” na nota em vez de enviar de novo.",
  209: "IE do destinatário inválida: confira a inscrição estadual do cliente (ou marque “não contribuinte”).",
  218: "Esta nota já está cancelada na SEFAZ: só registre o cancelamento no sistema.",
  219: "A mercadoria já circulou (passou por posto fiscal): não dá mais para cancelar — faça nota de devolução/entrada.",
  220: "Passou o prazo de cancelamento: peça o cancelamento extemporâneo no SIPET da SEFAZ-SP (só se a mercadoria não circulou).",
  221: "O cliente já CONFIRMOU o recebimento na SEFAZ, então só ele libera o cancelamento: peça para registrar "
    + "“Operação não realizada” (ou “Desconhecimento da operação”) na nota e depois clique em cancelar de novo.",
  225: "O arquivo saiu fora do padrão da SEFAZ. Veja qual campo o motivo cita e corrija; se persistir, me chame.",
  233: "IE do destinatário não cadastrada na SEFAZ: confira a IE ou marque o cliente como não contribuinte.",
  234: "IE do destinatário não vinculada ao CNPJ: confira a IE do cliente.",
  301: "DENEGADA: o emitente está irregular na SEFAZ. Fale com o contador antes de emitir outra nota.",
  302: "DENEGADA: o cliente está irregular na SEFAZ. Não venda com nota para este CNPJ antes de falar com o contador.",
  539: "Este número já tinha sido usado em outra nota.",
  600: "CSOSN 101 não vale para cliente não contribuinte: use 102 (o sistema já faz isso sozinho).",
  694: "Venda a consumidor final de outro estado precisa do DIFAL: emita no site da SEFAZ.",
  778: "NCM inexistente: corrija o NCM do produto em Configuração fiscal › Produtos.",
  806: "Operação com CFOP de outro estado e destinatário em SP (ou o contrário): confira a UF do cliente.",
  930: "CST 40 (isento) precisa do código de benefício (cBenef, ex.: SP010300 para módulo fotovoltaico) na regra do produto.",
  938: "Produto com ST para cliente contribuinte precisa dos valores do ST retido (o sistema tira da nota de compra).",
  998: "Serviço desativado pela SEFAZ (em SP a inutilização acabou em 11/11/2026 — número pulado não precisa ser inutilizado).",
  1115: "Falta o grupo IBS/CBS da reforma tributária (o sistema já envia para a Iluminar; se aparecer, me chame).",
};
function explicar(motivo) {
  const m = String(motivo || "").match(/^\D*(\d+)/);
  const dica = m ? O_QUE_FAZER[m[1]] : null;
  return dica ? motivo + " → O que fazer: " + dica : motivo;
}
const servicoConsulta = (chave) => (dig(chave).length === 44 && dig(chave)[34] === "6" ? "consulta_svc" : "consulta");
const nfeProc = (assinado, nfe, resp) => {
  const xa = String(assinado).match(/<NFe[\s>][\s\S]*<\/NFe>/);
  const pr = String(resp).match(/<protNFe[\s>][\s\S]*?<\/protNFe>/);
  return '<?xml version="1.0" encoding="UTF-8"?><nfeProc xmlns="' + NS + '" versao="4.00">'
    + (xa ? xa[0] : nfe) + (pr ? pr[0] : "") + "</nfeProc>";
};
const hojeLocal = () => isoLocal(new Date()).slice(0, 10);

async function consultaChave(ctx, chave) {
  const S = SOAP();
  const doc = '<consSitNFe xmlns="' + NS + '" versao="4.00"><tpAmb>' + tpAmb(ctx.ambiente) + "</tpAmb><xServ>CONSULTAR</xServ>"
    + "<chNFe>" + dig(chave) + "</chNFe></consSitNFe>";
  const { resp } = await S.chamar(ctx.cred, servicoConsulta(chave), ctx.ambiente, doc, null, { executar: ctx.executar });
  const txt = S.semNs(resp);
  const ret = S.bloco(txt, "retConsSitNFe");
  return { cStat: ret !== null ? S.texto(ret, "cStat") : null, xMotivo: ret !== null ? S.texto(ret, "xMotivo") || "" : "",
    prot: S.lerProt(txt), resp: txt };
}

/** Envio anterior sem resposta: pergunta à SEFAZ pela chave guardada antes de mandar outro. */
async function recuperar(ctx) {
  const t = (ctx.nota.servico || {}).tentativa;
  if (!t) return null;
  const c = await consultaChave(ctx, t.chave);
  if (c.cStat === "217" || c.cStat === "562") { await ctx.guardarTentativa(null); return null; }
  if (c.prot && ["100", "150"].includes(c.prot.cStat)) {
    const { chave, xml } = montar(ctx.nota, ctx.cfg, t.numero, t.serie, ctx.ambiente,
      { ...ctx, agora: t.agora, cnf: t.cnf, cont: t.cont || null });
    if (chave !== t.chave)
      throw new Error("A SEFAZ autorizou esta nota no envio anterior, mas ela foi editada depois: baixe o XML no "
        + "portal da SEFAZ (chave " + t.chave + ") e use “Registrar emitida”.");
    const assinado = ctx.executar ? xml : require("./fiscal-dsig").assinar(xml, "infNFe", ctx.cred.assinatura, "sha1");
    await ctx.guardarTentativa(null);
    return { numero: String(t.numero), chave, data_emissao: String(t.agora).slice(0, 10), status: "autorizada",
      protocolo: c.prot.nProt, xml: nfeProc(assinado, xml, c.resp),
      retorno: c.prot.cStat + " – " + c.prot.xMotivo + " (recuperada: a SEFAZ já tinha autorizado no envio sem resposta)" };
  }
  throw new Error("A nota enviada antes (chave " + t.chave + ") está assim na SEFAZ: " + c.cStat + " – " + c.xMotivo + ". "
    + "Confira no portal da SEFAZ antes de emitir de novo.");
}

async function emitirUma(ctx, espera) {
  const S = SOAP();
  const rec = await recuperar(ctx);
  if (rec) return rec;
  const [numero, serie] = await ctx.reservarNumero();
  const agora = isoLocal(new Date());
  const cnf = String(1 + Math.floor(Math.random() * 99999999)).padStart(8, "0");
  const cont = contingencia(ctx.cfg);
  const sfx = cont ? "_svc" : "";
  const { chave, xml: nfe } = montar(ctx.nota, ctx.cfg, numero, serie, ctx.ambiente, { ...ctx, agora, cnf, cont });
  await ctx.guardarTentativa({ chave, numero, serie, agora, cnf, ...(cont ? { cont } : {}) });
  const lote = '<enviNFe xmlns="' + NS + '" versao="4.00"><idLote>' + (Date.now() % 1e15) + "</idLote><indSinc>1</indSinc>" + nfe + "</enviNFe>";
  let resp, assinado;
  try {
    ({ resp, assinado } = await S.chamar(ctx.cred, "autorizacao" + sfx, ctx.ambiente, lote, "infNFe", { executar: ctx.executar }));
  } catch (e) {
    if (!cont) throw e;
    await ctx.guardarTentativa(null);
    throw new Error("A SVC-AN (contingência) não respondeu — ela só funciona quando a SEFAZ ativa a contingência de SP. "
      + "Desligue a contingência e tente na SEFAZ-SP, ou emita mais tarde. (" + e.message + ")");
  }
  const txt = S.semNs(resp);
  const ret = S.bloco(txt, "retEnviNFe");
  if (ret === null) throw new Error("Resposta inesperada da SEFAZ-SP na autorização. Use “Consultar situação” na nota antes de reenviar.");
  let cstat = S.texto(ret, "cStat");
  const mot = S.texto(ret, "xMotivo");
  let prot = S.lerProt(txt), textoProt = txt;
  if (cstat === "103") {
    const nrec = S.texto(ret, "nRec");
    for (let k = 0; k < 6; k++) {
      if (espera && !ctx.executar) await new Promise((r) => setTimeout(r, espera));
      const doc = '<consReciNFe xmlns="' + NS + '" versao="4.00"><tpAmb>' + tpAmb(ctx.ambiente) + "</tpAmb><nRec>" + nrec + "</nRec></consReciNFe>";
      textoProt = S.semNs((await S.chamar(ctx.cred, "ret_autorizacao" + sfx, ctx.ambiente, doc, null, { executar: ctx.executar })).resp);
      const c2 = S.bloco(textoProt, "retConsReciNFe");
      cstat = c2 !== null ? S.texto(c2, "cStat") : null;
      prot = S.lerProt(textoProt);
      if (cstat !== "105") break;
    }
  }
  const base = { numero: String(numero), chave, data_emissao: hojeLocal() };
  if (!prot && (cstat === "103" || cstat === "105"))
    return { ...base, status: "rejeitada", retorno: "105 – A SEFAZ ainda está processando a nota. Espere um "
      + "minuto e clique em “Consultar situação” (não emita de novo)." };
  await ctx.guardarTentativa(null);
  if (prot && ["100", "150"].includes(prot.cStat))
    return { ...base, status: "autorizada", protocolo: prot.nProt, xml: nfeProc(assinado, nfe, textoProt),
      retorno: prot.cStat + " – " + prot.xMotivo + (cont ? " (autorizada em CONTINGÊNCIA SVC-AN)" : "") };
  const motivo = prot ? prot.cStat + " – " + prot.xMotivo : cstat + " – " + mot;
  if (prot && ["110", "301", "302", "303"].includes(prot.cStat)) return { ...base, status: "rejeitada", retorno: "DENEGADA: " + motivo };
  return { ...base, status: "rejeitada", retorno: motivo };
}

/** Envia a NF-e; número já usado na SEFAZ (539) pula para o seguinte sozinho, até 10 vezes. */
async function emitir(ctx, espera = 2000, tentativas = 10) {
  const pulados = [];
  let r;
  for (let k = 0; k < tentativas; k++) {
    r = await emitirUma(ctx, espera);
    if (r.status === "rejeitada" && r.retorno.startsWith("539")) {
      pulados.push(r.numero);
      await ctx.liberarNumero();
      continue;
    }
    break;
  }
  if (pulados.length)
    r.retorno = r.retorno + " (Número(s) " + pulados.join(", ") + " já existia(m) na SEFAZ: o sistema pulou para o nº " + r.numero + ".)";
  if (r.retorno.startsWith("DENEGADA")) await ctx.liberarNumero();
  if (r.status === "rejeitada") {
    const den = r.retorno.startsWith("DENEGADA: ");
    r.retorno = (den ? "DENEGADA: " : "") + explicar(den ? r.retorno.slice("DENEGADA: ".length) : r.retorno);
  }
  return r;
}

async function consultar(ctx) {
  const c = await consultaChave(ctx, ctx.nota.chave);
  return { cStat: c.cStat, motivo: c.xMotivo, protocolo: (c.prot || {}).nProt || null };
}

const COND_USO_CCE = "A Carta de Correcao e disciplinada pelo paragrafo 1o-A do art. 7o do Convenio S/N, de 15 de dezembro de "
  + "1970 e pode ser utilizada para regularizacao de erro ocorrido na emissao de documento fiscal, desde que o erro "
  + "nao esteja relacionado com: I - as variaveis que determinam o valor do imposto tais como: base de calculo, "
  + "aliquota, diferenca de preco, quantidade, valor da operacao ou da prestacao; II - a correcao de dados "
  + "cadastrais que implique mudanca do remetente ou do destinatario; III - a data de emissao ou de saida.";

async function evento(ctx, doc, aceitos, erroPrefixo) {
  const S = SOAP();
  const { resp } = await S.chamar(ctx.cred, "evento_sp", ctx.ambiente, doc, "infEvento", { executar: ctx.executar });
  const txt = S.semNs(resp);
  const ret = S.bloco(txt, "retEvento");
  const cstat = ret !== null ? S.texto(ret, "cStat") : null;
  const mot = ret !== null ? S.texto(ret, "xMotivo") || "" : "";
  if (!aceitos.includes(cstat)) throw new Error(erroPrefixo + explicar(cstat + " – " + mot));
  return { cStat: cstat, motivo: mot, protocolo: ret !== null ? S.texto(ret, "nProt") : null, resp: txt };
}

async function cartaCorrecao(ctx, texto0, seq) {
  const texto = semAcento(texto0).split(/\s+/).filter(Boolean).join(" ");
  if (texto.length < 15 || texto.length > 1000) throw new Error("A correção precisa ter de 15 a 1.000 caracteres.");
  if (!(Number(seq) >= 1 && Number(seq) <= 20)) throw new Error("A SEFAZ aceita no máximo 20 cartas de correção por nota.");
  const ch = dig(ctx.nota.chave);
  if (ch.length !== 44) throw new Error("Esta nota não tem chave de acesso: faça a carta de correção no site da SEFAZ.");
  const sq = String(parseInt(seq, 10)).padStart(2, "0");
  const doc = '<envEvento xmlns="' + NS + '" versao="1.00"><idLote>' + Math.floor(Date.now() / 1000) + '</idLote><evento versao="1.00">'
    + '<infEvento Id="ID110110' + ch + sq + '"><cOrgao>' + UF_SP + "</cOrgao><tpAmb>" + tpAmb(ctx.ambiente) + "</tpAmb><CNPJ>" + dig(ctx.cfg.cnpj) + "</CNPJ>"
    + "<chNFe>" + ch + "</chNFe><dhEvento>" + isoLocal(new Date()) + "</dhEvento><tpEvento>110110</tpEvento><nSeqEvento>" + parseInt(seq, 10) + "</nSeqEvento>"
    + '<verEvento>1.00</verEvento><detEvento versao="1.00"><descEvento>Carta de Correcao</descEvento>'
    + "<xCorrecao>" + esc(texto) + "</xCorrecao><xCondUso>" + COND_USO_CCE + "</xCondUso></detEvento></infEvento></evento></envEvento>";
  const r = await evento(ctx, doc, ["135", "136"], "A SEFAZ-SP não registrou a carta de correção: ");
  return { ...r, texto, xml: r.resp };
}

async function cancelar(ctx, motivo) {
  const ch = dig(ctx.nota.chave), prot = dig(ctx.nota.protocolo);
  if (ch.length !== 44 || !prot)
    throw new Error("Esta nota não tem chave/protocolo de autorização: cancele no site da SEFAZ e registre o cancelamento.");
  const doc = '<envEvento xmlns="' + NS + '" versao="1.00"><idLote>' + Math.floor(Date.now() / 1000) + '</idLote><evento versao="1.00">'
    + '<infEvento Id="ID110111' + ch + '01"><cOrgao>' + UF_SP + "</cOrgao><tpAmb>" + tpAmb(ctx.ambiente) + "</tpAmb><CNPJ>" + dig(ctx.cfg.cnpj) + "</CNPJ>"
    + "<chNFe>" + ch + "</chNFe><dhEvento>" + isoLocal(new Date()) + "</dhEvento><tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento>"
    + '<verEvento>1.00</verEvento><detEvento versao="1.00"><descEvento>Cancelamento</descEvento><nProt>' + prot + "</nProt>"
    + "<xJust>" + corta(esc(motivo), 255) + "</xJust></detEvento></infEvento></evento></envEvento>";
  return evento(ctx, doc, ["135", "155"], "A SEFAZ-SP não cancelou: ");
}

module.exports = {
  NS, UF_SP, NOME_HOMOLOGACAO, TEXTOS_BENEFICIO, NCM_CONV_101,
  dvChave, montarChave, textosIsencao, textoCreditoSn, contingencia, montar, semAcento,
  O_QUE_FAZER, explicar, recuperar, emitir, consultar, cartaCorrecao, cancelar, nfeProc,
};
