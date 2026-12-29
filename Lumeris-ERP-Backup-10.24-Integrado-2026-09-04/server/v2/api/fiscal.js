"use strict";
// Fase 3 — Fiscal: painel, notas emitidas/recebidas, configuração fiscal,
// produtos/regras, tomadores/clientes e reforma tributária (IBS/CBS).
// Porte de fiscal/{BlocoFiscal,Fiscal,FiscalCadastros,FiscalRecebidas,
// FiscalEmitidasImport,FiscalProdutos,FiscalReforma}.java (Aplicação 2),
// no contrato v2: rotaFiscal(method, sub, body, query, quem, ip, usuario)
// -> {tratado:false} | {tratado:true, valor} | {tratado:true, arquivo}.
// sub sem /api/v2/ (mesmo caminho das telas: fiscal/*).
//
// Limites (documentados): certificado A1 é lido/validado e guardado
// cifrado no Postgres (fiscal-a1.js); status/consulta/distribuição
// SEFAZ e teste NFS-e rodam SÓ em homologação, com certificado válido e
// integração configurada (fiscal-sefaz.js). EMISSÃO real continua
// bloqueada pela flag FISCAL_EMISSAO_ATIVA (padrão desligada) e, mesmo
// ligada, não está implementada/validada nesta fase: emitir devolve erro
// claro preservando o estado. Sem integração ativa, emitir deixa a nota
// "pronta" p/ emitir no site e registrar (como o Java sem credencial).
// Sem tabelas oficiais RTC nem conferência com Claude nesta versão.
// Token de provedor e segredo de webhook são cifrados com proteger()
// (AES-256-GCM do auth-util), como o .pfx e a senha do certificado.
// DANFE/DANFSe em PDF é simplificado em texto a partir do XML (sem o
// layout oficial/código de barras). Arquivos em $LUMERIS_DADOS/fiscal/.
// CADASTRO_NOTAS do Java (dados reais das empresas) NÃO foi copiado: a
// configuração começa vazia e as pendências aparecem até preencher.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const zlib = require("zlib");
const { query, one, all, transacao } = require("../core/database");
const { ApiError, trilha, proteger, abrirSegredo } = require("../core/auth-util");
const { truthy, ou, s, str, num, toInt, parseDate, hojeIso, normEmpresa, asList, asMap } = require("./_util");
const R = require("./fiscal-regras");
const A1 = require("./fiscal-a1");
const SEFAZ = require("./fiscal-sefaz");
const X = require("./fiscal-xml");
const NFE = require("./fiscal-nfe");
const NFSE = require("./fiscal-nfse");
const SOAPF = require("./fiscal-soap");
const DSIG = require("./fiscal-dsig");
const PDF = require("./fiscal-pdf");
const { xlsxGerar, xlsxLer } = require("./entrega-arquivos");
const { extrairCodigoProjeto } = require("./projeto-codigo");

const {
  EMPRESAS, SERVICOS, STATUS, EMITIDAS, ABERTAS, MANIFESTACOES, PROVEDORES,
  PADRAO_EMPRESA, CAMPOS_EMPRESA, CATEGORIAS_VENDA, CENTRO_VENDA,
  GERAIS, REGRA, CST_ST, CST_COM_ALIQ,
  pyRound, r2, dig, vazio, up, corta, fatia, ascii, title, g, cat,
  difalUf, aliquotasIbsCbs, operacoesNfe, operacaoDaNota,
  cnpjOk, cpfOk, docOk, pendenciasEmpresa, fiscalProduto, calcular,
  padraoPisCofins, simplesCfg, aliqIcmsOperacao, limparCampo, limparRegra,
  normalizarProduto, resolverProduto, vazioProd,
} = R;

const XLSX_CT = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const erro = (msg, status) => new ApiError(msg, status || 400);
function agora() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
const jl = (texto, padrao) => {
  if (texto === null || texto === undefined || texto === "") return padrao;
  if (typeof texto === "object") return texto;
  try { return JSON.parse(texto); } catch { return padrao; }
};
const js = (v) => (v === null || v === undefined ? null : JSON.stringify(v));
const jm = (texto) => asMap(jl(texto, {}));
const digitosSo = (x) => /^\d+$/.test(s(x));
function pastaFiscal(...partes) {
  const base = process.env.LUMERIS_DADOS || (process.env.VERCEL ? "/tmp/lumeris-dados" : path.join(process.cwd(), "dados"));
  const p = path.join(base, "fiscal", ...partes);
  fs.mkdirSync(p, { recursive: true });
  return p;
}
const existeArquivo = (p) => truthy(p) && fs.existsSync(s(p));
function gravarArquivo(p, dados) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, dados);
}
async function evento(notaId, recebidaId, tipo, descricao) {
  await query(
    "INSERT INTO fiscal_eventos (nota_id, recebida_id, quando, tipo, descricao) VALUES ($1,$2,$3,$4,$5)",
    [notaId ?? null, recebidaId ?? null, agora(), tipo, descricao]);
}

// Nota que já está no sistema sem o arquivo aqui (veio do Financeiro do notebook, com o caminho de lá): guarda o
// XML e aponta para ele. Não muda mais nada da nota; se o arquivo já existe, não faz nada.
async function guardarXmlQueFalta(tabela, r, p, xml) {
  if (existeArquivo(r.xml_path)) return false;
  gravarArquivo(p, xml);
  await query(`UPDATE ${tabela} SET xml_path=$1 WHERE id=$2`, [p, r.id]);
  const emitida = tabela === "fiscal_notas";
  await evento(emitida ? r.id : null, emitida ? null : r.id, "xml", "Arquivo XML guardado neste servidor.");
  return true;
}

// ------------------------------------------------------------------ empresas
async function empresaCfg(emp0) {
  const emp = normEmpresa(emp0, "ILUMINAR");
  const r = await one("SELECT dados FROM fiscal_empresas WHERE empresa=$1", [emp]);
  const base = {
    empresa: emp, ambiente: "homologacao", uf: "SP", municipio: "Sorocaba", cod_municipio: "3552205",
    nfse_serie: "1", nfe_serie: "1", nfe_natureza: "Venda de mercadoria", nfe_cfop_dentro: "5102",
    nfe_cfop_fora: "6102", cbs_pct: 0.9, ibs_pct: 0.1,
    ...JSON.parse(JSON.stringify(PADRAO_EMPRESA[emp])),
  };
  base.nfe_cst = base.crt === "1" ? "102" : "00";
  if (r) Object.assign(base, jm(r.dados));
  return base;
}
async function salvarEmpresa(emp0, d) {
  const emp = normEmpresa(emp0, "ILUMINAR");
  const atual = await empresaCfg(emp);
  for (const k of CAMPOS_EMPRESA) if (k in asMap(d)) atual[k] = d[k];
  for (const k of ["cnpj", "cep", "cod_municipio", "ie", "im"])
    if (truthy(atual[k]) && k !== "ie") atual[k] = dig(atual[k]);
  if (truthy(atual.cnpj) && !cnpjOk(atual.cnpj))
    throw erro("CNPJ da empresa inválido (confira os dígitos).");
  if (!["homologacao", "producao"].includes(s(atual.ambiente))) atual.ambiente = "homologacao";
  await query(
    `INSERT INTO fiscal_empresas (empresa, dados, atualizado_em) VALUES ($1,$2,$3)
     ON CONFLICT (empresa) DO UPDATE SET dados=EXCLUDED.dados, atualizado_em=EXCLUDED.atualizado_em`,
    [emp, js(atual), agora()]);
  return atual;
}

// ------------------------------------------------------------------ modelos
async function semearModelos() {
  const tem = await one("SELECT 1 AS x FROM fiscal_modelos LIMIT 1");
  if (!tem) {
    await transacao(async (tx) => {
      if (await tx.one("SELECT 1 AS x FROM fiscal_modelos LIMIT 1")) return;
      for (const m of R.MODELOS_INICIAIS)
        await tx.query(
          "INSERT INTO fiscal_modelos (empresa, tipo, nome, dados, padrao, ativo, atualizado_em) VALUES ($1,$2,$3,$4,1,1,$5)",
          [m.empresa, m.tipo, m.nome, js(m.dados), agora()]);
      await tx.query(
        "INSERT INTO params (chave, valor) VALUES ('fiscal_modelo_nfe_lumeris','1') ON CONFLICT (chave) DO NOTHING");
    });
  }
  const marca = await one("SELECT 1 AS x FROM params WHERE chave='fiscal_modelo_nfe_lumeris'");
  if (!marca) {
    await transacao(async (tx) => {
      const ins = await tx.query(
        "INSERT INTO params (chave, valor) VALUES ('fiscal_modelo_nfe_lumeris','1') ON CONFLICT (chave) DO NOTHING");
      if (ins.rowCount === 1) {
        const m = R.MODELO_NFE_LUMERIS;
        const padrao = (await tx.one(
          "SELECT 1 AS x FROM fiscal_modelos WHERE empresa='LUMERIS' AND tipo='NFE' AND padrao=1")) ? 0 : 1;
        await tx.query(
          "INSERT INTO fiscal_modelos (empresa, tipo, nome, dados, padrao, ativo, atualizado_em) VALUES ($1,$2,$3,$4,$5,1,$6)",
          [m.empresa, m.tipo, m.nome, js(m.dados), padrao, agora()]);
      }
    });
  }
  for (const r of await all("SELECT id, dados FROM fiscal_modelos WHERE tipo='NFE'")) {
    const d = jm(r.dados);
    const novo = { ...d };
    const il = s(d.info_legal);
    if (il.includes(R.TEXTO_ISENCAO_SP) || il.includes(R.TEXTO_ISENCAO_PR)) {
      const txt = str(d.info_legal).replace(R.TEXTO_ISENCAO_SP, "").replace(R.TEXTO_ISENCAO_PR, "");
      novo.info_legal = txt.trim().split(/\s+/).filter(Boolean).join(" ");
    }
    if (!("operacao" in novo)) novo.operacao = "venda";
    if (!("variante" in novo)) novo.variante = 0;
    if (JSON.stringify(novo) !== JSON.stringify(d))
      await query("UPDATE fiscal_modelos SET dados=$1, atualizado_em=$2 WHERE id=$3", [js(novo), agora(), r.id]);
  }
  for (const r of await all("SELECT id, dados FROM fiscal_modelos WHERE tipo='NFSE'")) {
    const d = jm(r.dados);
    if (d.local_prestacao !== "tomador")
      await query("UPDATE fiscal_modelos SET dados=$1 WHERE id=$2",
        [js({ ...d, local_prestacao: "tomador" }), r.id]);
  }
  // Sem o CADASTRO_NOTAS do Java (dados reais): pendências até preencher.
}
async function modelos(todos) {
  await semearModelos();
  const rows = await all(
    `SELECT * FROM fiscal_modelos${todos ? "" : " WHERE ativo=1"} ORDER BY empresa, tipo DESC, padrao DESC, nome`);
  return rows.map((r) => ({
    id: r.id, empresa: r.empresa, tipo: r.tipo, nome: r.nome,
    padrao: truthy(r.padrao), ativo: truthy(r.ativo), dados: jm(r.dados),
    atualizado_em: r.atualizado_em,
  }));
}
async function salvarModelo(d, mid) {
  const emp = normEmpresa(d.empresa, "ILUMINAR");
  const tipo = d.tipo === "NFE" ? "NFE" : "NFSE";
  const nome = s(d.nome).trim();
  const dados = asMap(d.dados);
  if (nome === "") throw erro("Dê um nome ao modelo.");
  if (tipo === "NFE") {
    if (truthy(dados.ncm) && dig(dados.ncm).length !== 8) throw erro("NCM deve ter 8 dígitos.");
    for (const k of ["cfop_dentro", "cfop_fora"])
      if (truthy(dados[k]) && dig(dados[k]).length !== 4)
        throw erro("CFOP deve ter 4 dígitos (dentro e fora do estado).");
  } else if (s(dados.cod_trib).trim() === "") {
    throw erro("Informe o código de tributação do serviço.");
  }
  await semearModelos();
  const padrao = truthy(d.padrao) ? 1 : 0;
  return transacao(async (tx) => {
    let id = mid;
    if (padrao === 1)
      await tx.query("UPDATE fiscal_modelos SET padrao=0 WHERE empresa=$1 AND tipo=$2", [emp, tipo]);
    if (truthy(mid)) {
      await tx.query(
        "UPDATE fiscal_modelos SET empresa=$1, tipo=$2, nome=$3, dados=$4, padrao=$5, ativo=1, atualizado_em=$6 WHERE id=$7",
        [emp, tipo, nome, js(dados), padrao, agora(), mid]);
    } else {
      const r = await tx.one(
        "INSERT INTO fiscal_modelos (empresa, tipo, nome, dados, padrao, ativo, atualizado_em) VALUES ($1,$2,$3,$4,$5,1,$6) RETURNING id",
        [emp, tipo, nome, js(dados), padrao, agora()]);
      id = r.id;
    }
    return id;
  });
}
async function excluirModelo(mid) {
  await query("UPDATE fiscal_modelos SET ativo=0, padrao=0, atualizado_em=$1 WHERE id=$2", [agora(), mid]);
}

// ------------------------------------------------------------------ estoque (saldo aproximado por SQL direto)
async function estoqueItens() {
  const itens = await all("SELECT * FROM estoque_itens ORDER BY nome");
  const entradas = await all(
    "SELECT item_id, COALESCE(SUM(qtd),0) AS q, COALESCE(SUM(qtd*preco_unit),0) AS v FROM estoque_entradas GROUP BY item_id");
  const saidas = await all("SELECT item_id, COALESCE(SUM(qtd),0) AS q FROM estoque_saidas GROUP BY item_id");
  // devoluções não têm item_id: ligam na saída (saida_id -> item_id da saída)
  const devRows = await all("SELECT saida_id, qtd FROM estoque_devolucoes");
  const saidaItem = new Map(
    (await all("SELECT id, item_id FROM estoque_saidas")).map((r) => [Number(r.id), Number(r.item_id)]));
  const md = new Map();
  for (const d of devRows) {
    const itemId = saidaItem.get(Number(d.saida_id));
    if (itemId === undefined) continue;
    md.set(itemId, { q: num((md.get(itemId) || {}).q) + num(d.qtd) });
  }
  const porItem = (rows) => new Map(rows.map((r) => [Number(r.item_id), r]));
  const me = porItem(entradas), ms = porItem(saidas);
  return itens.map((i) => {
    const e = me.get(Number(i.id)) || { q: 0, v: 0 };
    const saldo = num(i.saldo_inicial) + num(e.q) - num((ms.get(Number(i.id)) || {}).q) + num((md.get(Number(i.id)) || {}).q);
    const baseQ = num(i.saldo_inicial) + num(e.q);
    const custoMedio = baseQ > 0
      ? (num(i.saldo_inicial) * num(i.custo_inicial) + num(e.v)) / baseQ
      : num(i.custo_inicial);
    return { ...i, saldo: pyRound(saldo, 3), custo_medio: pyRound(custoMedio, 4) };
  });
}

// ------------------------------------------------------------------ produtos/regras
async function regras(emp) {
  const rows = truthy(emp)
    ? await all("SELECT * FROM fiscal_regras WHERE empresa=$1 ORDER BY empresa, ncm", [normEmpresa(emp, "ILUMINAR")])
    : await all("SELECT * FROM fiscal_regras ORDER BY empresa, ncm");
  return rows.map((r) => ({
    id: r.id, empresa: r.empresa, ncm: r.ncm, nome: ou(r.nome, ""),
    dados: jm(r.dados), atualizado_em: r.atualizado_em,
  }));
}
const igualId = (a, b) => a !== null && a !== undefined && b !== null && b !== undefined && Number(a) === Number(b);
async function salvarRegra(d, rid) {
  const emp = normEmpresa(d.empresa, "ILUMINAR");
  const ncm = dig(d.ncm);
  if (!(ncm.length >= 2 && ncm.length <= 8))
    throw erro("NCM da regra: de 2 a 8 dígitos (o começo do NCM vale para todos os produtos que começam assim).");
  const fonte = truthy(d.dados) ? asMap(d.dados) : d;
  let limpo;
  try {
    limpo = limparRegra(fonte, simplesCfg(await empresaCfg(emp)));
  } catch (e) { throw erro(e.message); }
  const dados = {};
  for (const [k, val] of Object.entries(limpo)) if (val !== null) dados[k] = val;
  if (Object.keys(dados).length === 0)
    throw erro("Preencha pelo menos um campo da regra (ex.: CST do ICMS).");
  const nome0 = corta(s(d.nome).trim(), 80);
  const nome = nome0 === "" ? `NCM ${ncm}` : nome0;
  return transacao(async (tx) => {
    const outra = await tx.one("SELECT id FROM fiscal_regras WHERE empresa=$1 AND ncm=$2", [emp, ncm]);
    if (outra && !igualId(outra.id, rid))
      throw erro(`Já existe regra da ${title(emp)} para o NCM ${ncm}: edite a existente.`);
    if (truthy(rid)) {
      const r = await tx.query(
        "UPDATE fiscal_regras SET empresa=$1, ncm=$2, nome=$3, dados=$4, atualizado_em=$5 WHERE id=$6",
        [emp, ncm, nome, js(dados), agora(), rid]);
      if (r.rowCount !== 1) throw erro("Regra não encontrada.");
      return rid;
    }
    const r = await tx.one(
      "INSERT INTO fiscal_regras (empresa, ncm, nome, dados, atualizado_em) VALUES ($1,$2,$3,$4,$5) RETURNING id",
      [emp, ncm, nome, js(dados), agora()]);
    return r.id;
  });
}
async function excluirRegra(rid) {
  await query("DELETE FROM fiscal_regras WHERE id=$1", [rid]);
}
async function dadosProduto(itemId) {
  const r = await one("SELECT dados FROM fiscal_produtos WHERE item_id=$1", [toInt(itemId)]);
  return normalizarProduto(r ? jm(r.dados) : {});
}
async function regraDoItem(itemId, emp0, cfg) {
  const txt = s(itemId);
  if (txt === "" || !/^\d+$/.test(txt)) return null;
  if (!(await one("SELECT 1 AS x FROM estoque_itens WHERE id=$1", [Number(txt)]))) return null;
  const emp = normEmpresa(emp0, "ILUMINAR");
  return resolverProduto(await dadosProduto(txt), emp, cfg || (await empresaCfg(emp)), await regras(emp));
}
async function produtosVenda() {
  const linhas = new Map();
  for (const r of await all("SELECT * FROM fiscal_produtos")) linhas.set(Number(r.item_id), jm(r.dados));
  const cfgs = {};
  for (const e of EMPRESAS) cfgs[e] = await empresaCfg(e);
  const lr = await regras(null);
  const out = [];
  for (const i of await estoqueItens()) {
    if (!truthy(i.ativo) || !CATEGORIAS_VENDA.includes(cat(i.categoria))) continue;
    const regra = {};
    for (const e of EMPRESAS) regra[e] = resolverProduto(linhas.get(Number(i.id)) || {}, e, cfgs[e], lr);
    out.push({
      id: i.id, codigo: i.codigo, nome: i.nome, categoria: i.categoria,
      saldo: i.saldo, custo_medio: i.custo_medio,
      fiscal: fiscalProduto(linhas.get(Number(i.id))), regra,
    });
  }
  return out;
}
async function salvarProdutoFiscal(itemId0, d, empresa) {
  const itemId = toInt(itemId0);
  const emp = normEmpresa(ou(empresa, d.empresa), "ILUMINAR");
  if (!(await one("SELECT 1 AS x FROM estoque_itens WHERE id=$1", [itemId])))
    throw erro("Produto não encontrado no estoque.");
  const ncm = dig(d.ncm);
  if (ncm.length !== 8) throw erro("NCM deve ter 8 dígitos.");
  const r = await one("SELECT dados FROM fiscal_produtos WHERE item_id=$1", [itemId]);
  const dados = r ? { ...jm(r.dados) } : {};
  const org = corta(dig(d.origem), 1);
  dados.ncm = ncm;
  dados.un = corta(up(str(ou(d.un, "UN")).trim()), 6);
  dados.origem = org === "" ? "0" : org;
  const sit = { cst: corta(dig(d.cst), 3), aliq_icms: num(d.aliq_icms) };
  if (emp === "ILUMINAR") Object.assign(dados, sit);
  else {
    if (!dados.empresas) dados.empresas = {};
    dados.empresas[emp] = sit;
  }
  await query(
    `INSERT INTO fiscal_produtos (item_id, dados, atualizado_em) VALUES ($1,$2,$3)
     ON CONFLICT (item_id) DO UPDATE SET dados=EXCLUDED.dados, atualizado_em=EXCLUDED.atualizado_em`,
    [itemId, js(dados), agora()]);
  return dados;
}
async function salvarProduto(itemIds, d, parcial) {
  const ids = (Array.isArray(itemIds) ? itemIds : [itemIds]).map((x) => toInt(x));
  if (!ids.length) throw erro("Escolha pelo menos um produto.");
  const achados = new Set(
    (await all("SELECT id FROM estoque_itens WHERE id = ANY($1)", [ids])).map((r) => Number(r.id)));
  if (achados.size !== new Set(ids).size) throw erro("Produto não encontrado no estoque.");
  const gerais = {};
  try {
    for (const k of GERAIS) if (k in d) gerais[k] = limparCampo(k, d[k], null);
  } catch (e) { throw erro(e.message); }
  const exc = {};
  for (const [chave, valor] of Object.entries(asMap(d.empresas))) {
    const emp = normEmpresa(chave, null);
    if (emp && EMPRESAS.includes(emp)) {
      try {
        exc[emp] = limparRegra(asMap(valor), simplesCfg(await empresaCfg(emp)));
      } catch (e) { throw erro(e.message); }
    }
  }
  await transacao(async (tx) => {
    for (const iid of ids) {
      const r = await tx.one("SELECT dados FROM fiscal_produtos WHERE item_id=$1", [iid]);
      const atual = normalizarProduto(r ? jm(r.dados) : {});
      for (const [k, val] of Object.entries(gerais))
        if (val !== null || !parcial) atual[k] = val;
      for (const [emp, campos] of Object.entries(exc)) {
        if (!atual.empresas[emp]) atual.empresas[emp] = {};
        for (const [k, val] of Object.entries(campos)) {
          if (val !== null) atual.empresas[emp][k] = val;
          else if (!parcial) delete atual.empresas[emp][k];
        }
      }
      if (!parcial && truthy(atual.cst)) { delete atual.cst; delete atual.aliq_icms; }
      for (const k of Object.keys(atual)) if (atual[k] === null) delete atual[k];
      await tx.query(
        `INSERT INTO fiscal_produtos (item_id, dados, atualizado_em) VALUES ($1,$2,$3)
         ON CONFLICT (item_id) DO UPDATE SET dados=EXCLUDED.dados, atualizado_em=EXCLUDED.atualizado_em`,
        [iid, js(atual), agora()]);
    }
  });
  return ids.length;
}
async function lembrarProdutos(itens) {
  for (const i of asList(itens).map(asMap)) {
    const iid = s(i.item_id);
    if (iid !== "" && /^\d+$/.test(iid) && dig(i.ncm).length === 8) {
      const r = await one("SELECT dados FROM fiscal_produtos WHERE item_id=$1", [Number(iid)]);
      const atual = r ? jm(r.dados) : {};
      if (truthy(atual.ncm)) continue;
      try {
        await salvarProduto([Number(iid)], { ncm: i.ncm, un: i.un, origem: i.origem }, true);
      } catch { /* como no Python */ }
    }
  }
}

// ------------------------------------------------------------------ sugestões das compras
let cacheSugChave = null;
let cacheSugValor = new Map();
const PALAVRAS_FRACAS = new Set(["DE", "DA", "DO", "COM", "PARA", "PC", "UN", "CX", "EM", "E", "C", "S", "P"]);
function tokens(s0) {
  const texto = up(ascii(s0));
  const out = new Set();
  for (const m of texto.matchAll(/[A-Z0-9]+(?:[.,/][0-9]+)?/g))
    if (m[0].length > 1 && !PALAVRAS_FRACAS.has(m[0])) out.add(m[0]);
  return out;
}
async function sugestoes() {
  const ch = await one(
    `SELECT (SELECT COUNT(*) FROM fiscal_recebidas) AS a, (SELECT MAX(id) FROM fiscal_recebidas) AS b,
            (SELECT COUNT(*) FROM estoque_entradas) AS c, (SELECT MAX(id) FROM estoque_entradas) AS d,
            (SELECT COUNT(*) FROM estoque_itens) AS e`);
  const chave = JSON.stringify(ch);
  if (chave === cacheSugChave) return cacheSugValor;
  const linhas = [];
  const porNf = new Map();
  for (const r of await all("SELECT id, numero, emitente, emissao, xml_path, dados FROM fiscal_recebidas ORDER BY emissao")) {
    const d = jm(r.dados);
    if (!truthy(d.itens)) continue;
    let xml = new Map();
    if (existeArquivo(r.xml_path)) {
      try { xml = X.linhasXml(fs.readFileSync(s(r.xml_path), "utf8")); } catch { xml = new Map(); }
    }
    for (const it of asList(d.itens).map(asMap)) {
      const extra = xml.get(Math.trunc(num(ou(it.n, 0)))) || {};
      const ncm = dig(it.ncm), cfop = dig(it.cfop);
      const ln = {
        descricao: ou(it.descricao, ""), ncm: ncm === "" ? (extra.ncm || "") : ncm,
        cest: extra.cest || "", gtin: extra.gtin || "", origem: extra.origem || "",
        cst_compra: extra.cst || "", cfop_compra: cfop === "" ? (extra.cfop || "") : cfop,
        st_un: extra.st_un || null, fornecedor: ou(r.emitente, ""), nf: ou(r.numero, ""),
        emissao: ou(r.emissao, ""), v_unit: num(it.v_unit), custo_unit: num(it.custo_unit),
        _tok: tokens(it.descricao),
      };
      linhas.push(ln);
      const nd = dig(r.numero);
      const k = String(nd === "" ? 0 : Number(nd));
      if (!porNf.has(k)) porNf.set(k, []);
      porNf.get(k).push(ln);
    }
  }
  const out = new Map();
  for (const e of await all(
    "SELECT item_id, nf, preco_unit FROM estoque_entradas WHERE nf IS NOT NULL AND nf<>'' ORDER BY data, id")) {
    const nf = dig(e.nf);
    for (const ln of porNf.get(nf !== "" ? String(Number(nf)) : "-") || []) {
      const pu = num(e.preco_unit);
      if (Math.min(Math.abs(num(ln.custo_unit) - pu), Math.abs(num(ln.v_unit) - pu)) < 0.02 && truthy(ln.ncm)) {
        out.set(Number(e.item_id), { ...ln, confianca: "nota" });
        break;
      }
    }
  }
  for (const i of await all("SELECT id, nome, categoria FROM estoque_itens WHERE ativo=1")) {
    if (out.has(Number(i.id)) || !CATEGORIAS_VENDA.includes(cat(i.categoria))) continue;
    const tk = tokens(i.nome);
    if (tk.size < 2) continue;
    let nota = 0.0, melhor = null;
    for (const ln of linhas) {
      const comum = [...tk].filter((x) => ln._tok.has(x)).length;
      if (comum >= 2 && truthy(ln.ncm)) {
        const uni = new Set([...tk, ...ln._tok]).size;
        const sc = comum / uni;
        if (sc > nota) { nota = sc; melhor = ln; }
      }
    }
    if (melhor && nota >= 0.45) out.set(Number(i.id), { ...melhor, confianca: "parecido" });
  }
  for (const val of out.values()) {
    delete val._tok; delete val.v_unit; delete val.custo_unit;
    const cf = s(val.cfop_compra);
    val.st = CST_ST.includes(s(val.cst_compra)) || ["401", "403", "405"].includes(fatia(cf, 1));
  }
  cacheSugChave = chave;
  cacheSugValor = out;
  return out;
}
async function comStRetido(item) {
  if (s(item.v_icms_st_ret).trim() !== "") return [item, { nf: "informado na nota" }];
  const txt = s(item.item_id);
  const sug = txt !== "" && /^\d+$/.test(txt) ? (await sugestoes()).get(Number(txt)) : null;
  if (!sug || sug.confianca !== "nota" || !truthy(sug.st_un)) return [item, null];
  const q = num(item.qtd);
  const novo = {
    ...item,
    v_bc_st_ret: pyRound(num(sug.st_un.v_bc_st_ret) * q, 2),
    p_st: sug.st_un.p_st,
    v_icms_substituto: pyRound(num(sug.st_un.v_icms_substituto) * q, 2),
    v_icms_st_ret: pyRound(num(sug.st_un.v_icms_st_ret) * q, 2),
  };
  return [novo, { ...sug.st_un, nf: sug.nf, fornecedor: sug.fornecedor }];
}
async function produtosConfig(comSugestoes) {
  const cfgs = {};
  for (const e of EMPRESAS) cfgs[e] = await empresaCfg(e);
  const lr = await regras(null);
  const fz = new Map();
  for (const r of await all("SELECT * FROM fiscal_produtos"))
    fz.set(Number(r.item_id), normalizarProduto(jm(r.dados)));
  const sug = comSugestoes ? await sugestoes() : new Map();
  const out = [];
  for (const i of await estoqueItens()) {
    if (!truthy(i.ativo) || !CATEGORIAS_VENDA.includes(cat(i.categoria))) continue;
    const d = fz.get(Number(i.id)) || { empresas: {} };
    const regra = {};
    for (const e of EMPRESAS) regra[e] = resolverProduto(d, e, cfgs[e], lr);
    out.push({
      id: i.id, codigo: i.codigo, nome: i.nome, categoria: i.categoria,
      saldo: i.saldo, custo_medio: i.custo_medio, dados: d, regra,
      sugestao: sug.get(Number(i.id)) || null,
    });
  }
  const emps = {};
  for (const e of EMPRESAS)
    emps[e] = { simples: simplesCfg(cfgs[e]), padrao: padraoPisCofins(cfgs[e]), regime: cfgs[e].regime };
  return { produtos: out, regras: lr, empresas: emps };
}
async function aplicarSugestoes() {
  const fz = new Map();
  for (const r of await all("SELECT * FROM fiscal_produtos")) fz.set(Number(r.item_id), jm(r.dados));
  const vendaveis = new Set();
  for (const i of await all("SELECT id, categoria FROM estoque_itens WHERE ativo=1"))
    if (CATEGORIAS_VENDA.includes(cat(i.categoria))) vendaveis.add(Number(i.id));
  let n = 0;
  for (const [id, sug] of await sugestoes()) {
    if (vendaveis.has(id) && sug.confianca === "nota" && !truthy(asMap(fz.get(id)).ncm)) {
      const d = {};
      for (const k of ["ncm", "cest", "gtin", "origem"]) if (truthy(sug[k])) d[k] = sug[k];
      try { await salvarProduto([id], d, true); n++; } catch { /* sugestão inválida fica de fora */ }
    }
  }
  return n;
}

// ------------------------------------------------------------------ certificado A1
// Leitura/validação/guarda cifrada em fiscal-a1.js. certificado() nunca
// devolve pfx_cifrado nem senha_cifrada (sanitizarCertificado remove
// qualquer coluna *cifrada*). Vencido: guarda e sinaliza, mas bloqueia
// o uso em integração (salvarIntegracao/testar/distribuir conferem).
async function certificado(emp) {
  const r = await one("SELECT * FROM fiscal_certificados WHERE empresa=$1", [normEmpresa(emp, "ILUMINAR")]);
  return A1.sanitizarCertificado(r);
}
async function salvarCertificado(emp0, nomeArquivo, conteudoB64, senha) {
  const emp = normEmpresa(emp0, "ILUMINAR");
  if (!truthy(senha)) throw erro("Informe a senha do certificado.");
  A1.validarNomeArquivo(nomeArquivo);
  const dados = Buffer.from(s(conteudoB64), "base64");
  // Valida inteiro ANTES de gravar: senha errada/arquivo inválido/A3
  // lança aqui e o certificado anterior fica preservado, nada guardado.
  const linha = A1.prepararParaGuardar(dados, senha, nomeArquivo);
  // Mesma trava do Financeiro (fiscal_cadastros.salvar_certificado): o A1 de
  // uma empresa não pode ser guardado na outra (a nota sairia assinada pelo
  // CNPJ errado). Sem CNPJ cadastrado ou sem CNPJ no certificado, não há o
  // que comparar.
  const cfgCnpj = s((await empresaCfg(emp)).cnpj).replace(/\D/g, "");
  if (truthy(linha.cnpj) && cfgCnpj && s(linha.cnpj).replace(/\D/g, "") !== cfgCnpj) {
    const nome = emp.charAt(0) + emp.slice(1).toLowerCase();
    throw erro(`Este certificado é do CNPJ ${linha.cnpj}, diferente do cadastrado para ${nome}.`);
  }
  await query(
    `INSERT INTO fiscal_certificados (empresa, arquivo, titular, cnpj, emissor, valido_de, valido_ate, senha_cifrada, pfx_cifrado, enviado_em)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     ON CONFLICT (empresa) DO UPDATE SET arquivo=EXCLUDED.arquivo, titular=EXCLUDED.titular,
       cnpj=EXCLUDED.cnpj, emissor=EXCLUDED.emissor, valido_de=EXCLUDED.valido_de,
       valido_ate=EXCLUDED.valido_ate, senha_cifrada=EXCLUDED.senha_cifrada,
       pfx_cifrado=EXCLUDED.pfx_cifrado, enviado_em=EXCLUDED.enviado_em`,
    [emp, linha.arquivo, linha.titular, linha.cnpj, linha.emissor, linha.valido_de,
     linha.valido_ate, linha.senha_cifrada, linha.pfx_cifrado, agora()]);
  return certificado(emp);
}
async function removerCertificado(emp0) {
  const emp = normEmpresa(emp0, "ILUMINAR");
  const c = await certificado(emp);
  // Legado: arquivo local antigo é apagado; o marcador 'postgres-cifrado'
  // não é caminho — o segredo some junto com a linha.
  if (c && truthy(c.arquivo) && c.arquivo !== A1.ARQUIVO_MARCADOR) {
    try { fs.unlinkSync(s(c.arquivo)); } catch { /* missing_ok */ }
  }
  await query("DELETE FROM fiscal_certificados WHERE empresa=$1", [emp]);
}
// Material decifrado em memória p/ mTLS, já conferindo existência/validade.
async function certificadoParaUso(emp) {
  const r = await one("SELECT * FROM fiscal_certificados WHERE empresa=$1", [emp]);
  if (!r || !truthy(r.pfx_cifrado))
    throw erro("Envie o certificado A1 da empresa em Configuração fiscal antes de usar a integração.");
  const meta = A1.sanitizarCertificado(r);
  if (meta.situacao === "vencido")
    throw erro(`O certificado A1 da empresa está vencido (validade até ${meta.valido_ate}): renove e envie o novo.`);
  return { ...A1.abrirGuardado(r), meta };
}

// ------------------------------------------------------------------ integrações
function webhookAbrir(val) {
  if (!truthy(val)) return val === undefined ? null : val;
  const txt = str(val);
  if (!txt.startsWith("v1:")) return txt;
  try { return abrirSegredo(txt); } catch { return null; }
}
async function integracoes() {
  const salvas = new Map();
  for (const r of await all("SELECT * FROM fiscal_integracoes"))
    salvas.set(`${r.empresa}\u0000${r.servico}`, r);
  const out = [];
  for (const emp of EMPRESAS) {
    for (const serv of SERVICOS) {
      const r = salvas.get(`${emp}\u0000${serv}`) || {};
      const prov = ou(r.provedor, serv === "recebimento" ? "xml" : "manual");
      out.push({
        empresa: emp, servico: serv, provedor: prov,
        ambiente: ou(r.ambiente, "homologacao"), url_base: r.url_base ?? null,
        tem_token: truthy(r.token_cifrado), ativo: truthy(r.ativo),
        webhook: asMap(PROVEDORES[s(prov)]).webhook || false,
        webhook_segredo: webhookAbrir(r.webhook_segredo),
        atualizado_em: r.atualizado_em ?? null,
      });
    }
  }
  return out;
}
async function integracao(emp, serv) {
  return (await integracoes()).find((i) => i.empresa === emp && i.servico === serv) || null;
}
// Integração "ligada" no sentido do Java (adaptador presente). Nesta versão
// nenhum adaptador chama fora: quem usa decide o erro/mensagem simulada.
async function integracaoLigada(emp, serv) {
  const i = await integracao(emp, serv);
  return i && truthy(i.ativo) && !["manual", "xml"].includes(i.provedor) ? i : null;
}
async function salvarIntegracao(d) {
  const emp = normEmpresa(d.empresa, "ILUMINAR");
  const serv = d.servico, prov = d.provedor;
  const pv = typeof prov === "string" ? asMap(PROVEDORES[prov]) : {};
  if (!SERVICOS.includes(serv) || Object.keys(pv).length === 0 || !asList(pv.servicos).includes(serv))
    throw erro("Provedor inválido para este serviço.");
  const atual = await one(
    "SELECT * FROM fiscal_integracoes WHERE empresa=$1 AND servico=$2", [emp, serv]);
  let token = atual ? atual.token_cifrado : null;
  if (truthy(d.token)) token = proteger(str(d.token).trim());
  if (truthy(d.remover_token)) token = null;
  let webhook = atual ? atual.webhook_segredo : null;
  if (!truthy(webhookAbrir(webhook)))
    webhook = proteger(crypto.randomBytes(24).toString("base64url"));
  const ambiente = ["homologacao", "producao"].includes(s(d.ambiente)) ? s(d.ambiente) : "homologacao";
  const ativo = truthy(d.ativo) ? 1 : 0;
  const precisa = asList(pv.precisa);
  if (ativo === 1 && precisa.includes("token") && !truthy(token))
    throw erro("Este provedor precisa do token (chave da API) para ser ativado.");
  if (ativo === 1 && precisa.includes("certificado")) {
    const cert = await certificado(emp);
    if (!cert || !cert.guardado_cifrado)
      throw erro("Envie o certificado A1 da empresa antes de ativar esta integração.");
    if (cert.situacao === "vencido")
      throw erro(`O certificado A1 da empresa está vencido (validade até ${cert.valido_ate}): renove antes de ativar esta integração.`);
  }
  const url = s(d.url_base).trim();
  await query(
    `INSERT INTO fiscal_integracoes (empresa, servico, provedor, ambiente, token_cifrado, url_base, webhook_segredo, ativo, atualizado_em)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (empresa, servico) DO UPDATE SET provedor=EXCLUDED.provedor, ambiente=EXCLUDED.ambiente,
       token_cifrado=EXCLUDED.token_cifrado, url_base=EXCLUDED.url_base,
       webhook_segredo=EXCLUDED.webhook_segredo, ativo=EXCLUDED.ativo, atualizado_em=EXCLUDED.atualizado_em`,
    [emp, serv, prov, ambiente, token, url === "" ? null : url, webhook, ativo, agora()]);
  if (serv === "recebimento") await continuarDaPosicao(emp, d.nsu_nfe, d.nsu_nfse);
  return integracoes();
}
// Quem já buscava as notas em outro sistema continua do ponto em que ele parou (NSU = nº de ordem do documento na SEFAZ e
// no Ambiente Nacional). Só avança: posição menor que a atual é ignorada, para não reler nem pular o que falta.
async function continuarDaPosicao(emp, nfe, nfse) {
  const posicao = (v) => {
    if (s(v).trim() === "") return 0;
    if (!/^\d{1,15}$/.test(s(v).trim())) throw erro("A posição (NSU) tem só números.");
    return Number(s(v).trim());
  };
  const a = posicao(nfe), b = posicao(nfse);
  if (a > 0) {
    await query("INSERT INTO fiscal_dist (empresa, ult_nsu) VALUES ($1,'0') ON CONFLICT (empresa) DO NOTHING", [emp]);
    const r = await query("UPDATE fiscal_dist SET ult_nsu=$1 WHERE empresa=$2 AND COALESCE(NULLIF(ult_nsu,''),'0')::bigint < $3::bigint",
      [String(a).padStart(15, "0"), emp, a]);
    if (r.rowCount) await evento(null, null, "distribuicao", `${emp}: busca na SEFAZ continua depois do NSU ${a}.`);
  }
  if (b > 0) {
    const atual = await one("SELECT valor FROM params WHERE chave=$1", [`adn_ultimo_nsu_${emp}`]);
    if (b > num(atual && atual.valor))
      for (const [k, v] of [[`adn_ultimo_nsu_${emp}`, String(b)], [`adn_emitidas_desde_inicio_${emp}`, "1"]])
        await query("INSERT INTO params (chave, valor) VALUES ($1,$2) ON CONFLICT (chave) DO UPDATE SET valor=EXCLUDED.valor", [k, v]);
  }
}
async function estadoDist(emp) {
  const r = await one("SELECT * FROM fiscal_dist WHERE empresa=$1", [emp]);
  return r || {
    empresa: emp, ult_nsu: "0", max_nsu: null, proxima: null, cstat: null,
    motivo: null, novas: 0, atualizado: null,
  };
}

// ------------------------------------------------------------------ tomadores/clientes
const CAMPOS_TOMADOR = ["nome", "cpf_cnpj", "ie", "ind_ie", "im", "email", "telefone", "cep", "logradouro",
  "numero", "complemento", "bairro", "municipio", "cod_municipio", "uf"];
const nomeChave = (x) => {
  const a = up(ascii(x)).trim();
  return a === "" ? "" : a.split(/\s+/).join(" ");
};
function limparTomador(d) {
  const out = {};
  for (const k of CAMPOS_TOMADOR) if (!vazio(d[k])) out[k] = d[k];
  return out;
}
async function tomadores(q, limite) {
  // ID do cliente como pesquisa: L001, l01 e 001 acham o mesmo cliente,
  // pelo código novo ou pelo da Aplicação 1 (dados.codigo_cliente).
  // Nome e documento pela busca inteligente (sem acento, palavras em qualquer ordem, um erro de digitação).
  const { casaCodigo } = require("./cliente-codigo");
  const { filtraBusca } = require("../../core/busca");
  const todos = await all("SELECT * FROM fiscal_tomadores ORDER BY nome");
  const legado = (r) => (jm(r.dados) || {}).codigo_cliente;
  const rows = filtraBusca(todos, q, (r) => [r.nome, r.cpf_cnpj, r.codigo_lumeris, legado(r)],
    (r) => casaCodigo(q, r.codigo_lumeris, legado(r))).slice(0, limite);
  return rows.map((r) => ({
    // codigo_lumeris (L001) vem da coluna, nunca do JSON de dados: é o ID
    // imutável do cliente, gerado pelo banco (migração 011).
    ...jm(r.dados), id: r.id, nome: r.nome, cpf_cnpj: r.cpf_cnpj,
    codigo_lumeris: r.codigo_lumeris || null,
    codigo_cliente: (jm(r.dados) || {}).codigo_cliente || null,
    atualizado_em: r.atualizado_em,
  }));
}
async function guardarTomador(tom) {
  const nome = s(tom.nome).trim(), doc = dig(tom.cpf_cnpj);
  if (nome === "") return;
  const dd = {};
  for (const [k, val] of Object.entries(asMap(tom)))
    if (!["id", "nome", "cpf_cnpj", "codigo_lumeris"].includes(k)) dd[k] = val;
  await transacao(async (tx) => {
    const r = await tx.one(
      `SELECT id FROM fiscal_tomadores
       WHERE (cpf_cnpj=$1 AND $1<>'') OR (nome=$2 AND COALESCE(cpf_cnpj,'')='')`, [doc, nome]);
    if (r)
      await tx.query(
        "UPDATE fiscal_tomadores SET nome=$1, cpf_cnpj=$2, dados=$3, atualizado_em=$4 WHERE id=$5",
        [nome, doc === "" ? null : doc, js(dd), agora(), r.id]);
    else
      await tx.query(
        "INSERT INTO fiscal_tomadores (nome, cpf_cnpj, dados, atualizado_em) VALUES ($1,$2,$3,$4)",
        [nome, doc === "" ? null : doc, js(dd), agora()]);
  });
}
const TABS_CLIENTE = {
  instalacao: ["id_projeto", "inicio", "venda_valor", "Instalação"],
  manutencao: ["id_projeto", "data", "venda_valor", "Manutenção"],
  preventiva: ["id_contrato", "vig_inicio", "venda_valor", "Manutenção Preventiva"],
  seguros: ["numero", "data", "valor", "Seguro / Monitoramento"],
};
const chaveProjeto = (nome) => nomeChave(s(nome).trim().replace(/\s*\([^)]*\)\s*$/, ""));
async function vincularPorNome(tomadorId) {
  const porNome = new Map();
  for (const t of await all("SELECT id, nome FROM fiscal_tomadores")) {
    const k = nomeChave(t.nome);
    if (!porNome.has(k)) porNome.set(k, []);
    porNome.get(k).push(t.id);
  }
  let n = 0;
  for (const tab of [...Object.keys(TABS_CLIENTE), "continua"]) {
    for (const r of await all(`SELECT id, cliente FROM ${tab} WHERE cliente_id IS NULL`)) {
      const ids = porNome.get(chaveProjeto(r.cliente)) || [];
      if (ids.length === 1 && (tomadorId === null || tomadorId === undefined || igualId(ids[0], tomadorId))) {
        await query(`UPDATE ${tab} SET cliente_id=$1 WHERE id=$2`, [ids[0], r.id]);
        n++;
      }
    }
  }
  return n;
}
async function salvarCliente(body, quem, ip) {
  const tom = {};
  for (const k of CAMPOS_TOMADOR) tom[k] = s(body[k]).trim();
  if (tom.nome === "") throw erro("Informe o nome do cliente.");
  const doc = dig(tom.cpf_cnpj);
  if (doc !== "" && doc.length !== 11 && doc.length !== 14)
    throw erro("CPF deve ter 11 dígitos e CNPJ 14.");
  if (doc.length === 11 && !cpfOk(doc)) throw erro("CPF inválido.");
  if (doc.length === 14 && !cnpjOk(doc)) throw erro("CNPJ inválido.");
  tom.cep = dig(tom.cep);
  tom.uf = corta(up(tom.uf), 2);
  if (!vazio(body.id)) {
    const cid = toInt(body.id);
    const antes = await one("SELECT * FROM fiscal_tomadores WHERE id=$1", [cid]);
    if (!antes) throw erro("Cliente não encontrado.");
    if (doc !== "" && (await one(
      "SELECT id FROM fiscal_tomadores WHERE cpf_cnpj=$1 AND id<>$2", [doc, cid])))
      throw erro("Já existe outro cliente com este CPF/CNPJ.");
    // o que a tela não mostra (código da Aplicação 1, origem) continua no cadastro
    const dd = { ...asMap(jm(antes.dados)), ...tom };
    delete dd.nome; delete dd.cpf_cnpj;
    await query(
      "UPDATE fiscal_tomadores SET nome=$1, cpf_cnpj=$2, dados=$3, atualizado_em=$4 WHERE id=$5",
      [tom.nome, doc === "" ? null : doc, js(dd), agora(), cid]);
    await trilha(quem, ip, "editar", "fiscal_tomadores", cid, antes, { ...tom, cpf_cnpj: doc });
    // o ID L001 não muda na edição, mesmo se vier outro no corpo do pedido
    return { ok: true, id: cid, codigo_lumeris: antes.codigo_lumeris || null };
  }
  const gr = { ...tom, cpf_cnpj: doc };
  await guardarTomador(gr);
  const r = await one(
    `SELECT id, codigo_lumeris FROM fiscal_tomadores
     WHERE (cpf_cnpj=$1 AND $1<>'') OR (nome=$2 AND COALESCE(cpf_cnpj,'')='')
     ORDER BY atualizado_em DESC LIMIT 1`, [doc, tom.nome]);
  await trilha(quem, ip, "criar", "fiscal_tomadores", r ? r.id : null, null, gr);
  const ligados = r ? await vincularPorNome(r.id) : 0;
  return { ok: true, id: r ? r.id : null, codigo_lumeris: r ? r.codigo_lumeris : null, projetos_ligados: ligados };
}
function linhaProjeto(tab, r) {
  const c = TABS_CLIENTE[tab];
  let tipo = c[3];
  if (tab === "seguros") tipo = up(s(r.numero).trim()).startsWith("IMS") ? "Monitoramento" : "Seguro";
  // Identificação do projeto é o código comercial (MN/LE/LSS...), nunca o
  // APP1 interno; nome exibido sem o código embutido. Dado gravado intacto.
  const ident = extrairCodigoProjeto(ou(r[c[0]], ""), ou(r.cliente, ""));
  return {
    tab, id: r.id, codigo: ident.codigo, cliente: ident.nome,
    data: ou(r[c[1]], ""), valor: num(r[c[2]]), tipo,
    empresa: ou(r.empresa, ""), cliente_id: r.cliente_id,
    // Clientes e serviços (23/12/2026): status/etapa e próxima data que
    // já existem na linha do projeto (vigência do contrato/seguro).
    status: ou(r.status_projeto, "") || ou(r.status_fin, ""),
    proxima_data: ou(r.vig_fim, ""),
  };
}
async function projetosDoCliente(cid) {
  const out = [];
  for (const tab of Object.keys(TABS_CLIENTE))
    for (const r of await all(`SELECT * FROM ${tab} WHERE cliente_id=$1`, [cid]))
      out.push(linhaProjeto(tab, r));
  out.sort((a, b) => s(b.data).localeCompare(s(a.data)));
  return {
    projetos: out,
    total: pyRound(out.reduce((t, x) => t + num(x.valor), 0), 2),
    qtd: out.length,
  };
}
async function projetosSemCliente() {
  const out = [];
  for (const tab of Object.keys(TABS_CLIENTE))
    for (const r of await all(
      `SELECT * FROM ${tab} WHERE TRIM(COALESCE(cliente,''))<>'' AND (cliente_id IS NULL OR cliente_id NOT IN (SELECT id FROM fiscal_tomadores))`))
      out.push(linhaProjeto(tab, r));
  out.sort((a, b) => s(b.data).localeCompare(s(a.data)));
  return out;
}
// Clientes e serviços (23/12/2026, pedido do Rayan): um cliente pode ter
// vários projetos/serviços; um projeto tem no máximo um cliente — a regra
// já é estrutural, cliente_id é coluna única em cada tabela de projeto.
// Só leitura sobre os dados existentes: projeto sem cliente (ou com
// cliente_id apontando para cadastro que não existe) vai para
// sem_cliente, sem inventar dono. Valor só para quem já vê valor nas
// telas comerciais/financeiras; sem permissão vai null.
const ABAS_VALOR_CLIENTES = ["financeiro", "comercial", "vendas", "fiscal"];
function podeVerValorClientes(usuario) {
  const u = usuario || {};
  if (u.tipo === "admin" || u.tipo === "master") return true;
  const abas = new Set(u.abas || []);
  return ABAS_VALOR_CLIENTES.some((a) => abas.has(a));
}
function agruparClientesServicos(clientes, projetos, opcoes) {
  const o = opcoes || {};
  const podeValor = o.podeValor !== false;
  const { filtraBusca } = require("../../core/busca");
  const { casaCodigo } = require("./cliente-codigo");
  const doServico = (p) => [p.codigo, p.tipo, p.cliente, p.status];
  const idsClientes = new Set((clientes || []).map((c) => Number(c.id)));
  const porCliente = new Map();
  const semCliente = [];
  for (const p of projetos || []) {
    const cid = p.cliente_id === null || p.cliente_id === undefined || p.cliente_id === "" ? null : Number(p.cliente_id);
    const linha = { ...p, valor: podeValor ? num(p.valor) : null };
    if (cid !== null && idsClientes.has(cid)) {
      if (!porCliente.has(cid)) porCliente.set(cid, []);
      porCliente.get(cid).push(linha);
    } else if (s(p.cliente).trim() !== "" || cid !== null) {
      semCliente.push(linha);
    }
  }
  const ordena = (a, b) => s(b.data).localeCompare(s(a.data));
  const lista = [];
  const achados = filtraBusca(clientes, o.q, (c) => [c.nome, c.cpf_cnpj, c.municipio, c.codigo_lumeris, c.codigo_cliente,
    ...(porCliente.get(Number(c.id)) || []).flatMap(doServico)],
  (c) => casaCodigo(o.q, c.codigo_lumeris, c.codigo_cliente));
  for (const c of achados) {
    const servicos = (porCliente.get(Number(c.id)) || []).sort(ordena);
    lista.push({
      ...c,
      servicos,
      qtd_servicos: servicos.length,
      total_servicos: podeValor ? pyRound(servicos.reduce((t, x) => t + num(x.valor), 0), 2) : null,
    });
  }
  lista.sort((a, b) => nomeChave(a.nome).localeCompare(nomeChave(b.nome)));
  const sem = [...filtraBusca(semCliente, o.q, doServico)].sort(ordena);
  return {
    clientes: lista,
    sem_cliente: sem,
    pode_ver_valor: podeValor,
    resumo: {
      clientes: lista.length,
      clientes_com_servico: lista.filter((c) => c.qtd_servicos > 0).length,
      clientes_sem_servico: lista.filter((c) => c.qtd_servicos === 0).length,
      servicos: lista.reduce((t, c) => t + c.qtd_servicos, 0),
      sem_cliente: sem.length,
    },
  };
}
async function clientesServicos(q, usuario) {
  const clientes = await tomadores("", 2000);
  const projetos = [];
  for (const tab of Object.keys(TABS_CLIENTE))
    for (const r of await all(`SELECT * FROM ${tab}`)) projetos.push(linhaProjeto(tab, r));
  return agruparClientesServicos(clientes, projetos, { q, podeValor: podeVerValorClientes(usuario) });
}
// Ligar projeto sem cliente a um cliente do cadastro (28/12/2026, pedido
// do Rayan): busca na própria tela e confirmação antes de gravar. Só liga
// quem ainda está sem cliente válido — projeto já ligado a outro cliente
// nunca é roubado (erro claro); cliente_id órfão (cadastro apagado) conta
// como sem cliente. Tudo numa transação: projeto, mensalidades da
// preventiva e a conferência final; a trilha registra o vínculo.
async function vincularProjeto(tab0, ref, clienteId, quem, ip) {
  const tab = s(tab0);
  if (!(tab in TABS_CLIENTE)) throw erro("Projeto inválido.");
  const cid = vazio(clienteId) ? null : toInt(clienteId);
  if (!cid || cid <= 0) throw erro("Escolha um cliente do cadastro para ligar ao projeto.");
  const rid = toInt(ref);
  if (!rid || rid <= 0) throw erro("Projeto inválido.");
  const resultado = await transacao(async (tx) => {
    const cliente = await tx.one(
      "SELECT id, nome, codigo_lumeris FROM fiscal_tomadores WHERE id=$1", [cid]);
    if (!cliente) throw erro("Cliente não encontrado. Pesquise de novo e escolha um cliente do cadastro.");
    const antes = await tx.one(`SELECT cliente_id FROM ${tab} WHERE id=$1`, [rid]);
    if (!antes) throw erro("Projeto não encontrado. Atualize a tela e tente de novo.");
    const atual = antes.cliente_id === null || antes.cliente_id === undefined
      ? null : Number(antes.cliente_id);
    if (atual === cid) return { ok: true, ja_vinculado: true, cliente };
    if (atual !== null) {
      const dono = await tx.one(
        "SELECT nome, codigo_lumeris FROM fiscal_tomadores WHERE id=$1", [atual]);
      if (dono)
        throw erro(`Este projeto já está ligado a ${dono.codigo_lumeris ? dono.codigo_lumeris + " · " : ""}${dono.nome}. ` +
          "Para trocar, abra o projeto e mude o cliente por lá.");
    }
    // UPDATE atômico: só grava se continuar sem cliente válido, mesmo se
    // outra pessoa ligar o mesmo projeto ao mesmo tempo.
    const r = await tx.query(
      `UPDATE ${tab} SET cliente_id=$1 WHERE id=$2 AND (cliente_id IS NULL OR cliente_id NOT IN (SELECT id FROM fiscal_tomadores))`,
      [cid, rid]);
    if (r.rowCount !== 1)
      throw erro("Este projeto acabou de ser ligado a um cliente. Atualize a tela para conferir.");
    if (tab === "preventiva")
      await tx.query(
        "UPDATE continua SET cliente_id=$1 WHERE contrato_id=$2 AND (cliente_id IS NULL OR cliente_id NOT IN (SELECT id FROM fiscal_tomadores))",
        [cid, rid]);
    return { ok: true, ja_vinculado: false, cliente, antes: atual };
  });
  if (!resultado.ja_vinculado)
    await trilha(quem, ip, "vincular cliente", tab, rid,
      { cliente_id: resultado.antes }, { cliente_id: cid });
  return {
    ok: true, ja_vinculado: resultado.ja_vinculado,
    cliente: { id: resultado.cliente.id, nome: resultado.cliente.nome, codigo_lumeris: resultado.cliente.codigo_lumeris || null },
  };
}
// Exclui uma nota em rascunho (notebook 9/12/2026). Nota emitida segue o cancelamento. A troca é atômica no
// banco (só apaga se ainda for rascunho sem número, chave nem protocolo) e o antes fica na trilha.
async function excluirRascunho(nid, quem, ip) {
  const n = await nota(nid);
  const recusa = "Só nota em rascunho pode ser excluída. Nota emitida segue o cancelamento.";
  if (n.status !== "rascunho" || truthy(n.numero) || truthy(n.chave) || truthy(n.protocolo)) throw erro(recusa);
  const antes = await one("SELECT * FROM fiscal_notas WHERE id=$1", [nid]);
  await transacao(async (tx) => {
    const r = await tx.query("DELETE FROM fiscal_notas WHERE id=$1 AND status='rascunho' AND COALESCE(numero,'')='' " +
      "AND COALESCE(chave,'')='' AND COALESCE(protocolo,'')=''", [nid]);
    if (r.rowCount !== 1) throw erro(recusa);
    await tx.query("DELETE FROM fiscal_eventos WHERE nota_id=$1", [nid]);
  });
  await trilha(quem, ip, "fiscal: excluir rascunho", "fiscal_notas", nid, antes, null);
  return { ok: true };
}
async function excluirCliente(cid, quem, ip) {
  const antes = await one("SELECT * FROM fiscal_tomadores WHERE id=$1", [cid]);
  if (!antes) throw erro("Cliente não encontrado.");
  for (const tab of [...Object.keys(TABS_CLIENTE), "continua"])
    await query(`UPDATE ${tab} SET cliente_id=NULL WHERE cliente_id=$1`, [cid]);
  await query("DELETE FROM fiscal_tomadores WHERE id=$1", [cid]);
  await trilha(quem, ip, "excluir", "fiscal_tomadores", cid, antes, null);
  return { ok: true };
}
async function clienteDoProjeto(tab, ref) {
  const rs = s(ref);
  if (!["instalacao", "manutencao", "continua", "seguros"].includes(tab) || rs === "" || !/^\d+$/.test(rs))
    throw erro("Projeto inválido.");
  const rid = Number(rs);
  const r = await one(`SELECT * FROM ${tab} WHERE id=$1`, [rid]);
  if (!r) throw erro("Projeto não encontrado.");
  const nome = s(r.cliente).trim().replace(/\s*\([^)]*\)\s*$/, "").trim();
  let cid = r.cliente_id;
  if (!truthy(cid) && tab === "continua" && truthy(r.contrato_id)) {
    const c2 = await one("SELECT cliente_id FROM preventiva WHERE id=$1", [r.contrato_id]);
    cid = c2 ? c2.cliente_id : null;
  }
  if (truthy(cid)) {
    const t = await one("SELECT * FROM fiscal_tomadores WHERE id=$1", [toInt(cid)]);
    if (t) {
      const m = { ...jm(t.dados), nome: t.nome, cpf_cnpj: t.cpf_cnpj };
      return { tomador: limparTomador(m), fonte: "clientes", rotulo: "cliente ligado ao projeto (cadastro de clientes)" };
    }
  }
  const n = await one(
    `SELECT tomador FROM fiscal_notas WHERE vinc_tab=$1 AND vinc_ref=$2 AND tomador IS NOT NULL
     ORDER BY id DESC LIMIT 1`, [tab, rid]);
  if (n && truthy(jm(n.tomador).cpf_cnpj))
    return { tomador: limparTomador(jm(n.tomador)), fonte: "nota", rotulo: "última nota deste projeto" };
  if (nome !== "") {
    const chave = nomeChave(nome);
    for (const t of await all("SELECT * FROM fiscal_tomadores ORDER BY atualizado_em DESC")) {
      if (nomeChave(t.nome) === chave) {
        const m = { ...jm(t.dados), nome: t.nome, cpf_cnpj: t.cpf_cnpj };
        return { tomador: limparTomador(m), fonte: "clientes", rotulo: "cliente já usado em outra nota" };
      }
    }
  }
  return {
    tomador: nome === "" ? {} : { nome }, fonte: "projeto",
    rotulo: "só o nome do projeto — complete os dados",
  };
}

// ------------------------------------------------------------------ validar
const brlRs = (x) => `R$ ${X.brl(x)}`;
function avisosReforma(cfg, val, avisos, erros) {
  const a = aliquotasIbsCbs(cfg, null);
  if (truthy(a.teste)) return;
  if (truthy(a.futuro))
    avisos.push(`${a.ano}: o IBS sobe a partir de 2029 e o sistema ainda usa as alíquotas de 2027–2028. Confira com a contabilidade antes de emitir.`);
  if (truthy(a.cobrado)) {
    if (truthy(a.provisoria))
      avisos.push(`CBS de ${g(num(a.cbs))}% é PROVISÓRIA (o Senado fixa a alíquota de 2027 até 15/12/2026). Quando sair a resolução, informe em Configuração fiscal › Reforma tributária.`);
    avisos.push(`Imposto por fora: o cliente paga ${brlRs(val.total)} = valor ${brlRs("vnf" in val ? val.vnf : val.valor_servicos)} + CBS ${brlRs(val.cbs)} + IBS ${brlRs(val.ibs)}.`);
  } else if (truthy(a.simples_das) && num(a.sn_cbs) <= 0) {
    const nfe = val.total_produtos !== undefined && val.total_produtos !== null;
    (nfe ? erros : avisos).push(
      "Simples Nacional em 2027: preencha as alíquotas efetivas de CBS e IBS do DAS (informadas pela contabilidade) em " +
      "Configuração fiscal › Reforma tributária" + (nfe ? " — a NF-e leva a composição do DAS (NT 2026.005)." : "."));
  }
}
async function projetoDoCliente(doc, nome) {
  const d = dig(doc);
  const alvo = up(s(nome).replace(/\s+/g, " ").trim());
  for (const tab of ["instalacao", "manutencao"]) {
    for (const r of await all(`SELECT id_projeto, cliente FROM ${tab}`)) {
      const cli = up(s(r.cliente).replace(/\s+/g, " ").trim());
      if (alvo !== "" && alvo.length >= 6 && cli !== "" && (cli.includes(alvo) || alvo.includes(cli)))
        return `${s(r.id_projeto)} ${s(r.cliente)}`.trim();
    }
  }
  return null;
}
const DIAS_DUPLICIDADE = 60;
const TIPOS_NOTA = { NFSE: "NFS-e", NFE: "NF-e" };
const TABS_PROJETO = ["instalacao", "manutencao", "continua", "seguros"];
function nfEmitida(tab, r) {
  const txt = s(r.status_nf).trim().toUpperCase();
  if (tab === "continua") return !(txt.startsWith("NÃO") || txt.startsWith("NAO"));
  return txt === "EMITIDA";
}
async function conferirRepeticao(nota, emp, doc, val, erros) {
  const out = [];
  const nid = digitosSo(nota.id) ? Number(s(nota.id)) : 0;
  const total = pyRound(num(val.total), 2);
  const corte = new Date(Date.now() - DIAS_DUPLICIDADE * 86400000).toISOString().slice(0, 10);
  if (doc !== "" && total > 0) {
    const rows = await all(
      `SELECT * FROM fiscal_notas WHERE empresa=$1 AND id<>$2
       AND status IN ('pronta','enviada','autorizada','emitida_fora')
       AND substr(COALESCE(data_emissao, criado_em),1,10)>=$3`, [emp, nid, corte]);
    for (const r of rows) {
      const o = notaRow(r);
      if (dig(asMap(o.tomador).cpf_cnpj) === doc &&
          Math.abs(pyRound(num(asMap(o.valores).total), 2) - total) < 0.005) {
        const quando = parseDate(ou(o.data_emissao, o.criado_em));
        out.push(`Possível duplicidade: já existe a ${TIPOS_NOTA[s(o.tipo)] || s(o.tipo)} ` +
          `${truthy(o.numero) ? `nº ${o.numero}` : "(sem número)"} de ${quando ? X.dataBr(quando) : "None"} ` +
          `(${s(ou(STATUS[s(o.status)], o.status)).toLowerCase()}) para este cliente com o mesmo valor (R$ ${X.brl(total)}).`);
      }
    }
  }
  const tab = nota.vinc_tab, ref = nota.vinc_ref;
  if (TABS_PROJETO.includes(tab) && digitosSo(ref)) {
    const rid = Number(s(ref));
    const r = await one(`SELECT * FROM ${tab} WHERE id=$1`, [rid]);
    if (r) {
      const empProj = normEmpresa(r.empresa, "ILUMINAR");
      if (empProj !== emp)
        erros.push(`O projeto escolhido é da ${title(empProj)}, mas a nota está saindo pela ${title(emp)}. Troque o modelo ou o projeto.`);
      const outras = await all(
        `SELECT numero, status FROM fiscal_notas WHERE vinc_tab=$1 AND vinc_ref=$2 AND id<>$3
         AND status IN ('pronta','enviada','autorizada','emitida_fora')`, [tab, rid, nid]);
      if (outras.length) {
        const lista = outras.map((x) => truthy(x.numero) ? `nº ${x.numero}`
          : s(ou(STATUS[s(x.status)], x.status)).toLowerCase());
        out.push(`Este projeto já tem nota no sistema (${lista.join(", ")}). Confira se não é a mesma.`);
      } else if (tab !== "seguros" && nfEmitida(tab, r)) {
        out.push("Este projeto já está marcado com NF emitida no cadastro. Confira se não é a mesma nota.");
      }
    }
  }
  return out;
}
async function validar(nota) {
  const erros = [], avisos = [];
  const emp = normEmpresa(nota.empresa, "ILUMINAR");
  const cfg = await empresaCfg(emp);
  const tipo = nota.tipo;
  const serv = tipo === "NFE" ? "nfe" : "nfse";
  for (const f of pendenciasEmpresa(cfg, serv))
    erros.push(`Configuração fiscal da ${title(emp)}: falta ${f}.`);
  const t = asMap(nota.tomador);
  const doc = dig(t.cpf_cnpj);
  if (s(t.nome).trim() === "") erros.push("Tomador/destinatário: informe o nome.");
  if (doc === "") erros.push("Tomador/destinatário: informe o CPF ou CNPJ.");
  else if (!docOk(doc)) erros.push("Tomador/destinatário: CPF/CNPJ inválido (confira os dígitos).");
  if (truthy(t.email) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(str(t.email)))
    avisos.push("E-mail do tomador parece inválido: a nota não chegará por e-mail.");
  const precisaEnd = tipo === "NFE" || doc.length === 14;
  if (precisaEnd) {
    const ks = [["logradouro", "endereço"], ["numero", "número"], ["bairro", "bairro"], ["cep", "CEP"],
      ["cod_municipio", "código IBGE do município"], ["uf", "UF"]];
    for (const [k, rotulo] of ks)
      if (s(t[k]).trim() === "") (tipo === "NFE" ? erros : avisos).push(`Tomador: falta ${rotulo}.`);
  }
  if (truthy(t.cep) && dig(t.cep).length !== 8) erros.push("Tomador: CEP deve ter 8 dígitos.");
  if (truthy(t.cod_municipio) && dig(t.cod_municipio).length !== 7)
    erros.push("Tomador: código IBGE do município deve ter 7 dígitos.");
  const val = calcular(nota, cfg, null);
  avisosReforma(cfg, val, avisos, erros);
  if (tipo === "NFE") {
    const itens = asList(nota.itens).map(asMap);
    if (!itens.length) erros.push("Inclua pelo menos um produto.");
    const simples = cfg.crt === "1";
    const mesmaUf = s(ou(t.uf, cfg.uf)).toUpperCase() === s(cfg.uf).toUpperCase();
    const oper = operacaoDaNota(nota, cfg);
    const tp = toInt(oper.tp);
    const indIe = s(ou(t.ind_ie, "9"));
    if (truthy(oper.ref) && dig(asMap(nota.servico).ref_chave).length !== 44)
      erros.push(`${oper.nome}: informe a chave de acesso (44 dígitos) da nota referenciada.`);
    if (t.ind_ie === "1" && s(t.ie).trim() === "")
      erros.push("Destinatário contribuinte de ICMS: informe a inscrição estadual.");
    if (!mesmaUf && indIe === "9" && tp === 1 && !simples) {
      const uf = s(t.uf).toUpperCase();
      const du = difalUf(cfg, uf);
      if (!truthy(du.confirmada))
        erros.push(`Venda a consumidor final de ${uf}: há DIFAL do ICMS para ${uf} (EC 87/2015). Confirme a alíquota interna ` +
          `de ${uf} (sugestão ${g(num(du.interna))}% + FCP ${g(num(du.fcp))}%) em Configuração fiscal › NF-e › DIFAL.`);
      else if (truthy(val.difal) || truthy(val.difal_fcp))
        avisos.push(`DIFAL para ${uf}: ICMS ${brlRs(val.difal)} + FCP ${brlRs(val.difal_fcp)} — pague a GNRE ` +
          "(a mercadoria deve circular com a guia paga, salvo inscrição no estado de destino).");
    } else if (simples && !mesmaUf && indIe === "9" && tp === 1) {
      avisos.push(`Simples Nacional vendendo a consumidor de ${s(t.uf).toUpperCase()}: confira com a contabilidade o ` +
        "DIFAL do destino (o sistema não calcula para o Simples).");
    }
    let k = 0;
    for (const i of itens) {
      k++;
      const p = `Produto ${k}`;
      if (s(i.descricao).trim() === "") erros.push(`${p}: informe a descrição.`);
      if (dig(i.ncm).length !== 8) erros.push(`${p}: NCM deve ter 8 dígitos.`);
      const cf = dig(i.cfop);
      if (cf.length !== 4) erros.push(`${p}: CFOP deve ter 4 dígitos.`);
      else if (tp === 1 && "123".includes(cf[0]))
        erros.push(`${p}: CFOP ${cf} é de entrada, mas a operação ${oper.nome} é de saída.`);
      else if (tp === 0 && "567".includes(cf[0]))
        erros.push(`${p}: CFOP ${cf} é de saída, mas a operação ${oper.nome} é de entrada.`);
      else if ("1256".includes(cf[0]) && "15".includes(cf[0]) !== mesmaUf)
        erros.push(`${p}: CFOP ${cf} é de operação ${"15".includes(cf[0]) ? "dentro" : "fora"} do estado, mas o destino é ` +
          `${mesmaUf ? "o mesmo" : "outro"} estado.`);
      const cst = dig(i.cst);
      if (simples && cst.length !== 3) erros.push(`${p}: empresa do Simples usa CSOSN (3 dígitos, ex.: 102).`);
      if (["60", "500"].includes(cst) && indIe !== "9") {
        const [, origemSt] = await comStRetido(i);
        if (!origemSt) avisos.push(`${p}: ICMS-ST retido vai zerado — a nota de compra deste produto não informa o ST retido.`);
      }
      if (simples && cst === "101" && indIe === "9")
        avisos.push(`${p}: cliente não contribuinte do ICMS — sai como CSOSN 102, sem crédito (a SEFAZ não aceita 101 nesse caso).`);
      else if (simples && cst === "101" && num(i.p_cred_sn) <= 0 && num(cfg.nfe_p_cred_sn) <= 0)
        erros.push(`${p}: CSOSN 101 precisa do % de crédito do Simples — preencha em Configuração fiscal > NF-e da ${title(emp)}.`);
      if (!simples && cst.length !== 2) erros.push(`${p}: empresa do regime normal usa CST do ICMS (2 dígitos, ex.: 00).`);
      if (num(i.qtd) <= 0 || num(i.v_unit) <= 0)
        erros.push(`${p}: quantidade e valor unitário devem ser maiores que zero.`);
      if (!simples && CST_COM_ALIQ.includes(cst) && !mesmaUf && tp === 1) {
        const esperada = aliqIcmsOperacao(18, cfg.uf, t.uf, i.origem);
        if (Math.abs(num(i.aliq_icms) - esperada) > 0.001)
          erros.push(`${p}: venda de ${s(ou(cfg.uf, "SP")).toUpperCase()} para ${s(t.uf).toUpperCase()} usa ICMS de ` +
            `${g(esperada)}% (alíquota interestadual${esperada === 4 ? ", mercadoria importada" : ""}), não ${g(num(i.aliq_icms))}%.`);
      }
      const rr = await regraDoItem(i.item_id, emp, cfg);
      if (rr && asList(rr.pendencias).length) {
        erros.push(`${p} (${corta(s(i.descricao).trim(), 40)}): sem regra fiscal completa da ${title(emp)} — falta ` +
          `${rr.pendencias.join(", ")}. Complete no cadastro do produto.`);
      } else if (rr && Object.keys(rr).length) {
        const rv = asMap(rr.valores);
        const dif = [];
        for (const [campo, rotulo] of [["ncm", "NCM"], ["cst", "CST/CSOSN"], ["cest", "CEST"]])
          if (dig(rv[campo]) !== "" && dig(i[campo]) !== dig(rv[campo])) dif.push(rotulo);
        if (dif.length) avisos.push(`${p}: ${dif.join(", ")} desta nota diferente do cadastro do produto. Confira.`);
      }
      if (dig(i.ncm).startsWith("854143") && !["40", "41", "300", "400"].includes(cst))
        avisos.push(`${p}: módulo fotovoltaico (NCM 8541.43) costuma ter isenção de ICMS (Conv. ICMS 101/97). Confira o CST com a contabilidade.`);
    }
    const parc = asList(asMap(nota.servico).parcelas).map(asMap);
    if (parc.length) {
      const ruim = parc.some((x) => !parseDate(x.vencimento) || num(x.valor) <= 0);
      if (ruim) erros.push("Parcelas: informe o vencimento e o valor de cada uma.");
      else if (Math.abs(num(val.parcelas) - num(val.total)) > 0.009)
        erros.push(`Parcelas somam R$ ${X.brl(val.parcelas)}, diferente do total da nota (R$ ${X.brl(val.total)}).`);
    }
  } else {
    const servico = asMap(nota.servico);
    if (s(servico.descricao).trim() === "") erros.push("Descreva o serviço prestado.");
    if (num(servico.valor) <= 0) erros.push("Informe o valor do serviço.");
    const temRet = Object.values(asMap(servico.retencoes)).some((x) => !vazio(x) && num(x) !== 0);
    if (cfg.crt === "1" && temRet)
      avisos.push("Empresa do Simples Nacional normalmente não sofre retenção de PIS/COFINS/CSLL/IR. Confira antes de emitir.");
    if (cfg.crt === "1" && num(val.aliq_iss) <= 0)
      avisos.push("Simples Nacional: informe a alíquota efetiva de ISS do mês (faixa do DAS), se a prefeitura pedir.");
    if (cfg.crt === "1" && ou(nota.padrao, cfg.nfse_padrao) === "nacional" && num(cfg.nfse_p_tot_trib_sn) <= 0)
      erros.push("Simples Nacional: preencha o “% total de tributos do Simples” (alíquota efetiva do DAS) em " +
        `Configuração fiscal › NFS-e da ${title(emp)} — a NFS-e Nacional exige.`);
    if (cfg.crt !== "1" && Object.keys(asMap(cfg.retencoes)).length === 0 && temRet)
      avisos.push("Esta nota tem retenção federal, mas a empresa está configurada sem retenção. Confira antes de emitir.");
  }
  // Tabelas oficiais RTC/calculadora: sem fonte local nesta versão (como o
  // Java sem a tabela carregada, não gera aviso).
  const integ = await integracao(emp, serv);
  const cert = await certificado(emp);
  if (integ && truthy(integ.ativo) &&
      asList(asMap(PROVEDORES[s(integ.provedor)]).precisa).includes("certificado")) {
    if (!cert) erros.push("Falta o certificado A1 da empresa.");
    else if (cert.situacao === "vencido") erros.push("O certificado A1 da empresa está vencido.");
  }
  const ligada = !!(integ && truthy(integ.ativo) && !["manual", "xml"].includes(integ.provedor));
  if (ligada && integ.ambiente === "homologacao")
    avisos.push("Ambiente de HOMOLOGAÇÃO (teste): a nota não tem valor fiscal.");
  const confirmar = await conferirRepeticao(nota, emp, doc, val, erros);
  if (tipo === "NFE" && !truthy(nota.vinc_tab)) {
    const proj = await projetoDoCliente(doc, t.nome);
    if (proj)
      confirmar.push(`Este cliente tem o projeto ${proj}. Se a venda é desse projeto, ESCOLHA O PROJETO na nota: sem ele, ` +
        "a venda entra na DRE como venda de mercadorias (linha 64) e soma de novo com a receita do projeto.");
  }
  avisos.push(...confirmar);
  return {
    erros, avisos, valores: val, pode_emitir: erros.length === 0, confirmar,
    envio: {
      ligada, ambiente: ligada ? integ.ambiente : null,
      destino: ligada ? asMap(PROVEDORES[s(integ.provedor)]).nome : null,
    },
  };
}

// ------------------------------------------------------------------ notas emitidas
function notaRow(r) {
  const d = { ...r };
  d.tomador = jm(d.tomador);
  d.servico = jm(d.servico);
  d.itens = asList(jl(d.itens, []));
  d.valores = jm(d.valores);
  d.status_rotulo = ou(STATUS[s(d.status)], d.status);
  return d;
}
async function notas(filtros) {
  const f = asMap(filtros);
  let sql = "SELECT * FROM fiscal_notas WHERE 1=1";
  const args = [];
  for (const k of ["empresa", "tipo", "status"]) {
    if (truthy(f[k])) { args.push(f[k]); sql += ` AND ${k}=$${args.length}`; }
  }
  if (truthy(f.mes)) {
    args.push(f.mes);
    sql += ` AND substr(COALESCE(data_emissao, criado_em),1,7)=$${args.length}`;
  }
  const rows = await all(`${sql} ORDER BY COALESCE(data_emissao, criado_em) DESC, id DESC`, args);
  const notasOut = rows.map(notaRow);
  // ID do cliente (L001) para pesquisar a nota: pelo projeto vinculado
  // ou pelo nome único do tomador no cadastro.
  try {
    const { mapaCodigos } = require("./cliente-codigo");
    const mapa = await mapaCodigos(all);
    const porNome = new Map(), cont = new Map();
    for (const r of await all("SELECT id, nome FROM fiscal_tomadores")) {
      const chave = nomeChave(r.nome);
      cont.set(chave, (cont.get(chave) || 0) + 1);
      if (mapa.get(Number(r.id))) porNome.set(chave, mapa.get(Number(r.id)));
    }
    const projCod = new Map();
    for (const tab of ["instalacao", "manutencao", "preventiva", "seguros"]) {
      for (const r of await all(`SELECT id, cliente_id FROM ${tab} WHERE cliente_id IS NOT NULL`)) {
        const c = mapa.get(Number(r.cliente_id));
        if (c) projCod.set(`${tab}:${r.id}`, c);
      }
    }
    for (const n of notasOut) {
      const c = projCod.get(`${n.vinc_tab}:${n.vinc_ref}`) ||
        (cont.get(nomeChave((n.tomador || {}).nome)) === 1 ? porNome.get(nomeChave((n.tomador || {}).nome)) : null);
      n.cliente_codigo = c ? c.codigo : null;
      n.cliente_codigo_legado = c ? c.legado : null;
    }
  } catch { /* notas seguem sem código */ }
  return notasOut;
}
async function nota(nid) {
  const r = await one("SELECT * FROM fiscal_notas WHERE id=$1", [nid]);
  if (!r) throw erro("Nota não encontrada.", 404);
  const d = notaRow(r);
  d.eventos = await all("SELECT * FROM fiscal_eventos WHERE nota_id=$1 ORDER BY id DESC", [nid]);
  return d;
}
async function salvarNota(d0, nid) {
  let d = asMap(d0);
  const emp = normEmpresa(d.empresa, "ILUMINAR");
  const tipo = d.tipo === "NFE" ? "NFE" : "NFSE";
  const cfg = await empresaCfg(emp);
  if (nid !== null && nid !== undefined) {
    const atual = await nota(nid);
    if ([...EMITIDAS, "enviada", "cancelada"].includes(atual.status))
      throw erro("Nota já emitida/enviada não pode ser alterada. Para corrigir, cancele e emita outra (ou carta de correção na NF-e).");
  }
  const padrao = tipo === "NFE" ? "sefaz" : s(ou(cfg.nfse_padrao, "municipal"));
  if (tipo === "NFE") {
    const s0 = asMap(d.servico);
    const serv = {
      ...s0,
      frete: "frete" in d ? d.frete : s0.frete,
      desconto_nfe: "desconto" in d ? d.desconto : s0.desconto_nfe,
      natureza: "natureza" in d ? d.natureza : s0.natureza,
    };
    d = { ...d, servico: serv };
  }
  const val = calcular({ ...d, tipo }, cfg, null);
  const comp = parseDate(d.competencia);
  const info = s(d.info_adicional).trim();
  const vals = [emp, tipo, padrao, js(ou(d.tomador, {})), js(ou(d.servico, {})),
    js(ou(d.itens, [])), js(val), truthy(d.vinc_tab) ? d.vinc_tab : null,
    digitosSo(d.vinc_ref) ? Number(s(d.vinc_ref)) : null,
    info === "" ? null : info, comp || null];
  let id;
  if (nid !== null && nid !== undefined) {
    const r = await query(
      `UPDATE fiscal_notas SET empresa=$1, tipo=$2, padrao=$3, tomador=$4, servico=$5, itens=$6,
       valores=$7, vinc_tab=$8, vinc_ref=$9, info_adicional=$10, competencia=$11,
       status='rascunho', atualizado_em=$12
       WHERE id=$13 AND status IN ('rascunho','pronta','rejeitada')`,
      [...vals, agora(), nid]);
    if (r.rowCount !== 1)
      throw erro("Nota já emitida/enviada não pode ser alterada. Para corrigir, cancele e emita outra (ou carta de correção na NF-e).");
    id = nid;
  } else {
    const r = await one(
      `INSERT INTO fiscal_notas (empresa, tipo, padrao, tomador, servico, itens, valores, vinc_tab,
       vinc_ref, info_adicional, competencia, status, criado_em, atualizado_em)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'rascunho',$12,$12) RETURNING id`,
      [...vals, agora()]);
    id = r.id;
  }
  await guardarTomador(asMap(d.tomador));
  if (tipo === "NFE") await lembrarProdutos(asList(d.itens));
  return id;
}
async function mudarStatus(nid, status, de, campos) {
  const sets = ["status=$1"];
  const args = [status];
  for (const [k, val] of Object.entries(asMap(campos))) {
    args.push(val);
    sets.push(`${k}=$${args.length}`);
  }
  args.push(agora());
  sets.push(`atualizado_em=$${args.length}`);
  args.push(nid);
  let filtro = "";
  if (de && de.length) {
    const ph = de.map((x) => { args.push(x); return `$${args.length}`; });
    filtro = ` AND status IN (${ph.join(",")})`;
  }
  const r = await query(
    `UPDATE fiscal_notas SET ${sets.join(", ")} WHERE id=$${args.length - de.length}${filtro}`, args);
  return r.rowCount;
}
async function centroVenda(emp) {
  const nome = emp === "ILUMINAR" ? CENTRO_VENDA : `${CENTRO_VENDA} – ${title(emp)}`;
  const r = await one("SELECT id FROM estoque_centros WHERE nome=$1", [nome]);
  if (r) return r.id;
  const novo = await one(
    "INSERT INTO estoque_centros (nome, codigo_dre, empresa) VALUES ($1,15,$2) RETURNING id", [nome, emp]);
  return novo.id;
}
// Baixa direta em estoque_saidas (o Java delegava ao módulo de estoque;
// aqui insere com custo_inicial do item — documentado).
async function baixarEstoque(n, numero, dataIso) {
  const noProjeto = ["instalacao", "manutencao"].includes(n.vinc_tab) && truthy(n.vinc_ref);
  const centroId = noProjeto ? null : await centroVenda(s(n.empresa));
  const ids = [];
  for (const i of asList(n.itens).map(asMap)) {
    const iid = s(i.item_id);
    if (iid !== "" && /^\d+$/.test(iid) && num(i.qtd) > 0) {
      const item = await one("SELECT custo_inicial FROM estoque_itens WHERE id=$1", [Number(iid)]);
      const custo = item ? num(item.custo_inicial) : 0;
      const r = await one(
        `INSERT INTO estoque_saidas (data, quem, destino_texto, item_id, qtd, custo_unit, valor,
         vinc_tab, vinc_ref, centro_id, obs, origem, criado_em)
         VALUES ($1,'Fiscal',$2,$3,$4,$5,$6,$7,$8,$9,$10,'fiscal',$11) RETURNING id`,
        [dataIso, `Venda NF-e ${numero} · ${s(asMap(n.tomador).nome)}`.trim(), Number(iid),
         num(i.qtd), custo, pyRound(num(i.qtd) * custo, 2),
         noProjeto ? n.vinc_tab : null, noProjeto ? Number(n.vinc_ref) : null, centroId,
         `NF-e ${numero}`, agora()]);
      ids.push(r.id);
    }
  }
  if (ids.length) {
    await query("UPDATE fiscal_notas SET servico=$1 WHERE id=$2",
      [js({ ...asMap(n.servico), saidas_estoque: ids }), n.id]);
    await evento(n.id, null, "estoque", `Baixa no estoque: ${ids.length} produto(s).`);
  }
  return ids;
}
async function marcarProjeto(n, numero) {
  const tab = s(n.vinc_tab);
  const ref = toInt(n.vinc_ref);
  if (["instalacao", "manutencao"].includes(tab)) {
    if (n.tipo === "NFSE") {
      let soma = 0;
      for (const x of await notas({ tipo: "NFSE" }))
        if (EMITIDAS.includes(x.status) && x.vinc_tab === tab && s(x.vinc_ref) === String(ref))
          soma += num(asMap(x.valores).total);
      const val = pyRound(soma, 2);
      await query(`UPDATE ${tab} SET status_nf='EMITIDA', valor_nf=$1 WHERE id=$2`,
        [val !== 0 ? val : null, ref]);
    } else {
      await query(`UPDATE ${tab} SET status_nf='EMITIDA' WHERE id=$1`, [ref]);
    }
  } else if (tab === "continua") {
    await query("UPDATE continua SET status_nf='EMITIDA', nf=$1 WHERE id=$2", [numero, ref]);
  }
  await evento(n.id, null, "projeto", `Projeto marcado com NF emitida (${tab} #${n.vinc_ref}).`);
}
// ------------------------------------------------------------------ emissão pelo sistema
// "Emitir por este sistema" (Configuração fiscal da empresa, padrão
// DESLIGADO): só com ele ligado, a integração ativa e o A1 guardado o
// sistema envia a nota (NF-e SEFAZ-SP, NFS-e Sistema Nacional ou
// Prefeitura de Sorocaba). Desligado = fluxo manual de sempre (nota
// "pronta" + "Registrar emitida"), para não haver numeração dupla com o
// Financeiro do notebook (E0014) enquanto os dois existirem.
// Montagem, assinatura e envio são o porte do Financeiro do notebook
// (fiscal-nfe.js, fiscal-nfse.js, fiscal-soap.js, fiscal-dsig.js).
async function emissaoDireta(emp, serv) {
  const integ = await integracaoLigada(emp, serv);
  if (!integ) return null;
  const cfg = await empresaCfg(emp);
  if (!truthy(cfg.emitir_sistema)) return null;
  return { integ, cfg };
}
// A cópia herdou o número reservado de uma nota mais antiga da mesma empresa e tipo: a mais antiga é a dona.
async function reservaCopiada(n, srv) {
  for (const r of await all("SELECT id, servico FROM fiscal_notas WHERE empresa=$1 AND tipo=$2 AND id<$3", [n.empresa, n.tipo, n.id])) {
    const o = jm(r.servico);
    if (s(o.numero_reservado) === s(srv.numero_reservado) &&
        s(ou(o.serie_reservada, "1")) === s(ou(srv.serie_reservada, "1"))) return true;
  }
  return false;
}
// Número da nota: reaproveita o já reservado (reenvio depois de rejeição) ou pega o próximo da empresa e avança,
// numa transação com a linha da empresa travada (duas emissões ao mesmo tempo nunca pegam o mesmo número).
async function reservarNumero(n, cfgChave, serieChave) {
  let srv = asMap(n.servico);
  if (truthy(srv.numero_reservado) && await reservaCopiada(n, srv)) {
    srv = { ...srv };
    for (const k of DO_ENVIO) delete srv[k];
  }
  if (truthy(srv.numero_reservado)) return [toInt(srv.numero_reservado), s(ou(srv.serie_reservada, "1"))];
  const emp = s(n.empresa);
  const [prox, serie] = await transacao(async (tx) => {
    await tx.query("INSERT INTO fiscal_empresas (empresa, dados, atualizado_em) VALUES ($1,'{}',$2) ON CONFLICT (empresa) DO NOTHING", [emp, agora()]);
    const r = await tx.one("SELECT dados FROM fiscal_empresas WHERE empresa=$1 FOR UPDATE", [emp]);
    const dados = jm(r && r.dados);
    const cfg = { ...(await empresaCfg(emp)), ...dados };
    const p = Math.trunc(num(cfg[cfgChave]));
    if (p <= 0)
      throw erro(`Informe o próximo número em Configuração fiscal › ${cfgChave.startsWith("nfe") ? "NF-e" : "NFS-e"} ` +
        "(o número seguinte ao da última nota emitida no site).");
    const se = s(ou(cfg[serieChave], "1"));
    dados[cfgChave] = String(p + 1);
    await tx.query("UPDATE fiscal_empresas SET dados=$1, atualizado_em=$2 WHERE empresa=$3", [js({ ...cfg, ...dados }), agora(), emp]);
    const novo = { ...srv, numero_reservado: p, serie_reservada: se };
    await tx.query("UPDATE fiscal_notas SET servico=$1 WHERE id=$2", [js(novo), n.id]);
    n.servico = novo;
    return [p, se];
  });
  return [prox, serie];
}
async function liberarNumero(n) {
  const srv = { ...asMap(n.servico) };
  delete srv.numero_reservado; delete srv.serie_reservada;
  await query("UPDATE fiscal_notas SET servico=$1 WHERE id=$2", [js(srv), n.id]);
  n.servico = srv;
}
async function guardarTentativa(n, tentativa) {
  const srv = { ...asMap(n.servico) };
  delete srv.tentativa;
  if (tentativa) srv.tentativa = tentativa;
  await query("UPDATE fiscal_notas SET servico=$1 WHERE id=$2", [js(srv), n.id]);
  n.servico = srv;
}
async function contextoEnvio(n, serv, ed) {
  const cert = await certificadoParaUso(s(n.empresa));
  const cred = SOAPF.credencial(cert);
  const ctx = {
    nota: n, cfg: ed.cfg, integ: ed.integ, ambiente: ed.integ.ambiente, cred,
    assinar: (xml, tagNome, alg) => DSIG.assinar(xml, tagNome, cred.assinatura, alg),
    rest: (m, u, c) => NFSE.restMtls(cred.tls, m, u, c),
    reservarNumero: () => (serv === "nfe" ? reservarNumero(n, "nfe_proximo", "nfe_serie") : reservarNumero(n, "nfse_proximo", "nfse_serie")),
    liberarNumero: () => liberarNumero(n),
    guardarTentativa: (t) => guardarTentativa(n, t),
  };
  if (serv === "nfe") {
    // devolução: dados da nota de venda referenciada (lidos antes, a montagem é síncrona)
    const ref = dig(asMap(n.servico).ref_chave);
    const o = ref ? await one("SELECT data_emissao, itens, servico FROM fiscal_notas WHERE chave=$1", [ref]) : null;
    const orig = o ? { data_emissao: o.data_emissao, itens: asList(jl(o.itens, [])), servico: jm(o.servico) } : null;
    ctx.notaReferenciada = (ch) => (ch === ref ? orig : null);
    // ST retido da nota de compra (rejeição 938), por posição do item
    const st = [];
    for (const i of asList(n.itens).map(asMap)) st.push(["60", "500"].includes(dig(i.cst)) ? (await comStRetido(i))[0] : null);
    ctx.stRetido = (i, idx) => (st[idx] ? { ...i, ...Object.fromEntries(
      ["v_bc_st_ret", "p_st", "v_icms_substituto", "v_icms_st_ret"].map((k) => [k, st[idx][k]])) } : i);
  }
  return ctx;
}
function guardarXmlEmitido(n, r) {
  if (!r.xml) return null;
  const hoje = hojeIso();
  const p = n.tipo === "NFE"
    ? path.join(pastaFiscal("emitidas", s(n.empresa).toLowerCase()), `${hoje.slice(0, 7)}_nfe_${r.numero}_${r.chave}.xml`)
    : path.join(pastaFiscal("emitidas", s(n.empresa).toLowerCase()), `${hoje.slice(0, 7)}_nfse_${r.numero}_${r.chave}.xml`);
  gravarArquivo(p, r.xml);
  return p;
}
// Nota autorizada pela integração: o mesmo que o "Registrar emitida" — marca o projeto; NF-e de venda sem projeto
// dá baixa no estoque (com projeto o material sai pela retirada do projeto).
async function posAutorizacao(nid) {
  const n = await nota(nid);
  if (truthy(n.vinc_tab) && truthy(n.vinc_ref)) {
    await marcarProjeto(n, n.numero);
  } else if (n.tipo === "NFE" && !truthy(asMap(n.servico).saidas_estoque) &&
      toInt(operacaoDaNota(n, await empresaCfg(n.empresa)).tp) === 1) {
    try {
      await baixarEstoque(n, n.numero, parseDate(n.data_emissao) || hojeIso());
    } catch (e) {
      await evento(nid, null, "estoque", `Baixa no estoque NÃO feita: ${e.message} Faça a saída manualmente.`);
    }
  }
}
async function enviarNota(n, serv, ed) {
  const ctx = await contextoEnvio(n, serv, ed);
  if (serv === "nfe") return NFE.emitir(ctx);
  const r = await NFSE.emitir(ctx);
  delete r.dps_assinada;
  return r;
}

// ------------------------------------------------------------------ recebimento pela SEFAZ e pelo Ambiente Nacional
// Porte do sefaz.distribuir/manifestar e do adn.py do notebook. A busca não emite nada: roda em produção
// (notas reais contra o CNPJ) quando a integração "Recebimento de notas" da empresa estiver ativa.
const UMA_HORA = 3600 * 1000;
const agoraSql = (ms) => isoLocalSql(new Date(ms === undefined ? Date.now() : ms));
function isoLocalSql(d) {
  const p = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
async function reservarDist(emp, minutos = 30) {
  await query("INSERT INTO fiscal_dist (empresa, ult_nsu) VALUES ($1,'0') ON CONFLICT (empresa) DO NOTHING", [emp]);
  const r = await query("UPDATE fiscal_dist SET em_uso_ate=$1 WHERE empresa=$2 AND (em_uso_ate IS NULL OR em_uso_ate<$3)",
    [agoraSql(Date.now() + minutos * 60000), emp, agoraSql()]);
  return r.rowCount === 1;
}
const liberarDist = (emp) => query("UPDATE fiscal_dist SET em_uso_ate=NULL WHERE empresa=$1", [emp]);
async function gravarEstadoDist(emp, k) {
  const cols = Object.keys(k);
  await query(`UPDATE fiscal_dist SET ${cols.map((c, i) => `${c}=$${i + 1}`).join(", ")}, atualizado=$${cols.length + 1} WHERE empresa=$${cols.length + 2}`,
    [...cols.map((c) => k[c]), agora(), emp]);
}
async function guardarResumoSefaz(emp, xml) {
  const ch = dig(SOAPF.texto(xml, "chNFe"));
  if (!ch || await one("SELECT 1 AS x FROM fiscal_recebidas WHERE chave=$1", [ch])) return null;
  const sit = { 1: "resumo", 2: "denegada", 3: "cancelada" }[SOAPF.texto(xml, "cSitNFe") || "1"] || "resumo";
  const r = await one(
    `INSERT INTO fiscal_recebidas (empresa, tipo, chave, numero, serie, emissao, emitente, emitente_cnpj, valor, situacao,
     manifestacao, origem, dados, criado_em) VALUES ($1,'NFE',$2,$3,$4,$5,$6,$7,$8,$9,'pendente','sefaz','{}',$10) RETURNING id`,
    [emp, ch, String(parseInt(ch.slice(25, 34), 10)), String(parseInt(ch.slice(22, 25), 10)), s(SOAPF.texto(xml, "dhEmi")).slice(0, 10),
     SOAPF.texto(xml, "xNome"), SOAPF.texto(xml, "CNPJ") || SOAPF.texto(xml, "CPF"), num(SOAPF.texto(xml, "vNF")), sit, agora()]);
  await evento(null, r.id, "sefaz", "Resumo recebido da SEFAZ (aguardando ciência para baixar o XML).");
  return r.id;
}
async function guardarEventoSefaz(xml) {
  const ch = dig(SOAPF.texto(xml, "chNFe"));
  const tp = SOAPF.texto(xml, "tpEvento");
  if (!ch) return;
  const r = await one("SELECT id FROM fiscal_recebidas WHERE chave=$1", [ch]);
  if (r && ["110111", "110112"].includes(tp)) {
    await query("UPDATE fiscal_recebidas SET situacao='cancelada' WHERE id=$1", [r.id]);
    await evento(null, r.id, "cancelada", "O emitente cancelou esta nota (evento recebido da SEFAZ).");
  }
}
async function manifestarSefaz(emp, ambiente, chave, tipo, justificativa) {
  const cfg = await empresaCfg(emp);
  const cred = SOAPF.credencial(await certificadoParaUso(emp));
  const cnpj = dig(cfg.cnpj) || dig(cred.cnpj);
  const doc = SOAPF.docManifestacao(tipo, chave, cnpj, ambiente, justificativa, NFSE.isoLocal(new Date()), Math.floor(Date.now() / 1000));
  const { resp } = await SOAPF.chamar(cred, "evento", ambiente, doc, "infEvento");
  const r = SOAPF.lerRetornoEvento(resp);
  if (!["135", "136", "573"].includes(r.cStat)) throw erro(`SEFAZ recusou a manifestação: ${r.cStat} – ${r.xMotivo}`);
  return r;
}
async function distribuirSefaz(emp, integ, maxLotes = 10) {
  const cfg = await empresaCfg(emp);
  const cred = SOAPF.credencial(await certificadoParaUso(emp));
  const cnpj = dig(cfg.cnpj) || dig(cred.cnpj);
  const amb = integ.ambiente;
  if (!(await reservarDist(emp)))
    return { novas: 0, mensagem: "Já há uma consulta à SEFAZ em andamento para esta empresa. Aguarde ela terminar." };
  try {
    const est = await estadoDist(emp);
    if (truthy(est.proxima) && est.proxima > agoraSql())
      return { novas: 0, aguardar_ate: est.proxima, mensagem: `A SEFAZ só permite nova consulta às ${s(est.proxima).slice(11, 16)} (regra de 1 hora).` };
    let ult = s(ou(est.ult_nsu, "0")), maxnsu = null, cstat = null, motivo = null;
    let novas = 0, xmls = 0, ciencias = 0;
    const resumos = [];
    for (let k = 0; k < maxLotes; k++) {
      const { resp } = await SOAPF.chamar(cred, "dist", amb, SOAPF.docDistribuicao(amb, cnpj, ult), null);
      const r = SOAPF.lerDistribuicao(resp);
      cstat = r.cStat; motivo = r.xMotivo;
      if (cstat === "656") break;
      if (!["137", "138"].includes(cstat)) throw erro(`SEFAZ: ${cstat} – ${motivo}`);
      ult = r.ultNSU || ult; maxnsu = r.maxNSU || maxnsu;
      for (const d of r.docs) {
        if (d.schema.startsWith("resNFe")) {
          const rid = await guardarResumoSefaz(emp, d.xml);
          if (rid) { novas += 1; resumos.push(rid); }
        } else if (d.schema.startsWith("procNFe")) {
          const res = await salvarXmlRecebido(d.xml, "sefaz", emp);
          if (res.id && !res.atualizada && !res.duplicada) novas += 1;
          xmls += 1;
        } else if (d.schema.startsWith("resEvento") || d.schema.startsWith("procEvento")) {
          await guardarEventoSefaz(d.xml);
        }
      }
      await gravarEstadoDist(emp, { ult_nsu: ult, max_nsu: maxnsu, cstat, motivo, novas });
      if (cstat === "137" || (maxnsu && Number(ult) >= Number(maxnsu))) break;
    }
    const espera = ["137", "656"].includes(cstat) || (maxnsu && Number(ult) >= Number(maxnsu));
    const prox = espera ? agoraSql(Date.now() + UMA_HORA) : null;
    await gravarEstadoDist(emp, { ult_nsu: ult, max_nsu: maxnsu, cstat, motivo, novas, proxima: prox });
    if ("ciencia_auto" in cfg ? truthy(cfg.ciencia_auto) : true) {
      for (const rid of resumos) {
        try {
          const rr = await one("SELECT chave FROM fiscal_recebidas WHERE id=$1", [rid]);
          await manifestarSefaz(emp, amb, rr.chave, "ciencia");
          await query("UPDATE fiscal_recebidas SET manifestacao='ciencia' WHERE id=$1", [rid]);
          await evento(null, rid, "manifestacao", "Ciencia da Operacao (automática).");
          ciencias += 1;
        } catch (e) {
          await evento(null, rid, "erro", `Ciência automática não registrada: ${e.message}`);
        }
      }
    }
    await evento(null, null, "distribuicao", `${emp}: ${novas} novas, ${xmls} XML completos, ${ciencias} ciências · ${cstat} ${motivo} · NSU ${ult}/${maxnsu}`);
    let msg = `${novas} nota(s) nova(s), ${xmls} XML completo(s)` + (ciencias ? `, ciência registrada em ${ciencias}` : "") + ".";
    if (cstat === "656") msg = "A SEFAZ bloqueou a consulta por 1 hora (consumo indevido). O sistema tenta de novo sozinho depois.";
    return { novas, xmls, ciencias, cStat: cstat, motivo, ult_nsu: ult, max_nsu: maxnsu, aguardar_ate: prox, mensagem: msg };
  } finally {
    await liberarDist(emp);
  }
}
// NFS-e de serviços tomados pelo ADN (Ambiente de Dados Nacional), com o mesmo certificado.
const ADN_BASE = { producao: "https://adn.nfse.gov.br/contribuintes", homologacao: "https://adn.producaorestrita.nfse.gov.br/contribuintes" };
function lerNfseAdn(xml) {
  const d = X.lerXmlNfse(xml);
  const raiz = X.parseXml(xml);
  const inf = X.iterPrimeiro(raiz, "infNFSe"), dps = X.iterPrimeiro(raiz, "infDPS");
  return {
    chave: d.chave, numero: d.numero, emissao: s(ou(d.dh_emi, d.dh_proc)).slice(0, 10), prestador: d.emit.nome,
    prestador_doc: dig(d.emit.doc), tomador_doc: dig(d.toma.doc), valor: num(d.v_serv), descricao: d.descricao,
    ibs: num(X.t(inf, "IBSCBS/totCIBS/gIBS/vIBSTot")), cbs: num(X.t(inf, "IBSCBS/totCIBS/gCBS/vCBS")),
    simples: ["2", "3"].includes(X.t(dps, "prest/regTrib/opSimpNac")),
  };
}
async function salvarNfseAdn(emp, cnpj, xml) {
  const n = lerNfseAdn(xml);
  if (n.chave && n.prestador_doc === cnpj) {
    const r = await registrarXmlEmitida(xml, "adn");
    return { id: r.id, emitida: true, nova: ["nova", "anexada"].includes(r.acao) };
  }
  if (!n.chave || n.tomador_doc !== cnpj) return null;
  const p = path.join(pastaFiscal("recebidas", emp.toLowerCase()), `nfse_${n.chave}.xml`);
  const ja = await one("SELECT id, xml_path FROM fiscal_recebidas WHERE chave=$1", [n.chave]);
  if (ja) { await guardarXmlQueFalta("fiscal_recebidas", ja, p, xml); return null; }
  gravarArquivo(p, xml);
  const dados = { descricao: n.descricao, ibs: n.ibs, cbs: n.cbs, ibs_cred_presumido: 0, cbs_cred_presumido: 0,
    tem_ibs_cbs: !!(n.ibs || n.cbs), fornecedor_simples: n.simples, rev_credito: 2 };
  const r = await one(
    `INSERT INTO fiscal_recebidas (empresa, numero, serie, emissao, emitente, emitente_cnpj, valor, xml_path, dados,
     tipo, chave, situacao, manifestacao, origem, criado_em) VALUES ($1,$2,NULL,$3,$4,$5,$6,$7,$8,'NFSE',$9,'completa','pendente','adn',$10) RETURNING id`,
    [emp, n.numero, n.emissao, n.prestador, n.prestador_doc, n.valor, p, js(dados), n.chave, agora()]);
  await evento(null, r.id, "xml", "NFS-e de serviço tomado recebida do Ambiente Nacional (ADN).");
  return { id: r.id };
}
async function distribuirAdn(emp, ambiente, maxLotes = 20) {
  const cfg = await empresaCfg(emp);
  const cred = SOAPF.credencial(await certificadoParaUso(emp));
  const cnpj = dig(cfg.cnpj) || dig(cred.cnpj);
  const chaveNsu = `adn_ultimo_nsu_${emp}`, chaveEmit = `adn_emitidas_desde_inicio_${emp}`;
  const r0 = await one("SELECT valor FROM params WHERE chave=$1", [chaveNsu]);
  let nsu = r0 && truthy(r0.valor) ? Math.trunc(num(r0.valor)) : 0;
  const refeito = !!(await one("SELECT valor FROM params WHERE chave=$1 AND COALESCE(valor,'')<>''", [chaveEmit]));
  if (!refeito) nsu = 0;
  const salvarParam = (k, v) => query("INSERT INTO params (chave, valor) VALUES ($1,$2) ON CONFLICT (chave) DO UPDATE SET valor=EXCLUDED.valor", [k, v]);
  let novas = 0, emitidas = 0, lidos = 0;
  for (let k = 0; k < maxLotes; k++) {
    const [codigo, corpo] = await NFSE.restMtls(cred.tls, "GET", `${ADN_BASE[ambiente] || ADN_BASE.producao}/DFe/${nsu}?cnpjConsulta=${cnpj}&lote=true`, null);
    let d = {};
    try { d = JSON.parse(corpo || "{}"); } catch { d = {}; }
    const status = s(NFSE.campo(d, "StatusProcessamento")).toUpperCase();
    if (codigo === 404 || status.includes("NENHUM")) break;
    if (codigo !== 200) {
      const errs = asList(NFSE.campo(d, "Erros")).map((e) => s(NFSE.campo(e, "Descricao", "Mensagem") || e)).join("; ");
      throw erro(`O Ambiente Nacional (ADN) recusou a consulta (HTTP ${codigo}${status ? `, ${status}` : ""}${errs ? `: ${errs}` : ""}). Tente mais tarde.`);
    }
    const lote = asList(NFSE.campo(d, "LoteDFe", "loteDFe", "documentos"));
    if (!lote.length) break;
    for (const doc of lote) {
      lidos += 1;
      nsu = Math.max(nsu, Math.trunc(num(NFSE.campo(doc, "NSU"))));
      const tipo = s(ou(NFSE.campo(doc, "TipoDocumento"), "NFSE")).toUpperCase();
      const b64 = NFSE.campo(doc, "ArquivoXml", "arquivoXml");
      if (!b64 || tipo.includes("EVENTO")) continue;
      let xml;
      try {
        const raw = Buffer.from(String(b64), "base64");
        try { xml = zlib.gunzipSync(raw).toString("utf8"); } catch { xml = raw.toString("utf8"); }
        const x = await salvarNfseAdn(emp, cnpj, xml);
        if (x && x.emitida) { if (x.nova) emitidas += 1; } else if (x) novas += 1;
      } catch { /* documento ilegível ou de outro CNPJ: segue o lote */ }
    }
    await salvarParam(chaveNsu, String(nsu));
    if (lote.length < 50) break;
  }
  if (!refeito) { await salvarParam(chaveNsu, String(nsu)); await salvarParam(chaveEmit, "1"); }
  return { novas, emitidas, lidos, ultimo_nsu: nsu,
    mensagem: `Ambiente Nacional: ${novas} NFS-e de serviço tomado nova(s)` +
      (emitidas ? ` e ${emitidas} NFS-e emitida(s) pela empresa trazida(s) para Notas emitidas.` : ".") };
}

async function emitir(nid, confirmado) {
  const n = await nota(nid);
  if (EMITIDAS.includes(n.status)) throw erro("Esta nota já foi emitida.");
  const val = await validar(n);
  if (!truthy(val.pode_emitir))
    throw erro(`Corrija antes de emitir: ${val.erros.slice(0, 4).join(" ")}`);
  if (val.confirmar.length && !confirmado)
    throw erro(`Confira antes de emitir: ${val.confirmar.join(" ")} Se for outra nota, confirme na tela de conferência.`);
  const serv = n.tipo === "NFE" ? "nfe" : "nfse";
  if (JSON.stringify(val.valores) !== JSON.stringify(asMap(n.valores))) {
    await query(
      `UPDATE fiscal_notas SET valores=$1 WHERE id=$2 AND status IN ('rascunho','pronta','rejeitada')`,
      [js(val.valores), nid]);
    n.valores = val.valores;
  }
  const ed = await emissaoDireta(s(n.empresa), serv);
  if (!ed) {
    if ((await mudarStatus(nid, "pronta", ABERTAS, null)) === 0)
      throw erro("Esta nota já foi emitida ou enviada.");
    await evento(nid, null, "validada",
      "Nota conferida e pronta. Sem integração ativa: emita no site e registre como emitida.");
    return {
      status: "pronta",
      mensagem: "Nota pronta e conferida. Como ainda não há integração ativa, emita no site " +
        (serv === "nfe" ? "da SEFAZ / emissor de NF-e"
          : n.padrao === "municipal" ? "da Prefeitura de Sorocaba" : "do Emissor Nacional") +
        " e depois use “Registrar emitida”.",
    };
  }
  // reserva: só quem trocar para "enviada" chama o provedor (a mesma nota nunca vai 2 vezes)
  if ((await mudarStatus(nid, "enviada", ABERTAS, null)) === 0)
    throw erro("Esta nota já está sendo enviada ou já foi emitida.");
  let r;
  try {
    r = await enviarNota(n, serv, ed);
  } catch (e) {
    await mudarStatus(nid, n.status, ["enviada"], null);
    throw e instanceof ApiError ? e : erro(e.message);
  }
  const campos = {};
  for (const k of ["numero", "chave", "protocolo", "retorno", "pdf_path", "data_emissao", "codigo_verificacao", "link"])
    if (k in r && r[k] !== undefined) campos[k] = r[k];
  const xp = guardarXmlEmitido(n, r);
  if (xp) campos.xml_path = xp;
  await mudarStatus(nid, r.status || "enviada", ["enviada"], campos);
  await evento(nid, null, "enviada", r.retorno || "Enviada ao provedor.");
  if (r.status === "autorizada") await posAutorizacao(nid);
  const out = { ...r };
  delete out.xml;
  if (r.status === "autorizada" && !r.mensagem)
    out.mensagem = `Autorizada: nº ${r.numero}` + (r.protocolo ? `, protocolo ${r.protocolo}` : "") +
      ". Baixe o PDF na nota para enviar ao cliente.";
  else if (r.status === "rejeitada") {
    const den = s(r.retorno).startsWith("DENEGADA");
    out.mensagem = "A nota NÃO foi autorizada. " + s(r.retorno) +
      (den ? ` O nº ${r.numero} fica registrado como denegado na SEFAZ.` : " Corrija e emita de novo — o mesmo número é reaproveitado.");
  }
  return out;
}
async function consultar(nid) {
  const n = await nota(nid);
  const serv = n.tipo === "NFE" ? "nfe" : "nfse";
  const ed = await emissaoDireta(s(n.empresa), serv);
  if (!ed) throw erro("Esta empresa não tem a emissão ligada: confira a nota no site onde ela foi emitida.");
  if ([...ABERTAS, "enviada"].includes(n.status)) {
    if (!truthy(asMap(n.servico).tentativa))
      return { mensagem: "Esta nota não tem envio pendente: pode conferir e emitir normalmente." };
    const ctx = await contextoEnvio(n, serv, ed);
    let r;
    try { r = serv === "nfe" ? await NFE.recuperar(ctx) : await NFSE.recuperar(ctx); } catch (e) { throw erro(e.message); }
    if (!r)
      return { mensagem: "A nota anterior NÃO chegou à " + (serv === "nfe" ? "SEFAZ" : "prefeitura/Sistema Nacional") +
        ": pode emitir de novo com segurança." };
    const campos = {};
    for (const k of ["numero", "chave", "protocolo", "retorno", "data_emissao", "link"]) if (k in r && r[k] !== undefined) campos[k] = r[k];
    const xp = guardarXmlEmitido(n, r);
    if (xp) campos.xml_path = xp;
    await mudarStatus(nid, "autorizada", [], campos);
    await evento(nid, null, "enviada", r.retorno);
    await posAutorizacao(nid);
    return { mensagem: `A nota já estava autorizada: nº ${r.numero}. Registrada no sistema — não emita de novo.`, status: "autorizada" };
  }
  if (n.status === "autorizada" && truthy(n.chave)) {
    const ctx = await contextoEnvio(n, serv, ed);
    let r;
    try { r = serv === "nfe" ? await NFE.consultar(ctx) : await NFSE.consultar(ctx); } catch (e) { throw erro(e.message); }
    if (serv === "nfe") {
      const txt = { 100: "autorizada", 101: "CANCELADA", 110: "DENEGADA", 150: "autorizada" }[s(r.cStat)] || "";
      return { mensagem: `SEFAZ: ${r.cStat} – ${r.motivo}` + (txt ? ` (nota ${txt} lá).` : "") };
    }
    return { mensagem: "Sistema Nacional: " + s(r.retorno) };
  }
  return { mensagem: `Nota ${s(ou(STATUS[s(n.status)], n.status)).toLowerCase()}: nada a consultar.` };
}
async function registrarEmitida(nid, d) {
  const n = await nota(nid);
  const numero = s(d.numero).trim();
  const data = parseDate(d.data_emissao);
  if (numero === "" || !data) throw erro("Informe o número e a data de emissão da nota.");
  const campos = { numero, data_emissao: data };
  const cv = s(d.codigo_verificacao).trim(), lk = s(d.link).trim(), ch = dig(d.chave);
  campos.codigo_verificacao = cv === "" ? null : cv;
  campos.chave = ch === "" ? null : ch;
  campos.link = lk === "" ? null : lk;
  const anoData = Number(data.slice(0, 4));
  if (anoData !== new Date().getFullYear() || anoData >= 2027)
    campos.valores = js(calcular(n, await empresaCfg(n.empresa), data));
  for (const k of ["pdf", "xml"]) {
    if (truthy(d[`${k}_base64`])) {
      const p = path.join(
        pastaFiscal("emitidas", s(n.empresa).toLowerCase()),
        `${data.slice(0, 7)}_${s(n.tipo).toLowerCase()}_${numero.replace(/[^0-9A-Za-z]/g, "")}.${k}`);
      gravarArquivo(p, Buffer.from(str(d[`${k}_base64`]), "base64"));
      campos[`${k}_path`] = p;
    }
  }
  if ((await mudarStatus(nid, "emitida_fora", [...ABERTAS, "enviada"], campos)) === 0)
    throw erro("Esta nota já foi registrada como emitida (ou foi cancelada).");
  await evento(nid, null, "emitida_fora",
    `Registrada como emitida no site: nº ${numero} de ${X.dataBr(data)}.`);
  const atualizar = !("atualizar_projeto" in d) || truthy(d.atualizar_projeto);
  if (atualizar && truthy(n.vinc_tab) && truthy(n.vinc_ref)) await marcarProjeto(n, numero);
  if (truthy(d.baixa_estoque) && n.tipo === "NFE" &&
      toInt(operacaoDaNota(n, await empresaCfg(n.empresa)).tp) === 1)
    await baixarEstoque(n, numero, data);
  return nota(nid);
}
async function cancelar(nid, motivo0, desmarcarProjeto) {
  const n = await nota(nid);
  const motivo = s(motivo0);
  if (motivo.trim().length < 15)
    throw erro("Escreva o motivo do cancelamento (mínimo 15 caracteres, exigência da SEFAZ/prefeitura).");
  if (ABERTAS.includes(n.status)) {
    const r = await query(
      "DELETE FROM fiscal_notas WHERE id=$1 AND status IN ('rascunho','pronta','rejeitada')", [nid]);
    if (r.rowCount === 0) throw erro("Esta nota já foi excluída ou mudou de situação. Atualize a tela.");
    return { excluida: true };
  }
  if ((await mudarStatus(nid, "cancelada", [...EMITIDAS, "enviada"], { retorno: motivo.trim() })) === 0)
    throw erro("Esta nota já foi cancelada.");
  const serv = n.tipo === "NFE" ? "nfe" : "nfse";
  const ed = n.status === "autorizada" ? await emissaoDireta(s(n.empresa), serv) : null;
  if (ed) {
    try {
      const ctx = await contextoEnvio(n, serv, ed);
      if (serv === "nfe") {
        // guarda a resposta da SEFAZ, como já era feito na NFS-e (vai para 03- Canceladas e correções no Drive)
        const rc = await NFE.cancelar(ctx, motivo.trim());
        // a SEFAZ já cancelou: falha ao gravar o arquivo não pode desfazer o cancelamento aqui
        try {
          if (rc && rc.resp) gravarArquivo(path.join(pastaFiscal("emitidas", s(n.empresa).toLowerCase()),
            `${hojeIso().slice(0, 7)}_nfe_cancelamento_${dig(n.chave)}.xml`), rc.resp);
        } catch (e) { console.error("XML do cancelamento não gravado:", e.message); }
      } else {
        const rc = await NFSE.cancelar(ctx, motivo.trim());
        if (rc.evento_xml) gravarArquivo(path.join(pastaFiscal("emitidas", s(n.empresa).toLowerCase()),
          `${hojeIso().slice(0, 7)}_nfse_cancelamento_${dig(n.chave)}.xml`), rc.evento_xml);
      }
    } catch (e) {
      await mudarStatus(nid, n.status, ["cancelada"], { retorno: n.retorno ?? null });
      throw e instanceof ApiError ? e : erro(e.message);
    }
  }
  await evento(nid, null, "cancelada", `Cancelamento registrado: ${motivo.trim()}` +
    (n.status === "autorizada" && !ed
      ? " (registrado aqui; a emissão por este sistema está desligada — cancele também no site)"
      : ""));
  const saidas = asList(asMap(n.servico).saidas_estoque);
  if (saidas.length) {
    await query("DELETE FROM estoque_saidas WHERE id = ANY($1)", [saidas.map(Number)]);
    await evento(nid, null, "estoque", `Estorno no estoque: ${saidas.length} produto(s) voltaram.`);
  }
  if (desmarcarProjeto && ["instalacao", "manutencao", "continua"].includes(n.vinc_tab) && truthy(n.vinc_ref))
    await query(`UPDATE ${n.vinc_tab} SET status_nf='NÃO EMITIDA' WHERE id=$1`, [toInt(n.vinc_ref)]);
  return nota(nid);
}
async function cartaCorrecao(nid, texto) {
  const n = await nota(nid);
  if (n.tipo !== "NFE" || n.status !== "autorizada")
    throw erro("Carta de correção só para NF-e autorizada pelo sistema (NFS-e: cancele e emita outra).");
  const ed = await emissaoDireta(s(n.empresa), "nfe");
  if (!ed) throw erro("A emissão de NF-e desta empresa não está ligada: faça a carta de correção no site da SEFAZ.");
  const cces = asList(asMap(n.servico).cce);
  let r;
  try { r = await NFE.cartaCorrecao(await contextoEnvio(n, "nfe", ed), texto, cces.length + 1); } catch (e) { throw erro(e.message); }
  const p = path.join(pastaFiscal("emitidas", s(n.empresa).toLowerCase()), `cce_${dig(n.chave)}_${String(cces.length + 1).padStart(2, "0")}.xml`);
  gravarArquivo(p, r.xml);
  cces.push({ seq: cces.length + 1, texto: r.texto, protocolo: r.protocolo, data: agora(), xml_path: p });
  const atual = await nota(nid);
  await query("UPDATE fiscal_notas SET servico=$1 WHERE id=$2", [js({ ...asMap(atual.servico), cce: cces }), nid]);
  await evento(nid, null, "cce", `Carta de correção nº ${cces.length} registrada (protocolo ${r.protocolo}): ${r.texto}`);
  return nota(nid);
}
const UF_SEM_INUTILIZACAO = ["AC", "BA", "SP"];
const SEM_INUTILIZACAO = "Em São Paulo não existe mais inutilização de NF-e desde 11/11/2026 (Ajuste SINIEF 40/2026, NT 2023.002): " +
  "número pulado não precisa ser inutilizado — basta seguir a numeração.";
async function inutilizar(emp0) {
  const emp = normEmpresa(emp0, "ILUMINAR");
  const cfg = await empresaCfg(emp);
  if (UF_SEM_INUTILIZACAO.includes(s(ou(cfg.uf, "SP")).toUpperCase())) throw erro(SEM_INUTILIZACAO);
  throw erro("A emissão de NF-e desta empresa não está ligada nesta versão: inutilize no site da SEFAZ.");
}
// Pertencem a um envio (número da DPS/NF-e reservado, tentativa sem
// resposta): a cópia não herda. Herdar fazia a Sefin recusar com E0014
// (DPS já existe) no Financeiro Python, corrigido lá em 18/12/2026.
const DO_ENVIO = ["numero_reservado", "serie_reservada", "tentativa"];
async function duplicar(nid) {
  const n = await nota(nid);
  const d = {};
  for (const k of ["empresa", "tipo", "tomador", "servico", "itens", "info_adicional"])
    if (k in n) d[k] = n[k];
  if (d.servico && typeof d.servico === "object") {
    d.servico = { ...d.servico };
    // nem a baixa de estoque nem a nota referenciada (devolução) da original: são da nota antiga
    for (const k of [...DO_ENVIO, "saidas_estoque", "ref_chave"]) delete d.servico[k];
  }
  return salvarNota(d, null);
}
function baseNf(tab, r) {
  if (tab === "instalacao") {
    if (r.valor_nf !== null && r.valor_nf !== undefined && r.valor_nf !== "") return num(r.valor_nf);
    return Math.max(num(r.venda_valor) - num(r.compra_kit), 0.0);
  }
  if (tab === "manutencao")
    return r.valor_nf === null || r.valor_nf === undefined || r.valor_nf === ""
      ? num(r.venda_valor) : num(r.valor_nf);
  return num(tab === "seguros" ? r.valor : r.venda_valor);
}
async function projetosParaNota() {
  const out = [];
  const tabs = [["instalacao", "id_projeto", "Instalação"], ["manutencao", "id_projeto", "Manutenção"],
    ["continua", "id_contrato", "Preventiva"], ["seguros", "numero", "Seguro/Monitoramento"]];
  for (const [tab, cod, tipo] of tabs) {
    for (const r of await all(`SELECT * FROM ${tab} ORDER BY id DESC`)) {
      if (tab === "continua" && s(r.status).toUpperCase() === "PAGO" && truthy(r.nf)) continue;
      out.push({
        valor: `${tab}:${r.id}`, tab, id: r.id, tipo,
        rotulo: `${s(r[cod])} ${s(r.cliente)}`.trim(), cliente: r.cliente,
        codigo: s(r[cod]).trim(), empresa: normEmpresa(r.empresa, "ILUMINAR"),
        status_nf: r.status_nf, valor_nf: pyRound(baseNf(tab, r), 2),
        nf_emitida: tab !== "seguros" && nfEmitida(tab, r),
      });
    }
  }
  return out;
}
// PDF da nota no layout do notebook (fiscal-pdf.js): DANFE/DANFSe do XML; emitida sai com a marca da empresa
function pdfDaNota(xml, nfse, cancelada, marca) {
  return nfse ? PDF.gerarDanfse(xml, cancelada, marca) : PDF.gerarDanfe(xml, cancelada, marca);
}
function pdfEmitidaDoXml(n) {
  return pdfDaNota(fs.readFileSync(s(n.xml_path), "utf8"), n.tipo === "NFSE", n.status === "cancelada", n.empresa || null);
}
async function pdfEmitida(nid) {
  const n = await nota(nid);
  const nome = X.nomeArquivo(n.data_emissao, n.numero, asMap(n.tomador).nome, "pdf");
  if (existeArquivo(n.xml_path)) return { buffer: pdfEmitidaDoXml(n), nome };
  if (existeArquivo(n.pdf_path)) return { buffer: fs.readFileSync(s(n.pdf_path)), nome };
  throw erro("Esta nota não tem XML nem PDF no sistema. Anexe o PDF em “Registrar emitida” ou baixe no site da nota.", 404);
}

// ------------------------------------------------------------------ recebidas
const CAMPOS_CREDITO = ["ibs", "cbs", "ibs_cred_presumido", "cbs_cred_presumido", "ibs_cbs_base",
  "tem_ibs_cbs", "ibs_cbs_das", "crt_fornecedor", "fornecedor_simples", "rev_credito"];
async function salvarXmlRecebido(texto, origem, emp0) {
  let n;
  try {
    n = X.lerXmlNfe(texto);
  } catch (e) { throw erro(e.message); }
  if (!truthy(n.chave)) throw erro("XML sem chave de acesso.");
  const dest = dig(n.dest_cnpj);
  let emp = null;
  for (const e of EMPRESAS)
    if (dest !== "" && dig((await empresaCfg(e)).cnpj) === dest) { emp = e; break; }
  if (emp === null) emp = ou(emp0, n.empresa === null ? null : s(n.empresa));
  if (emp === "") emp = null;
  const atual = await one("SELECT id, situacao, xml_path FROM fiscal_recebidas WHERE chave=$1", [n.chave]);
  const p = path.join(pastaFiscal("recebidas", (emp === null ? "outras" : emp).toLowerCase()), `${n.chave}.xml`);
  if (atual && atual.situacao !== "resumo")
    return { duplicada: true, chave: n.chave, id: atual.id, xml_guardado: await guardarXmlQueFalta("fiscal_recebidas", atual, p, texto) };
  gravarArquivo(p, texto);
  const resumo = {};
  for (const k of ["itens", "duplicatas", "total_produtos", "frete", "desconto", "ipi", "st",
    "avisos", "dest_nome", "dest_cnpj", ...CAMPOS_CREDITO]) resumo[k] = n[k] === undefined ? null : n[k];
  const vals = [emp, n.numero, n.serie, n.emissao, n.fornecedor, dig(n.cnpj), n.total_nota, p, js(resumo)];
  let rid;
  if (atual) {
    await query(
      `UPDATE fiscal_recebidas SET empresa=$1, numero=$2, serie=$3, emissao=$4, emitente=$5,
       emitente_cnpj=$6, valor=$7, xml_path=$8, dados=$9, situacao='completa' WHERE id=$10`,
      [...vals, atual.id]);
    rid = atual.id;
  } else {
    const r = await one(
      `INSERT INTO fiscal_recebidas (empresa, numero, serie, emissao, emitente, emitente_cnpj,
       valor, xml_path, dados, tipo, chave, situacao, manifestacao, origem, criado_em)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'NFE',$10,'completa','pendente',$11,$12) RETURNING id`,
      [...vals, n.chave, origem, agora()]);
    rid = r.id;
  }
  await evento(null, rid, "xml", `XML completo recebido${origem === "sefaz" ? " da SEFAZ." : "."}`);
  return { id: rid, chave: n.chave, empresa: emp, atualizada: !!atual };
}
// NFS-e de serviço tomado pelo arquivo: outro formato, mesma regra do Ambiente Nacional
async function importarNfseTomada(nome, texto) {
  const n = lerNfseAdn(texto);
  for (const emp of EMPRESAS) {
    const cnpj = dig((await empresaCfg(emp)).cnpj);
    if (!n.chave || cnpj === "" || n.tomador_doc !== cnpj) continue;
    const antes = await one("SELECT id, xml_path FROM fiscal_recebidas WHERE chave=$1", [n.chave]);
    const faltava = !!antes && !existeArquivo(antes.xml_path);
    const r = await salvarNfseAdn(emp, cnpj, texto);
    if (antes) return { duplicada: true, chave: n.chave, id: antes.id, xml_guardado: faltava };
    if (!r) break;
    await evento(null, r.id, "importada", `XML importado (${str(nome)}).`);
    return { id: r.id, chave: n.chave, empresa: emp };
  }
  throw erro("Esta NFS-e não foi tomada pela Iluminar nem pela Lumeris (confira o CNPJ do tomador).");
}
async function importarXmlRecebida(nome, conteudoB64) {
  let texto;
  try {
    texto = Buffer.from(s(conteudoB64), "base64").toString("utf8");
  } catch {
    throw erro("Incorrect padding");
  }
  if (/<(\w+:)?infNFSe[\s>]/.test(texto)) return importarNfseTomada(nome, texto);
  const r = await salvarXmlRecebido(texto, "xml", null);
  if (!truthy(r.duplicada)) await evento(null, r.id, "importada", `XML importado (${str(nome)}).`);
  return r;
}
async function importarLoteRecebidas(arquivos) {
  const itens = [], erros = [];
  for (const a of asList(arquivos).map(asMap)) {
    try {
      itens.push(await importarXmlRecebida(a.nome, a.base64));
    } catch (e) {
      erros.push({ nome: ou(a.nome, "(sem nome)"), erro: e.message });
    }
  }
  if (erros.length && !itens.length) {
    if (erros.length === 1) throw erro(s(erros[0].erro));
    throw erro(`Nenhum arquivo foi importado: ${erros.slice(0, 5).map((x) => `${x.nome}: ${x.erro}`).join(" · ")}`);
  }
  return {
    importadas: itens.filter((r) => truthy(r.id) && !truthy(r.duplicada)).length,
    duplicadas: itens.filter((r) => truthy(r.duplicada)).length,
    xml_guardados: itens.filter((r) => truthy(r.xml_guardado)).length,
    itens, erros,
  };
}
async function recebidas(filtros) {
  const f = asMap(filtros);
  let sql = "SELECT * FROM fiscal_recebidas WHERE 1=1";
  const args = [];
  for (const k of ["empresa", "manifestacao"]) {
    if (truthy(f[k])) { args.push(f[k]); sql += ` AND ${k}=$${args.length}`; }
  }
  const lancadas = new Map();
  for (const r of await all("SELECT chave, id FROM estoque_nf WHERE chave IS NOT NULL"))
    lancadas.set(dig(r.chave), r.id);
  const rows = await all(`${sql} ORDER BY emissao DESC, id DESC`, args);
  return rows.map((r) => {
    const d = { ...r };
    d.dados = jm(d.dados);
    d.manifestacao_rotulo = ou(MANIFESTACOES[s(d.manifestacao)], d.manifestacao);
    d.no_estoque = lancadas.has(dig(d.chave));
    if (d.no_estoque) d.estoque_status = "lancada";
    d.estoque_divergencia = jl(d.estoque_divergencia, null);
    return d;
  });
}
async function enviarEstoque(rid, enviar) {
  const r = await one("SELECT * FROM fiscal_recebidas WHERE id=$1", [rid]);
  if (!r) throw erro("Nota não encontrada.");
  const lancada = r.estoque_status === "lancada" ||
    !!(await one("SELECT 1 AS x FROM estoque_nf WHERE chave=$1", [r.chave]));
  if (lancada) throw erro("Esta nota já deu entrada no estoque.");
  if (enviar) {
    if (r.tipo === "NFSE") throw erro("NFS-e é de serviço: não tem material para dar entrada no estoque.");
    if (r.situacao === "cancelada") throw erro("Nota cancelada pelo emitente não vai para o estoque.");
    if (!existeArquivo(r.xml_path))
      throw erro("Esta nota ainda não tem o XML completo (só o resumo da SEFAZ). Dê ciência ou importe o XML antes de enviar ao estoque.");
    await query(
      "UPDATE fiscal_recebidas SET estoque_status='aguardando', estoque_enviada_em=$1 WHERE id=$2",
      [agora(), rid]);
    await evento(null, rid, "estoque", "Enviada ao estoque para conferência e entrada.");
  } else {
    await query(
      "UPDATE fiscal_recebidas SET estoque_status=NULL, estoque_enviada_em=NULL WHERE id=$1", [rid]);
    await evento(null, rid, "estoque", "Retirada da fila do estoque.");
  }
  return { ok: true };
}
function pdfRecebidaBuffer(r, cancelada) {
  if (existeArquivo(r.xml_path)) return pdfDaNota(fs.readFileSync(s(r.xml_path), "utf8"), r.tipo === "NFSE", cancelada, null);
  return PDF.gerarResumo(r, cancelada);
}
async function pdfRecebida(rid) {
  const r = await one("SELECT * FROM fiscal_recebidas WHERE id=$1", [rid]);
  if (!r) throw erro("Nota não encontrada.");
  const cancelada = r.situacao === "cancelada";
  const buffer = pdfRecebidaBuffer(r, cancelada);
  const nome = X.nomeArquivo(r.emissao, r.numero, r.emitente, "pdf");
  return { buffer, nome };
}
async function xmlRecebida(rid) {
  const r = await one("SELECT xml_path FROM fiscal_recebidas WHERE id=$1", [rid]);
  if (!r || !existeArquivo(r.xml_path)) throw erro("XML não encontrado.");
  return fs.readFileSync(s(r.xml_path), "utf8");
}
async function manifestar(rid, tipo0, justificativa) {
  const tipo = str(tipo0);
  if (!(tipo in MANIFESTACOES) || tipo === "pendente") throw erro("Manifestação inválida.");
  if (tipo === "nao_realizada" && s(justificativa).trim().length < 15)
    throw erro("Para 'Operação não realizada' escreva a justificativa (mínimo 15 caracteres).");
  const r = await one("SELECT * FROM fiscal_recebidas WHERE id=$1", [rid]);
  if (!r) throw erro("Nota não encontrada.");
  const emp = s(ou(r.empresa, "ILUMINAR"));
  const ligada = await integracaoLigada(emp, "recebimento");
  const vaiSefaz = !!(ligada && ligada.provedor === "sefaz" && truthy(r.chave) && r.tipo !== "NFSE");
  if (vaiSefaz) {
    try { await manifestarSefaz(emp, ligada.ambiente, s(r.chave), tipo, justificativa); } catch (e) { throw e instanceof ApiError ? e : erro(e.message); }
  }
  await query("UPDATE fiscal_recebidas SET manifestacao=$1 WHERE id=$2", [tipo, rid]);
  await evento(null, rid, "manifestacao",
    MANIFESTACOES[tipo] + (vaiSefaz ? "" : " (registrada aqui; envio à SEFAZ quando a integração estiver ativa)"));
}
async function gerarContasRecebida(rid, codigoDre) {
  const r = await one("SELECT * FROM fiscal_recebidas WHERE id=$1", [rid]);
  if (!r) throw erro("Nota não encontrada.");
  if (truthy(r.custo_ids)) throw erro("As contas a pagar desta nota já foram geradas.");
  const e = await one(
    "SELECT custo_ids FROM estoque_nf WHERE chave=$1 AND COALESCE(custo_ids,'') NOT IN ('','[]')", [r.chave]);
  if (e) throw erro("As contas a pagar desta nota já foram criadas na entrada do estoque.");
  const dados = jm(r.dados);
  let dups = asList(dados.duplicatas).map(asMap);
  if (!dups.length) dups = [{ vencimento: r.emissao, valor: r.valor }];
  const c = s(codigoDre);
  const cod = c !== "" && /^\d+$/.test(c) ? Number(c) : null;
  const ids = await transacao(async (tx) => {
    const trava = await tx.query(
      "UPDATE fiscal_recebidas SET custo_ids='gerando' WHERE id=$1 AND COALESCE(custo_ids,'')=''", [rid]);
    if (trava.rowCount !== 1) throw erro("As contas a pagar desta nota já foram geradas.");
    const criados = [];
    for (let i = 0; i < dups.length; i++) {
      const d = dups[i];
      const venc = parseDate(d.vencimento) || parseDate(r.emissao) || hojeIso();
      const novo = await tx.one(
        `INSERT INTO custos (ano, mes, codigo, descricao, empresa, valor, status, vencimento,
         fornecedor, categoria, parcela, observacao)
         VALUES ($1,$2,$3,$4,$5,$6,'AGENDADO',$7,$8,'Compras',$9,$10) RETURNING id`,
        [Number(venc.slice(0, 4)), Number(venc.slice(5, 7)), cod,
         `NF ${s(r.numero)} · ${s(r.emitente)}`.trim(), ou(r.empresa, "ILUMINAR"),
         num(d.valor), venc, r.emitente,
         dups.length > 1 ? `${i + 1}/${dups.length}` : null, `Chave ${str(r.chave)}`]);
      criados.push(novo.id);
    }
    await tx.query("UPDATE fiscal_recebidas SET custo_ids=$1 WHERE id=$2", [criados.join(","), rid]);
    return criados;
  });
  await evento(null, rid, "contas", `${ids.length} conta(s) a pagar criadas em Custos.`);
  return { criadas: ids.length };
}
async function distribuir(emp0) {
  const emp = normEmpresa(emp0, "ILUMINAR");
  const ligada = await integracaoLigada(emp, "recebimento");
  if (!ligada)
    throw erro("Ative a integração de recebimento desta empresa (Configuração fiscal) para buscar as notas automaticamente. " +
      "Enquanto isso, importe os XML.");
  if (ligada.provedor !== "sefaz")
    throw erro(`A busca automática pelo provedor ${asMap(PROVEDORES[s(ligada.provedor)]).nome} não está ligada: ` +
      "use a SEFAZ direto (certificado A1) ou importe os XML.");
  let r;
  try { r = await distribuirSefaz(emp, ligada); } catch (e) { throw e instanceof ApiError ? e : erro(e.message); }
  // NFS-e de serviços tomados pelo Ambiente Nacional, com o mesmo certificado: falha aqui vira aviso
  try {
    const a = await distribuirAdn(emp, ligada.ambiente || "producao");
    r = { ...r, nfse_novas: a.novas, mensagem: s(r.mensagem) + (r.mensagem ? " " : "") + a.mensagem };
  } catch (e) {
    r = { ...r, aviso_nfse: `NFS-e do Ambiente Nacional não buscadas agora: ${e.message}` };
  }
  return r;
}
// Busca automática das notas recebidas, como no Financeiro do notebook: 1 minuto depois de subir e a cada 10 minutos,
// só nas empresas com o recebimento pela SEFAZ ativo e depois da espera de 1 hora que a SEFAZ exige. Na Vercel
// não roda (o processo não fica no ar).
let buscando = false;
async function buscarNotasAutomatico(buscar = distribuir) {
  if (buscando) return [];
  buscando = true;
  const feitas = [];
  try {
    for (const i of await integracoes()) {
      if (i.servico !== "recebimento" || i.provedor !== "sefaz" || !truthy(i.ativo)) continue;
      const est = await estadoDist(i.empresa);
      if (truthy(est.proxima) && est.proxima > agoraSql()) continue;
      feitas.push(i.empresa);
      try { await buscar(i.empresa); } catch (e) {
        await evento(null, null, "erro", corta(`${i.empresa}: recebimento automático: ${e.message}`, 300));
      }
    }
  } finally { buscando = false; }
  return feitas;
}
function iniciarBuscaAutomatica() {
  if (process.env.VERCEL) return;
  const rodar = () => buscarNotasAutomatico().catch((e) => console.error("Busca automática de notas:", e.message));
  setTimeout(rodar, 60 * 1000).unref();
  setInterval(rodar, 10 * 60 * 1000).unref();
  require("./fiscal-drive").iniciar();
}
async function marcarCredito(rid, vedado, motivo) {
  const r = await one("SELECT dados FROM fiscal_recebidas WHERE id=$1", [rid]);
  if (!r) throw erro("Nota recebida não encontrada.");
  const d = jm(r.dados);
  if (vedado) {
    if (s(motivo).trim().length < 5)
      throw erro("Diga por que esta compra não dá crédito (ex.: presente para funcionário, uso pessoal do sócio).");
    d.credito_vedado = str(motivo).trim();
  } else delete d.credito_vedado;
  await query("UPDATE fiscal_recebidas SET dados=$1 WHERE id=$2", [js(d), rid]);
  await evento(null, rid, "credito",
    `Crédito de CBS/IBS: ${vedado ? `SEM direito – ${d.credito_vedado}` : "com direito"}.`);
  return { ok: true };
}
const SEM_CREDITO = ["desconhecida", "nao_realizada"];
const daDireitoACredito = (cfg) => s(cfg.crt) !== "1" || truthy(cfg.ibs_cbs_por_fora);
// Impostos REAIS de cada projeto, das notas emitidas ligadas a ele: { "tab:id": { nfse, nfe, base, iss, icms, ibs, cbs, notas } }.
// Remessa, retorno e devolução não são venda do projeto (a devolução entra em vendasParaDre).
const PROJETOS_NOTA = ["instalacao", "manutencao", "continua", "seguros"];
async function notasEmitidas(filtro = "", args = []) {
  const rows = (await all(`SELECT * FROM fiscal_notas WHERE status IN ('autorizada','emitida_fora') ${filtro} ORDER BY COALESCE(data_emissao, criado_em) DESC, id DESC`, args)).map(notaRow);
  const cfgs = {};
  for (const n of rows)
    if (n.tipo === "NFE") {
      if (!cfgs[n.empresa]) cfgs[n.empresa] = await empresaCfg(n.empresa);
      n._op = operacaoDaNota(n, cfgs[n.empresa]);
    }
  return rows;
}
async function impostosPorProjeto() {
  const out = {};
  for (const n of await notasEmitidas("AND vinc_tab IS NOT NULL AND vinc_ref IS NOT NULL")) {
    if (!PROJETOS_NOTA.includes(n.vinc_tab) || !truthy(n.vinc_ref)) continue;
    if (n.tipo === "NFE" && !(truthy(n._op.receita) && n._op.tp === 1)) continue;
    const k = `${n.vinc_tab}:${toInt(n.vinc_ref)}`, v = n.valores;
    const x = (out[k] = out[k] || { nfse: 0, nfe: 0, base: 0, iss: 0, icms: 0, ibs: 0, cbs: 0, notas: [] });
    const total = num(v.total);
    if (n.tipo === "NFSE") { x.nfse += total; x.iss += num(v.iss); } else { x.nfe += total; x.icms += num(v.icms); }
    x.base += total;
    x.ibs += num(v.ibs);
    x.cbs += num(v.cbs);
    x.notas.push(n.id);
  }
  for (const x of Object.values(out)) for (const k of Object.keys(x)) if (k !== "notas") x[k] = pyRound(x[k], 2);
  return out;
}
// NF-e de produto na DRE, no mês da emissão: venda SEM projeto -> receita (64) e ICMS (7); devolução de venda (com ou sem
// projeto) -> devoluções (11) e estorno do ICMS. Remessa, retorno e compra não são receita; nota cancelada sai da DRE.
async function vendasParaDre() {
  const out = [];
  for (const n of await notasEmitidas("AND tipo='NFE'")) {
    if (!truthy(n.data_emissao)) continue;
    const v = n.valores, total = num(v.total), icms = num(v.icms);
    let linhas, sinal;
    if (truthy(n._op.receita) && n._op.tp === 1 && !truthy(n.vinc_tab)) { linhas = [[64, total], [7, icms]]; sinal = 1; }
    else if (n._op.chave === "devolucao_venda") { linhas = [[11, total], [7, -icms]]; sinal = -1; }
    else continue;
    out.push({ id: n.id, numero: n.numero, empresa: n.empresa, data: n.data_emissao, linhas: linhas.filter((x) => x[1]),
      base_pis: sinal * total, projeto: n.vinc_tab, ibs: sinal * num(v.ibs), cbs: sinal * num(v.cbs),
      tomador: n.tomador.cpf_cnpj ?? null, cliente: n.tomador.nome ?? null });
  }
  return out;
}

async function creditosIbsCbs() {
  const out = [];
  const cfgs = {};
  const completar = [];
  const rows = await all(
    "SELECT id, empresa, numero, emissao, emitente, situacao, manifestacao, xml_path, dados FROM fiscal_recebidas");
  for (const r of rows) {
    if (r.situacao === "cancelada" || SEM_CREDITO.includes(r.manifestacao) ||
        !truthy(r.empresa) || !truthy(r.emissao)) continue;
    const d = jm(r.dados);
    if (Number(d.rev_credito) !== 2 && existeArquivo(r.xml_path)) {
      try {
        const n = X.lerXmlNfe(fs.readFileSync(s(r.xml_path), "utf8"));
        for (const k of CAMPOS_CREDITO) d[k] = n[k] === undefined ? null : n[k];
        completar.push([js(d), r.id]);
      } catch { continue; }
    }
    if (!truthy(d.tem_ibs_cbs)) continue;
    if (!cfgs[r.empresa]) cfgs[r.empresa] = await empresaCfg(r.empresa);
    const vedado = d.credito_vedado;
    out.push({
      id: r.id, empresa: r.empresa, data: corta(str(r.emissao), 10), numero: r.numero,
      fornecedor: r.emitente,
      cbs: pyRound(num(d.cbs) + num(d.cbs_cred_presumido), 2),
      ibs: pyRound(num(d.ibs) + num(d.ibs_cred_presumido), 2),
      credito: daDireitoACredito(cfgs[r.empresa]) && !truthy(vedado),
      vedado: truthy(vedado) ? vedado : null,
      fornecedor_simples: truthy(d.fornecedor_simples), das: truthy(d.ibs_cbs_das),
    });
  }
  for (const [dados, id] of completar)
    await query("UPDATE fiscal_recebidas SET dados=$1 WHERE id=$2", [dados, id]);
  return out;
}

// ------------------------------------------------------------------ emitidas importadas por XML
async function empresaDoCnpj(cnpj0) {
  const cnpj = dig(cnpj0);
  for (const emp of EMPRESAS)
    if (cnpj !== "" && dig((await empresaCfg(emp)).cnpj) === cnpj) return emp;
  return null;
}
function lerEmitidaXml(xml) {
  if (xml.includes("infNFSe")) {
    const d = X.lerXmlNfse(xml);
    const liq = num(d.v_liq);
    return {
      tipo: "NFSE", chave: d.chave, numero: d.numero, serie: null,
      emissao: corta(s(ou(ou(d.dh_emi, d.dh_proc), "")), 10), emit_doc: d.emit.doc,
      tomador: { nome: ou(d.toma.nome, ""), cpf_cnpj: dig(d.toma.doc) },
      total: num(d.v_serv), amb: d.amb,
      valores: {
        iss: pyRound(num(d.v_iss), 2), total_retencoes: pyRound(num(d.v_ret), 2),
        liquido: pyRound(liq !== 0 ? liq : num(d.v_serv), 2),
      },
    };
  }
  if (xml.includes("procEventoNFe") || (xml.includes("<evento") && xml.includes("infEvento"))) {
    const raiz = X.parseXml(xml);
    const inf = X.iterPrimeiro(raiz, "infEvento");
    const ret = X.iterPrimeiro(raiz, "retEvento");
    const chave = X.t(inf, "chNFe");
    let cstat = ret ? (X.iterPrimeiro(ret, "cStat") ? X.textoDe(X.iterPrimeiro(ret, "cStat")) : "") : "";
    if (cstat === "") cstat = X.t(inf, "cStat");
    return {
      tipo: "EVENTO", evento: X.t(inf, "tpEvento"), chave, cstat,
      emit_doc: chave.length === 44 ? chave.slice(6, 20) : "",
    };
  }
  if (xml.includes("infNFe")) {
    const n = X.lerXmlNfe(xml);
    const amb = xml.match(/<tpAmb>(\d)<\/tpAmb>/);
    const tot = xml.match(/<ICMSTot>[\s\S]*?<vICMS>([\d.]+)<\/vICMS>/);
    return {
      tipo: "NFE", chave: n.chave, numero: n.numero, serie: n.serie,
      emissao: n.emissao, emit_doc: n.cnpj,
      tomador: { nome: ou(n.dest_nome, ""), cpf_cnpj: dig(n.dest_cnpj) },
      total: num(n.total_nota), amb: amb ? amb[1] : null,
      autorizada: xml.includes("<protNFe"),
      valores: { icms: pyRound(num(tot ? tot[1] : 0), 2) },
    };
  }
  throw erro("Arquivo não reconhecido como NF-e ou NFS-e.");
}
async function registrarXmlEmitida(xml, origem) {
  const n = lerEmitidaXml(xml);
  const emp = await empresaDoCnpj(n.emit_doc);
  if (emp === null)
    throw erro("Esta nota não foi emitida pela Iluminar nem pela Lumeris (confira o CNPJ do emitente). " +
      "Nota de fornecedor entra em Notas recebidas.");
  if (!truthy(n.chave)) throw erro("XML sem chave de acesso.");
  if (n.tipo === "EVENTO") return cancelamentoEmitida(emp, n, xml);
  if (n.amb === "2") throw erro("Nota de homologação (teste, sem valor fiscal): não entra em Notas emitidas.");
  if (n.tipo === "NFE" && !truthy(n.autorizada))
    throw erro("XML da NF-e sem a autorização da SEFAZ (protNFe): importe o XML autorizado.");
  const ja = await one("SELECT id, xml_path FROM fiscal_notas WHERE chave=$1", [n.chave]);
  const nome = `${corta(s(n.emissao), 7)}_${s(n.tipo).toLowerCase()}_` +
    `${s(n.numero).replace(/[^0-9A-Za-z]/g, "")}_${n.chave}.xml`;
  const p = path.join(pastaFiscal("emitidas", emp.toLowerCase()), nome);
  if (ja) {
    const guardado = await guardarXmlQueFalta("fiscal_notas", ja, p, xml);
    return { id: ja.id, acao: guardado ? "anexada" : "repetida", numero: n.numero, empresa: emp };
  }
  gravarArquivo(p, xml);
  const res = await transacao(async (tx) => {
    const manual = await tx.one(
      `SELECT id FROM fiscal_notas WHERE empresa=$1 AND tipo=$2 AND status='emitida_fora'
       AND ltrim(numero,'0')=$3 AND (chave IS NULL OR chave='') AND (xml_path IS NULL OR xml_path='')`,
      [emp, n.tipo, s(n.numero).replace(/^0+/, "")]);
    if (manual) {
      await tx.query(
        "UPDATE fiscal_notas SET chave=$1, xml_path=$2, serie=COALESCE(serie,$3), atualizado_em=$4 WHERE id=$5",
        [n.chave, p, n.serie, agora(), manual.id]);
      return [manual.id, "anexada"];
    }
    const cfg = await empresaCfg(emp);
    const padrao = n.tipo === "NFE" ? "sefaz" : s(ou(cfg.nfse_padrao, "nacional"));
    const valores = { total: pyRound(num(n.total), 2), ...asMap(n.valores) };
    const em = vazio(n.emissao) ? null : n.emissao;
    const novo = await tx.one(
      `INSERT INTO fiscal_notas (empresa, tipo, padrao, status, numero, serie, chave, data_emissao,
       competencia, tomador, servico, itens, valores, xml_path, criado_em, atualizado_em)
       VALUES ($1,$2,$3,'emitida_fora',$4,$5,$6,$7,$7,$8,$9,$10,$11,$12,$13,$13) RETURNING id`,
      [emp, n.tipo, padrao, n.numero, n.serie, n.chave, em, js(n.tomador), js({}), js([]),
       js(valores), p, agora()]);
    return [novo.id, "nova"];
  });
  const quem = origem === "adn" ? "Ambiente Nacional (ADN)" : "importação de XML";
  await evento(res[0], null, "importada",
    `Nota emitida fora do sistema trazida pela ${quem}: nº ${str(n.numero)}.`);
  return { id: res[0], acao: res[1], numero: n.numero, empresa: emp };
}
async function cancelamentoEmitida(emp, n, xml) {
  if (n.evento !== "110111")
    throw erro("Evento da NF-e que não é cancelamento (ex.: carta de correção): nada a importar.");
  if (!["135", "155"].includes(n.cstat))
    throw erro("Cancelamento sem o registro da SEFAZ (cStat 135): importe o XML do evento homologado.");
  const r = await one("SELECT id, numero, status FROM fiscal_notas WHERE chave=$1", [n.chave]);
  if (!r) throw erro("Cancelamento de uma NF-e que ainda não está no sistema: importe primeiro o XML da nota.");
  if (r.status === "cancelada")
    return { id: r.id, acao: "repetida", numero: r.numero, empresa: emp };
  gravarArquivo(path.join(pastaFiscal("emitidas", emp.toLowerCase()), `nfe_cancelamento_${n.chave}.xml`), xml);
  await query("UPDATE fiscal_notas SET status='cancelada', atualizado_em=$1 WHERE id=$2", [agora(), r.id]);
  await evento(r.id, null, "cancelada",
    "Cancelamento homologado pela SEFAZ, trazido pela importação do XML do evento.");
  return { id: r.id, acao: "cancelada", numero: r.numero, empresa: emp };
}
async function importarLoteEmitidas(arquivos) {
  const res = [], erros = [];
  for (const a of asList(arquivos).map(asMap)) {
    const nome = corta(s(ou(a.nome, "arquivo")), 120);
    try {
      const b64 = s(a.base64);
      const vg = b64.indexOf(",");
      const raw = Buffer.from(vg >= 0 ? b64.slice(vg + 1) : b64, "base64");
      let xml;
      if (raw.length >= 3 && raw[0] === 0x1f && raw[1] === 0x8b && raw[2] === 8)
        xml = zlib.gunzipSync(raw).toString("utf8");
      else {
        xml = raw.toString("utf8");
        if (xml.charCodeAt(0) === 0xfeff) xml = xml.slice(1);
      }
      res.push({ arquivo: nome, ...(await registrarXmlEmitida(xml, "importacao")) });
    } catch (e) {
      erros.push({ arquivo: nome, erro: e.message || "Arquivo inválido." });
    }
  }
  const conta = {};
  for (const k of ["nova", "anexada", "repetida", "cancelada"])
    conta[k] = res.filter((r) => r.acao === k).length;
  const partes = [`${conta.nova} nova(s)`];
  for (const [rotulo, qtd] of [["anexada", conta.anexada], ["cancelada", conta.cancelada], ["já existia", conta.repetida]])
    if (qtd !== 0) partes.push(`${qtd} ${rotulo}(s)`);
  return {
    itens: res, erros, ...conta,
    mensagem: `Notas emitidas importadas: ${partes.join(", ")}${erros.length ? `; ${erros.length} com problema.` : "."}`,
  };
}

// ------------------------------------------------------------------ planilhas de notas
const PLANILHA_COLUNAS = ["Nº NF", "DATA", "FORNECEDOR", "CIDADE", "ESTADO", "TIPO NF",
  "CNPJ/CPF CLIENTE", "VALOR", "LE / LMN", "STATUS", "PDF", "NF"];
const RECEBIDAS_COLUNAS = ["Nº NF", "DATA", "FORNECEDOR", "CNPJ", "TIPO NF", "CIDADE",
  "ESTADO", "VALOR", "STATUS", "PDF", "XML"];
const TIPO_NF = { NFSE: "Serviço", NFE: "Produto" };
const numeroPlanilha = (numero) => {
  const d = dig(numero);
  const val = d === "" ? 0 : Number(d);
  return val !== 0 ? val : numero;
};
// Gera o PDF (simplificado) ao lado do XML, como o Java; devolve o nome.
function pdfAoLado(xmlPath, cancelada, gerar) {
  const stem = path.basename(s(xmlPath)).replace(/\.[^.]*$/, "");
  const pdf = path.join(path.dirname(s(xmlPath)), `${stem}${cancelada ? "_CANCELADA" : ""}.pdf`);
  const precisa = !fs.existsSync(pdf) ||
    fs.statSync(pdf).mtimeMs < fs.statSync(s(xmlPath)).mtimeMs;
  if (precisa) {
    const tmp = `${pdf}.gerando`;
    fs.writeFileSync(tmp, gerar());
    fs.renameSync(tmp, pdf);
  }
  return path.basename(pdf);
}
async function planilhaNotas(mes) {
  const projs = new Map();
  for (const p of await projetosParaNota()) projs.set(s(p.valor), p.codigo);
  const abas = [];
  for (const emp of EMPRESAS) {
    const linhas = [[...PLANILHA_COLUNAS]];
    const ns = (await notas({ empresa: emp }))
      .filter((n) => [...EMITIDAS, "cancelada"].includes(n.status) && corta(s(n.data_emissao), 7) === mes)
      .sort((a, b) => s(a.data_emissao).localeCompare(s(b.data_emissao)) ||
        (dig(a.numero) === "" ? 0 : Number(dig(a.numero))) - (dig(b.numero) === "" ? 0 : Number(dig(b.numero))));
    let total = 0;
    for (const n of ns) {
      const t = asMap(n.tomador);
      const valor = num(asMap(n.valores).total);
      const emitida = EMITIDAS.includes(n.status);
      total += emitida ? valor : 0;
      const cc = truthy(n.vinc_tab) ? ou(projs.get(`${n.vinc_tab}:${n.vinc_ref}`), "") : "";
      let pdfNome = "";
      try {
        if (existeArquivo(n.xml_path)) {
          pdfNome = pdfAoLado(n.xml_path, n.status === "cancelada", () => pdfEmitidaDoXml(n));
        } else if (existeArquivo(n.pdf_path)) pdfNome = path.basename(s(n.pdf_path));
      } catch { pdfNome = "PDF não gerado"; }
      const nf = truthy(n.link) ? "Abrir nota"
        : existeArquivo(n.xml_path) ? path.basename(s(n.xml_path)) : "";
      linhas.push([numeroPlanilha(n.numero), X.dataBr(s(n.data_emissao)), s(t.nome), s(t.municipio),
        s(t.uf).toUpperCase(), TIPO_NF[s(n.tipo)] || "", X.docFmt(t.cpf_cnpj), valor, cc,
        emitida ? "Emitida" : "Cancelada", pdfNome, nf]);
    }
    if (!ns.length)
      linhas.push(["", "", `Nenhuma nota da ${title(emp)} em ${fatia(mes, 5, 7)}/${corta(mes, 4)}.`]);
    linhas.push([]);
    linhas.push(["", "", "", "", "", "", "TOTAL EMITIDO", pyRound(total, 2)]);
    abas.push({ nome: title(emp), linhas });
  }
  return xlsxGerar(abas);
}
async function planilhaRecebidas(mes) {
  const todas = (await recebidas(null)).filter((r) => corta(s(r.emissao), 7) === mes);
  const grupos = EMPRESAS.map((emp) => [emp, todas.filter((r) => s(r.empresa) === emp)]);
  const outros = todas.filter((r) => !EMPRESAS.includes(s(r.empresa)));
  if (outros.length) grupos.push(["OUTRO CNPJ", outros]);
  const abas = [];
  for (const [emp, ns0] of grupos) {
    const ns = [...ns0].sort((a, b) => s(a.emissao).localeCompare(s(b.emissao)) ||
      (dig(a.numero) === "" ? 0 : Number(dig(a.numero))) - (dig(b.numero) === "" ? 0 : Number(dig(b.numero))));
    const linhas = [[...RECEBIDAS_COLUNAS]];
    let total = 0;
    for (const r of ns) {
      const valida = r.situacao !== "cancelada";
      total += valida ? num(r.valor) : 0;
      let cid = ["", ""];
      let pdfNome = "", xmlNome = "";
      if (existeArquivo(r.xml_path)) {
        const xml = fs.readFileSync(s(r.xml_path), "utf8");
        cid = X.cidadeEmitenteXml(xml);
        xmlNome = path.basename(s(r.xml_path));
        try {
          const canc = r.situacao === "cancelada";
          pdfNome = pdfAoLado(r.xml_path, canc, () => pdfRecebidaBuffer(r, canc));
        } catch { pdfNome = "PDF não gerado"; }
      }
      linhas.push([numeroPlanilha(r.numero), X.dataBr(s(r.emissao)), s(r.emitente),
        X.docFmt(r.emitente_cnpj), r.tipo === "NFSE" ? "Serviço" : "Produto", cid[0], cid[1],
        num(r.valor), valida ? "Válida" : "Cancelada", pdfNome, xmlNome]);
    }
    if (!ns.length)
      linhas.push(["", "", `Nenhuma nota recebida da ${title(emp)} em ${fatia(mes, 5, 7)}/${corta(mes, 4)}.`]);
    linhas.push([]);
    linhas.push(["", "", "", "", "", "", "TOTAL", pyRound(total, 2)]);
    abas.push({ nome: title(emp), linhas });
  }
  return xlsxGerar(abas);
}

// ------------------------------------------------------------------ planilha de produtos/regras
const COLS_PROD = [["id", "ID (não mexer)"], ["codigo", "Código"], ["nome", "Produto"],
  ["categoria", "Categoria"], ["ncm", "NCM"], ["cest", "CEST"], ["origem", "Origem (0-8)"],
  ["un", "Unidade"], ["gtin", "GTIN"], ["valor_venda", "Valor de venda"]];
const COLS_REGRA = [["cst", "CST/CSOSN"], ["aliq_icms", "ICMS %"], ["pis_cst", "PIS CST"],
  ["pis_aliq", "PIS %"], ["cofins_cst", "COFINS CST"], ["cofins_aliq", "COFINS %"],
  ["cfop_dentro", "CFOP SP"], ["cfop_fora", "CFOP fora"], ["cbenef", "cBenef"]];
async function planilhaProdutos() {
  const p = await produtosConfig(true);
  const instrucoes = [
    "Regras fiscais dos produtos — Lumeris Financeiro", "",
    "1. Aba 'Regras por NCM': uma linha por NCM e empresa. A regra vale para todos os produtos cujo NCM começa com o NCM da linha",
    "   (ex.: 8538 vale para 85381000 e 85389090). É o jeito mais rápido: preencha aqui o que vale para o NCM inteiro.",
    "2. Aba 'Produtos': NCM, CEST, origem etc. de cada produto e, só quando o produto for diferente da regra do NCM, as colunas da empresa.",
    "3. Células sugeridas pelas notas de compra (NCM/CEST/GTIN do fornecedor) já vêm preenchidas. Confira antes de devolver.",
    "4. Célula vazia não altera nada no sistema. Não mude a coluna ID nem a ordem das colunas.",
    "5. PIS/COFINS vazios usam o padrão da empresa: Iluminar (Lucro Real) CST 01 1,65% / 7,6%; Lumeris (Simples) CST 49 0%.",
    "6. CFOP SP / fora: só preencha se o produto NÃO usar o CFOP normal da venda (5102/6102) — ex.: 5405/6404 com substituição tributária.",
    "7. Iluminar = regime normal (CST de 2 dígitos). Lumeris = Simples Nacional (CSOSN de 3 dígitos).",
  ].map((linha) => [linha]);
  const cabR = ["Empresa", "NCM (início)", "Nome da regra", ...COLS_REGRA.map((c) => c[1])];
  const linhasRegras = [cabR];
  const existentes = new Set(p.regras.map((r) => `${r.empresa}\u0000${r.ncm}`));
  for (const r of p.regras)
    linhasRegras.push([title(r.empresa), r.ncm, r.nome, ...COLS_REGRA.map((c) => asMap(r.dados)[c[0]] ?? "")]);
  const ncms = new Map();
  for (const pr of p.produtos) {
    const n = ou(asMap(pr.dados).ncm, asMap(pr.sugestao).ncm);
    if (truthy(n)) {
      if (!ncms.has(str(n))) ncms.set(str(n), []);
      ncms.get(str(n)).push(s(pr.nome));
    }
  }
  for (const [ncm, nomes] of [...ncms.entries()].sort()) {
    for (const emp of EMPRESAS) {
      const coberto = [...existentes].some((x) => {
        const [e, prefixo] = x.split("\u0000");
        return e === emp && ncm.startsWith(prefixo);
      });
      if (!coberto)
        linhasRegras.push([title(emp), ncm,
          corta(nomes[0], 40) + (nomes.length > 1 ? ` e +${nomes.length - 1}` : "")]);
    }
  }
  const cab = [...COLS_PROD.map((c) => c[1])];
  for (const emp of EMPRESAS) for (const c of COLS_REGRA) cab.push(`${title(emp)} ${c[1]}`);
  cab.push("Sugestão (nota de compra)");
  const linhasProd = [cab];
  for (const pr of p.produtos) {
    const d = asMap(pr.dados), sug = asMap(pr.sugestao);
    const linha = [];
    for (const [k] of COLS_PROD) {
      let val = ["id", "codigo", "nome", "categoria"].includes(k) ? pr[k] : d[k];
      if (vazioProd(val) && ["ncm", "cest", "gtin", "origem"].includes(k) && truthy(sug[k])) val = sug[k];
      linha.push(val ?? "");
    }
    for (const emp of EMPRESAS) {
      const exc = asMap(asMap(d.empresas)[emp]);
      for (const [k] of COLS_REGRA) linha.push(exc[k] ?? "");
    }
    linha.push(Object.keys(sug).length
      ? `${corta(s(sug.fornecedor), 30)} NF ${str(ou(sug.nf, ""))}: ${corta(s(sug.descricao), 60)} · CST ${s(ou(sug.cst_compra, "?"))}` +
        ` · CFOP ${s(ou(sug.cfop_compra, "?"))}${truthy(sug.st) ? " · VEIO COM ST" : ""}` +
        `${sug.confianca === "parecido" ? " (nome parecido, confira)" : ""}`
      : "");
    linhasProd.push(linha);
  }
  return xlsxGerar([
    { nome: "Instruções", linhas: instrucoes },
    { nome: "Regras por NCM", linhas: linhasRegras },
    { nome: "Produtos", linhas: linhasProd },
  ]);
}
const ZEROS = { ncm: 8, cst: 2, pis_cst: 2, cofins_cst: 2 };
function celula(campo, val) {
  let v2 = val;
  if (typeof v2 === "number" && Number.isInteger(v2) && !R.NUMERICOS.includes(campo)) v2 = Math.trunc(v2);
  if (typeof v2 === "number" && campo in ZEROS) return String(v2).padStart(ZEROS[campo], "0");
  return v2;
}
async function importarPlanilhaProdutos(conteudoB64) {
  let wb;
  try {
    wb = xlsxLer(Buffer.from(s(conteudoB64), "base64"));
  } catch {
    throw erro("Não consegui abrir o arquivo. Envie a planilha .xlsx baixada pelo botão Planilha.");
  }
  if (!wb.abas.has("Produtos") || !wb.abas.has("Regras por NCM"))
    throw erro("Esta não é a planilha de produtos do sistema (faltam as abas 'Produtos' e 'Regras por NCM').");
  const erros = [];
  const regrasNovas = [], prods = [];
  const simp = {};
  for (const e of EMPRESAS) simp[e] = simplesCfg(await empresaCfg(e));
  const nomesEmp = {};
  for (const e of EMPRESAS) { nomesEmp[title(e)] = e; nomesEmp[e] = e; }
  const atuais = new Map();
  for (const r of await regras(null)) atuais.set(`${r.empresa}\u0000${r.ncm}`, r.id);
  const completar = (row, extra) => [...(row || []), ...Array(extra).fill("")];
  const lr = wb.abas.get("Regras por NCM");
  for (let k = 2; k <= lr.length; k++) {
    const row = completar(lr[k - 1], 12);
    const emp = nomesEmp[s(row[0]).trim()];
    const ncm = dig(celula("ncm_regra", row[1]));
    const vals = {};
    COLS_REGRA.forEach(([campo], i) => { vals[campo] = celula(campo, row[3 + i]); });
    if (!Object.values(vals).some((x) => !vazioProd(x))) continue;
    try {
      if (!emp) throw new Error(`empresa '${str(row[0])}' desconhecida (use Iluminar ou Lumeris).`);
      if (!(ncm.length >= 2 && ncm.length <= 8)) throw new Error("NCM de 2 a 8 dígitos.");
      const limpo = {};
      for (const [campo, val] of Object.entries(limparRegra(vals, simp[emp])))
        if (val !== null) limpo[campo] = val;
      regrasNovas.push([atuais.get(`${emp}\u0000${ncm}`) ?? null,
        { empresa: emp, ncm, nome: row[2], dados: limpo }]);
    } catch (e) {
      erros.push(`Regras por NCM, linha ${k}: ${e.message}`);
    }
  }
  const validos = new Set((await all("SELECT id FROM estoque_itens")).map((r) => Number(r.id)));
  const lp = wb.abas.get("Produtos");
  for (let k = 2; k <= lp.length; k++) {
    const row = completar(lp[k - 1], 40);
    if (vazioProd(row[0])) continue;
    try {
      const iid = Math.trunc(num(row[0]));
      if (!validos.has(iid)) throw new Error(`ID ${str(row[0])} não existe no estoque.`);
      const gr = {};
      COLS_PROD.forEach(([campo], i) => {
        if (GERAIS.includes(campo)) gr[campo] = celula(campo, row[i]);
      });
      for (const [campo, val] of Object.entries(gr)) limparCampo(campo, val, null);
      const empresas = {};
      const base = COLS_PROD.length;
      EMPRESAS.forEach((e, j) => {
        const val = {};
        COLS_REGRA.forEach(([campo], i) => {
          val[campo] = celula(campo, row[base + j * COLS_REGRA.length + i]);
        });
        limparRegra(val, simp[e]);
        empresas[e] = val;
      });
      prods.push([iid, { ...gr, empresas }]);
    } catch (e) {
      erros.push(`Produtos, linha ${k} (${s(row[2])}): ${e.message}`);
    }
  }
  if (erros.length)
    return { ok: false, erros: erros.slice(0, 60), total_erros: erros.length };
  for (const [rid, dados] of regrasNovas) await salvarRegra(dados, rid);
  for (const [iid, dados] of prods) await salvarProduto([iid], dados, true);
  return { ok: true, regras: regrasNovas.length, produtos: prods.length, erros: [] };
}

// ------------------------------------------------------------------ reforma tributária
const USO_PC = "apuracao_uso_pis_cofins";
async function paramsJson(chave) {
  const r = await one("SELECT valor FROM params WHERE chave=$1", [chave]);
  if (!r || !truthy(r.valor)) return {};
  const o = jl(r.valor, {});
  return o && typeof o === "object" && !Array.isArray(o) ? o : {};
}
async function debitosIbsCbs() {
  const out = new Map();
  const cfgs = {};
  for (const n of await notas(null)) {
    if (!EMITIDAS.includes(s(n.status)) || !truthy(n.data_emissao)) continue;
    const val = asMap(n.valores);
    let sinal = 1;
    if (n.tipo === "NFE") {
      if (!cfgs[n.empresa]) cfgs[n.empresa] = await empresaCfg(n.empresa);
      const oper = operacaoDaNota(n, cfgs[n.empresa]);
      if (oper.chave === "devolucao_venda") sinal = -1;
      else if (Number(oper.tp) !== 1) continue;
    }
    const k = `${n.empresa}|${corta(str(n.data_emissao), 7)}`;
    if (!out.has(k)) out.set(k, { cbs: 0.0, ibs: 0.0, notas: 0 });
    const x = out.get(k);
    x.cbs += sinal * num(val.cbs);
    x.ibs += sinal * num(val.ibs);
    x.notas += 1;
  }
  return out;
}
async function creditosApuracao() {
  const out = new Map();
  for (const c of await creditosIbsCbs()) {
    const k = `${c.empresa}|${corta(str(c.data), 7)}`;
    if (!out.has(k))
      out.set(k, { cbs: 0.0, ibs: 0.0, notas: 0, vedado_cbs: 0.0, vedado_ibs: 0.0, simples: 0 });
    const x = out.get(k);
    if (truthy(c.credito)) {
      x.cbs += num(c.cbs);
      x.ibs += num(c.ibs);
      x.notas += 1;
      x.simples += truthy(c.fornecedor_simples) ? 1 : 0;
    } else if (truthy(c.vedado)) {
      x.vedado_cbs += num(c.cbs);
      x.vedado_ibs += num(c.ibs);
    }
  }
  return out;
}
async function apuracaoIbsCbs(mes0) {
  const mes = truthy(mes0) ? s(mes0) : hojeIso().slice(0, 7);
  const ano = Number(fatia(mes, 0, 4)), mm = Number(fatia(mes, 5, 7));
  if (!Number.isInteger(ano) || !Number.isInteger(mm) || mm < 1 || mm > 12)
    throw erro("Informe o mês (AAAA-MM).");
  const deb = await debitosIbsCbs(), cred = await creditosApuracao();
  const uso = await paramsJson(USO_PC);
  const empresas = [];
  for (const emp of EMPRESAS) {
    const cfg = await empresaCfg(emp);
    const a = aliquotasIbsCbs(cfg, `${ano}-${String(mm).padStart(2, "0")}-01`);
    const saldo = { cbs: 0.0, ibs: 0.0 };
    const usoEmp = asMap(uso[emp]);
    if (ano >= R.ANO_COBRANCA) {
      let cursor = { ano: R.ANO_COBRANCA, mes: 1 };
      while (cursor.ano < ano || (cursor.ano === ano && cursor.mes < mm)) {
        const k = `${cursor.ano}-${String(cursor.mes).padStart(2, "0")}`;
        for (const trib of ["cbs", "ibs"]) {
          const d = num(asMap(deb.get(`${emp}|${k}`))[trib]);
          const c = num(asMap(cred.get(`${emp}|${k}`))[trib]);
          saldo[trib] = Math.max(saldo[trib] + c - d, 0.0);
        }
        cursor = cursor.mes === 12 ? { ano: cursor.ano + 1, mes: 1 } : { ano: cursor.ano, mes: cursor.mes + 1 };
      }
    }
    const d = asMap(deb.get(`${emp}|${mes}`)), c = asMap(cred.get(`${emp}|${mes}`));
    const linhas = {};
    for (const trib of ["cbs", "ibs"]) {
      const debito = r2(num(d[trib])), credito = r2(num(c[trib]));
      const liquido = debito - credito - saldo[trib];
      linhas[trib] = {
        debito, credito, saldo_anterior: r2(saldo[trib]),
        a_pagar: r2(Math.max(liquido, 0)), saldo_credor: r2(Math.max(-liquido, 0)),
      };
    }
    const saldoPc = num(cfg.pis_cofins_saldo);
    let usadoAntes = 0;
    for (const [k, val] of Object.entries(usoEmp)) if (k < mes) usadoAntes += num(val);
    const usoMes = Math.min(num(usoEmp[mes]), num(linhas.cbs.a_pagar));
    linhas.cbs.uso_pis_cofins = r2(usoMes);
    linhas.cbs.a_pagar = r2(num(linhas.cbs.a_pagar) - usoMes);
    const obs = truthy(a.teste)
      ? "2026 é ano de teste: CBS/IBS destacados não são pagos (compensados com PIS/COFINS)."
      : truthy(a.simples_das)
        ? "IBS/CBS recolhidos dentro do DAS: não há apuração separada nem crédito nas compras."
        : "Confira com a apuração assistida da Receita/CGIBS antes de pagar.";
    empresas.push({
      empresa: emp, regime: cfg.regime, teste: a.teste,
      simples_das: s(cfg.crt) === "1" && !truthy(cfg.ibs_cbs_por_fora),
      cobrado: a.cobrado, cbs_pct: a.cbs, ibs_pct: a.ibs, provisoria: a.provisoria,
      cbs: linhas.cbs, ibs: linhas.ibs,
      notas_emitidas: d.notas || 0, notas_credito: c.notas || 0,
      notas_fornecedor_simples: c.simples || 0,
      vedado: { cbs: r2(num(c.vedado_cbs)), ibs: r2(num(c.vedado_ibs)) },
      pis_cofins: {
        saldo_inicial: r2(saldoPc), usado_antes: r2(usadoAntes), uso_mes: r2(usoMes),
        disponivel: r2(Math.max(saldoPc - usadoAntes - usoMes, 0)),
      },
      observacao: obs,
    });
  }
  return { mes, empresas };
}
async function salvarApuracao(body) {
  const emp = s(body.empresa).toUpperCase();
  const mes = corta(s(body.mes), 7);
  if (!EMPRESAS.includes(emp) || mes.length !== 7) throw erro("Informe a empresa e o mês.");
  if ("saldo_inicial" in body)
    await salvarEmpresa(emp, { pis_cofins_saldo: num(body.saldo_inicial) });
  if ("uso_pis_cofins" in body) {
    const uso = await paramsJson(USO_PC);
    const cfg = await empresaCfg(emp);
    let outros = 0;
    for (const [k, val] of Object.entries(asMap(uso[emp]))) if (k !== mes) outros += num(val);
    const valor = num(body.uso_pis_cofins);
    if (valor < 0 || valor + outros > num(cfg.pis_cofins_saldo) + 0.005)
      throw erro("O uso passa do saldo de PIS/COFINS informado.");
    if (!uso[emp] || typeof uso[emp] !== "object") uso[emp] = {};
    uso[emp][mes] = valor;
    await query(
      `INSERT INTO params (chave, valor) VALUES ($1,$2)
       ON CONFLICT (chave) DO UPDATE SET valor=EXCLUDED.valor`, [USO_PC, js(uso)]);
  }
  return { ok: true };
}
const entre0e100 = (x) => Math.min(Math.max(num(x), 0), 100);
function cenarioRegular(nome, partes, redutor, obs, valor, margem, teste, reg, compras) {
  const imp = {};
  for (const [k, val] of Object.entries(partes)) if (val !== 0) imp[k] = r2(val);
  if (margem !== 0) imp["IRPJ+CSLL (34% do lucro)"] = r2(valor * margem * 0.34);
  let cbsIbs;
  if (teste) {
    imp["PIS/COFINS"] = r2(valor * 9.25 / 100);
    cbsIbs = 0.0;
  } else {
    const base = valor - num(partes.ICMS) - num(partes.ISS);
    cbsIbs = base * reg / 100 * redutor;
    const cred = compras * reg / 100;
    imp["CBS+IBS (por fora)"] = r2(cbsIbs);
    if (cred !== 0) imp["Crédito das compras"] = r2(-cred);
  }
  const o = [...obs];
  if (!teste) o.push("CBS/IBS por fora: custo real para pessoa física; empresa do regime regular recupera como crédito.");
  return { nome, impostos: imp, preco_cliente: r2(valor + cbsIbs), obs: o };
}
async function simularProjeto(body) {
  const valor = num(body.valor);
  if (valor <= 0) throw erro("Informe o valor do projeto.");
  const anoN = num(body.ano);
  const ano = Math.trunc(anoN !== 0 ? anoN : new Date().getFullYear());
  const pe = entre0e100(body.pct_equip) / 100;
  const pi = entre0e100(body.pct_isento) / 100;
  const pc = body.pct_compras;
  const compras = pc !== null && pc !== undefined && pc !== ""
    ? valor * entre0e100(pc) / 100 : num(body.compras);
  const margem = entre0e100(body.margem) / 100;
  const pIcms = num(ou(body.aliq_icms, 18)), pIss = num(ou(body.aliq_iss, 5));
  const ilu = await empresaCfg("ILUMINAR"), lum = await empresaCfg("LUMERIS");
  const aIlu = aliquotasIbsCbs(ilu, `${ano}-06-01`);
  let das = num(body.aliq_das);
  if (das === 0) das = num(lum.nfse_p_tot_trib_sn);
  const dasEq = num(body.aliq_das_equip);
  const equip = valor * pe, serv = valor * (1 - pe);
  const icms = equip * (1 - pi) * pIcms / 100;
  const cen = [];
  const impL = {}, obsL = [];
  if (dasEq !== 0) {
    impL["DAS do equipamento (Anexo I)"] = r2(equip * dasEq / 100);
    impL["DAS da instalação"] = r2(serv * das / 100);
    obsL.push(`DAS: equipamento ${g(dasEq)}% (Anexo I) e instalação ${g(das)}% (Configuração fiscal da Lumeris).`);
  } else {
    impL.DAS = r2(valor * das / 100);
    obsL.push(das !== 0
      ? `DAS ${g(das)}% sobre tudo. Informe o DAS do Anexo I para calcular o equipamento à parte.`
      : "Preencha o % total de tributos do Simples na Configuração fiscal da Lumeris.");
  }
  obsL.push("O DAS já inclui IRPJ e CSLL." + (margem !== 0 ? "" : " Informe a margem para somar esses impostos na Iluminar."));
  obsL.push("Se a instalação for Anexo IV, o INSS patronal é pago fora do DAS (não está aqui).");
  obsL.push("Cliente empresa só credita o IBS/CBS que está no DAS (pouco).");
  cen.push({ nome: "Lumeris (Simples, dentro do DAS)", impostos: impL, preco_cliente: r2(valor), obs: obsL });
  const reg = num(aIlu.ibs) + num(aIlu.cbs);
  const teste = truthy(aIlu.teste);
  cen.push(cenarioRegular("Iluminar: NF-e do equipamento + NFS-e da instalação",
    { ICMS: icms, ISS: serv * pIss / 100 }, 1.0,
    ["ICMS do equipamento tributado está dentro do preço; módulos isentos pelo Conv. 101/97."],
    valor, margem, teste, reg, compras));
  cen.push(cenarioRegular("Iluminar: empreitada (construção civil)",
    { ISS: valor * pIss / 100 }, !teste ? 0.5 : 1.0,
    ["Redução de 50% do IBS/CBS (art. 261) só se a instalação for enquadrada como construção civil — confirmar com a contabilidade.",
     "ISS sobre o total: confira se Sorocaba deixa deduzir os materiais.",
     "Sem ICMS na saída, mas sem crédito do ICMS das compras."],
    valor, margem, teste, reg, compras));
  for (const c of cen) {
    const tot = Object.values(c.impostos).reduce((t, x) => t + num(x), 0);
    c.total_impostos = r2(tot);
    c.carga_pct = r2(num(c.total_impostos) / valor * 100);
  }
  const menorCarga = cen.reduce((a, c) => (num(c.total_impostos) < num(a.total_impostos) ? c : a));
  const menorPreco = cen.reduce((a, c) => (num(c.preco_cliente) < num(a.preco_cliente) ? c : a));
  return {
    ano, teste: aIlu.teste, cbs_pct: aIlu.cbs, provisoria: aIlu.provisoria,
    cenarios: cen, menor_carga: menorCarga.nome, menor_preco: menorPreco.nome,
  };
}
async function agendaReforma() {
  const hoje = hojeIso();
  const ilu = await empresaCfg("ILUMINAR"), lum = await empresaCfg("LUMERIS");
  const cbs27 = ilu.cbs_pct_2027;
  const cbs27Vazio = cbs27 === null || cbs27 === undefined || cbs27 === "";
  const itens = [
    ["2026-12-15", "Senado fixa a alíquota da CBS de 2027", "ILUMINAR",
      cbs27Vazio ? "Informe em Configuração fiscal › Reforma tributária (hoje: provisória 11,2%)."
        : `Informada: ${g(num(cbs27))}%.`, !cbs27Vazio],
    ["2026-12-31", "Fechar e escriturar os créditos de PIS/COFINS de 2026 (EFD-Contribuições)", "ILUMINAR",
      "Depois informe o saldo credor em Apuração IBS/CBS (abate a CBS a pagar).", num(ilu.pis_cofins_saldo) > 0],
    ["2027-01-01", "PIS/COFINS acabam; CBS e IBS passam a ser cobrados (regime regular)", "ILUMINAR",
      "O sistema já calcula e emite assim a partir desta data.", true],
    ["2027-01-04", "NF-e do Simples com o grupo IBS/CBS (alíquotas efetivas do DAS)", "LUMERIS",
      num(lum.sn_p_cbs) <= 0
        ? "Preencha as alíquotas de CBS e IBS do DAS em Configuração fiscal › Reforma tributária."
        : "Alíquotas do DAS preenchidas — atualize quando mudar a faixa.", num(lum.sn_p_cbs) > 0],
    ["2027-03-31", "Opção do Simples pelo IBS/CBS por fora do DAS (2º semestre/2027)", "LUMERIS",
      "Com ~80% de clientes pessoa física, a recomendação é continuar no DAS. A opção é feita no Portal do Simples.",
      !truthy(lum.ibs_cbs_por_fora)],
    ["2029-01-01", "IBS começa a subir e ICMS/ISS a cair (90% em 2029)", "",
      "O sistema precisará das novas alíquotas do IBS (ainda não publicadas).", false],
  ];
  return itens.map(([data, titulo, empresa, acao, ok]) => {
    const dias = Math.round((Date.parse(data) - Date.parse(hoje)) / 86400000);
    return {
      data, titulo, empresa, acao, ok, dias,
      situacao: ok ? "feito" : dias < 0 ? "vencido" : dias <= 30 ? "urgente" : "a fazer",
    };
  });
}

// ------------------------------------------------------------------ painel/opções/config
async function painel(mes0) {
  const mes = !mes0 ? hojeIso().slice(0, 7) : s(mes0);
  const ns = await notas(null);
  const integs = await integracoes();
  const empresas = [];
  for (const emp of EMPRESAS) {
    const cfg = await empresaCfg(emp);
    const cert = await certificado(emp);
    let emitido = 0, qtd = 0;
    for (const n of ns)
      if (n.empresa === emp && EMITIDAS.includes(n.status) && corta(s(n.data_emissao), 7) === mes) {
        emitido += num(asMap(n.valores).total);
        qtd++;
      }
    const integ = {};
    for (const i of integs) if (i.empresa === emp) integ[i.servico] = i;
    const emissao = Object.entries(integ)
      .filter(([serv, i]) => ["nfe", "nfse"].includes(serv) && truthy(i.ativo) && i.provedor !== "manual")
      .map(([, i]) => i);
    const hom = emissao.some((i) => i.ambiente === "homologacao");
    empresas.push({
      empresa: emp, regime: cfg.regime, nfse_padrao: cfg.nfse_padrao,
      ambiente: hom ? "homologacao" : (emissao.length ? "producao" : null),
      pendencias: { nfse: pendenciasEmpresa(cfg, "nfse"), nfe: pendenciasEmpresa(cfg, "nfe") },
      certificado: cert, integracoes: integ,
      emitido_mes: pyRound(emitido, 2), qtd_mes: qtd,
    });
  }
  const rec = await recebidas(null);
  const contagem = {};
  for (const status of Object.keys(STATUS))
    contagem[status] = ns.filter((n) => n.status === status).length;
  const pend = rec.filter((r) => r.manifestacao === "pendente").length;
  const semConta = rec.filter((r) => !truthy(r.custo_ids) && r.manifestacao !== "nao_realizada").length;
  const semNf = (await projetosParaNota())
    .filter((p) => ["instalacao", "manutencao"].includes(p.tab) && !truthy(p.nf_emitida)).length;
  return {
    mes, empresas, contagem, recebidas_pendentes: pend, recebidas_sem_conta: semConta,
    projetos_sem_nf: semNf, ultimas: ns.slice(0, 8),
  };
}
async function opcoes() {
  const emps = {}, ops = {};
  for (const e of EMPRESAS) {
    const cfg = await empresaCfg(e);
    emps[e] = cfg;
    ops[e] = operacoesNfe(cfg);
  }
  return {
    provedores: PROVEDORES, status: STATUS, manifestacoes: MANIFESTACOES, empresas: emps,
    projetos: await projetosParaNota(), modelos: await modelos(false),
    produtos: await produtosVenda(), operacoes: ops, finalidades: R.FINALIDADES,
    difal_sugerido: R.DIFAL_SUGERIDO,
  };
}
async function configCompleta() {
  const ops = {}, emps = {}, certs = {}, dist = {};
  for (const e of EMPRESAS) {
    const cfg = await empresaCfg(e);
    ops[e] = operacoesNfe(cfg);
    emps[e] = cfg;
    certs[e] = await certificado(e);
    const adn = await one("SELECT valor FROM params WHERE chave=$1", [`adn_ultimo_nsu_${e}`]);
    dist[e] = { ...(await estadoDist(e)), nsu_nfse: num(adn && adn.valor) };
  }
  return {
    modelos: await modelos(false), produtos: await produtosVenda(), operacoes: ops,
    empresas: emps, certificados: certs, integracoes: await integracoes(),
    provedores: PROVEDORES, webhook_base: "/api/fiscal/webhook/",
    segredo_disponivel: true, distribuicao: dist,
  };
}
// Teste/status SEFAZ: chamada real SÓ em homologação, com integração
// SEFAZ ativa e certificado válido; fora disso devolve o motivo sem
// chamar fora (produção nunca é consultada nesta fase).
async function testarSefaz(emp) {
  const cfg = await empresaCfg(emp);
  const integ = await integracao(emp, "nfe");
  const ambiente = integ ? integ.ambiente : cfg.ambiente;
  const responder = async (ok, cStat, motivo) => {
    await evento(null, null, "teste_sefaz", corta(`${emp}: ${motivo} (${ambiente})`, 300));
    return { ok, cStat, motivo, ambiente };
  };
  if (!integ || !truthy(integ.ativo) || integ.provedor !== "sefaz")
    return responder(false, null,
      "Integração SEFAZ de NF-e não ativa para esta empresa: ative em Configuração fiscal (provedor SEFAZ, homologação) para testar.");
  if (ambiente !== "homologacao")
    return responder(false, null,
      "Nesta fase o teste com a SEFAZ só roda em homologação; produção continua manual.");
  let cert;
  try {
    cert = await certificadoParaUso(emp);
  } catch (e) {
    return responder(false, null, e.message);
  }
  try {
    const r = await SEFAZ.statusServicoNfe({
      certificado: cert, ambiente, urlBase: integ.url_base || undefined, uf: cfg.uf,
    });
    return responder(r.ok, r.cStat, r.xMotivo || "Sem motivo devolvido pela SEFAZ.");
  } catch (e) {
    return responder(false, null, e.message);
  }
}
async function statusSefaz() {
  const resultados = [];
  for (const emp of EMPRESAS) {
    for (const ambiente of ["homologacao", "producao"]) {
      const inicio = Date.now();
      if (ambiente === "producao") {
        const motivo = "Produção não é consultada nesta fase (só homologação com certificado).";
        resultados.push({ empresa: emp, ambiente, ok: false, situacao: "bloqueado", cStat: null, motivo, ms: 0 });
        await evento(null, null, "teste_sefaz", corta(`${emp} (${ambiente}): ${motivo}`, 300));
        continue;
      }
      const integ = await integracao(emp, "nfe");
      if (!integ || !truthy(integ.ativo) || integ.provedor !== "sefaz" || integ.ambiente !== "homologacao") {
        const motivo = "Integração SEFAZ em homologação não ativa para esta empresa.";
        resultados.push({
          empresa: emp, ambiente, ok: false, situacao: "configuracao", cStat: null, motivo,
          ms: Date.now() - inicio,
        });
        await evento(null, null, "teste_sefaz", corta(`${emp} (${ambiente}): ${motivo}`, 300));
        continue;
      }
      const r = await testarSefaz(emp);
      resultados.push({
        empresa: emp, ambiente, ok: r.ok,
        situacao: r.ok ? "ok" : r.cStat ? "sefaz" : "certificado",
        cStat: r.cStat, motivo: r.motivo, ms: Date.now() - inicio,
      });
    }
  }
  return { quando: `${hojeIso()}T${agora().slice(11)}`, resultados };
}

// ------------------------------------------------------------------ despacho (BlocoFiscal)
const tratado = (valor) => ({ tratado: true, valor });
const arquivo = (buffer, contentType, nome) => ({ tratado: true, arquivo: { contentType, nome, buffer } });

async function rotaFiscal(method, sub, body, queryParams, quem, ip, usuario) {
  const partes = s(sub).replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  if (partes[0] !== "fiscal") return { tratado: false };
  const corpo = asMap(body);
  const q = asMap(queryParams);
  const sub2 = partes.length > 1 ? partes[1] : "painel";
  const a2 = partes.length > 2 ? partes[2] : null;
  const a3 = partes.length > 3 ? partes[3] : null;
  const nid = a2 !== null && /^\d+$/.test(a2) ? Number(a2) : null;

  switch (sub2) {
    case "painel": return tratado(await painel(q.mes));
    case "opcoes": return tratado(await opcoes());
    case "tomadores": {
      if (a2 === "servicos") return tratado(await clientesServicos(q.q, usuario));
      if (a2 === "sem-vinculo") return tratado(await projetosSemCliente());
      if (a2 === "vincular" && method === "POST")
        return tratado(await vincularProjeto(corpo.tab, num(ou(corpo.ref, 0)), corpo.cliente_id, quem, ip));
      if (nid !== null && a3 === "projetos") return tratado(await projetosDoCliente(nid));
      if (method === "POST") return tratado(await salvarCliente(corpo, quem, ip));
      if (method === "DELETE" && nid !== null) return tratado(await excluirCliente(nid, quem, ip));
      return tratado(await tomadores(q.q, truthy(q.todos) ? 2000 : 40));
    }
    case "sefaz-status": return tratado(await statusSefaz());
    case "tabelas-rtc": {
      // Sem as tabelas oficiais RTC nesta versão (documentado).
      if (truthy(q.tipo)) return tratado([]);
      return tratado({ carregada: false, calculadora: { configurada: false, no_ar: false } });
    }
    case "conferir-claude": {
      const motivo = "O Claude Code não está instalado neste computador.";
      if (method === "POST") throw erro(motivo);
      if (truthy(q.job))
        throw erro("Conferência não encontrada (o sistema pode ter sido reiniciado). Clique de novo.");
      return tratado({ disponivel: false, motivo });
    }
    case "cliente-projeto": return tratado(await clienteDoProjeto(q.tab, q.ref));
    default: break;
  }
  if (sub2 === "validar" && method === "POST") return tratado(await validar(corpo));
  if (sub2 === "inutilizar" && method === "POST") return tratado(await inutilizar(corpo.empresa));
  if (sub2 === "apuracao") {
    if (method === "PUT") await salvarApuracao(corpo);
    return tratado(await apuracaoIbsCbs(q.mes));
  }
  if (sub2 === "simular" && method === "POST") return tratado(await simularProjeto(corpo));
  if (sub2 === "agenda") return tratado(await agendaReforma());
  if (sub2 === "planilha-notas") {
    const mes = truthy(q.mes) ? s(q.mes) : hojeIso().slice(0, 7);
    return arquivo(await planilhaNotas(mes), XLSX_CT, `Notas_fiscais_${mes}.xlsx`);
  }
  if (sub2 === "notas" && a2 === "importar" && method === "POST")
    return tratado(await importarLoteEmitidas(corpo.arquivos));
  if (sub2 === "notas") {
    if (nid === null) {
      if (method === "POST") return tratado({ id: await salvarNota(corpo, null) });
      return tratado(await notas(q));
    }
    if (a3 === null) {
      if (method === "PUT") await salvarNota(corpo, nid);
      if (method === "DELETE") return tratado(await excluirRascunho(nid, quem, ip));   // só rascunho, como no notebook
      return tratado(await nota(nid));
    }
    if (method === "POST") {
      switch (a3) {
        case "emitir": return tratado(await emitir(nid, truthy(corpo.confirmado)));
        case "registrar": return tratado(await registrarEmitida(nid, corpo));
        case "cancelar": return tratado(await cancelar(nid, corpo.motivo, truthy(corpo.desmarcar_projeto)));
        case "consultar": return tratado(await consultar(nid));
        case "duplicar": return tratado({ id: await duplicar(nid) });
        case "cce": return tratado(await cartaCorrecao(nid, corpo.texto));
        default: break;
      }
    }
    if (a3 === "pdf") {
      const r = await pdfEmitida(nid);
      return arquivo(r.buffer, "application/pdf", r.nome);
    }
    if (a3 === "arquivo" && partes.length > 4) {
      const n = await nota(nid);
      if (partes[4] === "danfe") {
        if (!existeArquivo(n.xml_path)) throw erro("XML autorizado não encontrado.", 404);
        // como o notebook: este caminho sai sem a marca
        const pdf = pdfDaNota(fs.readFileSync(s(n.xml_path), "utf8"), n.tipo === "NFSE", n.status === "cancelada", null);
        const nome = `${path.basename(s(n.xml_path)).replace(/\.[^.]*$/, "")}.pdf`;
        return arquivo(pdf, "application/pdf", nome);
      }
      const caminhoArq = ["pdf", "xml"].includes(partes[4]) ? n[`${partes[4]}_path`] : null;
      if (!existeArquivo(caminhoArq)) throw erro("Arquivo não encontrado.", 404);
      return arquivo(fs.readFileSync(s(caminhoArq)),
        partes[4] === "pdf" ? "application/pdf" : "application/xml",
        path.basename(s(caminhoArq)));
    }
    throw erro("Rota fiscal não encontrada.", 404);
  }
  if (sub2 === "recebidas") {
    if (a2 === "importar" && method === "POST")
      return tratado(await importarLoteRecebidas(corpo.arquivos));
    if (a2 === "distribuir" && method === "POST")
      return tratado(await distribuir(corpo.empresa));
    if (nid !== null && a3 === "manifestar" && method === "POST") {
      await manifestar(nid, corpo.tipo, corpo.justificativa);
    } else if (nid !== null && a3 === "contas" && method === "POST") {
      return tratado(await gerarContasRecebida(nid, corpo.codigo));
    } else if (nid !== null && a3 === "credito" && method === "POST") {
      return tratado(await marcarCredito(nid, truthy(corpo.vedado), corpo.motivo));
    } else if (nid !== null && a3 === "estoque" && method === "POST") {
      return tratado(await enviarEstoque(nid, corpo.enviar !== false));
    } else if (a2 === "planilha" && method === "GET") {
      const mes = truthy(q.mes) ? s(q.mes) : hojeIso().slice(0, 7);
      return arquivo(await planilhaRecebidas(mes), XLSX_CT, `Notas_recebidas_${mes}.xlsx`);
    } else if (nid !== null && a3 === "xml") {
      return arquivo(Buffer.from(await xmlRecebida(nid), "utf8"), "application/xml", `nfe_${nid}.xml`);
    } else if (nid !== null && a3 === "pdf") {
      const r = await pdfRecebida(nid);
      return arquivo(r.buffer, "application/pdf", r.nome);
    }
    return tratado(await recebidas(q));
  }
  if (sub2 === "config" && ["produtos", "regra", "planilha"].includes(a2)) {
    if (a2 === "produtos" && method === "PUT") {
      if (a3 !== null) {
        if (!/^\d+$/.test(a3)) throw erro("Produto não encontrado.", 404);
        await salvarProduto([Number(a3)], corpo, false);
      } else {
        await salvarProduto(ou(corpo.ids, []), corpo, true);
      }
    } else if (a2 === "produtos" && method === "POST" && corpo.acao === "sugestoes") {
      const n = await aplicarSugestoes();
      return tratado({ ...(await produtosConfig(true)), aplicadas: n });
    } else if (a2 === "regra" && ["POST", "PUT"].includes(method)) {
      await salvarRegra(corpo, a3 !== null ? (/^\d+$/.test(a3) ? Number(a3) : (() => { throw erro("Regra não encontrada.", 404); })()) : null);
    } else if (a2 === "regra" && a3 !== null && method === "DELETE") {
      if (!/^\d+$/.test(a3)) throw erro("Regra não encontrada.", 404);
      await excluirRegra(Number(a3));
    } else if (a2 === "planilha" && method === "GET") {
      return arquivo(await planilhaProdutos(), XLSX_CT, "produtos_regras_fiscais.xlsx");
    } else if (a2 === "planilha" && method === "POST") {
      const imp = await importarPlanilhaProdutos(corpo.base64);
      return tratado({ ...(await produtosConfig(true)), importacao: imp });
    }
    return tratado(await produtosConfig(true));
  }
  // Notas no Google Drive (07- Fiscal): situação, ligar/desligar e enviar agora; só administrador, como o resto da configuração
  if (sub2 === "config" && a2 === "drive") {
    const FD = require("./fiscal-drive");
    if (method === "PUT") {
      await FD.ligar(truthy(corpo.ligado));
      await evento(null, null, "drive", `Envio das notas ao Google Drive ${truthy(corpo.ligado) ? "ligado" : "desligado"} por ${s(quem)}.`);
    }
    if (method === "POST" && !(await FD.ligado())) throw erro("Ligue primeiro o envio das notas ao Drive.");
    if ((method === "PUT" && truthy(corpo.ligado)) || method === "POST") FD.enviarEmSegundoPlano({ agora: true });
    return tratado(await FD.situacao());
  }
  if (sub2 === "config") {
    if (a2 === "empresa" && a3 !== null && method === "PUT") await salvarEmpresa(a3, corpo);
    else if (a2 === "certificado" && a3 !== null && method === "POST")
      await salvarCertificado(a3, corpo.nome, corpo.base64, corpo.senha);
    else if (a2 === "certificado" && a3 !== null && method === "DELETE") await removerCertificado(a3);
    else if (a2 === "integracao" && method === "PUT") await salvarIntegracao(corpo);
    else if (a2 === "testar" && a3 !== null && method === "POST")
      return tratado(await testarSefaz(a3.toUpperCase()));
    else if (a2 === "produto" && a3 !== null && /^\d+$/.test(a3) && method === "PUT")
      await salvarProdutoFiscal(Number(a3), corpo, ou(corpo.empresa, "ILUMINAR"));
    else if (a2 === "operacoes" && a3 !== null && method === "PUT")
      await salvarEmpresa(a3, { nfe_operacoes: ou(corpo.nfe_operacoes, {}) });
    else if (a2 === "modelo" && ["POST", "PUT"].includes(method))
      await salvarModelo(corpo, a3 !== null && /^\d+$/.test(a3) ? Number(a3) : null);
    else if (a2 === "modelo" && a3 !== null && /^\d+$/.test(a3) && method === "DELETE")
      await excluirModelo(Number(a3));
    return tratado(await configCompleta());
  }
  throw erro("Rota fiscal não encontrada.", 404);
}

module.exports = {
  rotaFiscal, iniciarBuscaAutomatica, impostosPorProjeto, vendasParaDre, creditosIbsCbs,
  _internos: {
    empresaCfg, salvarEmpresa, validar, calcular, notas, nota, salvarNota,
    recebidas, salvarXmlRecebido, creditosIbsCbs, apuracaoIbsCbs, pdfEmitida, pdfRecebida, cancelar,
    simularProjeto, agendaReforma, painel, opcoes, produtosConfig,
    salvarProduto, salvarRegra, regras, sugestoes, aplicarSugestoes,
    tomadores, salvarCliente, clienteDoProjeto, projetosParaNota,
    agruparClientesServicos, podeVerValorClientes, clientesServicos,
    vincularProjeto, projetosSemCliente,
    certificado, salvarCertificado, removerCertificado, testarSefaz, statusSefaz, distribuir, consultar, emitir,
    importarLoteEmitidas, importarLoteRecebidas, buscarNotasAutomatico, gravarEstadoDist, reservarDist,
  },
};
