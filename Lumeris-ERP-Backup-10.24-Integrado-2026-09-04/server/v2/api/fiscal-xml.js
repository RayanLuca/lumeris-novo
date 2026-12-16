"use strict";
// Fase 3 — Fiscal: leitura de XML (NF-e/NFS-e) e DANFE/DANFSe simplificado.
// Porte de fiscal/Nfe.lerXml + ibsCbsDaNota, Danfse.lerXml (campos usados
// na importação) e trechos de FiscalProdutos (linhasXml/stPorUnidade).
//
// Parser próprio, sem dependência: rejeita DOCTYPE/entidades (XXE), ignora
// namespaces (prefixo), comentários, CDATA vira texto. Não valida schema.
//
// Limite documentado: o PDF gerado aqui é um DANFE/DANFSe SIMPLIFICADO em
// texto (mesmos dados principais), não o layout oficial com código de
// barras do Danfe.java/Danfse.java.
const { truthy, ou, s, num, asMap } = require("./_util");
const { pyRound, dig, corta, title } = require("./fiscal-regras");
const { pdfTexto, xmlDesesc } = require("./entrega-arquivos");

// ------------------------------------------------------------------ parser
// Nó: {nome, attrs, filhos:[], texto}
function parseXml(texto0) {
  const texto = s(texto0);
  if (/<!DOCTYPE/i.test(texto) || /<!ENTITY/i.test(texto))
    throw new Error("XML com DOCTYPE/entidades não é aceito.");
  const raiz = { nome: "#raiz", attrs: {}, filhos: [], texto: "" };
  const pilha = [raiz];
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[A-Za-z_][\w:.-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  let viuElemento = false;
  while ((m = re.exec(texto)) !== null) {
    if (m[1] !== undefined) { pilha[pilha.length - 1].texto += m[1]; continue; }
    if (m[6] !== undefined) { pilha[pilha.length - 1].texto += xmlDesesc(m[6]); continue; }
    if (m[3] === undefined) continue; // comentário ou PI
    const nome = m[3].includes(":") ? m[3].split(":").pop() : m[3];
    if (m[2] === "/") {
      // fecha: sobe até achar o nome (tolerante a XML levemente quebrado)
      for (let i = pilha.length - 1; i >= 1; i--) {
        if (pilha[i].nome === nome) { pilha.length = i; break; }
      }
      continue;
    }
    const attrs = {};
    for (const am of (m[4] || "").matchAll(/([A-Za-z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
      const an = am[1].includes(":") ? am[1].split(":").pop() : am[1];
      attrs[an] = xmlDesesc(am[2] !== undefined ? am[2] : am[3]);
    }
    const no = { nome, attrs, filhos: [], texto: "" };
    pilha[pilha.length - 1].filhos.push(no);
    viuElemento = true;
    if (m[5] !== "/") pilha.push(no);
  }
  if (!viuElemento) throw new Error("XML vazio ou ilegível.");
  return raiz.filhos[0] || raiz;
}
function filhos(no, nome) {
  return no ? no.filhos.filter((f) => f.nome === nome) : [];
}
function filho(no, nome) {
  return filhos(no, nome)[0] || null;
}
// caminho "a/b/c" a partir do nó (filhos diretos)
function caminho(no, cam) {
  let atual = no;
  for (const parte of cam.split("/")) {
    if (!atual) return null;
    atual = filho(atual, parte);
  }
  return atual;
}
function textoDe(no) {
  if (!no) return "";
  let t = no.texto;
  for (const f of no.filhos) t += textoDe(f);
  return t.trim();
}
const t = (no, cam) => (no ? textoDe(caminho(no, cam)) : "");
// primeiro descendente (qualquer profundidade) com o nome
function iterPrimeiro(no, nome) {
  if (!no) return null;
  if (no.nome === nome) return no;
  for (const f of no.filhos) {
    const achou = iterPrimeiro(f, nome);
    if (achou) return achou;
  }
  return null;
}
function iterTodos(no, nome, out = []) {
  if (!no) return out;
  if (no.nome === nome) out.push(no);
  for (const f of no.filhos) iterTodos(f, nome, out);
  return out;
}
const g = (no, nome) => (no ? textoDe(filho(no, nome)) : "");
const norm = (x) => s(x).trim().toUpperCase();
function cnpjFmt(c0) {
  const d = dig(c0);
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  return s(c0);
}
const docFmt = cnpjFmt;
function brl(x) {
  const v = num(x);
  const sinal = v < 0 ? "-" : "";
  const [inteiro, cent] = Math.abs(v).toFixed(2).split(".");
  return `${sinal}${inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, ".")},${cent}`;
}

// ------------------------------------------------------------------ NF-e (Nfe.lerXml)
function somaTags(no, nomes) {
  if (!no) return 0.0;
  let soma = 0;
  for (const nome of nomes) for (const e of iterTodos(no, nome)) soma += num(textoDe(e));
  return pyRound(soma, 2);
}
function ibsCbsDaNota(inf) {
  const crt = t(inf, "emit/CRT").trim();
  const reg = { crt_fornecedor: crt, fornecedor_simples: ["1", "2", "4"].includes(crt), rev_credito: 2 };
  const tot = caminho(inf, "total/IBSCBSTot");
  if (tot) {
    const gi = filho(tot, "gIBS"), gc = filho(tot, "gCBS"), sn = filho(tot, "gTribSN");
    let ibs = gi ? num(t(gi, "vIBS")) : 0.0;
    let cbs = gc ? num(t(gc, "vCBS")) : 0.0;
    const presIbs = gi ? num(t(gi, "vCredPres")) : 0.0;
    const presCbs = gc ? num(t(gc, "vCredPres")) : 0.0;
    if (sn && !gi && !gc) {
      ibs = num(t(sn, "vIBSSN"));
      cbs = num(t(sn, "vCBSSN"));
    }
    return {
      ibs: pyRound(ibs, 2), cbs: pyRound(cbs, 2),
      ibs_cred_presumido: pyRound(presIbs, 2), cbs_cred_presumido: pyRound(presCbs, 2),
      ibs_cbs_base: num(t(tot, "vBCIBSCBS")), tem_ibs_cbs: true,
      ibs_cbs_das: !!sn && !gi, ...reg,
    };
  }
  const itens = filhos(inf, "det").map((d) => caminho(d, "imposto/IBSCBS")).filter(Boolean);
  let out;
  if (!itens.length) {
    out = { ibs: 0.0, cbs: 0.0, ibs_cred_presumido: 0.0, cbs_cred_presumido: 0.0, ibs_cbs_base: 0.0, tem_ibs_cbs: false };
  } else {
    let i1 = 0, c1 = 0, b1 = 0;
    for (const x of itens) {
      i1 += somaTags(x, ["vIBSUF", "vIBSMun", "vIBSSN"]);
      c1 += somaTags(x, ["vCBS", "vCBSSN"]);
      b1 += somaTags(x, ["vBC"]);
    }
    out = {
      ibs: pyRound(i1, 2), cbs: pyRound(c1, 2), ibs_cred_presumido: 0.0,
      cbs_cred_presumido: 0.0, ibs_cbs_base: pyRound(b1, 2), tem_ibs_cbs: true,
    };
  }
  return { ...out, ...reg };
}

function lerXmlNfe(texto) {
  let raiz;
  try {
    raiz = parseXml(texto);
  } catch {
    throw new Error("O arquivo XML não pôde ser lido. Confira se é o XML da NF-e.");
  }
  const inf = iterPrimeiro(raiz, "infNFe");
  if (!inf) throw new Error("Este XML não é de uma NF-e (não achei o bloco infNFe).");
  const ide = filho(inf, "ide"), emit = filho(inf, "emit"), dest = filho(inf, "dest");
  const tot = caminho(inf, "total/ICMSTot");
  const chave = dig(inf.attrs.Id);
  const dn = norm(g(dest, "xNome"));
  const forn = norm(ou(g(emit, "xFant"), g(emit, "xNome")));
  const emi = corta(s(ou(g(ide, "dhEmi"), g(ide, "dEmi"))), 10);
  const nota = {
    origem: "xml", chave: chave === "" ? null : chave,
    cnpj: cnpjFmt(ou(g(emit, "CNPJ"), g(emit, "CPF"))),
    numero: ou(g(ide, "nNF"), null), serie: ou(g(ide, "serie"), null),
    fornecedor: forn === "" ? null : forn, emissao: emi === "" ? null : emi,
    dest_nome: dn === "" ? null : dn,
    dest_cnpj: cnpjFmt(ou(g(dest, "CNPJ"), g(dest, "CPF"))),
    empresa: dn.includes("LUMERIS") ? "LUMERIS" : (dn.includes("ILUMINAR") ? "ILUMINAR" : null),
  };
  const avisos = [];
  if (dn !== "" && nota.empresa === null)
    avisos.push(`A nota está em nome de ${title(dn)}, não da empresa. Confira se o material vai mesmo para o estoque.`);
  const itens = [];
  for (const det of filhos(inf, "det")) {
    const p = filho(det, "prod");
    const vt = num(g(p, "vProd"));
    let extra = -num(g(p, "vDesc")) + num(g(p, "vFrete")) + num(g(p, "vSeg")) + num(g(p, "vOutro"));
    const imp = filho(det, "imposto");
    if (imp) {
      let soma = 0;
      for (const tagNome of ["vIPI", "vICMSST", "vFCPST", "vII"])
        for (const e of iterTodos(imp, tagNome)) soma += num(textoDe(e));
      extra += soma;
    }
    const q = num(g(p, "qCom"));
    const ct = pyRound(vt + extra, 2);
    itens.push({
      n: itens.length + 1, codigo: g(p, "cProd"), descricao: g(p, "xProd"), ncm: g(p, "NCM"),
      cfop: g(p, "CFOP"), un: g(p, "uCom").toUpperCase(), qtd: q, v_unit: num(g(p, "vUnCom")),
      v_total: vt, conferir: false, custo_total: ct,
      custo_unit: q !== 0 ? pyRound(ct / q, 6) : null,
    });
  }
  if (!itens.length) throw new Error("O XML não tem itens de produto.");
  const somaCt = itens.reduce((acc, i) => acc + num(i.custo_total), 0);
  let total = num(g(tot, "vNF"));
  if (total === 0) total = pyRound(somaCt, 2);
  const dif = pyRound(total - somaCt, 2);
  if (Math.abs(dif) >= 0.01) {
    let maior = itens[0];
    for (const i of itens) if (num(i.custo_total) > num(maior.custo_total)) maior = i;
    maior.custo_total = pyRound(num(maior.custo_total) + dif, 2);
    maior.custo_unit = num(maior.qtd) !== 0 ? pyRound(num(maior.custo_total) / num(maior.qtd), 6) : null;
  }
  const dups = [];
  for (const d of filhos(filho(inf, "cobr"), "dup"))
    if (g(d, "dVenc") !== "") dups.push({ vencimento: corta(g(d, "dVenc"), 10), valor: num(g(d, "vDup")) });
  Object.assign(nota, ibsCbsDaNota(inf));
  nota.itens = itens;
  nota.total_produtos = num(g(tot, "vProd"));
  nota.total_nota = pyRound(total, 2);
  nota.desconto = num(g(tot, "vDesc"));
  nota.frete = num(g(tot, "vFrete"));
  nota.ipi = num(g(tot, "vIPI"));
  nota.st = num(g(tot, "vST"));
  nota.outras = pyRound(num(g(tot, "vOutro")) + num(g(tot, "vSeg")), 2);
  nota.duplicatas = dups;
  nota.avisos = avisos;
  nota.rateio = itens.some((i) => Math.abs(num(i.custo_total) - num(i.v_total)) > 0.005);
  return nota;
}

// ------------------------------------------------------------------ NFS-e nacional (Danfse.lerXml, campos da importação)
function lerXmlNfse(xml) {
  const raiz = parseXml(xml);
  const inf = iterPrimeiro(raiz, "infNFSe");
  const dps = iterPrimeiro(raiz, "infDPS");
  if (!inf) throw new Error("XML de NFS-e inválido: falta o grupo infNFSe.");
  const emit = filho(inf, "emit");
  const toma = dps ? filho(dps, "toma") : null;
  let chave = s(inf.attrs.Id);
  if (chave.startsWith("NFS")) chave = chave.slice(3);
  return {
    chave, numero: t(inf, "nNFSe"), dh_proc: t(inf, "dhProc"), amb: t(dps, "tpAmb"),
    v_liq: t(inf, "valores/vLiq"), v_iss: t(inf, "valores/vISSQN"), v_ret: t(inf, "valores/vTotalRet"),
    dh_emi: t(dps, "dhEmi"),
    emit: { doc: ou(t(emit, "CNPJ"), t(emit, "CPF")), nome: t(emit, "xNome") },
    toma: { doc: ou(t(toma, "CNPJ"), t(toma, "CPF")), nome: t(toma, "xNome") },
    descricao: t(dps, "serv/cServ/xDescServ"),
    v_serv: t(dps, "valores/vServPrest/vServ"),
  };
}

// cidade/UF do emitente p/ planilha de recebidas (Fiscal.cidadeEmitente)
function cidadeEmitenteXml(xml) {
  try {
    const raiz = parseXml(xml);
    const e = iterPrimeiro(raiz, "enderEmit");
    if (!e) return ["", ""];
    return [title(g(e, "xMun").trim()), g(e, "UF").trim().toUpperCase()];
  } catch {
    return ["", ""];
  }
}

// ------------------------------------------------------------------ sugestões (FiscalProdutos.linhasXml)
function tagTexto(det, nome) {
  const m = det.match(new RegExp(`<${nome}>([^<]*)</${nome}>`));
  return m ? m[1].trim() : "";
}
function stPorUnidade(det) {
  const icms = det.match(/<ICMS>([\s\S]*?)<\/ICMS>/);
  const q = num(tagTexto(det, "qCom"));
  if (!icms || q <= 0) return null;
  const gr = icms[1];
  const tv = (nome) => num(tagTexto(gr, nome));
  let val;
  if (tagTexto(gr, "vICMSSTRet") !== "" || tagTexto(gr, "vBCSTRet") !== "") {
    val = { v_bc_st_ret: tv("vBCSTRet"), p_st: tv("pST"), v_icms_substituto: tv("vICMSSubstituto"), v_icms_st_ret: tv("vICMSSTRet") };
  } else if (tagTexto(gr, "vICMSST") !== "") {
    val = { v_bc_st_ret: tv("vBCST"), p_st: tv("pICMSST") + tv("pFCPST"), v_icms_substituto: tv("vICMS"), v_icms_st_ret: tv("vICMSST") };
  } else return null;
  if (num(val.v_icms_st_ret) <= 0 && num(val.v_bc_st_ret) <= 0) return null;
  const out = {};
  for (const [k, val2] of Object.entries(val)) out[k] = k === "p_st" ? val2 : num(val2) / q;
  return out;
}
function linhasXml(texto) {
  const out = new Map();
  for (const m of s(texto).matchAll(/<det nItem="(\d+)">([\s\S]*?)<\/det>/g)) {
    const det = m[2];
    const cst = det.match(/<ICMS\w*>[\s\S]*?<orig>(\d)<\/orig>[\s\S]*?<(?:CST|CSOSN)>(\d+)</);
    const gtin = tagTexto(det, "cEAN");
    const cest = tagTexto(det, "CEST");
    out.set(Number(m[1]), {
      cest: cest.replace(/^0+|0+$/g, "") === "" ? "" : cest,
      gtin: /^\d+$/.test(gtin) ? gtin : "", ncm: tagTexto(det, "NCM"), cfop: tagTexto(det, "CFOP"),
      origem: cst ? cst[1] : "", cst: cst ? cst[2] : "", st_un: stPorUnidade(det),
    });
  }
  return out;
}

// ------------------------------------------------------------------ DANFE simplificado (texto)
function nomeArquivo(emissao, numero, emitente, ext) {
  let emit = corta(s(emitente).replace(/[^0-9A-Za-zÀ-ÿ&.\- ]+/g, "").trim(), 50).trim();
  if (emit === "") emit = "emitente";
  return `${corta(s(emissao), 10)}_NF ${truthy(numero) ? numero : "s-n"}_${emit}.${ext}`;
}
const dataBr = (d) => {
  const x = corta(s(d), 10);
  return x.length === 10 ? `${x.slice(8, 10)}/${x.slice(5, 7)}/${x.slice(0, 4)}` : x;
};
// linhas p/ pdfTexto a partir do XML da NF-e (emitida ou recebida)
function linhasDanfeXml(xml, cancelada) {
  const raiz = parseXml(xml);
  const inf = iterPrimeiro(raiz, "infNFe");
  if (!inf) throw new Error("XML sem o bloco infNFe.");
  const ide = filho(inf, "ide"), emit = filho(inf, "emit"), dest = filho(inf, "dest");
  const tot = caminho(inf, "total/ICMSTot");
  const endE = filho(emit, "enderEmit"), endD = filho(dest, "enderDest");
  const linhas = [
    { t: "DANFE — Documento Auxiliar da NF-e (simplificado)", tam: 14, negrito: true },
    ...(cancelada ? [{ t: "*** NOTA CANCELADA ***", tam: 13, negrito: true }] : []),
    { t: `NF-e nº ${g(ide, "nNF")}  Série ${g(ide, "serie")}  Emissão ${dataBr(ou(g(ide, "dhEmi"), g(ide, "dEmi")))}`, negrito: true },
    `Chave de acesso: ${dig(inf.attrs.Id)}`,
    `Natureza: ${g(ide, "natOp")}`,
    { t: "Emitente", negrito: true, espacoAntes: 8 },
    `${g(emit, "xNome")}  CNPJ/CPF ${docFmt(ou(g(emit, "CNPJ"), g(emit, "CPF")))}  IE ${g(emit, "IE")}`,
    `${g(endE, "xLgr")}, ${g(endE, "nro")} - ${g(endE, "xBairro")} - ${g(endE, "xMun")}/${g(endE, "UF")} CEP ${g(endE, "CEP")}`,
    { t: "Destinatário", negrito: true, espacoAntes: 8 },
    `${g(dest, "xNome")}  CNPJ/CPF ${docFmt(ou(g(dest, "CNPJ"), g(dest, "CPF")))}  IE ${g(dest, "IE")}`,
    `${g(endD, "xLgr")}, ${g(endD, "nro")} - ${g(endD, "xBairro")} - ${g(endD, "xMun")}/${g(endD, "UF")} CEP ${g(endD, "CEP")}`,
    { t: "Produtos", negrito: true, espacoAntes: 8 },
  ];
  for (const det of filhos(inf, "det")) {
    const p = filho(det, "prod");
    linhas.push(`${g(p, "cProd")} - ${g(p, "xProd")} | NCM ${g(p, "NCM")} CFOP ${g(p, "CFOP")} | ` +
      `${g(p, "qCom")} ${g(p, "uCom")} x R$ ${brl(g(p, "vUnCom"))} = R$ ${brl(g(p, "vProd"))}`);
  }
  linhas.push(
    { t: "Totais", negrito: true, espacoAntes: 8 },
    `Produtos R$ ${brl(g(tot, "vProd"))}  Frete R$ ${brl(g(tot, "vFrete"))}  Desconto R$ ${brl(g(tot, "vDesc"))}  ` +
    `ICMS R$ ${brl(g(tot, "vICMS"))}  IPI R$ ${brl(g(tot, "vIPI"))}  ST R$ ${brl(g(tot, "vST"))}`,
    { t: `Valor total da nota: R$ ${brl(g(tot, "vNF"))}`, negrito: true },
  );
  const dups = filhos(filho(inf, "cobr"), "dup");
  if (dups.length) {
    linhas.push({ t: "Duplicatas", negrito: true, espacoAntes: 8 });
    for (const d of dups) linhas.push(`${g(d, "nDup")} - vencimento ${dataBr(g(d, "dVenc"))} - R$ ${brl(g(d, "vDup"))}`);
  }
  const infCpl = t(inf, "infAdic/infCpl");
  if (infCpl) linhas.push({ t: "Informações complementares", negrito: true, espacoAntes: 8 }, infCpl);
  linhas.push({ t: "Documento simplificado gerado pelo ERP Lumeris a partir do XML autorizado.", tam: 8, espacoAntes: 12 });
  return linhas;
}
function linhasDanfseXml(xml, cancelada) {
  const d = lerXmlNfse(xml);
  return [
    { t: "DANFSe — Documento Auxiliar da NFS-e (simplificado)", tam: 14, negrito: true },
    ...(cancelada ? [{ t: "*** NOTA CANCELADA ***", tam: 13, negrito: true }] : []),
    { t: `NFS-e nº ${d.numero}  Emissão ${dataBr(ou(d.dh_emi, d.dh_proc))}`, negrito: true },
    `Chave de acesso: ${d.chave}`,
    { t: "Prestador", negrito: true, espacoAntes: 8 },
    `${d.emit.nome}  CNPJ/CPF ${docFmt(d.emit.doc)}`,
    { t: "Tomador", negrito: true, espacoAntes: 8 },
    `${d.toma.nome}  CNPJ/CPF ${docFmt(d.toma.doc)}`,
    { t: "Serviço", negrito: true, espacoAntes: 8 },
    d.descricao || "-",
    { t: "Valores", negrito: true, espacoAntes: 8 },
    `Serviços R$ ${brl(d.v_serv)}  ISS R$ ${brl(d.v_iss)}  Retenções R$ ${brl(d.v_ret)}`,
    { t: `Valor líquido: R$ ${brl(ou(d.v_liq, d.v_serv))}`, negrito: true },
    { t: "Documento simplificado gerado pelo ERP Lumeris a partir do XML autorizado.", tam: 8, espacoAntes: 12 },
  ];
}
// resumo da recebida sem XML (Danfe.gerarResumo)
function linhasResumoRecebida(r, cancelada) {
  const dados = asMap(r.dados);
  const linhas = [
    { t: "NF-e recebida — resumo (simplificado)", tam: 14, negrito: true },
    ...(cancelada ? [{ t: "*** NOTA CANCELADA ***", tam: 13, negrito: true }] : []),
    { t: `NF-e nº ${ou(r.numero, "s/n")}  Série ${ou(r.serie, "-")}  Emissão ${dataBr(r.emissao)}`, negrito: true },
    `Chave de acesso: ${ou(r.chave, "-")}`,
    `Emitente: ${ou(r.emitente, "-")}  CNPJ/CPF ${docFmt(r.emitente_cnpj)}`,
    `Destinatário: ${ou(dados.dest_nome, "-")}  CNPJ/CPF ${docFmt(dados.dest_cnpj)}`,
    `Empresa: ${ou(r.empresa, "-")}  Manifestação: ${ou(r.manifestacao, "-")}`,
  ];
  const itens = Array.isArray(dados.itens) ? dados.itens : [];
  if (itens.length) {
    linhas.push({ t: "Produtos", negrito: true, espacoAntes: 8 });
    for (const i of itens)
      linhas.push(`${ou(i.codigo, "")} - ${ou(i.descricao, "")} | NCM ${ou(i.ncm, "")} CFOP ${ou(i.cfop, "")} | ` +
        `${num(i.qtd)} ${ou(i.un, "")} x R$ ${brl(i.v_unit)} = R$ ${brl(i.v_total)}`);
  }
  linhas.push(
    { t: `Valor total da nota: R$ ${brl(r.valor)}`, negrito: true, espacoAntes: 8 },
    { t: "Resumo gerado pelo ERP Lumeris (XML completo não disponível).", tam: 8, espacoAntes: 12 },
  );
  return linhas;
}
const pdfDeLinhas = (linhas, titulo) => pdfTexto(linhas, titulo);

module.exports = {
  parseXml, filhos, filho, caminho, textoDe, t, iterPrimeiro, iterTodos, g,
  cnpjFmt, docFmt, brl, dataBr, nomeArquivo,
  lerXmlNfe, lerXmlNfse, ibsCbsDaNota, cidadeEmitenteXml,
  linhasXml, stPorUnidade, linhasDanfeXml, linhasDanfseXml, linhasResumoRecebida,
  pdfDeLinhas,
};
