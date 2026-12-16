"use strict";
// Estoque — controle financeiro (Fase 6): porte fiel de estoque/
// EstoqueFinNota.java + EstoqueFinTeto.java + EstoqueFinPainel.java +
// EstoqueFinPendencias.java + Ganchos.java (criarConta replicado de
// financeiro.js/Contas.criarConta, sem importar o módulo p/ evitar ciclo;
// nfeLerXml simples aqui dentro; nfeLerTexto sem fiscal portado -> 501).
// Nota de compra (ler XML, fila de Notas recebidas, lançar com conta a
// pagar ligada/criada e mapa de códigos do fornecedor), teto mensal de
// compras e liberações, perdas, painel do controle e pendências entre
// estoque e financeiro. SQL tipado $1..$n, número JS em coluna numérica.
const fs = require("fs");
const { transacao } = require("../core/database");
const { ApiError } = require("../core/auth-util");
const { truthy, ou, s, str, num, parseDate, hojeIso, br, normEmpresa, asList, asMap } = require("./_util");
const {
  AJUSTE, PERDAS, round2, norm, nomeFora, dataOk, agoraTxt,
  txtOuNulo, inteiroOuNull, registrarTrilha, paramsMapa, paramSet,
  custoNoDia, itensCalculados, porId, centroEspecial, poolDb,
} = require("./estoque-base");

const MOTIVOS = ["Avaria / dano", "Extravio / furto", "Descarte / obsoleto", "Outro"];
const CATEGORIA = "Materiais Aplicados na Prestação de Serviços";
const TIPOS = ["MATERIAL", "USO_INTERNO", "PATRIMONIO"];
// EstoqueFinNota.CODIGOS_FORA: códigos de receita nunca são conta da nota.
const CODIGOS_FORA = new Set([1, 2, 3, 4, 5, 6, 64, 49, 52, 53, 54, 55, 68]);
// ContasBase.CATEGORIA_CODIGO (a mesma lista que financeiro.js usa).
const CATEGORIA_CODIGO = {
  "KIT Fotovoltaico": 14, "Materiais Aplicados na Prestação de Serviços": 15, "Fretes pagos": 19,
  "Honorários - Instaladores Terceirizados": 20, "CREA / ART / Taxas Técnicas": 21,
  "Comissões de Vendedores": 28, "Marketing e Publicidade": 29, "ISS sobre Faturamento": 9,
  "Aluguel": 36, "Energia Elétrica": 37, "Telefonia e Internet": 37, "Telefonia Móvel": 37,
  "Seguros de Veículos": 40, "Materiais de Escritório": 41, "Água e Saneamento": 48,
  "Tarifas Bancárias": 57,
};

const round = (x, casas) => {
  const f = 10 ** casas;
  return Math.round((num(x) + Number.EPSILON) * f) / f;
};
const corta = (t, n) => s(t).slice(0, n);
const fmt2 = (x) => num(x).toFixed(2); // Py.fmt(x, 2)
function brl(x) { // Py.brl: 1.234,56
  const v = round2(x);
  const sinal = v < 0 ? "-" : "";
  const [inteiro, cents] = Math.abs(v).toFixed(2).split(".");
  return sinal + inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, ".") + "," + cents;
}
// Datas do banco são texto ISO; aceita Date por segurança.
const isoTxt = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : s(v).slice(0, 10));
const utc = (iso) => new Date(`${iso}T00:00:00Z`);
const diffDias = (de, ate) => Math.round((utc(ate) - utc(de)) / 86400000);
function somarDias(iso, n) {
  const d = utc(iso);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const marcas = (n, ini = 1) => Array.from({ length: n }, (_, i) => `$${ini + i}`).join(",");

// EstoqueFinTeto.fora: retorno de obra / ajuste de inventário não é compra.
const fora = (fornecedor) => nomeFora(fornecedor) || norm(fornecedor).startsWith("RETORNO");

// Ganchos.nfeFornChave: primeira palavra que identifica o fornecedor.
function fornChave(v) {
  for (const w of norm(v).match(/[A-Z0-9]+/g) || []) {
    if (w.length > 2 && !["LTDA", "IND", "COM", "COMERCIO", "INDUSTRIA"].includes(w)) return w;
  }
  return "";
}

function mesValido(v) {
  const t = s(v);
  if (/^\d{4}-\d{2}$/.test(t)) {
    const m = Number(t.slice(5));
    if (m >= 1 && m <= 12) return t;
  }
  return hojeIso().slice(0, 7);
}

// ------------------------------------------------------------------ configuração / teto
async function config(db) {
  const p = await paramsMapa(db);
  let desde = parseDate(p.estoque_controle_desde);
  if (!desde) {
    desde = `${hojeIso().slice(0, 7)}-01`;
    await paramSet(db, "estoque_controle_desde", desde);
  }
  return { teto: round2(num(p.estoque_teto)), desde };
}

async function salvarConfig(body, quem, ip) {
  const d = asMap(body);
  return transacao(async (ctx) => {
    const antes = await config(ctx);
    const v = {};
    if ("teto" in d) {
      const t = num(d.teto);
      if (t < 0) throw new ApiError("O teto não pode ser negativo.");
      v.estoque_teto = round2(t);
    }
    if (truthy(d.desde)) {
      const dd = parseDate(d.desde);
      if (!dd) throw new ApiError("Data de início inválida.");
      v.estoque_controle_desde = dd;
    }
    for (const [k, valor] of Object.entries(v)) await paramSet(ctx, k, valor);
    const depois = await config(ctx);
    if (Object.keys(v).length) {
      await registrarTrilha(ctx, quem, ip, "alterar", "params", "estoque_controle", antes, depois);
    }
    return depois;
  });
}

async function comprasMes(db, mes) {
  let total = 0;
  for (const r of await db.all(
    "SELECT fornecedor, SUM(qtd*preco_unit) AS v FROM estoque_entradas WHERE substr(data,1,7)=$1 GROUP BY fornecedor",
    [mes])) {
    if (!fora(r.fornecedor)) total += num(r.v);
  }
  return round2(total);
}

// Situação do teto no mês; extra = compra que ainda vai entrar.
async function tetoCalc(db, mes0, extra) {
  const mes = mesValido(mes0);
  const t = (await config(db)).teto;
  const lib = {};
  for (const r of await db.all(
    "SELECT status, SUM(valor) AS v FROM estoque_liberacoes WHERE mes=$1 GROUP BY status", [mes])) {
    lib[str(r.status)] = num(r.v);
  }
  const comp = await comprasMes(db, mes);
  const liberada = lib.liberada || 0, pendente = lib.pendente || 0;
  const limite = round2(t + liberada);
  const exc = t > 0 ? round2(Math.max(comp + num(extra) - limite, 0)) : 0;
  return {
    mes, teto: t, liberado: round2(liberada), pendente: round2(pendente), compras: comp, limite,
    disponivel: t > 0 ? round2(Math.max(limite - comp, 0)) : null, excedente: exc,
    precisa: round2(Math.max(exc - pendente, 0)),
    usado_pct: limite > 0 ? round(comp / limite * 100, 1) : null,
  };
}

async function teto(query) {
  const q = typeof query === "string" ? { mes: query } : asMap(query);
  const mes = truthy(q.mes) ? q.mes : s(q.data).slice(0, 7);
  return tetoCalc(poolDb, mes, num(ou(q.valor, q.extra)));
}

// ------------------------------------------------------------------ liberações
async function pedirLiberacao(body, quem, ip) {
  const d = asMap(body);
  const valor = round2(num(d.valor));
  const motivo = s(d.motivo).trim();
  if (valor <= 0) throw new ApiError("Informe o valor a liberar.");
  if (!motivo) throw new ApiError("Informe o motivo da compra acima do teto.");
  return transacao(async (ctx) => {
    const r = await ctx.one(
      "INSERT INTO estoque_liberacoes (mes, valor, origem, fornecedor, nf_id, motivo, pedido_por, pedido_em, status) " +
      "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'pendente') RETURNING id",
      [mesValido(d.mes), valor, ou(d.origem, "previa"), txtOuNulo(d.fornecedor),
       inteiroOuNull(d.nf_id), motivo, txtOuNulo(d.por) || txtOuNulo(quem), agoraTxt()]);
    await registrarTrilha(ctx, quem, ip, "criar", "estoque_liberacoes", r.id, null,
      { mes: mesValido(d.mes), valor, motivo, fornecedor: txtOuNulo(d.fornecedor) });
    return { id: r.id };
  });
}

async function decidirLiberacao(id, body, quem, ip) {
  const d = asMap(body);
  const st = d.status;
  if (!["liberada", "recusada", "pendente"].includes(st)) throw new ApiError("Decisão inválida.");
  const lid = inteiroOuNull(id);
  return transacao(async (ctx) => {
    const antes = lid === null ? null
      : await ctx.one("SELECT * FROM estoque_liberacoes WHERE id=$1", [lid]);
    if (!antes) throw new ApiError("Pedido de liberação não encontrado.");
    await ctx.query(
      "UPDATE estoque_liberacoes SET status=$1, decidido_por=$2, decidido_em=$3, obs=$4 WHERE id=$5",
      [st, txtOuNulo(d.por) || txtOuNulo(quem), st !== "pendente" ? agoraTxt() : null,
       txtOuNulo(d.obs), lid]);
    await registrarTrilha(ctx, quem, ip, "alterar", "estoque_liberacoes", lid, antes,
      await ctx.one("SELECT * FROM estoque_liberacoes WHERE id=$1", [lid]));
    return { ok: true };
  });
}

async function liberacoesDb(db, mes) {
  const args = [];
  let sql = "SELECT l.*, n.numero AS nf FROM estoque_liberacoes l LEFT JOIN estoque_nf n ON n.id=l.nf_id";
  if (truthy(mes)) { sql += " WHERE l.mes=$1"; args.push(mes); }
  return db.all(sql + " ORDER BY (l.status='pendente') DESC, l.id DESC", args);
}

async function liberacoes(query) {
  const q = typeof query === "string" ? { mes: query } : asMap(query);
  return liberacoesDb(poolDb, q.mes);
}

// ------------------------------------------------------------------ perdas
async function registrarPerda(body, quem, ip) {
  const d = asMap(body);
  const motivo = s(d.motivo).trim();
  if (!MOTIVOS.includes(motivo)) throw new ApiError("Escolha o motivo da perda.");
  const centro = await centroEspecial(poolDb, PERDAS, 50);
  const obs = s(d.obs).trim();
  // estoque-core é escrito em paralelo; require tardio evita ciclo na carga.
  const { salvarSaida } = require("./estoque-core");
  const r = await salvarSaida(
    { data: ou(d.data, hojeIso()), quem: d.quem, destino: `centro:${centro.id}`,
      item_id: d.item_id, qtd: d.qtd,
      obs: `Perda: ${motivo}${obs ? ` — ${obs}` : ""}` },
    null, quem, ip, { interno: true });
  const sid = r && typeof r === "object" ? r.id : r;
  await transacao(async (ctx) => {
    await ctx.query("UPDATE estoque_saidas SET motivo=$1 WHERE id=$2", [motivo, inteiroOuNull(sid)]);
    await registrarTrilha(ctx, quem, ip, "alterar", "estoque_saidas", sid, null, { motivo });
  });
  return { id: sid };
}

// ------------------------------------------------------------------ conta a pagar (gancho criarConta)
// Réplica de financeiro.js criarConta p/ "Pagar" em 1 parcela (o uso do
// estoque): linha de Custos com ano/mês do vencimento, status AGENDADO,
// código da categoria quando não vem, textos aparados/vazios viram NULL.
async function criarContaPagar(ctx, d) {
  const venc = parseDate(d.vencimento);
  const valor = num(d.valor);
  const nome = s(d.fornecedor_cliente).trim();
  if (venc === null || valor <= 0 || nome === "") {
    throw new ApiError("Informe fornecedor/cliente, valor e vencimento.");
  }
  const p = await paramsMapa(ctx);
  const empresa = normEmpresa(d.empresa, normEmpresa(p.empresa_conta_azul));
  const cod = d.codigo !== null && d.codigo !== undefined && d.codigo !== ""
    ? inteiroOuNull(d.codigo)
    : (CATEGORIA_CODIGO[s(d.categoria)] ?? null);
  const desc = s(d.descricao).trim();
  const obs = s(d.observacao).trim();
  const sp = d.so_pagamento;
  const r = await ctx.one(
    "INSERT INTO custos (ano, mes, codigo, descricao, empresa, valor, dia, status, observacao, vencimento, " +
    "fornecedor, categoria, forma, parcela, so_pagamento, data_pagamento, centro_custos, conta_id, modelo_id) " +
    "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id",
    [Number(venc.slice(0, 4)), Number(venc.slice(5, 7)), cod,
     desc === "" ? nome : desc, empresa, valor, null,
     str(ou(d.status, "AGENDADO")).toUpperCase(), obs === "" ? null : obs, venc,
     nome, txtOuNulo(d.categoria), txtOuNulo(d.forma), null,
     sp === null || sp === undefined || sp === "" ? null : inteiroOuNull(sp),
     null, txtOuNulo(d.centro_custos),
     d.conta_id === null || d.conta_id === undefined || d.conta_id === "" ? null : inteiroOuNull(d.conta_id),
     null]);
  return r.id;
}

// ------------------------------------------------------------------ nota: ajudantes
function custoIds(nf) {
  try {
    const bruto = truthy(nf && nf.custo_ids) ? nf.custo_ids : "[]";
    const lista = typeof bruto === "string" ? JSON.parse(bruto) : bruto;
    return asList(lista).map(inteiroOuNull).filter((x) => x !== null);
  } catch { return []; }
}

async function custosUsados(db) {
  const out = new Set();
  for (const r of await db.all("SELECT custo_ids FROM estoque_nf WHERE custo_ids IS NOT NULL")) {
    for (const id of custoIds(r)) out.add(id);
  }
  return out;
}

function dataCusto(c) {
  const d = parseDate(c.vencimento) || parseDate(c.data_pagamento);
  if (d) return d;
  const ano = inteiroOuNull(c.ano), mes = inteiroOuNull(c.mes);
  if (ano === null || mes === null || mes < 1 || mes > 12 || ano < 1) return null;
  return `${String(ano).padStart(4, "0")}-${String(mes).padStart(2, "0")}-01`;
}

// Contas a pagar (Custos) que podem ser desta nota: nº da NF no texto,
// mesmo valor, mesmo fornecedor (pontos; forte = 3+).
async function contasCandidatas(db, fornecedor, numero, total0, data, limite) {
  const base = parseDate(data) || hojeIso();
  const fk = fornChave(fornecedor);
  const nf = s(numero).replace(/\D/g, "").replace(/^0+/, "");
  const total = num(total0);
  const usados = await custosUsados(db);
  const pnf = nf.length >= 3 ? new RegExp(`(?<!\\d)0*${nf}(?!\\d)`) : null;
  const out = [];
  for (const c of await db.all("SELECT * FROM custos WHERE valor > 0")) {
    if (usados.has(c.id) || (c.codigo !== null && c.codigo !== undefined && CODIGOS_FORA.has(inteiroOuNull(c.codigo)))) continue;
    const d = dataCusto(c);
    if (!d) continue;
    const dif = diffDias(base, d);
    if (dif < -45 || dif > 150) continue;
    const txt = norm(`${s(c.descricao)} ${s(c.observacao)} ${s(c.fornecedor)}`);
    let pts = 0;
    if (pnf && pnf.test(txt)) pts += 3;
    if (truthy(total0) && total !== 0 && Math.abs(num(c.valor) - total) <= 0.05) pts += 2;
    if (fk && txt.includes(fk)) pts += 1;
    if (pts >= 2) {
      out.push({ id: c.id, descricao: c.descricao, fornecedor: c.fornecedor, valor: round2(c.valor),
        vencimento: d, status: c.status, so_pagamento: c.so_pagamento, pontos: pts, forte: pts >= 3 });
    }
  }
  out.sort((a, b) => b.pontos - a.pontos || a.vencimento.localeCompare(b.vencimento));
  return out.slice(0, limite);
}

// Nome já usado no sistema para este fornecedor (CNPJ das notas anteriores
// ou primeira palavra mais frequente nas entradas).
async function nomeFornecedor(db, nota) {
  const cnpj = s(nota.cnpj).replace(/\D/g, "");
  if (cnpj) {
    const r = await db.one(
      "SELECT fornecedor FROM estoque_nf WHERE cnpj=$1 AND fornecedor IS NOT NULL ORDER BY id DESC LIMIT 1",
      [cnpj]);
    if (r) return r.fornecedor;
  }
  const fk = fornChave(nota.fornecedor);
  if (fk) {
    let melhor = null, mx = -Infinity;
    for (const r of await db.all(
      "SELECT fornecedor, COUNT(*) AS n FROM estoque_entradas WHERE fornecedor IS NOT NULL GROUP BY fornecedor")) {
      if (fornChave(r.fornecedor) === fk && num(r.n) > mx) { mx = num(r.n); melhor = r.fornecedor; }
    }
    if (melhor !== null) return melhor;
  }
  return null;
}

async function jaLancada(db, nota) {
  const cnpj = s(nota.cnpj).replace(/\D/g, "");
  const numero = s(nota.numero).replace(/^0+/, "");
  let r = null;
  if (truthy(nota.chave)) r = await db.one("SELECT * FROM estoque_nf WHERE chave=$1", [str(nota.chave)]);
  if (!r && cnpj && numero) {
    r = await db.one("SELECT * FROM estoque_nf WHERE cnpj=$1 AND ltrim(numero,'0')=$2", [cnpj, numero]);
  }
  return r || null;
}

function titulo(t) {
  let out = "", ini = true;
  for (const c of s(t)) {
    out += ini ? c.toUpperCase() : c.toLowerCase();
    ini = !/\p{L}/u.test(c);
  }
  return out;
}

// ------------------------------------------------------------------ XML da NF-e (simples)
// Sem o fiscal portado: extrai infNFe/ide/emit/dest/det/prod/total/cobr
// por regex (namespace opcional), com o mesmo formato de Nfe.lerXml,
// incluindo rateio da diferença do total no maior item e duplicatas.
function desescapar(t) {
  return s(t)
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&").trim();
}
function blocoXml(xml, tag) {
  const m = s(xml).match(new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${tag}>`));
  return m ? m[1] : null;
}
function tagXml(xml, tag) {
  if (xml === null || xml === undefined) return "";
  const m = s(xml).match(new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${tag}>`));
  return m ? desescapar(m[1]) : "";
}
function blocosXml(xml, tag) {
  const out = [];
  const re = new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, "g");
  let m;
  while ((m = re.exec(s(xml))) !== null) out.push(m[1]);
  return out;
}
function cnpjFmt(v) {
  const d = s(v).replace(/\D/g, "");
  if (d.length === 14) return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
  if (d.length === 11) return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
  return d === "" ? null : d;
}

function lerXmlNfe(texto) {
  const xml = str(texto);
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
    throw new ApiError("O arquivo XML não pôde ser lido. Confira se é o XML da NF-e.");
  }
  const infM = xml.match(/<(?:\w+:)?infNFe\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?infNFe>/);
  if (!infM) throw new ApiError("Este XML não é de uma NF-e (não achei o bloco infNFe).");
  const inf = infM[2];
  const idM = infM[1].match(/\bId\s*=\s*"([^"]*)"/) || infM[1].match(/\bId\s*=\s*'([^']*)'/);
  const chave = (idM ? idM[1] : "").replace(/\D/g, "");
  const ide = blocoXml(inf, "ide"), emit = blocoXml(inf, "emit"), dest = blocoXml(inf, "dest");
  const tot = blocoXml(blocoXml(inf, "total") || "", "ICMSTot");
  const dn = norm(tagXml(dest, "xNome"));
  const forn = norm(ou(tagXml(emit, "xFant"), tagXml(emit, "xNome")));
  const emi = corta(ou(tagXml(ide, "dhEmi"), tagXml(ide, "dEmi")), 10);
  const nota = {
    origem: "xml", chave: chave === "" ? null : chave,
    cnpj: cnpjFmt(ou(tagXml(emit, "CNPJ"), tagXml(emit, "CPF"))),
    numero: ou(tagXml(ide, "nNF"), null), serie: ou(tagXml(ide, "serie"), null),
    fornecedor: forn === "" ? null : forn, emissao: emi === "" ? null : emi,
    dest_nome: dn === "" ? null : dn,
    dest_cnpj: cnpjFmt(ou(tagXml(dest, "CNPJ"), tagXml(dest, "CPF"))),
    empresa: dn.includes("LUMERIS") ? "LUMERIS" : dn.includes("ILUMINAR") ? "ILUMINAR" : null,
  };
  const avisos = [];
  if (dn && nota.empresa === null) {
    avisos.push(`A nota está em nome de ${titulo(dn)}, não da empresa. Confira se o material vai mesmo para o estoque.`);
  }
  const itens = [];
  for (const det of blocosXml(inf, "det")) {
    const p = blocoXml(det, "prod");
    const vt = num(tagXml(p, "vProd"));
    let extra = -num(tagXml(p, "vDesc")) + num(tagXml(p, "vFrete")) + num(tagXml(p, "vSeg")) + num(tagXml(p, "vOutro"));
    const imp = blocoXml(det, "imposto");
    if (imp !== null) {
      for (const tag of ["vIPI", "vICMSST", "vFCPST", "vII"]) {
        for (const v of blocosXml(imp, tag)) extra += num(desescapar(v));
      }
    }
    const q = num(tagXml(p, "qCom"));
    const ct = round2(vt + extra);
    itens.push({
      n: itens.length + 1, codigo: tagXml(p, "cProd") || null, descricao: tagXml(p, "xProd") || null,
      ncm: tagXml(p, "NCM") || null, cfop: tagXml(p, "CFOP") || null,
      un: norm(tagXml(p, "uCom")) || null, qtd: q, v_unit: num(tagXml(p, "vUnCom")), v_total: vt,
      conferir: false, custo_total: ct, custo_unit: q !== 0 ? round(ct / q, 6) : null,
    });
  }
  if (!itens.length) throw new ApiError("O XML não tem itens de produto.");
  const somaCt = itens.reduce((a, i) => a + num(i.custo_total), 0);
  let total = num(tagXml(tot, "vNF"));
  if (total === 0) total = round2(somaCt);
  const dif = round2(total - somaCt);
  if (Math.abs(dif) >= 0.01) {
    const maior = itens.reduce((a, i) => (num(i.custo_total) > num(a.custo_total) ? i : a), itens[0]);
    maior.custo_total = round2(num(maior.custo_total) + dif);
    maior.custo_unit = num(maior.qtd) !== 0 ? round(maior.custo_total / num(maior.qtd), 6) : null;
  }
  const dups = [];
  const cobr = blocoXml(inf, "cobr");
  if (cobr !== null) {
    for (const d of blocosXml(cobr, "dup")) {
      const venc = corta(tagXml(d, "dVenc"), 10);
      if (venc) dups.push({ vencimento: venc, valor: num(tagXml(d, "vDup")) });
    }
  }
  nota.itens = itens;
  nota.total_produtos = num(tagXml(tot, "vProd"));
  nota.total_nota = round2(total);
  nota.desconto = num(tagXml(tot, "vDesc"));
  nota.frete = num(tagXml(tot, "vFrete"));
  nota.ipi = num(tagXml(tot, "vIPI"));
  nota.st = num(tagXml(tot, "vST"));
  nota.outras = round2(num(tagXml(tot, "vOutro")) + num(tagXml(tot, "vSeg")));
  nota.duplicatas = dups;
  nota.avisos = avisos;
  nota.rateio = itens.some((i) => Math.abs(num(i.custo_total) - num(i.v_total)) > 0.005);
  return nota;
}

// ------------------------------------------------------------------ sugestão do item (Nfe.sugerir)
const CORES = { PT: "PRETO", PR: "PRETO", PRETA: "PRETO", VM: "VERMELHO", VERMELHA: "VERMELHO",
  AZ: "AZUL", VD: "VERDE", AM: "AMARELO", AMARELA: "AMARELO", BR: "BRANCO", BC: "BRANCO",
  BCO: "BRANCO", BRANCA: "BRANCO", CZ: "CINZA" };
const NOMES_COR = new Set(Object.values(CORES));
const SINONIMOS = { SB: ["STRING", "BOX"], REISOLAR: ["SOLAR"], FOTOVOLTAICO: ["SOLAR"],
  PLUG: ["PLUGUE"], DISJ: ["DISJUNTOR"], ABRAC: ["ABRACADEIRA"], TERM: ["TERMINAL"],
  ELETROD: ["ELETRODUTO"], PARAF: ["PARAFUSO"], CONEC: ["CONECTOR"], BIPOLAR: ["BI"],
  TRIPOLAR: ["TRI"], SCHNRIDER: ["SCHNEIDER"] };
const VAZIAS = new Set(["DE", "DO", "DA", "DOS", "DAS", "COM", "PARA", "POR", "EM", "NO", "NA",
  "MM", "MM2", "MT", "MTS", "METRO", "METROS", "UN", "UND", "PC", "PCT", "PCS", "COD", "REF",
  "FLEX", "FLEXIVEL", "ANTI", "CHAMA", "TIPO", "PAR", "KIT", "ATE", "FURO", "RL"]);

function tokens(v) {
  let t = norm(v).replace(/\bPCT\.?\s*\d+\b/g, " ").replace(/\b1\s*X\s*(?=\d)/g, " ");
  const out = new Set();
  for (const m of t.match(/\d+\/\d+|\d+(?:[.,]\d+)?[A-Z]*|[A-Z]+[0-9]*[A-Z0-9]*/g) || []) {
    const md = m.match(/^(\d+)(?:[.,](\d+))?(MM2?|M|MT|MTS)?$/);
    if (md) {
      const dec = (md[2] || "").replace(/0+$/, "");
      const val = md[1].replace(/^0+/, "") + (dec ? `.${dec}` : "");
      out.add(val === "" ? "0" : val);
      continue;
    }
    const w = CORES[m] || m;
    if (SINONIMOS[w]) for (const x of SINONIMOS[w]) out.add(x);
    else if (w.length > 1 && !VAZIAS.has(w)) out.add(w);
  }
  return out;
}
const critico = (t) => NOMES_COR.has(t) || /^\d+(\.\d+)?$|^\d+\/\d+$/.test(t);

// Para cada linha: mapa aprendido (código/descrição do fornecedor) primeiro;
// senão o item mais provável pelo nome (IDF), confiança e até 3 alternativas.
async function sugerir(db, nota, itensEstoque) {
  const ativos = itensEstoque.filter((i) => !(num(i.ativo) === 0 && i.ativo !== null && i.ativo !== undefined) && i.ativo !== false);
  const tk = new Map(ativos.map((i) => [i.id, tokens(i.nome)]));
  const df = new Map();
  for (const conj of tk.values()) for (const t of conj) df.set(t, (df.get(t) || 0) + 1);
  const n = Math.max(ativos.length, 1);
  const idf = new Map([...df].map(([t, c]) => [t, Math.log(1 + n / c)]));
  const cnpj = s(nota.cnpj).replace(/\D/g, "");
  const mapa = new Map();
  if (cnpj) {
    for (const r of await db.all(
      "SELECT cod_forn, descricao, item_id, fator FROM estoque_nf_mapa WHERE cnpj=$1", [cnpj])) {
      mapa.set(`${s(r.cod_forn)}\u0000`, r);
      mapa.set(`\u0000${norm(r.descricao)}`, r);
    }
  }
  const fk = fornChave(nota.fornecedor);
  const ja = new Set();
  if (fk) {
    for (const r of await db.all("SELECT DISTINCT item_id, fornecedor FROM estoque_entradas")) {
      if (fornChave(r.fornecedor) === fk) ja.add(r.item_id);
    }
  }
  const porIdMap = porId(ativos);
  const out = [];
  for (const ln of asList(nota.itens)) {
    let r = truthy(ln.codigo) ? mapa.get(`${s(ln.codigo)}\u0000`) : null;
    if (!r) r = mapa.get(`\u0000${norm(ln.descricao)}`);
    if (r && (r.item_id === null || r.item_id === undefined || porIdMap.has(r.item_id))) {
      const f = num(r.fator);
      out.push({ n: ln.n, acao: truthy(r.item_id) ? "item" : "fora", item_id: r.item_id ?? null,
        confianca: "aprendido", fator: f !== 0 ? f : 1, candidatos: [] });
      continue;
    }
    const tn = tokens(ln.descricao);
    const cands = [];
    for (const i of ativos) {
      const ti = tk.get(i.id);
      let peso = 0, sc = 0, comum = 0;
      for (const t of ti) { peso += idf.get(t) || 0; if (tn.has(t)) { sc += idf.get(t) || 0; comum++; } }
      if (peso === 0 || comum === 0 || (comum < 2 && ti.size > 1)) continue;
      let pontos = sc / peso;
      for (const t of ti) if (!tn.has(t) && critico(t)) { pontos *= 0.6; break; }
      const cu = num(ln.custo_unit), cm = num(i.custo_medio);
      if (cu > 0 && cm > 0) {
        const rz = Math.max(cu, cm) / Math.min(cu, cm);
        pontos += rz <= 1.35 ? 0.08 : rz >= 4 ? -0.15 : 0;
      }
      if (ja.has(i.id)) pontos += 0.08;
      cands.push([round(Math.min(pontos, 1), 3), i.id]);
    }
    cands.sort((a, b) => b[0] - a[0] ||
      s(porIdMap.get(a[1]).nome).localeCompare(s(porIdMap.get(b[1]).nome)));
    const top = cands.slice(0, 3);
    const melhor = top[0] || null;
    const folga = top.length > 1 ? melhor[0] - top[1][0] : 1;
    let conf = null;
    if (melhor && melhor[0] >= 0.8 && folga >= 0.05 && tk.get(melhor[1]).size >= 3) conf = "alta";
    else if (melhor && melhor[0] >= 0.6) conf = "media";
    out.push({ n: ln.n, acao: conf ? "item" : "indefinido", item_id: conf ? melhor[1] : null,
      confianca: conf, fator: 1,
      candidatos: top.map(([pontos, iid]) => ({ item_id: iid, nome: porIdMap.get(iid).nome, pontos })) });
  }
  return out;
}

// ------------------------------------------------------------------ ler nota / fila
async function lerNota(body) {
  const d = asMap(body);
  let nota;
  if (truthy(d.xml)) {
    nota = lerXmlNfe(d.xml);
  } else if (truthy(d.paginas) || truthy(d.ocr)) {
    throw new ApiError("Leitura de nota por imagem ainda não foi passada para a versão Node.", 501);
  } else {
    throw new ApiError("Envie o PDF ou o XML da nota.");
  }
  const arq = s(d.arquivo);
  nota.arquivo = arq === "" ? null : arq.slice(0, 200);
  nota.fornecedor_nota = nota.fornecedor;
  let nf = await nomeFornecedor(poolDb, nota);
  if (!truthy(nf)) {
    const t = titulo(nota.fornecedor);
    nf = t === "" ? null : t;
  }
  nota.fornecedor = nf;
  const its = await itensCalculados(poolDb);
  const sug = new Map((await sugerir(poolDb, nota, its)).map((x) => [str(x.n), x]));
  for (const ln of asList(nota.itens)) {
    const sg = sug.get(str(ln.n));
    if (sg) for (const [k, v] of Object.entries(sg)) if (k !== "n") ln[k] = v;
  }
  const ja = await jaLancada(poolDb, nota);
  nota.ja_lancada = ja ? { id: ja.id, data: isoTxt(ja.data), criado_em: ja.criado_em } : null;
  const numNf = s(nota.numero).replace(/^0+/, "");
  const fk = fornChave(nota.fornecedor);
  if (!ja && numNf) {
    const ant = (await poolDb.all(
      "SELECT fornecedor, data, COUNT(*) AS n FROM estoque_entradas WHERE ltrim(trim(nf),'0')=$1 GROUP BY fornecedor, data",
      [numNf])).filter((r) => !fk || fornChave(r.fornecedor) === fk);
    if (ant.length) {
      const n = ant.reduce((a, r) => a + num(r.n), 0);
      nota.avisos = nota.avisos || [];
      nota.avisos.unshift(
        `Atenção: já existem ${n} entrada(s) no estoque com a NF ${numNf} de ` +
        `${ou(ant[0].fornecedor, "fornecedor não informado")} (em ${br(isoTxt(ant[0].data))}). ` +
        "Se for a mesma nota, não lance de novo.");
      nota.entradas_existentes = n;
    }
  }
  let contas = await contasCandidatas(poolDb, ou(nota.fornecedor_nota, nota.fornecedor),
    nota.numero, nota.total_nota, nota.emissao, 5);
  if (truthy(nota.fornecedor) && nota.fornecedor !== nota.fornecedor_nota) {
    const vistos = new Set(contas.map((c) => c.id));
    for (const c of await contasCandidatas(poolDb, nota.fornecedor, nota.numero,
      nota.total_nota, nota.emissao, 5)) {
      if (!vistos.has(c.id)) contas.push(c);
    }
    contas.sort((a, b) => b.pontos - a.pontos);
  }
  nota.contas = contas;
  nota.teto = await tetoCalc(poolDb, hojeIso().slice(0, 7), 0);
  nota.motivos = [...MOTIVOS];
  return nota;
}

async function filaNotas() {
  const out = [];
  for (const r of await poolDb.all(
    "SELECT * FROM fiscal_recebidas WHERE estoque_status='aguardando' ORDER BY id")) {
    let dados = {};
    try { dados = typeof r.dados === "string" ? JSON.parse(r.dados || "{}") : asMap(r.dados); } catch { dados = {}; }
    const its = asList(dados.itens);
    const resumo = its.slice(0, 3).map((i) => corta(asMap(i).descricao, 40)).join(", ") +
      (its.length > 3 ? "…" : "");
    out.push({ id: r.id, numero: r.numero, fornecedor: r.emitente, itens: its.length, resumo,
      emissao: r.emissao, empresa: r.empresa,
      enviada_em: r.estoque_enviada_em ?? r.enviada_em ?? null });
  }
  return out;
}

async function recebida(db, rid) {
  const id = inteiroOuNull(rid);
  const r = id === null ? null : await db.one("SELECT * FROM fiscal_recebidas WHERE id=$1", [id]);
  if (!r) throw new ApiError("Nota recebida não encontrada.");
  return r;
}

// Nota que veio de Notas recebidas: liga às contas já geradas lá ou cria
// pelas parcelas do XML (nunca as duas).
async function contaAuto(db, r, nota) {
  const ids = s(r.custo_ids).split(",").map((x) => x.trim())
    .filter((x) => /^[0-9]+$/.test(x)).map(Number);
  const existentes = ids.length
    ? (await db.all(`SELECT id FROM custos WHERE id IN (${marcas(ids.length)})`, ids)).map((x) => x.id)
    : [];
  const ligar = ids.filter((id) => existentes.includes(id));
  if (ligar.length) {
    return { modo: "vincular", custo_ids: ligar,
      texto: `Liga à(s) ${ligar.length} conta(s) a pagar já gerada(s) em Notas recebidas.` };
  }
  const dups = asList(nota.duplicatas).map(asMap)
    .filter((x) => num(x.valor) > 0)
    .map((x) => ({ vencimento: x.vencimento, valor: x.valor }));
  if (!dups.length) dups.push({ vencimento: ou(nota.emissao, hojeIso()), valor: nota.total_nota });
  return { modo: "criar", parcelas: dups,
    texto: dups.length > 1
      ? `Cria a conta a pagar pelas ${dups.length} parcela(s) da nota.`
      : "Cria a conta a pagar pela parcela da nota." };
}

function lerArquivo(caminho) {
  try {
    return fs.readFileSync(str(caminho), "utf8");
  } catch {
    throw new ApiError("XML da nota não encontrado.");
  }
}

async function lerRecebida(id) {
  const r = await recebida(poolDb, id);
  if (r.estoque_status !== "aguardando") {
    throw new ApiError("Esta nota não está aguardando conferência no estoque.");
  }
  if (!truthy(r.xml_path) || !fs.existsSync(str(r.xml_path))) {
    throw new ApiError("XML da nota não encontrado.");
  }
  const nota = await lerNota({ xml: lerArquivo(r.xml_path),
    arquivo: `NF ${s(r.numero)} (Notas recebidas)` });
  nota.recebida_id = r.id;
  nota.empresa = ou(r.empresa, nota.empresa);
  nota.conta_auto = await contaAuto(poolDb, r, nota);
  return nota;
}

// ------------------------------------------------------------------ lançar a nota
function divergencias(d) {
  const out = [];
  for (const o of asList(d.linhas)) {
    const ln = asMap(o);
    const qr = ln.qtd_recebida, qn = ln.qtd_nf;
    if (qr === null || qr === undefined || qr === "" || qn === null || qn === undefined || qn === "") continue;
    const rec = num(qr), nf = num(qn);
    if (Math.abs(rec - nf) > 1e-6) {
      out.push({ descricao: corta(ln.descricao, 120), qtd_nf: nf, qtd_recebida: rec });
    }
  }
  if (out.length && s(d.motivo_divergencia).trim() === "") {
    throw new ApiError("Chegou quantidade diferente da nota: escreva o motivo (falta, avaria, troca…) para o financeiro cobrar o fornecedor.");
  }
  return out;
}

const msgRepetida = (ja) =>
  `Esta nota já foi lançada${ja ? ` em ${br(isoTxt(ja.data))}` : ""}. ` +
  "Para lançar de novo, exclua as entradas dela antes.";

// Guarda a escolha feita para o código do fornecedor para a próxima nota.
async function lembrar(ctx, cnpj, ln, itemId, qtd) {
  if (ln.lembrar === false) return;
  const desc = norm(ln.descricao);
  let cod = s(ln.codigo).trim();
  if (!cod) cod = desc ? `~${corta(desc, 80)}` : "";
  if (!cod) return;
  const qn = num(ln.qtd_nf);
  const fator = qtd !== null && qtd !== 0 && qn > 0 ? round(qtd / qn, 6) : 1;
  await ctx.query(
    "INSERT INTO estoque_nf_mapa (cnpj, cod_forn, descricao, item_id, fator, atualizado_em) VALUES ($1,$2,$3,$4,$5,$6) " +
    "ON CONFLICT (cnpj, cod_forn) DO UPDATE SET descricao=EXCLUDED.descricao, item_id=EXCLUDED.item_id, " +
    "fator=EXCLUDED.fator, atualizado_em=EXCLUDED.atualizado_em",
    [cnpj, cod, corta(desc, 200), itemId, fator, agoraTxt()]);
}

async function registrarNf(body, quem, ip) {
  const d0 = asMap(body);
  const d = { ...d0 };
  let receb = null;
  let diverg = [];
  if (truthy(d.recebida_id)) {
    receb = await recebida(poolDb, num(d.recebida_id));
    if (receb.estoque_status !== "aguardando") {
      throw new ApiError("Esta nota não está aguardando conferência no estoque.");
    }
    const notaXml = truthy(receb.xml_path) ? lerXmlNfe(lerArquivo(receb.xml_path)) : {};
    const auto = await contaAuto(poolDb, receb, notaXml);
    const itensXml = asList(notaXml.itens);
    let linhas = asList(d.linhas);
    if (itensXml.length) {
      if (linhas.length !== itensXml.length) {
        throw new ApiError("As linhas não batem com os itens da nota. Abra a nota de novo pela fila.");
      }
      linhas = linhas.map((o, i) => {
        const ln = { ...asMap(o) };
        delete ln.preco_unit;
        ln.custo_total = asMap(itensXml[i]).custo_total;
        ln.qtd_nf = asMap(itensXml[i]).qtd;
        return ln;
      });
    }
    const conta = { ...auto };
    delete conta.texto;
    d.linhas = linhas;
    d.total_nota = ou(notaXml.total_nota, d0.total_nota);
    d.chave = receb.chave;
    d.cnpj = receb.emitente_cnpj;
    d.numero = ou(d0.numero, receb.numero);
    d.origem = "xml";
    d.conta = conta;
    diverg = divergencias(d);
  }
  const data = dataOk(ou(d.data, hojeIso()));
  const forn = s(d.fornecedor).trim();
  const numero = s(ou(d.numero, d.nf)).trim();
  const cnpj = s(d.cnpj).replace(/\D/g, "");
  const its = await itensCalculados(poolDb);
  const porIdMap = porId(its);
  const porNome = new Map(its.map((i) => [norm(i.nome), i.id]));
  const entram = [], foraLinhas = [], novos = new Map();
  let k = 0;
  for (const o of asList(d.linhas)) {
    k++;
    const ln = asMap(o);
    const acao = ln.acao;
    const rot = corta(truthy(ln.descricao) ? str(ln.descricao) : `Linha ${k}`, 60);
    if (acao === "fora") { foraLinhas.push(ln); continue; }
    if (acao !== "item" && acao !== "novo") {
      throw new ApiError(`"${rot}": escolha o item do estoque, crie um novo ou marque como fora do estoque.`);
    }
    const qtd = num(ln.qtd);
    if (qtd <= 0) throw new ApiError(`"${rot}": informe a quantidade.`);
    const pu = ln.preco_unit, ctv = ln.custo_total;
    const semPu = pu === null || pu === undefined || pu === "";
    let preco, ct;
    if (!semPu) { preco = num(pu); ct = round2(qtd * preco); }
    else { ct = round2(num(ctv)); preco = round(ct / qtd, 6); }
    if (preco < 0 || (semPu && (ctv === null || ctv === undefined || ctv === ""))) {
      throw new ApiError(`"${rot}": informe o valor.`);
    }
    let item;
    if (acao === "item") {
      const iid = inteiroOuNull(ou(ln.item_id, 0)) || 0;
      if (!porIdMap.has(iid)) throw new ApiError(`"${rot}": escolha o item do estoque.`);
      item = iid;
    } else {
      const nv = asMap(ln.novo);
      const nome = s(nv.nome).trim();
      if (!nome) throw new ApiError(`"${rot}": informe o nome do item novo.`);
      const ex = porNome.get(norm(nome));
      if (ex) item = ex;
      else {
        if (!novos.has(norm(nome))) {
          novos.set(norm(nome), { nome, categoria: ou(nv.categoria, "SEM CADASTRO") });
        }
        item = `novo:${norm(nome)}`;
      }
    }
    entram.push({ ln, item, qtd, preco, ct });
  }
  if (!entram.length) {
    throw new ApiError(foraLinhas.length
      ? "Nenhuma linha entra no estoque: escolha o item de pelo menos uma."
      : "Adicione pelo menos um item.");
  }
  const totalEst = round2(entram.reduce((a, e) => a + e.ct, 0));
  const totalFora = round2(foraLinhas.reduce((a, x) => a + num(x.custo_total), 0));
  const tn = round2(num(d.total_nota));
  const totalNota = tn !== 0 ? tn : round2(totalEst + totalFora);
  const chaveNota = { chave: d.chave, cnpj, numero };
  const temChave = truthy(d.chave) || (cnpj !== "" && numero !== "");
  if (temChave) {
    const ja = await jaLancada(poolDb, chaveNota);
    if (ja) throw new ApiError(msgRepetida(ja));
  }
  const conta = asMap(d.conta);
  const modo = truthy(conta.modo) ? str(conta.modo) : "nenhuma";
  if (!["vincular", "criar", "nenhuma", "sem_conta"].includes(modo)) {
    throw new ApiError("Opção de conta a pagar inválida.");
  }
  let ligar = [];
  const parcelas = [];
  if (modo === "vincular") {
    ligar = asList(conta.custo_ids).map(inteiroOuNull);
    let falta = !ligar.length || ligar.includes(null);
    if (!falta) {
      const achados = await poolDb.all(
        `SELECT id FROM custos WHERE id IN (${marcas(ligar.length)})`, ligar);
      falta = achados.length !== new Set(ligar).size;
    }
    if (falta) throw new ApiError("Escolha a conta a pagar já lançada para vincular.");
  } else if (modo === "criar") {
    if (!forn) throw new ApiError("Informe o fornecedor para criar a conta a pagar.");
    for (const o of asList(conta.parcelas)) {
      const p = asMap(o);
      parcelas.push([dataOk(p.vencimento, "Vencimento"), round2(num(p.valor))]);
    }
    if (!parcelas.length) parcelas.push([dataOk(ou(conta.vencimento, data), "Vencimento"), totalNota]);
    for (const [, v] of parcelas) {
      if (v <= 0) throw new ApiError("Parcela da conta a pagar com valor inválido.");
    }
  }
  const mes = data.slice(0, 7);
  const empresa = normEmpresa(d.empresa, "ILUMINAR");
  const resumoFora0 = corta(
    foraLinhas.map((x) => `${corta(x.descricao, 50)} (${fmt2(num(x.custo_total))})`).join("; "), 900);
  const resumoFora = resumoFora0 === "" ? null : resumoFora0;
  const lib = asMap(d.liberacao);
  const divBase = diverg.length
    ? { linhas: diverg, motivo: s(d.motivo_divergencia).trim(), por: s(d.conferido_por).trim() }
    : null;
  try {
    return await transacao(async (ctx) => {
      await config(ctx);
      if (temChave) {
        const ja = await jaLancada(ctx, chaveNota);
        if (ja) throw new ApiError(msgRepetida(ja));
      }
      const sit = await tetoCalc(ctx, mes, totalEst);
      const precisa = sit.precisa;
      if (precisa > 0.005 && s(lib.motivo).trim() === "") {
        throw new ApiError(
          `Esta compra passa do teto de compras do mês em R$ ${brl(precisa)}. ` +
          "Informe o motivo para abrir o pedido de liberação.");
      }
      const em = parseDate(d.emissao) || data;
      const nfRow = await ctx.one(
        "INSERT INTO estoque_nf (chave, numero, serie, cnpj, fornecedor, emissao, data, total_produtos, " +
        "total_nota, total_estoque, empresa, origem, arquivo, custo_ids, sem_conta, fora, criado_em, " +
        "recebida_id, divergencia) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id",
        [truthy(d.chave) ? str(d.chave) : null, numero === "" ? null : numero,
         s(d.serie) === "" ? null : s(d.serie), cnpj === "" ? null : cnpj, forn === "" ? null : forn,
         em, data, num(d.total_produtos) !== 0 ? num(d.total_produtos) : null,
         totalNota, totalEst, empresa, ou(d.origem, "manual"),
         truthy(d.arquivo) ? str(d.arquivo) : null,
         ligar.length ? JSON.stringify(ligar) : null, modo === "sem_conta" ? 1 : 0,
         resumoFora, agoraTxt(), receb ? receb.id : null,
         divBase ? JSON.stringify(divBase) : null]);
      const nid = nfRow.id;
      if (receb) {
        const dj = divBase ? JSON.stringify({ ...divBase, data }) : null;
        const upd = await ctx.query(
          "UPDATE fiscal_recebidas SET estoque_status='lancada', estoque_nf_id=$1, estoque_divergencia=$2 " +
          "WHERE id=$3 AND estoque_status='aguardando'", [nid, dj, receb.id]);
        if (upd.rowCount !== 1) throw new ApiError(msgRepetida(null));
      }
      const idsNovos = new Map();
      for (const [chaveNovo, nv] of novos) {
        const ex = await ctx.one(
          "SELECT id FROM estoque_itens WHERE UPPER(TRIM(nome))=UPPER(TRIM($1))", [nv.nome]);
        const cat = s(nv.categoria).trim().toUpperCase();
        idsNovos.set(chaveNovo, ex ? ex.id : (await ctx.one(
          "INSERT INTO estoque_itens (codigo, nome, categoria, minimo, maximo, saldo_inicial, custo_inicial, ativo) " +
          "VALUES (NULL,$1,$2,0,0,0,0,1) RETURNING id",
          [s(nv.nome).trim(), cat === "" ? null : cat])).id);
      }
      const eids = [];
      for (const e of entram) {
        const iid = typeof e.item === "string" ? idsNovos.get(e.item.slice(5)) : e.item;
        e.item = iid;
        const tp = s(e.ln.tipo).trim().toUpperCase();
        if (TIPOS.includes(tp)) await ctx.query("UPDATE estoque_itens SET tipo=$1 WHERE id=$2", [tp, iid]);
        eids.push((await ctx.one(
          "INSERT INTO estoque_entradas (data, fornecedor, nf, item_id, qtd, preco_unit, criado_em, nf_id) " +
          "VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
          [data, forn === "" ? null : forn, numero === "" ? null : numero, iid, e.qtd, e.preco,
           agoraTxt(), nid])).id);
      }
      if (cnpj) {
        for (const e of entram) await lembrar(ctx, cnpj, e.ln, e.item, e.qtd);
        for (const x of foraLinhas) await lembrar(ctx, cnpj, x, null, null);
      }
      let lid = null;
      if (precisa > 0.005) {
        lid = (await ctx.one(
          "INSERT INTO estoque_liberacoes (mes, valor, origem, fornecedor, nf_id, motivo, pedido_por, pedido_em, status) " +
          "VALUES ($1,$2,'nota',$3,$4,$5,$6,$7,'pendente') RETURNING id",
          [mes, round2(precisa), forn === "" ? null : forn, nid, s(lib.motivo).trim(),
           txtOuNulo(lib.por) || txtOuNulo(quem), agoraTxt()])).id;
      }
      const contaIds = [];
      if (modo === "criar") {
        const partEst = totalEst + totalFora > 0 ? totalEst / (totalEst + totalFora) : 1;
        const n = parcelas.length;
        for (let kk = 0; kk < parcelas.length; kk++) {
          const [venc, valor] = parcelas[kk];
          const vEst = round2(valor * partEst);
          const partes = [[vEst, 1, "Compra de estoque"]];
          if (round2(valor - vEst) > 0.004) partes.push([round2(valor - vEst), null, "Material fora do estoque"]);
          for (const [v, soPag, rotulo] of partes) {
            if (v <= 0) continue;
            contaIds.push(await criarContaPagar(ctx, {
              vencimento: venc, valor: v, fornecedor_cliente: forn, categoria: CATEGORIA,
              codigo: 15, so_pagamento: soPag, empresa,
              descricao: rotulo + (numero === "" ? "" : ` · NF ${numero}`) + ` · ${forn}` +
                (n > 1 ? ` (${kk + 1}/${n})` : ""),
              observacao: `Gerada pela entrada de estoque de ${br(data)} (${entram.length} itens)` +
                (soPag === null && resumoFora ? `. Fora do estoque: ${resumoFora}` : ""),
            }));
          }
        }
        await ctx.query("UPDATE estoque_nf SET custo_ids=$1 WHERE id=$2", [JSON.stringify(contaIds), nid]);
        if (receb) {
          await ctx.query(
            "UPDATE fiscal_recebidas SET custo_ids=$1 WHERE id=$2 AND COALESCE(custo_ids,'')=''",
            [contaIds.join(","), receb.id]);
        }
      }
      if (receb) {
        const descricao = `Entrada no estoque: ${eids.length} item(ns), ${fmt2(totalEst).replace(".", ",")}` +
          (diverg.length
            ? `. DIVERGÊNCIA: ${diverg.length} linha(s) chegaram diferente da nota — ${s(d.motivo_divergencia).trim()}`
            : ".");
        await ctx.query(
          "INSERT INTO fiscal_eventos (nota_id, recebida_id, quando, tipo, descricao) VALUES ($1,$2,$3,$4,$5)",
          [null, receb.id, agoraTxt(), "estoque", descricao]);
      }
      await registrarTrilha(ctx, quem, ip, "criar", "estoque_nf", nid, null,
        { numero: numero || null, fornecedor: forn || null, data, total_estoque: totalEst,
          total_nota: totalNota, lancadas: eids.length, fora: foraLinhas.length, modo });
      return { nf_id: nid, lancadas: eids.length, total: totalEst, fora: foraLinhas.length,
        novos: idsNovos.size, conta_ids: contaIds.length ? contaIds : ligar,
        conta_id: contaIds.length ? contaIds[0] : null, liberacao_id: lid };
    });
  } catch (e) {
    if (e && e.code === "23505") {
      if (String(e.message || "").includes("estoque_nf")) {
        throw new ApiError(msgRepetida(temChave ? await jaLancada(poolDb, chaveNota) : null));
      }
      throw new ApiError("Já existe um item do estoque com esse nome: escolha o item existente na linha da nota.");
    }
    throw e;
  }
}

// ------------------------------------------------------------------ pendências
// Entradas de compra a partir de `desde`, agrupadas por nota (nf_id) ou
// por fornecedor + NF + data.
async function gruposEntradas(db, desde) {
  const g = new Map();
  for (const e of await db.all(
    "SELECT * FROM estoque_entradas WHERE data>=$1 ORDER BY data, id", [desde])) {
    if (fora(e.fornecedor)) continue;
    const k = truthy(e.nf_id) ? `nf:${e.nf_id}`
      : `g:${norm(e.fornecedor)}|${s(e.nf).trim()}|${isoTxt(e.data)}`;
    if (!g.has(k)) {
      g.set(k, { chave: k, nf_id: e.nf_id ?? null, fornecedor: e.fornecedor, nf: e.nf,
        data: isoTxt(e.data), valor: 0, itens: 0, ids: [] });
    }
    const x = g.get(k);
    x.valor = round2(x.valor + num(e.qtd) * num(e.preco_unit));
    x.itens += 1;
    x.ids.push(e.id);
  }
  return g;
}

const ORDEM_PEND = ["sem_conta", "valor", "custo_sem_nota"];

// Destinos sem vínculo (EstoqueDestinos.destinos, só o resumo que a
// pendência usa): saídas sem projeto nem centro, agrupadas pelo texto.
async function semVinculo(db) {
  const grupos = new Map();
  for (const r of await db.all(
    "SELECT destino_texto, vinc_tab, vinc_ref, centro_id, " +
    "valor - COALESCE((SELECT SUM(d.qtd) FROM estoque_devolucoes d WHERE d.saida_id=estoque_saidas.id),0) " +
    "* COALESCE(custo_unit,0) AS valor FROM estoque_saidas WHERE codigo_dre IS NULL")) {
    let ch = norm(r.destino_texto);
    if (!ch) ch = "(SEM DESTINO)";
    if (!grupos.has(ch)) {
      grupos.set(ch, { qtd: 0, valor: 0, vinc_tab: r.vinc_tab, centro_id: r.centro_id });
    }
    const x = grupos.get(ch);
    x.qtd += 1;
    x.valor = round2(x.valor + num(r.valor));
  }
  let destinos = 0, valor = 0, saidas = 0;
  for (const x of grupos.values()) {
    if (!truthy(x.vinc_tab) && !truthy(x.centro_id)) {
      destinos += 1;
      valor += x.valor;
      saidas += x.qtd;
    }
  }
  return { destinos, valor: round2(valor), saidas };
}

async function pendenciasDb(db) {
  const desde = (await config(db)).desde;
  const disp = new Set();
  for (const r of await db.all("SELECT tipo, ref FROM estoque_dispensas")) {
    disp.add(`${str(r.tipo)}\u0000${str(r.ref)}`);
  }
  const nfs = new Map();
  for (const r of await db.all("SELECT * FROM estoque_nf")) nfs.set(r.id, r);
  const lista = [];
  for (const [k, g] of await gruposEntradas(db, desde)) {
    const nf = truthy(g.nf_id) ? nfs.get(g.nf_id) : null;
    const base = { chave: g.chave, fornecedor: g.fornecedor, nf: g.nf, data: g.data, itens: g.itens };
    if (nf) {
      const ids = custoIds(nf);
      if (ids.length) {
        let soma = 0;
        for (const r of await db.all(
          `SELECT valor FROM custos WHERE id IN (${marcas(ids.length)})`, ids)) soma += num(r.valor);
        const pago = round2(soma);
        const tn = num(nf.total_nota);
        const alvo = round2(tn !== 0 ? tn : g.valor);
        if (Math.abs(pago - alvo) > 0.05 && !disp.has(`valor\u0000${k}`)) {
          lista.push({ ...base, tipo: "valor", valor: alvo, conta: pago,
            diferenca: round2(pago - alvo), custo_ids: ids });
        }
        continue;
      }
      if (truthy(nf.sem_conta)) continue;
    } else if (disp.has(`grupo\u0000${k}`)) {
      continue;
    }
    const alvo = round2(nf && num(nf.total_nota) !== 0 ? num(nf.total_nota) : g.valor);
    lista.push({ ...base, tipo: "sem_conta", valor: alvo, valor_estoque: g.valor,
      candidatas: await contasCandidatas(db, g.fornecedor, g.nf, alvo, g.data, 3) });
  }
  const usados = await custosUsados(db);
  for (const c of await db.all("SELECT * FROM custos WHERE codigo=15 AND valor>0 ORDER BY id DESC")) {
    const d = dataCusto(c);
    if (usados.has(c.id) || disp.has(`custo\u0000${c.id}`) || !d || d < desde) continue;
    lista.push({ tipo: "custo_sem_nota", chave: `custo:${c.id}`, custo_id: c.id,
      fornecedor: c.fornecedor, descricao: c.descricao, valor: round2(c.valor),
      data: d, so_pagamento: c.so_pagamento });
  }
  const sv = await semVinculo(db);
  const neg = (await itensCalculados(db))
    .filter((i) => num(i.saldo) < 0)
    .map((i) => ({ id: i.id, nome: i.nome, saldo: i.saldo }));
  const libs = (await liberacoesDb(db, null)).filter((l) => l.status === "pendente");
  lista.sort((a, b) => ORDEM_PEND.indexOf(a.tipo) - ORDEM_PEND.indexOf(b.tipo) ||
    s(a.data).localeCompare(s(b.data)));
  const resumo = {};
  for (const t of ORDEM_PEND) resumo[t] = lista.filter((x) => x.tipo === t).length;
  return { desde, lista, liberacoes: libs, negativos: neg, sem_vinculo: sv,
    total: lista.length + libs.length + (sv.destinos > 0 ? 1 : 0) + (neg.length ? 1 : 0),
    resumo };
}

async function pendencias() {
  return pendenciasDb(poolDb);
}

// Id da nota de uma pendência; nas entradas antigas (sem nota), cria a
// nota a partir do grupo. Dentro da transação de quem chama.
async function nfDaChave(ctx, chave) {
  if (chave.startsWith("nf:")) {
    const nid = inteiroOuNull(chave.slice(3));
    const achado = nid === null ? null
      : await ctx.one("SELECT id FROM estoque_nf WHERE id=$1", [nid]);
    if (!achado) throw new ApiError("Nota não encontrada.");
    return nid;
  }
  const g = (await gruposEntradas(ctx, "0000-00-00")).get(chave);
  if (!g) throw new ApiError("Entradas não encontradas (talvez já tenham sido resolvidas).");
  const nfNum = s(g.nf).trim();
  const nid = (await ctx.one(
    "INSERT INTO estoque_nf (numero, fornecedor, emissao, data, total_nota, total_estoque, empresa, origem, criado_em) " +
    "VALUES ($1,$2,$3,$4,$5,$6,'ILUMINAR','planilha',$7) RETURNING id",
    [nfNum === "" ? null : nfNum, g.fornecedor, g.data, g.data, g.valor, g.valor, agoraTxt()])).id;
  await ctx.query(
    `UPDATE estoque_entradas SET nf_id=$1 WHERE id IN (${marcas(g.ids.length, 2)})`,
    [nid, ...g.ids]);
  return nid;
}

async function resolverPendencia(body, quem, ip) {
  const d = asMap(body);
  const acao = d.acao;
  const chave = s(d.chave);
  if (!["dispensar_custo", "aceitar_valor", "vincular", "desvincular", "sem_conta", "criar"].includes(acao)) {
    throw new ApiError("Ação inválida.");
  }
  if (acao === "dispensar_custo") {
    const cid = inteiroOuNull(d.custo_id);
    if (cid === null) throw new ApiError("Escolha a conta a pagar.");
    return transacao(async (ctx) => {
      await ctx.query(
        "INSERT INTO estoque_dispensas (tipo, ref, criado_em) VALUES ('custo',$1,$2) ON CONFLICT DO NOTHING",
        [str(cid), agoraTxt()]);
      await registrarTrilha(ctx, quem, ip, "criar", "estoque_dispensas", `custo:${cid}`, null, { acao });
      return { ok: true };
    });
  }
  if (acao === "aceitar_valor") {
    return transacao(async (ctx) => {
      await ctx.query(
        "INSERT INTO estoque_dispensas (tipo, ref, criado_em) VALUES ('valor',$1,$2) ON CONFLICT DO NOTHING",
        [chave, agoraTxt()]);
      await registrarTrilha(ctx, quem, ip, "criar", "estoque_dispensas", chave, null, { acao });
      return { ok: true };
    });
  }
  return transacao(async (ctx) => {
    const nid = await nfDaChave(ctx, chave);
    const nf = await ctx.one("SELECT * FROM estoque_nf WHERE id=$1", [nid]);
    if (acao === "vincular") {
      const ids = asList(d.custo_ids).map(inteiroOuNull);
      let falta = !ids.length || ids.includes(null);
      if (!falta) {
        const achados = await ctx.all(
          `SELECT id FROM custos WHERE id IN (${marcas(ids.length)})`, ids);
        falta = achados.length !== new Set(ids).size;
      }
      if (falta) throw new ApiError("Escolha a conta a pagar.");
      const todos = [...new Set([...custoIds(nf), ...ids])].sort((a, b) => a - b);
      await ctx.query("UPDATE estoque_nf SET custo_ids=$1, sem_conta=0 WHERE id=$2",
        [JSON.stringify(todos), nid]);
      await registrarTrilha(ctx, quem, ip, "alterar", "estoque_nf", nid, nf,
        { ...nf, custo_ids: JSON.stringify(todos), sem_conta: 0 });
      return { ok: true, nf_id: nid };
    }
    if (acao === "desvincular") {
      await ctx.query("UPDATE estoque_nf SET custo_ids=NULL WHERE id=$1", [nid]);
      await ctx.query("DELETE FROM estoque_dispensas WHERE tipo='valor' AND ref=$1", [`nf:${nid}`]);
      await registrarTrilha(ctx, quem, ip, "alterar", "estoque_nf", nid, nf,
        { ...nf, custo_ids: null });
      return { ok: true, nf_id: nid };
    }
    if (acao === "sem_conta") {
      await ctx.query("UPDATE estoque_nf SET sem_conta=1, obs=$1 WHERE id=$2",
        [txtOuNulo(d.obs), nid]);
      await registrarTrilha(ctx, quem, ip, "alterar", "estoque_nf", nid, nf,
        { ...nf, sem_conta: 1, obs: txtOuNulo(d.obs) });
      return { ok: true, nf_id: nid };
    }
    // criar
    if (s(nf.fornecedor).trim() === "") {
      throw new ApiError("A entrada não tem fornecedor: corrija em Compras antes de criar a conta.");
    }
    const tn = num(nf.total_nota);
    const valor = round2(tn !== 0 ? tn : num(nf.total_estoque));
    const venc = dataOk(ou(d.vencimento, isoTxt(nf.data)), "Vencimento");
    const cid = await criarContaPagar(ctx, {
      vencimento: venc, valor, fornecedor_cliente: nf.fornecedor, categoria: CATEGORIA,
      codigo: 15, so_pagamento: 1,
      empresa: normEmpresa(ou(d.empresa, nf.empresa), "ILUMINAR"),
      descricao: "Compra de estoque" + (truthy(nf.numero) ? ` · NF ${nf.numero}` : "") + ` · ${nf.fornecedor}`,
      observacao: `Gerada pelo controle do estoque (entrada de ${br(isoTxt(nf.data))})`,
    });
    await ctx.query("UPDATE estoque_nf SET custo_ids=$1, sem_conta=0 WHERE id=$2",
      [JSON.stringify([cid]), nid]);
    await registrarTrilha(ctx, quem, ip, "alterar", "estoque_nf", nid, nf,
      { ...nf, custo_ids: JSON.stringify([cid]), sem_conta: 0 });
    return { ok: true, nf_id: nid, conta_id: cid };
  });
}

// ------------------------------------------------------------------ painel do controle
function mesesAte(ano, mes, n) {
  const out = [];
  let a = ano, m = mes;
  for (let i = 0; i < n; i++) {
    out.push([a, m]);
    if (m === 1) { a--; m = 12; } else m--;
  }
  return out.reverse();
}
const ym = (a, m) => `${a}-${String(m).padStart(2, "0")}`;
function fimMes(a, m) {
  const d = new Date(Date.UTC(a, m, 1));
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
const grupo = (g, nome) => {
  if (!g.has(nome)) g.set(nome, { nome, itens: 0, valor: 0 });
  return g.get(nome);
};
const somarGrupo = (x, v) => { x.itens += 1; x.valor = round2(x.valor + v); };
const porValorDesc = (a, b) => num(b.valor) - num(a.valor);

async function centroId(db, nome) {
  const r = await db.one("SELECT id FROM estoque_centros WHERE lower(nome)=lower($1)", [nome]);
  return r ? r.id : null;
}

function perdasPeriodo(pref, sai, ent, porIdMap, cidAj, cidPd) {
  const linhas = [];
  const motivos = {};
  let faltas = 0, sobras = 0, mov = 0;
  const nomeItem = (iid) => {
    const i = iid === null || iid === undefined ? null : porIdMap.get(iid);
    return i ? i.nome : null;
  };
  for (const x of sai) {
    if (!isoTxt(x.data).startsWith(pref)) continue;
    const c = x.centro_id === null || x.centro_id === undefined ? null : x.centro_id;
    if (c !== null && cidPd && c === cidPd) {
      const m = truthy(x.motivo) ? str(x.motivo) : "Sem motivo";
      motivos[m] = round2(num(motivos[m]) + num(x.valor));
      linhas.push({ data: isoTxt(x.data), item: nomeItem(x.item_id), qtd: x.qtd,
        valor: round2(x.valor), tipo: m, quem: x.quem, obs: x.obs });
    } else if (c !== null && cidAj && c === cidAj) {
      faltas += num(x.valor);
      linhas.push({ data: isoTxt(x.data), item: nomeItem(x.item_id), qtd: x.qtd,
        valor: round2(x.valor), tipo: "Falta na contagem", quem: x.quem, obs: x.obs });
    } else {
      mov += num(x.valor);
    }
  }
  for (const e of ent) {
    if (isoTxt(e.data).startsWith(pref) && norm(e.fornecedor) === norm(AJUSTE)) {
      const v = num(e.qtd) * num(e.preco_unit);
      sobras += v;
      linhas.push({ data: isoTxt(e.data), item: nomeItem(e.item_id), qtd: e.qtd,
        valor: round2(-v), tipo: "Sobra na contagem", quem: null, obs: null });
    }
  }
  const perdas = round2(Object.values(motivos).reduce((a, v) => a + v, 0));
  linhas.sort((a, b) => b.data.localeCompare(a.data));
  return { perdas, motivos, faltas: round2(faltas), sobras: round2(sobras),
    liquido: round2(perdas + faltas - sobras), movimentado: round2(mov),
    pct: mov > 0 ? round2((perdas + faltas) / mov * 100) : null,
    linhas: linhas.slice(0, 60) };
}

async function controlePainel(query) {
  const q = typeof query === "string" ? { mes: query } : asMap(query);
  const hoje = hojeIso();
  const mes = mesValido(q.mes);
  const its = await itensCalculados(poolDb);
  const porIdMap = porId(its);
  const cidAj = await centroId(poolDb, AJUSTE);
  const cidPd = await centroId(poolDb, PERDAS);
  const foraCons = new Set([cidAj, cidPd].filter((x) => x));
  const ent = await poolDb.all(
    "SELECT item_id, data, qtd, preco_unit, fornecedor, nf FROM estoque_entradas ORDER BY data, id");
  const sai = await poolDb.all(
    "SELECT id, item_id, data, qtd, valor, custo_unit, centro_id, vinc_tab, motivo, quem, obs " +
    "FROM estoque_saidas ORDER BY data, id");
  const dev = await poolDb.all(
    "SELECT s.item_id, d.data, d.qtd, s.custo_unit, s.centro_id " +
    "FROM estoque_devolucoes d JOIN estoque_saidas s ON s.id=d.saida_id");

  // 1) dinheiro no estoque
  const deGiro = new Set(its.filter((i) => i.tipo === "MATERIAL").map((i) => i.id));
  const total = round2(its.reduce((a, i) => a + num(i.valor), 0));
  const totalGiro = round2(its.filter((i) => deGiro.has(i.id)).reduce((a, i) => a + num(i.valor), 0));
  const cat = new Map(), porForn = new Map(), fornItem = new Map();
  for (const e of ent) {
    if (!fora(e.fornecedor) && truthy(e.fornecedor)) fornItem.set(e.item_id, e.fornecedor);
  }
  for (const i of its) {
    somarGrupo(grupo(cat, truthy(i.categoria) ? str(i.categoria) : "SEM CATEGORIA"), num(i.valor));
    if (num(i.valor) > 0) {
      const f = fornItem.get(i.id);
      somarGrupo(grupo(porForn, truthy(f) ? str(f) : "(sem compra registrada)"), num(i.valor));
    }
  }
  const entItem = new Map();
  for (const e of ent) {
    if (!entItem.has(e.item_id)) entItem.set(e.item_id, []);
    entItem.get(e.item_id).push({ data: isoTxt(e.data), qtd: e.qtd, preco_unit: e.preco_unit });
  }
  let minData = null;
  for (const lista of [ent, sai]) {
    for (const x of lista) {
      const d = isoTxt(x.data);
      if (d && (minData === null || d < minData)) minData = d;
    }
  }
  const primeiro = minData ? minData.slice(0, 7) : hoje.slice(0, 7);
  const evol = [];
  for (const [a, m] of mesesAte(Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)), 12)) {
    const mesE = ym(a, m);
    if (mesE < primeiro) continue;
    const fm = fimMes(a, m);
    const lim = fm < hoje ? fm : hoje;
    const quant = new Map(its.map((i) => [i.id, num(i.saldo_inicial)]));
    const somaQ = (id, delta) => quant.set(id, (quant.get(id) || 0) + delta);
    for (const e of ent) if (isoTxt(e.data) <= lim) somaQ(e.item_id, num(e.qtd));
    for (const x of sai) if (isoTxt(x.data) <= lim) somaQ(x.item_id, -num(x.qtd));
    for (const d of dev) if (isoTxt(d.data) <= lim) somaQ(d.item_id, num(d.qtd));
    let v = 0, vg = 0;
    for (const i of its) {
      const vi = Math.max(quant.get(i.id) || 0, 0) * custoNoDia(i, entItem.get(i.id) || [], lim);
      v += vi;
      if (deGiro.has(i.id)) vg += vi;
    }
    evol.push({ mes: mesE, valor: round2(v), giro: round2(vg) });
  }
  const cats = [...cat.values()].sort(porValorDesc);
  const forns = [...porForn.values()].sort(porValorDesc);
  const maiores = [...its].sort(porValorDesc).slice(0, 15)
    .filter((i) => num(i.valor) > 0)
    .map((i) => ({ id: i.id, nome: i.nome, saldo: i.saldo, custo_medio: i.custo_medio, valor: i.valor }));
  const valor = { total, itens: its.filter((i) => num(i.saldo) > 0).length, evolucao: evol,
    categorias: cats, fornecedores: forns, maiores,
    variacao: evol.length > 1 ? round2(evol[evol.length - 1].valor - evol[evol.length - 2].valor) : null };

  // 2) compras do mês
  const cf = new Map();
  for (const e of ent) {
    const d = isoTxt(e.data);
    if (d.startsWith(mes) && d.length >= 7 && !fora(e.fornecedor)) {
      const nome = truthy(e.fornecedor) ? str(e.fornecedor) : "(sem fornecedor)";
      if (!cf.has(nome)) cf.set(nome, { valor: 0, notas: new Set() });
      const f = cf.get(nome);
      f.valor = round2(f.valor + num(e.qtd) * num(e.preco_unit));
      f.notas.add(truthy(e.nf) ? e.nf : d);
    }
  }
  const serie = [];
  for (const [a, m] of mesesAte(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 6)) {
    const mesS = ym(a, m);
    let c = 0, sd = 0, dv = 0;
    for (const e of ent) {
      if (isoTxt(e.data).startsWith(mesS) && !fora(e.fornecedor)) c += num(e.qtd) * num(e.preco_unit);
    }
    for (const x of sai) {
      if (isoTxt(x.data).startsWith(mesS) && !foraCons.has(x.centro_id ?? -1)) sd += num(x.valor);
    }
    for (const d of dev) {
      if (isoTxt(d.data).startsWith(mesS)) dv += num(d.qtd) * num(d.custo_unit);
    }
    serie.push({ mes: mesS, compras: round2(c), saidas: round2(sd - dv) });
  }
  const sit = await tetoCalc(poolDb, mes, 0);
  const excesso = its.filter((i) => i.acima_max).map((i) => ({
    id: i.id, nome: i.nome, saldo: i.saldo, maximo: i.maximo,
    valor: round2((num(i.saldo) - num(i.maximo)) * num(i.custo_medio)),
  }));
  const compras = { mes, total: sit.compras, teto: sit, serie,
    liberacoes: await liberacoesDb(poolDb, mes),
    fornecedores: [...cf].map(([nome, f]) => ({ nome, valor: f.valor, notas: f.notas.size }))
      .sort(porValorDesc),
    excesso: { itens: excesso.length,
      valor: round2(excesso.reduce((a, x) => a + x.valor, 0)),
      lista: [...excesso].sort(porValorDesc).slice(0, 30) } };

  // 3) giro e cobertura (consumo dos últimos 90 dias) e 4) parado
  const lim90 = somarDias(hoje, -90);
  let consV = 0;
  const consItem = new Map(), ultS = new Map(), ultE = new Map();
  for (const x of sai) {
    if ((x.centro_id !== null && x.centro_id !== undefined && foraCons.has(x.centro_id)) ||
        !deGiro.has(x.item_id)) continue;
    const d = isoTxt(x.data);
    if (d >= lim90) {
      consV += num(x.valor);
      consItem.set(x.item_id, (consItem.get(x.item_id) || 0) + num(x.valor));
    }
    if (!ultS.has(x.item_id) || d > ultS.get(x.item_id)) ultS.set(x.item_id, d);
  }
  for (const d of dev) {
    const foraC = d.centro_id !== null && d.centro_id !== undefined && foraCons.has(d.centro_id);
    if (!foraC && deGiro.has(d.item_id) && isoTxt(d.data) >= lim90) {
      consV -= num(d.qtd) * num(d.custo_unit);
      consItem.set(d.item_id, (consItem.get(d.item_id) || 0) - num(d.qtd) * num(d.custo_unit));
    }
  }
  for (const e of ent) {
    const d = isoTxt(e.data);
    if (!ultE.has(e.item_id) || d > ultE.get(e.item_id)) ultE.set(e.item_id, d);
  }
  let medio;
  if (evol.length) {
    const ult3 = evol.slice(-3);
    medio = ult3.reduce((a, x) => a + x.giro, 0) / ult3.length;
  } else medio = totalGiro;
  const giroAno = medio > 0 ? round2(consV * 365 / 90 / medio) : null;
  const lentos = its
    .filter((i) => num(i.valor) > 0 && deGiro.has(i.id))
    .map((i) => {
      const c = consItem.get(i.id) || 0;
      return { id: i.id, nome: i.nome, valor: i.valor, consumo_90d: round2(c),
        cobertura_dias: c > 0 ? round(num(i.valor) / (c / 90), 0) : null };
    })
    .sort((a, b) =>
      (a.cobertura_dias !== null ? 1 : 0) - (b.cobertura_dias !== null ? 1 : 0) ||
      (b.cobertura_dias || 0) - (a.cobertura_dias || 0) ||
      num(b.valor) - num(a.valor))
    .filter((x) => x.cobertura_dias === null || x.cobertura_dias > 180)
    .slice(0, 40);
  const giro = { consumo_90d: round2(consV), consumo_mes: round2(consV / 3),
    estoque_medio: round2(medio), giro_ano: giroAno,
    cobertura_dias: consV > 0 ? round(totalGiro / (consV / 90), 0) : null,
    permanencia_dias: giroAno ? round(365 / giroAno, 0) : null, lentos,
    fora_giro: { itens: its.filter((i) => !deGiro.has(i.id) && num(i.valor) > 0).length,
      valor: round2(total - totalGiro), material: totalGiro } };

  const faixas = {
    "30": { rotulo: "30 a 59 dias", itens: 0, valor: 0 },
    "60": { rotulo: "60 a 89 dias", itens: 0, valor: 0 },
    "90": { rotulo: "90 dias ou mais", itens: 0, valor: 0 },
  };
  const par = [];
  for (const i of its) {
    if (num(i.valor) <= 0 || !deGiro.has(i.id)) continue;
    const ref = truthy(ultS.get(i.id)) ? ultS.get(i.id) : ultE.get(i.id);
    const dias = truthy(ref) && parseDate(ref) ? diffDias(ref, hoje) : null;
    if (dias !== null && dias < 30) continue;
    const fx = dias === null || dias >= 90 ? "90" : dias >= 60 ? "60" : "30";
    somarGrupo(faixas[fx], num(i.valor));
    par.push({ id: i.id, nome: i.nome, categoria: i.categoria, saldo: i.saldo, valor: i.valor,
      dias, faixa: fx, ultima_saida: ultS.get(i.id) ?? null,
      ultima_entrada: ultE.get(i.id) ?? null, nunca_saiu: !ultS.has(i.id) });
  }
  par.sort(porValorDesc);
  const fsTotal = Object.values(faixas).reduce((a, f) => a + f.valor, 0);
  const parado = { total: round2(fsTotal), itens: par.length, faixas, lista: par.slice(0, 80),
    pct: totalGiro > 0 ? round(fsTotal / totalGiro * 100, 1) : null };

  // 5) perdas e divergências (mês escolhido e acumulado do ano)
  const pend = await pendenciasDb(poolDb);
  const pAno = perdasPeriodo(mes.slice(0, 4), sai, ent, porIdMap, cidAj, cidPd);
  delete pAno.linhas;
  return { mes, hoje, config: await config(poolDb), valor, compras, giro, parado,
    perdas: { mes: perdasPeriodo(mes, sai, ent, porIdMap, cidAj, cidPd), ano: pAno,
      negativos: pend.negativos },
    pendencias: pend, motivos: [...MOTIVOS] };
}

module.exports = {
  lerNota, filaNotas, lerRecebida, registrarNf, teto, registrarPerda,
  pedirLiberacao, decidirLiberacao, liberacoes, salvarConfig,
  controlePainel, pendencias, resolverPendencia,
};
