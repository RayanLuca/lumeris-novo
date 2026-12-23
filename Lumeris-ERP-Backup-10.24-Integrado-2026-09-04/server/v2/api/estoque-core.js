"use strict";
// Estoque (núcleo) — porte fiel de estoque/Estoque.java, EstoqueDestinos.java,
// EstoqueRequisicao.java (pessoas/devolverLote, sem PDF), EstoqueRelatorios.java
// (reposicao, saidasInternas, requisicaoPorMes), EstoqueProdutos.java (detalhe,
// curvaAbc) e EstoquePatrimonio.java, sobre a base de ./estoque-base.js.
// Saldo nunca é gravado: é recalculado do histórico (itensCalculados). Toda
// escrita roda em transação, com trilha e sincronização do material dos
// projetos quando a saída/devolução muda esse total. Erros via ApiError com
// as mensagens do Java.
const { ApiError } = require("../core/auth-util");
const { transacao } = require("../core/database");
const { truthy, ou, s, str, num, toInt, parseDate, hojeIso, br, normEmpresa, asList, asMap } = require("./_util");
const {
  PROJ_TABS, ROTULO_TAB, TIPOS, VIDA_UTIL_PADRAO, AJUSTE, PERDAS,
  DIAS_CONSUMO, DIAS_MIN, DIAS_MAX, DIAS_ALERTA,
  round, round2, round4, norm, nomeFora, casaBusca, tipoPadrao, tipoDe, deGiro,
  dataOk, agoraTxt, txtOuNulo, registrarTrilha, entradasPorItem, custoNoDia,
  duplicadasNF, itensCalculados, porId, saidasNfe, sincronizarProjetos,
  centroEspecial, resolverDestino, exigirProjeto, poolDb,
} = require("./estoque-base");

// ------------------------------------------------------------------ ajudantes
// EstoqueBase.zeroFalso: d.get(k) in (0, False, "0")
const zeroFalso = (v) => (typeof v === "boolean" ? !v : typeof v === "number" ? v === 0 : v === "0");
// EstoqueBase.inteiro: int(d.get(k) or 0)
const inteiro = (v) => toInt(ou(v, 0));
const idOuNull = (v) => {
  const n = Math.trunc(num(v));
  return n !== 0 ? n : null;
};
// EstoqueBase.g: f"{x:g}" do Python (6 algarismos significativos).
function g(x) {
  const v = num(x);
  if (v === 0) return "0";
  const [mant, expTxt] = v.toExponential(5).split("e");
  const exp = Number(expTxt);
  if (exp >= -4 && exp < 6) {
    let t = v.toFixed(Math.max(5 - exp, 0));
    if (t.includes(".")) t = t.replace(/0+$/, "").replace(/\.$/, "");
    return t;
  }
  const m = mant.replace(/0+$/, "").replace(/\.$/, "");
  return `${m}e${exp < 0 ? "-" : "+"}${Math.abs(exp) < 10 ? "0" : ""}${Math.abs(exp)}`;
}
function somarDias(iso, n) {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const diffDias = (de, ate) =>
  Math.round((new Date(`${ate}T00:00:00Z`) - new Date(`${de}T00:00:00Z`)) / 86400000);
const buscaDe = (query) => {
  const q = asMap(query);
  return ou(q.busca, ou(q.q, q.termo));
};
const casaCampos = (campos, busca) =>
  !truthy(busca) || casaBusca(campos.map((c) => s(c)).filter(Boolean).join(" "), busca);

// EstoqueFornecedores.nomeFora (mais largo que o nomeFora da base).
function nomeForaForn(nome) {
  const n = norm(nome);
  return n === "" || nomeFora(nome) || n.startsWith("AJUSTE") || n.startsWith("RETORNO");
}

// ------------------------------------------------------------------ destinos (texto -> projeto)
// EstoqueDestinos.PALAVRAS_VAZIAS / palavras / chaveId (EstoqueBase.chaveId).
const PALAVRAS_VAZIAS = new Set(["MN", "IE", "IEV", "LE", "LEV", "IEP", "DE", "DA", "DO", "DOS", "DAS", "E", "TROCA",
  "PREVENTIVA", "INVERSOR", "PLACAS", "PLACA", "RETIRADA", "HIBRIDO", "CASA", "USINA", "AMPLIACAO", "SISTEMA", "COMPLETO", "MANUTENCAO",
  "REDE", "PAINEL", "GERAL", "CABOS", "SOLAR", "RECOLOCACAO", "REPOSICIONAMENTO", "ESCRITORIO", "LIMPEZA"]);
function palavras(v) {
  const out = new Set();
  for (const w of norm(v).match(/[A-Z]{3,}/g) || []) {
    if (!PALAVRAS_VAZIAS.has(w)) out.add(w.replace(/(.)\1+/g, "$1"));
  }
  return out;
}
function chaveId(v) {
  const m = norm(v).match(/^([A-Z]+)\s*-?\s*0*(\d+)\s*-\s*(\d{1,2})\s*-\s*(\d{2})/);
  if (!m) return null;
  return { prefixo: m[1], numero: Number(m[2]), mes: m[3].padStart(2, "0"), ano: m[4] };
}
function tituloDestinos(t) {
  let out = "", ini = true;
  for (const c of t) {
    out += ini ? c.toUpperCase() : c.toLowerCase();
    ini = !/[A-Za-zÀ-ÿ]/.test(c);
  }
  return out;
}
async function projetosSugestao(db) {
  const out = [];
  for (const t of PROJ_TABS) {
    for (const r of await db.all(`SELECT id, id_projeto, cliente FROM ${t}`)) {
      out.push({ tab: t, id: r.id, id_projeto: r.id_projeto, cliente: r.cliente,
        chave: chaveId(r.id_projeto), palavras: palavras(`${str(r.id_projeto)} ${str(r.cliente)}`) });
    }
  }
  return out;
}
// EstoqueDestinos.sugerir: pontos por número e por palavras do cliente.
function sugerir(texto, projetos) {
  const k = chaveId(texto);
  const pal = palavras(texto);
  const mm = norm(texto).match(/\b0*(\d{3,4})\b/);
  const numero = mm ? Number(mm[1]) : null;
  const cands = [];
  for (const p of projetos) {
    const pk = p.chave;
    let pts = 0;
    const motivo = [];
    if (pk && k && pk.numero === k.numero && pk.mes === k.mes && pk.ano === k.ano) {
      pts += 70;
      motivo.push("mesmo nº, mês e ano" + (pk.prefixo === k.prefixo ? "" : ` (prefixo ${pk.prefixo})`));
    } else if (pk && numero !== null && pk.numero === numero) {
      pts += 45;
      motivo.push("mesmo nº do projeto");
    }
    const comuns = [...pal].filter((w) => p.palavras.has(w)).sort();
    if (comuns.length) {
      pts += Math.min(50, 25 * comuns.length);
      motivo.push(`nome: ${tituloDestinos(comuns.join(", "))}`);
    }
    if (pts >= 25) {
      cands.push({ destino: `${p.tab}:${p.id}`,
        rotulo: `${s(p.id_projeto)} ${s(p.cliente)}`.trim(), pontos: pts, motivo: motivo.join(" · ") });
    }
  }
  cands.sort((a, b) => b.pontos - a.pontos);
  const top = cands.slice(0, 4);
  const forte = top.length > 0 && top[0].pontos >= 70 &&
    (top.length === 1 || top[0].pontos - top[1].pontos >= 25);
  return { candidatos: top, forte };
}
// Rótulos em lote (EstoqueDestinos.rotuloDestino sem N+1).
async function mapasRotulo(db) {
  const proj = {};
  for (const t of PROJ_TABS) {
    proj[t] = new Map();
    for (const r of await db.all(`SELECT id, id_projeto, cliente FROM ${t}`)) {
      proj[t].set(r.id, `${s(r.id_projeto)} ${s(r.cliente)}`.trim());
    }
  }
  const centros = new Map();
  for (const r of await db.all("SELECT id, nome FROM estoque_centros")) centros.set(r.id, r.nome);
  return { proj, centros };
}
function rotuloDe(mapas, vincTab, vincRef, centroId) {
  if (vincTab && PROJ_TABS.includes(vincTab)) {
    return mapas.proj[vincTab].has(vincRef) ? mapas.proj[vincTab].get(vincRef) : null;
  }
  if (truthy(centroId)) return mapas.centros.has(centroId) ? mapas.centros.get(centroId) : null;
  return null;
}
// EstoqueDestinos.centrosForaConsumo: ajuste de contagem e perdas.
async function centrosForaConsumo(db) {
  const fora = new Set([norm(AJUSTE), norm(PERDAS)]);
  const out = new Set();
  for (const r of await db.all("SELECT id, nome FROM estoque_centros")) {
    if (fora.has(norm(r.nome))) out.add(r.id);
  }
  return out;
}

// ------------------------------------------------------------------ regras da saída
// Estoque.regraTipo: material vai para projeto/centro; uso interno para centro
// de custo + linha da DRE; patrimônio não sai. Só na criação (sid null).
function regraTipo(item, vt, cid, cod, sid) {
  const tipo = tipoDe(item);
  if (sid !== null && sid !== undefined && sid !== 0) return;
  if (tipo === "PATRIMONIO") {
    throw new ApiError(`"${item.nome}" é patrimônio: não sai por requisição (fica em Patrimônio e só deprecia).`);
  }
  if (tipo === "USO_INTERNO" && vt !== null) {
    throw new ApiError(`"${item.nome}" é de uso interno: retire pela aba Uso interno, com centro de custo e linha da DRE.`);
  }
  if (tipo === "USO_INTERNO" && cid === null && cod === null) {
    throw new ApiError(`"${item.nome}" é de uso interno: escolha o centro de custo e a linha da DRE.`);
  }
}
// Estoque.linhaDre: codigo_dre numérico precisa existir no plano de contas.
async function linhaDre(db, d) {
  const c = s(d.codigo_dre).trim();
  const cod = c !== "" && /^\d+$/.test(c) ? Number(c) : null;
  if (cod !== null && !(await db.one("SELECT 1 AS ok FROM plano_contas WHERE codigo=$1", [cod]))) {
    throw new ApiError("Linha da DRE inválida.");
  }
  return cod;
}

// ------------------------------------------------------------------ consultas
async function itensLista(query) {
  const q = asMap(query);
  const busca = buscaDe(q);
  let its = await itensCalculados(poolDb);
  if (truthy(q.tipo)) its = its.filter((i) => i.tipo === s(q.tipo).trim().toUpperCase());
  if (truthy(q.categoria)) its = its.filter((i) => norm(i.categoria) === norm(q.categoria));
  if (truthy(q.status)) its = its.filter((i) => i.status === s(q.status).trim().toUpperCase());
  return its.filter((i) => casaCampos([i.nome, i.codigo, i.categoria], busca));
}

async function entradasListaDb(db, query) {
  const q = asMap(query);
  const busca = buscaDe(q);
  const args = [];
  let sql = `SELECT e.*, i.nome AS item, i.codigo AS item_codigo, i.categoria AS item_categoria
             FROM estoque_entradas e JOIN estoque_itens i ON i.id=e.item_id WHERE 1=1`;
  if (truthy(q.item_id)) { args.push(inteiro(q.item_id)); sql += ` AND e.item_id=$${args.length}`; }
  sql += " ORDER BY e.data DESC, e.id DESC";
  const linhas = await db.all(sql, args);
  const porItem = new Map();
  for (const e of linhas) {
    if (!porItem.has(e.item_id)) porItem.set(e.item_id, []);
    porItem.get(e.item_id).push(e);
  }
  const dup = new Set();
  for (const lista of porItem.values()) for (const id of duplicadasNF(lista)) dup.add(id);
  return linhas
    .map((e) => ({ ...e, valor: round2(num(e.qtd) * num(e.preco_unit)), nf_duplicada: dup.has(e.id) }))
    .filter((e) => casaCampos([e.item, e.item_codigo, e.item_categoria, e.fornecedor, e.nf], busca));
}
const entradasLista = (query) => entradasListaDb(poolDb, query);

// Estoque.saidas (+ marca nfe de Estoque.saidasComNfe quando comNfe).
async function saidasListaDb(db, query, comNfe) {
  const q = asMap(query);
  const busca = buscaDe(q);
  const args = [];
  let sql = `SELECT s.*, i.nome AS item, i.codigo AS item_codigo, i.categoria AS item_categoria, c.nome AS centro
             FROM estoque_saidas s JOIN estoque_itens i ON i.id=s.item_id
             LEFT JOIN estoque_centros c ON c.id=s.centro_id WHERE 1=1`;
  const proj = ou(q.projeto, q.destino);
  if (truthy(proj)) {
    const p = str(proj);
    const k = p.indexOf(":");
    const t = k >= 0 ? p.slice(0, k) : p;
    const r = k >= 0 ? p.slice(k + 1) : "";
    if (t === "centro") {
      args.push(toInt(r === "" ? "0" : r));
      sql += ` AND s.centro_id=$${args.length}`;
    } else {
      args.push(t, toInt(r === "" ? "0" : r));
      sql += ` AND s.vinc_tab=$${args.length - 1} AND s.vinc_ref=$${args.length}`;
    }
  }
  if (truthy(q.item_id)) { args.push(inteiro(q.item_id)); sql += ` AND s.item_id=$${args.length}`; }
  sql += " ORDER BY s.data DESC, s.id DESC";
  const devs = new Map();
  for (const r of await db.all("SELECT * FROM estoque_devolucoes ORDER BY data, id")) {
    if (!devs.has(r.saida_id)) devs.set(r.saida_id, []);
    devs.get(r.saida_id).push(r);
  }
  const mapas = await mapasRotulo(db);
  // ID do cliente (L001) do projeto de destino, para pesquisar a saída.
  const codPorProjeto = new Map();
  try {
    const { mapaCodigos } = require("./cliente-codigo");
    const mapa = await mapaCodigos(db.all.bind(db));
    for (const t of PROJ_TABS) {
      for (const r of await db.all(`SELECT id, cliente_id FROM ${t} WHERE cliente_id IS NOT NULL`)) {
        const c = mapa.get(Number(r.cliente_id));
        if (c) codPorProjeto.set(`${t}:${r.id}`, c);
      }
    }
  } catch { /* saídas seguem sem código */ }
  const nfe = comNfe ? await saidasNfe(db) : null;
  const out = [];
  for (const linha of await db.all(sql, args)) {
    const d = { ...linha };
    d.destino_rotulo = rotuloDe(mapas, d.vinc_tab, d.vinc_ref, d.centro_id);
    d.destino = truthy(d.vinc_tab) ? `${d.vinc_tab}:${str(d.vinc_ref)}`
      : truthy(d.centro_id) ? `centro:${d.centro_id}` : "";
    d.interno = truthy(d.codigo_dre);
    if (d.interno && !truthy(d.destino_rotulo)) d.destino_rotulo = d.centro_custos;
    const dv = devs.get(d.id) || [];
    d.devolucoes = dv;
    const devolvido = round4(dv.reduce((a, x) => a + num(x.qtd), 0));
    d.devolvido = devolvido;
    d.valor_liquido = round2(num(d.valor) - devolvido * num(d.custo_unit));
    if (nfe) d.nfe = nfe.has(Math.trunc(num(d.id)));
    const codCli = codPorProjeto.get(`${d.vinc_tab}:${d.vinc_ref}`);
    d.cliente_codigo = codCli ? codCli.codigo : null;
    d.cliente_codigo_legado = codCli ? codCli.legado : null;
    if (require("./cliente-codigo").casaCodigo(busca, d.cliente_codigo, d.cliente_codigo_legado) ||
        casaCampos([d.item, d.item_codigo, d.item_categoria, d.quem, d.destino_texto,
      d.destino_rotulo, d.cliente_codigo, d.centro, d.centro_custos, d.obs], busca)) out.push(d);
  }
  return out;
}
const saidasLista = (query, comNfe) => saidasListaDb(poolDb, query, comNfe);

// Estoque.opcoes
async function opcoes() {
  const proj = [];
  for (const t of PROJ_TABS) {
    const st = t === "instalacao" ? "status_projeto" : "status_fin";
    for (const r of await poolDb.all(
      `SELECT id, id_projeto, cliente, ${st} AS st FROM ${t} ORDER BY id DESC`)) {
      proj.push({ valor: `${t}:${r.id}`, rotulo: `${s(r.id_projeto)} ${s(r.cliente)}`.trim(),
        tipo: ROTULO_TAB[t], status: r.st });
    }
  }
  const centros = await poolDb.all(
    `SELECT c.*, p.nome AS linha_dre FROM estoque_centros c
     LEFT JOIN plano_contas p ON p.codigo=c.codigo_dre ORDER BY c.nome`);
  const cats = new Set();
  for (const r of await poolDb.all(
    "SELECT DISTINCT categoria FROM estoque_itens WHERE categoria IS NOT NULL")) cats.add(r.categoria);
  const ccs = new Set();
  for (const r of await poolDb.all("SELECT nome FROM centros_custo")) ccs.add(str(r.nome));
  for (const r of await poolDb.all(
    "SELECT DISTINCT centro_custos FROM estoque_saidas WHERE centro_custos IS NOT NULL")) {
    ccs.add(str(r.centro_custos));
  }
  return {
    projetos: proj,
    centros,
    categorias: [...cats].sort(),
    centros_custo: [...ccs].sort((a, b) => norm(a).localeCompare(norm(b))),
    plano: await poolDb.all("SELECT codigo, grupo, nome FROM plano_contas ORDER BY codigo"),
  };
}

// Estoque.painel
async function painel() {
  const hoje = hojeIso();
  const its = await itensCalculados(poolDb);
  const mes = hoje.slice(0, 7);
  let sMes = num((await poolDb.one(
    "SELECT COALESCE(SUM(valor),0) AS v FROM estoque_saidas WHERE substr(data,1,7)=$1", [mes])).v);
  sMes -= num((await poolDb.one(
    `SELECT COALESCE(SUM(d.qtd * COALESCE(s.custo_unit,0)),0) AS v FROM estoque_devolucoes d
     JOIN estoque_saidas s ON s.id=d.saida_id WHERE substr(d.data,1,7)=$1`, [mes])).v);
  const eMes = num((await poolDb.one(
    "SELECT COALESCE(SUM(qtd*preco_unit),0) AS v FROM estoque_entradas WHERE substr(data,1,7)=$1", [mes])).v);
  const cat = new Map();
  for (const i of its) {
    const k = truthy(i.categoria) ? str(i.categoria) : "SEM CATEGORIA";
    if (!cat.has(k)) cat.set(k, { categoria: k, itens: 0, valor: 0 });
    const c = cat.get(k);
    c.itens += 1;
    c.valor = round2(c.valor + num(i.valor));
  }
  const proj = new Map();
  for (const x of await saidasListaDb(poolDb, null, false)) {
    const k = truthy(x.destino_rotulo) ? str(x.destino_rotulo)
      : `(sem vínculo) ${s(x.destino_texto)}`.trim();
    if (!proj.has(k)) proj.set(k, { destino: k, vinculado: truthy(x.destino), valor: 0, qtd: 0 });
    const p = proj.get(k);
    p.valor = round2(p.valor + num(x.valor_liquido));
    p.qtd += 1;
  }
  let nSem = 0, vSem = 0;
  for (const x of await destinosLista()) {
    if (!x.vinculado) { nSem += 1; vSem += num(x.valor); }
  }
  const porTipo = {};
  for (const t of TIPOS) {
    porTipo[t] = round2(its.filter((i) => i.tipo === t).reduce((a, i) => a + num(i.valor), 0));
  }
  let nMat = 0, comprar = 0, zerados = 0, excesso = 0;
  const aComprar = [];
  for (const i of its) {
    if (i.tipo === "MATERIAL") nMat += 1;
    if (i.abaixo_min) { comprar += 1; if (aComprar.length < 60) aComprar.push(i); }
    if (i.zerado) zerados += 1;
    if (i.acima_max) excesso += 1;
  }
  const cats = [...cat.values()].sort((a, b) => b.valor - a.valor);
  const pd = [...proj.values()].sort((a, b) => b.valor - a.valor);
  return {
    valor_total: porTipo.MATERIAL, valor_uso_interno: porTipo.USO_INTERNO,
    valor_patrimonio: porTipo.PATRIMONIO, itens: nMat, comprar, zerados, excesso,
    saidas_mes: round2(sMes), entradas_mes: round2(eMes), categorias: cats,
    por_destino: pd.slice(0, 25),
    sem_vinculo: { destinos: nSem, valor: round2(vSem) }, a_comprar: aComprar,
  };
}

// ------------------------------------------------------------------ cadastros
// Estoque.salvarItem
async function salvarItem(body, id, quem, ip) {
  const d = asMap(body);
  const iid = idOuNull(id);
  try {
    return await transacao(async (ctx) => {
      const nome = s(d.nome).trim();
      if (nome === "") throw new ApiError("Informe o nome do item.");
      if (await ctx.one(
        "SELECT id FROM estoque_itens WHERE UPPER(TRIM(nome))=UPPER(TRIM($1)) AND id<>$2",
        [nome, iid || 0])) {
        throw new ApiError("Já existe um item com esse nome.");
      }
      const categoria = s(d.categoria).trim().toUpperCase();
      const atual = iid ? await ctx.one("SELECT * FROM estoque_itens WHERE id=$1", [iid]) : null;
      const tipo0 = "tipo" in d ? d.tipo : atual ? atual.tipo : null;
      let tipo = s(tipo0).trim().toUpperCase();
      if (tipo === "FERRAMENTA") tipo = "PATRIMONIO";
      if (tipo !== "" && !TIPOS.includes(tipo)) throw new ApiError("Tipo do produto inválido.");
      const unidade = "unidade" in d ? txtOuNulo(s(d.unidade).trim().toUpperCase())
        : atual ? atual.unidade : null;
      const forn0 = "fornecedor_id" in d ? d.fornecedor_id : atual ? atual.fornecedor_id : null;
      const fornN = Math.trunc(num(forn0));
      const forn = fornN !== 0 ? fornN : null;
      if (forn !== null && !(await ctx.one("SELECT 1 AS ok FROM estoque_fornecedores WHERE id=$1", [forn]))) {
        throw new ApiError("Fornecedor não encontrado.");
      }
      const vida0 = "vida_util_meses" in d ? d.vida_util_meses : atual ? atual.vida_util_meses : null;
      const vidaN = Math.trunc(num(vida0));
      const vida = vidaN !== 0 ? vidaN : null;
      if (vida !== null && !(vida >= 1 && vida <= 600)) {
        throw new ApiError("Vida útil inválida (em meses).");
      }
      const aq0 = "aquisicao" in d ? d.aquisicao : atual ? atual.aquisicao : null;
      const aquis = truthy(aq0) ? dataOk(aq0, "Data de aquisição") : null;
      const vals = [txtOuNulo(d.codigo), nome, categoria === "" ? null : categoria,
        num(d.minimo), num(d.maximo), num(d.saldo_inicial), num(d.custo_inicial),
        zeroFalso(d.ativo) ? 0 : 1, tipo === "" ? null : tipo, unidade, forn, vida, aquis];
      let novoId;
      if (iid) {
        await ctx.query(
          `UPDATE estoque_itens SET codigo=$1, nome=$2, categoria=$3, minimo=$4, maximo=$5,
           saldo_inicial=$6, custo_inicial=$7, ativo=$8, tipo=$9, unidade=$10, fornecedor_id=$11,
           vida_util_meses=$12, aquisicao=$13 WHERE id=$14`, [...vals, iid]);
        novoId = iid;
      } else {
        novoId = (await ctx.one(
          `INSERT INTO estoque_itens (codigo, nome, categoria, minimo, maximo, saldo_inicial,
           custo_inicial, ativo, tipo, unidade, fornecedor_id, vida_util_meses, aquisicao)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`, vals)).id;
      }
      const depois = await ctx.one("SELECT * FROM estoque_itens WHERE id=$1", [novoId]);
      if (atual || depois) {
        await registrarTrilha(ctx, quem, ip, iid ? "editar item" : "criar item",
          "estoque_itens", novoId, atual, depois);
      }
      return novoId;
    });
  } catch (e) {
    if (e && e.code === "23505") throw new ApiError("Já existe um item com esse nome.");
    throw e;
  }
}

// Estoque.excluirItem
async function excluirItem(id, quem, ip) {
  const iid = inteiro(id);
  await transacao(async (ctx) => {
    if (await ctx.one(
      `SELECT 1 AS ok FROM estoque_entradas WHERE item_id=$1
       UNION SELECT 1 FROM estoque_saidas WHERE item_id=$1 LIMIT 1`, [iid])) {
      throw new ApiError("Item com movimentação não pode ser excluído: desative-o.");
    }
    const antes = await ctx.one("SELECT * FROM estoque_itens WHERE id=$1", [iid]);
    await ctx.query("DELETE FROM estoque_itens WHERE id=$1", [iid]);
    if (antes) await registrarTrilha(ctx, quem, ip, "excluir item", "estoque_itens", iid, antes, null);
  });
}

// Estoque.salvarEntrada
async function salvarEntrada(body, id, quem, ip) {
  const d = asMap(body);
  const eid = idOuNull(id);
  return transacao(async (ctx) => {
    const itemId = inteiro(d.item_id);
    if (!(await ctx.one("SELECT 1 AS ok FROM estoque_itens WHERE id=$1", [itemId]))) {
      throw new ApiError("Escolha o item.");
    }
    const qtd = num(d.qtd), preco = num(d.preco_unit);
    if (qtd <= 0) throw new ApiError("Informe a quantidade comprada.");
    if (preco < 0) throw new ApiError("Preço inválido.");
    const vals = [dataOk(d.data), txtOuNulo(d.fornecedor), txtOuNulo(d.nf), itemId, qtd, preco];
    const antes = eid ? await ctx.one("SELECT * FROM estoque_entradas WHERE id=$1", [eid]) : null;
    let novoId;
    if (eid) {
      await ctx.query(
        `UPDATE estoque_entradas SET data=$1, fornecedor=$2, nf=$3, item_id=$4, qtd=$5,
         preco_unit=$6 WHERE id=$7`, [...vals, eid]);
      novoId = eid;
    } else {
      novoId = (await ctx.one(
        `INSERT INTO estoque_entradas (data, fornecedor, nf, item_id, qtd, preco_unit, origem, criado_em)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
        [...vals, txtOuNulo(d.origem) || "sistema", agoraTxt()])).id;
    }
    const depois = await ctx.one("SELECT * FROM estoque_entradas WHERE id=$1", [novoId]);
    if (antes || depois) {
      await registrarTrilha(ctx, quem, ip, eid ? "editar entrada" : "criar entrada",
        "estoque_entradas", novoId, antes, depois);
    }
    return novoId;
  });
}

// Estoque.excluirEntrada
async function excluirEntrada(id, quem, ip) {
  const eid = inteiro(id);
  await transacao(async (ctx) => {
    const antes = await ctx.one("SELECT * FROM estoque_entradas WHERE id=$1", [eid]);
    await ctx.query("DELETE FROM estoque_entradas WHERE id=$1", [eid]);
    if (antes) {
      await registrarTrilha(ctx, quem, ip, "excluir entrada", "estoque_entradas", eid, antes, null);
    }
  });
}

// ------------------------------------------------------------------ saídas / devoluções
// Estoque.salvarSaida. Sem opts.interno, a retirada exige projeto vendido
// (regra do Java aplicada na rota); com interno, aceita centro/DRE sem projeto
// (perdas, uso interno). Custo médio do dia congelado na saída; na edição,
// item e data iguais mantêm o custo gravado.
async function salvarSaidaCtx(ctx, body, id, quem, ip, opts) {
  const d = asMap(body);
  const sid = idOuNull(id);
  if (!(opts && opts.interno)) await exigirProjeto(ctx, d.destino);
  const itemId = inteiro(d.item_id);
  const item = await ctx.one("SELECT * FROM estoque_itens WHERE id=$1", [itemId]);
  if (!item) throw new ApiError("Escolha o item.");
  const qtd = num(d.qtd);
  if (qtd <= 0) throw new ApiError("Informe a quantidade retirada.");
  const data = dataOk(d.data);
  const dd = await resolverDestino(ctx, d.destino);
  const vt = dd.vinc_tab, vr = dd.vinc_ref, cid = dd.centro_id;
  const cod = !(vt !== null || cid !== null) ? await linhaDre(ctx, d) : null;
  const cc = cod !== null ? txtOuNulo(d.centro_custos) : null;
  const emp = cod !== null ? normEmpresa(d.empresa, "ILUMINAR") : null;
  if (cod !== null && cc === null) throw new ApiError("Escolha o centro de custo.");
  regraTipo(item, vt, cid, cod, sid);
  let texto = txtOuNulo(d.destino_texto);
  if (texto === null) texto = truthy(dd.rotulo) ? dd.rotulo : cc;
  const entradas = (await entradasPorItem(ctx)).get(itemId) || [];
  let custo = custoNoDia(item, entradas, data);
  let ant = null;
  if (sid) {
    ant = await ctx.one("SELECT * FROM estoque_saidas WHERE id=$1", [sid]);
    if (!ant) throw new ApiError("Requisição não encontrada.");
    const dev = num((await ctx.one(
      "SELECT SUM(qtd) AS v FROM estoque_devolucoes WHERE saida_id=$1", [sid])).v);
    if (qtd < dev - 1e-9) {
      throw new ApiError(
        `Já foram devolvidas ${g(dev)} unidades desta requisição: a quantidade não pode ficar menor.`);
    }
    if (ant.item_id === itemId && ant.data === data && ant.custo_unit !== null &&
        ant.custo_unit !== undefined) {
      custo = num(ant.custo_unit);
    }
  }
  // Saldo negativo continua permitido, mas so com confirmacao explicita
  // (o front ja confirma; quem chama a API por fora nao fura mais o aviso).
  if (!(opts && opts.interno) && d.confirmar_negativo !== true) {
    const somas = await ctx.one(
      "SELECT (SELECT COALESCE(SUM(qtd),0) FROM estoque_entradas WHERE item_id=$1) AS ent, " +
      "(SELECT COALESCE(SUM(qtd),0) FROM estoque_saidas WHERE item_id=$1) AS sai, " +
      "(SELECT COALESCE(SUM(dv.qtd),0) FROM estoque_devolucoes dv JOIN estoque_saidas s ON s.id=dv.saida_id WHERE s.item_id=$1) AS dev",
      [itemId]);
    const saldo = num(item.saldo_inicial) + num(somas.ent) - (num(somas.sai) - num(somas.dev));
    const projetado = saldo - qtd + (ant && ant.item_id === itemId ? num(ant.qtd) : 0);
    if (projetado < -1e-9) {
      throw new ApiError(
        `Saldo negativo: "${item.nome}" tem saldo ${saldo} e a retirada de ${qtd} deixaria ${projetado}. ` +
        "Confirme para lançar assim mesmo.");
    }
  }
  const motivo = "motivo" in d ? txtOuNulo(d.motivo) : ant ? ant.motivo : null;
  const origem = "origem" in d && txtOuNulo(d.origem) ? txtOuNulo(d.origem)
    : ant ? ant.origem : "sistema";
  const vals = [data, txtOuNulo(d.quem), texto, itemId, qtd, custo, round2(qtd * custo),
    vt, vr, cid, txtOuNulo(d.obs), cod, cc, emp, motivo, origem];
  let novoId;
  if (sid) {
    await ctx.query(
      `UPDATE estoque_saidas SET data=$1, quem=$2, destino_texto=$3, item_id=$4, qtd=$5,
       custo_unit=$6, valor=$7, vinc_tab=$8, vinc_ref=$9, centro_id=$10, obs=$11, codigo_dre=$12,
       centro_custos=$13, empresa=$14, motivo=$15, origem=$16 WHERE id=$17`, [...vals, sid]);
    novoId = sid;
  } else {
    novoId = (await ctx.one(
      `INSERT INTO estoque_saidas (data, quem, destino_texto, item_id, qtd, custo_unit, valor,
       vinc_tab, vinc_ref, centro_id, obs, codigo_dre, centro_custos, empresa, motivo, origem,
       criado_em, lancado_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
      [...vals, agoraTxt(), quem || null])).id;
  }
  const depois = await ctx.one("SELECT * FROM estoque_saidas WHERE id=$1", [novoId]);
  await registrarTrilha(ctx, quem, ip, sid ? "editar saída" : "criar saída",
    "estoque_saidas", novoId, ant, depois);
  await sincronizarProjetos(ctx);
  return novoId;
}
const salvarSaida = (body, id, quem, ip, opts) =>
  transacao((ctx) => salvarSaidaCtx(ctx, body, id, quem, ip, opts));

// Estoque.devolver: volta pelo mesmo custo da retirada; a conferência do
// restante vai no próprio INSERT (atômica, como no Java).
async function devolverCtx(ctx, body, quem, ip) {
  const d = asMap(body);
  const saida = await ctx.one("SELECT * FROM estoque_saidas WHERE id=$1", [inteiro(d.saida_id)]);
  if (!saida) throw new ApiError("Requisição não encontrada.");
  const qtd = num(d.qtd);
  const ja = num((await ctx.one(
    "SELECT SUM(qtd) AS v FROM estoque_devolucoes WHERE saida_id=$1", [saida.id])).v);
  const resta = round4(num(saida.qtd) - ja);
  if (qtd <= 0) throw new ApiError("Informe a quantidade devolvida.");
  if (qtd > resta + 1e-9) {
    throw new ApiError(`Só restam ${g(resta)} unidades desta requisição para devolver.`);
  }
  const data = dataOk(ou(d.data, hojeIso()), "Data da devolução");
  if (data < String(saida.data)) {
    throw new ApiError("A devolução não pode ser antes da retirada.");
  }
  const inserida = await ctx.one(
    `INSERT INTO estoque_devolucoes (saida_id, data, qtd, quem, obs, criado_em, lancado_por)
     SELECT CAST($1 AS BIGINT), CAST($2 AS TEXT), CAST($3 AS DOUBLE PRECISION), CAST($4 AS TEXT),
            CAST($5 AS TEXT), CAST($6 AS TEXT), CAST($7 AS TEXT)
     WHERE (SELECT COALESCE(SUM(qtd), 0) FROM estoque_devolucoes WHERE saida_id=$8)
             + CAST($9 AS DOUBLE PRECISION)
           <= (SELECT qtd FROM estoque_saidas WHERE id=$10) + 1e-9
     RETURNING id`,
    [saida.id, data, qtd, txtOuNulo(d.quem), txtOuNulo(d.obs), agoraTxt(), quem || null,
     saida.id, qtd, saida.id]);
  if (!inserida) {
    const ja2 = num((await ctx.one(
      "SELECT SUM(qtd) AS v FROM estoque_devolucoes WHERE saida_id=$1", [saida.id])).v);
    throw new ApiError(
      `Só restam ${g(round4(num(saida.qtd) - ja2))} unidades desta requisição para devolver.`);
  }
  const depois = await ctx.one("SELECT * FROM estoque_devolucoes WHERE id=$1", [inserida.id]);
  await registrarTrilha(ctx, quem, ip, "criar devolução", "estoque_devolucoes",
    inserida.id, null, depois);
  await sincronizarProjetos(ctx);
  return inserida.id;
}
const devolver = (body, quem, ip) => transacao((ctx) => devolverCtx(ctx, body, quem, ip));

// Estoque.excluirDevolucao / excluirSaida
async function excluirDevolucao(id, quem, ip) {
  const did = inteiro(id);
  await transacao(async (ctx) => {
    const antes = await ctx.one("SELECT * FROM estoque_devolucoes WHERE id=$1", [did]);
    await ctx.query("DELETE FROM estoque_devolucoes WHERE id=$1", [did]);
    if (antes) {
      await registrarTrilha(ctx, quem, ip, "excluir devolução", "estoque_devolucoes", did, antes, null);
    }
    await sincronizarProjetos(ctx);
  });
}
async function excluirSaida(id, quem, ip) {
  const sid = inteiro(id);
  await transacao(async (ctx) => {
    const antes = await ctx.one("SELECT * FROM estoque_saidas WHERE id=$1", [sid]);
    await ctx.query("DELETE FROM estoque_devolucoes WHERE saida_id=$1", [sid]);
    await ctx.query("DELETE FROM estoque_saidas WHERE id=$1", [sid]);
    if (antes) {
      await registrarTrilha(ctx, quem, ip, "excluir saída", "estoque_saidas", sid, antes, null);
    }
    await sincronizarProjetos(ctx);
  });
}

// ------------------------------------------------------------------ lotes, contagem, mín/máx
// Estoque.itensLote: valida a lista inteira antes de gravar qualquer linha.
async function itensLote(ctx, itens) {
  const out = [];
  let i = 0;
  for (const o of asList(itens)) {
    i += 1;
    const x = asMap(o);
    const iid = inteiro(x.item_id);
    const qtd = num(x.qtd);
    const it = await ctx.one("SELECT * FROM estoque_itens WHERE id=$1", [iid]);
    if (!it) throw new ApiError(`Item ${i}: escolha o item.`);
    if (qtd <= 0) throw new ApiError(`"${it.nome}": informe a quantidade.`);
    out.push({ iid, qtd, item: it });
  }
  if (!out.length) throw new ApiError("Adicione pelo menos um item.");
  return out;
}

// Estoque.loteSaidas (+ exigirProjeto da rota): vários itens, mesmo destino/pessoa.
async function loteSaidas(body, quem, ip) {
  const d = asMap(body);
  return transacao(async (ctx) => {
    await exigirProjeto(ctx, d.destino);
    const itens = await itensLote(ctx, d.itens);
    const data = dataOk(ou(d.data, hojeIso()));
    const dd = await resolverDestino(ctx, d.destino);
    const cod = !(dd.vinc_tab !== null || dd.centro_id !== null) ? await linhaDre(ctx, d) : null;
    for (const l of itens) regraTipo(l.item, dd.vinc_tab, dd.centro_id, cod, null);
    const ids = [];
    for (const l of itens) {
      ids.push(await salvarSaidaCtx(ctx, {
        data, quem: d.quem, destino: d.destino, obs: d.obs, item_id: l.iid, qtd: l.qtd,
        codigo_dre: d.codigo_dre, centro_custos: d.centro_custos, empresa: d.empresa,
        confirmar_negativo: d.confirmar_negativo === true,
      }, null, quem, ip, null));
    }
    const marcas = ids.map((_, i) => `$${i + 1}`).join(",");
    const total = num((await ctx.one(
      `SELECT COALESCE(SUM(valor),0) AS v FROM estoque_saidas WHERE id IN (${marcas})`, ids)).v);
    return { lancadas: ids.length, total: round2(total), ids };
  });
}

// Estoque.contagem: diferença para o saldo vira ajuste datado (sobra = entrada
// pelo custo médio; falta = saída para o centro de ajuste).
async function contagem(body, quem, ip) {
  const d = asMap(body);
  const data = dataOk(ou(d.data, hojeIso()));
  const quemContou = txtOuNulo(d.quem);
  return transacao(async (ctx) => {
    const saldos = porId(await itensCalculados(ctx));
    const ajustes = [];
    let contados = 0;
    for (const o of asList(d.itens)) {
      const x = asMap(o);
      if (x.contado === null || x.contado === undefined || x.contado === "") continue;
      contados += 1;
      const it = saldos.get(inteiro(x.item_id));
      if (!it) throw new ApiError("Item não encontrado.");
      const contado = num(x.contado);
      if (contado < 0) {
        throw new ApiError(`"${it.nome}": a quantidade contada não pode ser negativa.`);
      }
      const dif = round4(contado - num(it.saldo));
      if (Math.abs(dif) > 1e-6) ajustes.push({ it, dif });
    }
    if (contados === 0) {
      throw new ApiError("Informe a quantidade contada de pelo menos um item.");
    }
    if (!ajustes.length) return { ajustados: 0, sobras: 0, faltas: 0, valor: 0 };
    const centro = await centroEspecial(ctx, AJUSTE, null);
    const entradas = await entradasPorItem(ctx);
    let valor = 0, sobras = 0, faltas = 0;
    for (const { it, dif } of ajustes) {
      const saldo = num(it.saldo);
      const obs = `Contagem de ${br(data)}: sistema ${g(saldo)}, contado ${g(saldo + dif)}`;
      if (dif > 0) {
        sobras += 1;
        const nova = await ctx.one(
          `INSERT INTO estoque_entradas (data, fornecedor, nf, item_id, qtd, preco_unit, origem, criado_em)
           VALUES ($1,$2,$3,$4,$5,$6,'sistema',$7) RETURNING id`,
          [data, AJUSTE, null, it.id, dif, num(it.custo_medio), agoraTxt()]);
        await registrarTrilha(ctx, quem, ip, "ajuste de contagem (sobra)", "estoque_entradas",
          nova.id, null, { item_id: it.id, nome: it.nome, data, qtd: dif, obs });
      } else {
        faltas += 1;
        const custo = custoNoDia(it, entradas.get(it.id) || [], data);
        const nova = await ctx.one(
          `INSERT INTO estoque_saidas (data, quem, destino_texto, item_id, qtd, custo_unit, valor,
           vinc_tab, vinc_ref, centro_id, obs, origem, criado_em, lancado_por)
           VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,NULL,$8,$9,'sistema',$10,$11) RETURNING id`,
          [data, quemContou, AJUSTE, it.id, -dif, custo, round2(-dif * custo),
           centro.id, obs, agoraTxt(), quem || null]);
        await registrarTrilha(ctx, quem, ip, "ajuste de contagem (falta)", "estoque_saidas",
          nova.id, null, { item_id: it.id, nome: it.nome, data, qtd: -dif, obs });
      }
      valor += dif * num(it.custo_medio);
    }
    return { ajustados: ajustes.length, sobras, faltas, valor: round2(valor) };
  });
}

// Estoque.aplicarMinmax: [{id, minimo, maximo}] de uma vez (body.lista ou lista).
async function aplicarMinmax(body, quem, ip) {
  const lista = Array.isArray(body) ? body : asList(asMap(body).lista);
  return transacao(async (ctx) => {
    let alterados = 0;
    for (const o of lista) {
      const x = asMap(o);
      const mn = num(x.minimo), mx = num(x.maximo);
      if (mn < 0 || mx < 0 || (mx !== 0 && mn > mx)) {
        throw new ApiError("Mínimo e máximo inválidos.");
      }
      const iid = inteiro(x.id);
      const antes = await ctx.one(
        "SELECT id, nome, minimo, maximo FROM estoque_itens WHERE id=$1", [iid]);
      const r = await ctx.query(
        "UPDATE estoque_itens SET minimo=$1, maximo=$2 WHERE id=$3", [mn, mx, iid]);
      alterados += r.rowCount || 0;
      if (antes && r.rowCount) {
        await registrarTrilha(ctx, quem, ip, "aplicar mínimo/máximo", "estoque_itens", iid,
          { minimo: antes.minimo, maximo: antes.maximo }, { minimo: mn, maximo: mx });
      }
    }
    return { alterados };
  });
}

// ------------------------------------------------------------------ destinos e centros
// EstoqueDestinos.destinos: textos agrupados com o vínculo atual e sugestão.
async function destinosLista() {
  const out = new Map();
  for (const linha of await poolDb.all(
    `SELECT destino_texto, vinc_tab, vinc_ref, centro_id,
            valor - COALESCE((SELECT SUM(d.qtd) FROM estoque_devolucoes d
                              WHERE d.saida_id=estoque_saidas.id), 0) * COALESCE(custo_unit, 0) AS valor
     FROM estoque_saidas WHERE codigo_dre IS NULL`)) {
    let ch = norm(linha.destino_texto);
    if (ch === "") ch = "(SEM DESTINO)";
    if (!out.has(ch)) {
      out.set(ch, { chave: ch, texto: ou(linha.destino_texto, "(sem destino)"), qtd: 0, valor: 0,
        vinc_tab: linha.vinc_tab, vinc_ref: linha.vinc_ref, centro_id: linha.centro_id });
    }
    const x = out.get(ch);
    x.qtd += 1;
    x.valor = round2(x.valor + num(linha.valor));
  }
  const lista = [...out.values()];
  const projetos = await projetosSugestao(poolDb);
  const mapas = await mapasRotulo(poolDb);
  for (const x of lista) {
    x.vinculado = truthy(x.vinc_tab) || truthy(x.centro_id);
    x.sugestao = x.vinculado ? null : sugerir(x.texto, projetos);
    x.destino = truthy(x.vinc_tab) ? `${x.vinc_tab}:${str(x.vinc_ref)}`
      : truthy(x.centro_id) ? `centro:${x.centro_id}` : "";
    x.rotulo = rotuloDe(mapas, x.vinc_tab, x.vinc_ref, x.centro_id);
  }
  lista.sort((a, b) => (a.vinculado === b.vinculado ? b.valor - a.valor : a.vinculado ? 1 : -1));
  return lista;
}

// EstoqueDestinos.vincularDestino (body {chave, destino} ou {lista:[...]}).
async function vincularDestinos(body, quem, ip) {
  const d = asMap(body);
  const lista = truthy(d.lista) ? asList(d.lista) : [d];
  await transacao(async (ctx) => {
    for (const o of lista) {
      const it = asMap(o);
      const dd = await resolverDestino(ctx, it.destino);
      const chave = norm(it.chave);
      const textos = [];
      const vistos = new Set();
      for (const r of await ctx.all("SELECT DISTINCT destino_texto FROM estoque_saidas")) {
        if (norm(r.destino_texto) === chave && !vistos.has(r.destino_texto)) {
          vistos.add(r.destino_texto);
          textos.push(r.destino_texto);
        }
      }
      const antes = await ctx.one("SELECT * FROM estoque_destinos WHERE chave=$1", [chave]);
      await ctx.query(
        `INSERT INTO estoque_destinos (chave, texto, vinc_tab, vinc_ref, centro_id)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (chave) DO UPDATE SET vinc_tab=EXCLUDED.vinc_tab,
           vinc_ref=EXCLUDED.vinc_ref, centro_id=EXCLUDED.centro_id`,
        [chave, textos.length ? textos[0] : chave, dd.vinc_tab, dd.vinc_ref, dd.centro_id]);
      for (const t of textos) {
        await ctx.query(
          `UPDATE estoque_saidas SET vinc_tab=$1, vinc_ref=$2, centro_id=$3
           WHERE destino_texto IS NOT DISTINCT FROM CAST($4 AS TEXT)`,
          [dd.vinc_tab, dd.vinc_ref, dd.centro_id, t]);
      }
      await registrarTrilha(ctx, quem, ip, "vincular destino", "estoque_destinos", chave, antes,
        { chave, texto: textos.length ? textos[0] : chave, vinc_tab: dd.vinc_tab,
          vinc_ref: dd.vinc_ref, centro_id: dd.centro_id });
    }
    await sincronizarProjetos(ctx);
  });
  return destinosLista();
}

// EstoqueDestinos.salvarCentro
async function salvarCentro(body, id, quem, ip) {
  const d = asMap(body);
  const cid = idOuNull(id);
  try {
    return await transacao(async (ctx) => {
      const nome = s(d.nome).trim();
      if (nome === "") throw new ApiError("Informe o nome do centro de custo.");
      const c = s(d.codigo_dre);
      const cod = /^\d+$/.test(c) ? Number(c) : null;
      if (cod !== null && !(await ctx.one("SELECT 1 AS ok FROM plano_contas WHERE codigo=$1", [cod]))) {
        throw new ApiError("Linha da DRE inválida.");
      }
      const emp = normEmpresa(d.empresa, "ILUMINAR");
      if (await ctx.one("SELECT 1 AS ok FROM estoque_centros WHERE nome=$1 AND id<>$2",
          [nome, cid || 0])) {
        throw new ApiError("Já existe um centro com esse nome.");
      }
      const antes = cid ? await ctx.one("SELECT * FROM estoque_centros WHERE id=$1", [cid]) : null;
      let novoId;
      if (cid) {
        await ctx.query(
          "UPDATE estoque_centros SET nome=$1, codigo_dre=$2, empresa=$3, ativo=$4 WHERE id=$5",
          [nome, cod, emp, zeroFalso(d.ativo) ? 0 : 1, cid]);
        novoId = cid;
      } else {
        novoId = (await ctx.one(
          "INSERT INTO estoque_centros (nome, codigo_dre, empresa) VALUES ($1,$2,$3) RETURNING id",
          [nome, cod, emp])).id;
      }
      const depois = await ctx.one("SELECT * FROM estoque_centros WHERE id=$1", [novoId]);
      if (antes || depois) {
        await registrarTrilha(ctx, quem, ip, cid ? "editar centro" : "criar centro",
          "estoque_centros", novoId, antes, depois);
      }
      return novoId;
    });
  } catch (e) {
    if (e && e.code === "23505") throw new ApiError("Já existe um centro com esse nome.");
    throw e;
  }
}

// ------------------------------------------------------------------ requisição (pessoas / devolução em lote)
// EstoqueRequisicao.pessoasAtivas
async function pessoasAtivas() {
  const hoje = hojeIso();
  const nomes = [];
  for (const r of await poolDb.all(
    "SELECT nome, desligamento FROM funcionarios WHERE COALESCE(ativo, 1)<>0")) {
    if (!truthy(r.desligamento) || str(r.desligamento) > hoje) nomes.push(r.nome);
  }
  for (const [tabela, onde] of [["terceiros", "COALESCE(ativo, 1)<>0"],
      ["bonus_participantes", "COALESCE(ativo, 1)<>0 AND papel='terceiro'"]]) {
    try {
      for (const r of await poolDb.all(`SELECT nome FROM ${tabela} WHERE ${onde}`)) nomes.push(r.nome);
    } catch { /* banco antigo sem a tabela */ }
  }
  const titulo = (v) => s(v).split(/\s+/).filter(Boolean)
    .map((p) => p.slice(0, 1).toUpperCase() + p.slice(1).toLowerCase()).join(" ");
  const partes = new Map();
  for (const n of nomes) {
    const t = titulo(n);
    if (t === "") continue;
    const p = t.split(" ");
    const chave = norm(p.join(" "));
    if (!partes.has(chave)) partes.set(chave, p);
  }
  const contagem = new Map();
  for (const p of partes.values()) contagem.set(norm(p[0]), (contagem.get(norm(p[0])) || 0) + 1);
  const out = new Set();
  for (const p of partes.values()) {
    out.add(contagem.get(norm(p[0])) === 1 || p.length === 1 ? p[0] : `${p[0]} ${p[1]}`);
  }
  return [...out].sort((a, b) => norm(a).localeCompare(norm(b)));
}

// EstoqueRequisicao.devolverLote: devolve vários produtos de um projeto de uma
// vez, das retiradas mais recentes para as mais antigas (sem as baixas de NF-e).
async function devolverLote(body, quem, ip) {
  const d = asMap(body);
  return transacao(async (ctx) => {
    const destino = s(d.destino);
    const k = destino.indexOf(":");
    const ref = k >= 0 ? destino.slice(k + 1) : "";
    if (ref === "") throw new ApiError("Escolha o projeto.");
    const data = dataOk(ou(d.data, hojeIso()), "Data da devolução");
    const nfe = await saidasNfe(ctx);
    const todas = (await saidasListaDb(ctx, null, false))
      .filter((x) => destino === x.destino && !nfe.has(Math.trunc(num(x.id))));
    todas.sort((a, b) => String(b.data).localeCompare(String(a.data)) || num(b.id) - num(a.id));
    const plano = [];
    for (const o of asList(d.itens)) {
      const x = asMap(o);
      const iid = Math.trunc(num(x.item_id));
      const qtd = round4(num(x.qtd));
      if (qtd <= 0) continue;
      const lst = [];
      let soma = 0;
      for (const linha of todas) {
        const resta = num(linha.qtd) - num(linha.devolvido);
        if (Math.trunc(num(linha.item_id)) === iid && String(linha.data) <= data && resta > 1e-9) {
          lst.push(linha);
          soma += resta;
        }
      }
      const disp = round4(soma);
      if (!lst.length || qtd > disp + 1e-9) {
        let nome = "produto";
        if (lst.length) nome = lst[0].item;
        else {
          const achada = todas.find((linha) => Math.trunc(num(linha.item_id)) === iid);
          if (achada) nome = achada.item;
        }
        throw new ApiError(`"${nome}": só ${g(disp)} podem voltar deste projeto até ${br(data)}.`);
      }
      let falta = qtd;
      for (const linha of lst) {
        const q = round4(Math.min(falta, num(linha.qtd) - num(linha.devolvido)));
        if (q > 0) { plano.push({ saida: linha, qtd: q }); falta = round4(falta - q); }
        if (falta <= 1e-9) break;
      }
    }
    if (!plano.length) throw new ApiError("Informe a quantidade de pelo menos um produto.");
    let valor = 0;
    for (const p of plano) {
      await devolverCtx(ctx, { saida_id: p.saida.id, qtd: p.qtd, data, quem: d.quem, obs: d.obs },
        quem, ip);
      valor += p.qtd * num(p.saida.custo_unit);
    }
    return { devolucoes: plano.length, valor: round2(valor) };
  });
}

// ------------------------------------------------------------------ relatórios
// EstoqueRelatorios.reposicao: consumo médio de 90 dias, cobertura, quanto
// comprar, sugestões de mín/máx e parados.
async function reposicao() {
  const hoje = hojeIso();
  const lim = somarDias(hoje, -DIAS_CONSUMO);
  const fora = await centrosForaConsumo(poolDb);
  const cons = new Map(), ultS = new Map();
  for (const linha of await poolDb.all(
    `SELECT s.item_id, s.data, s.qtd, s.centro_id,
            COALESCE((SELECT SUM(d.qtd) FROM estoque_devolucoes d WHERE d.saida_id=s.id),0) AS dev
     FROM estoque_saidas s`)) {
    if (linha.centro_id !== null && linha.centro_id !== undefined && fora.has(linha.centro_id)) continue;
    const data = String(linha.data);
    if (data >= lim) cons.set(linha.item_id, (cons.get(linha.item_id) || 0) + num(linha.qtd) - num(linha.dev));
    if (data > (ultS.get(linha.item_id) || "")) ultS.set(linha.item_id, data);
  }
  const ultC = new Map();
  for (const e of await poolDb.all(
    "SELECT item_id, data, fornecedor, preco_unit FROM estoque_entradas ORDER BY data, id")) {
    if (!nomeFora(e.fornecedor)) {
      ultC.set(e.item_id, { data: e.data, fornecedor: e.fornecedor, preco: num(e.preco_unit) });
    }
  }
  const comprar = [], sugestoes = [], parados = [];
  for (const i of await itensCalculados(poolDb)) {
    if (i.ativo === 0) continue;
    const mes = (cons.get(i.id) || 0) / (DIAS_CONSUMO / 30);
    const saldo = num(i.saldo), mn = num(i.minimo), mx = num(i.maximo);
    let cob = null;
    if (mes > 0) cob = saldo > 0 ? round(saldo / (mes / 30), 0) : 0;
    const uc = ultC.get(i.id);
    const preco = uc && uc.preco > 0 ? uc.preco : num(i.custo_medio);
    const base = { id: i.id, codigo: i.codigo, nome: i.nome, categoria: i.categoria, saldo,
      minimo: mn, maximo: mx, consumo_mes: round2(mes), cobertura_dias: cob,
      ultima_saida: ultS.get(i.id) || null, fornecedor: uc ? uc.fornecedor : null,
      ultima_compra: uc ? uc.data : null, preco: round4(preco), custo_medio: i.custo_medio,
      valor: i.valor };
    if ((mn > 0 && saldo < mn) || (cob !== null && cob < DIAS_ALERTA)) {
      const alvo = mx > 0 ? mx : Math.ceil((mes * DIAS_MAX) / 30);
      const qtd = Math.max(Math.ceil(alvo - Math.max(saldo, 0)), 0);
      if (qtd > 0) {
        comprar.push({ ...base, comprar: qtd, total: round2(qtd * preco),
          motivo: mn > 0 && saldo < mn ? "abaixo do mínimo" : `saldo para ${cob} dia(s)` });
      }
    }
    if (mes > 0 && (mn <= 0 || mx <= 0)) {
      sugestoes.push({ ...base,
        min_sugerido: mn > 0 ? mn : Math.max(Math.ceil((mes * DIAS_MIN) / 30), 1),
        max_sugerido: mx > 0 ? mx : Math.max(Math.ceil((mes * DIAS_MAX) / 30), 1) });
    }
    if (saldo > 0 && (ultS.get(i.id) || "") < lim) parados.push(base);
  }
  comprar.sort((a, b) => b.total - a.total);
  sugestoes.sort((a, b) => b.consumo_mes * num(b.custo_medio) - a.consumo_mes * num(a.custo_medio));
  parados.sort((a, b) => num(b.valor) - num(a.valor));
  return {
    comprar, sugestoes, parados,
    regras: { consumo_dias: DIAS_CONSUMO, min_dias: DIAS_MIN, max_dias: DIAS_MAX, alerta_dias: DIAS_ALERTA },
    total: round2(comprar.reduce((a, x) => a + x.total, 0)),
    parados_valor: round2(parados.reduce((a, x) => a + num(x.valor), 0)),
  };
}

// EstoqueProdutos.detalhe
async function produtoDetalhe(id) {
  const iid = inteiro(id);
  const it = porId(await itensCalculados(poolDb)).get(iid);
  if (!it) throw new ApiError("Produto não encontrado.");
  const compras = await poolDb.all(
    `SELECT id, data, fornecedor, nf, qtd, preco_unit, origem FROM estoque_entradas
     WHERE item_id=$1 ORDER BY data DESC, id DESC`, [iid]);
  const porForn = new Map();
  for (const e of compras) {
    if (nomeFora(e.fornecedor) || nomeForaForn(e.fornecedor)) continue;
    const k = ou(e.fornecedor, "(sem fornecedor)");
    const chave = norm(k);
    if (!porForn.has(chave)) {
      let fornecedorId = null;
      try {
        const lig = await poolDb.one(
          "SELECT fornecedor_id FROM estoque_forn_nomes WHERE nome=$1", [chave]);
        fornecedorId = lig ? lig.fornecedor_id : null;
      } catch { /* banco antigo sem a tabela de vínculos */ }
      porForn.set(chave, { fornecedor: k, fornecedor_id: fornecedorId, compras: 0, qtd: 0,
        valor: 0, ultima: e.data, ultimo_preco: num(e.preco_unit), menor_preco: null });
    }
    const x = porForn.get(chave);
    x.compras += 1;
    x.qtd += num(e.qtd);
    x.valor = round2(x.valor + num(e.qtd) * num(e.preco_unit));
    const p = num(e.preco_unit);
    if (p > 0 && (x.menor_preco === null || p < x.menor_preco)) x.menor_preco = p;
  }
  const ult = compras.find((c) => !nomeForaForn(c.fornecedor)) || null;
  let fiscal = {};
  try {
    const fp = await poolDb.one("SELECT dados FROM fiscal_produtos WHERE item_id=$1", [iid]);
    if (fp && truthy(fp.dados)) {
      fiscal = asMap(typeof fp.dados === "string" ? JSON.parse(fp.dados) : fp.dados);
    }
  } catch { fiscal = {}; }
  const pref = truthy(it.fornecedor_id)
    ? await poolDb.one("SELECT id, nome, cnpj FROM estoque_fornecedores WHERE id=$1", [it.fornecedor_id])
    : null;
  const saidas = await poolDb.one(
    "SELECT COUNT(*) AS n, MAX(data) AS ult FROM estoque_saidas WHERE item_id=$1", [iid]);
  const pf = [...porForn.values()].sort((a, b) => s(b.ultima).localeCompare(s(a.ultima)));
  return {
    ...it,
    compras: compras.slice(0, 60),
    por_fornecedor: pf,
    ultimo_preco: ult ? num(ult.preco_unit) : null,
    ultima_compra: ult ? ult.data : null,
    ultimo_fornecedor: ult ? ult.fornecedor : null,
    ncm: fiscal.ncm !== undefined ? fiscal.ncm : null,
    fiscal_descricao: fiscal.descricao !== undefined ? fiscal.descricao : null,
    fornecedor: pref || null,
    retiradas: saidas ? saidas.n : 0,
    ultima_saida: saidas ? saidas.ult : null,
  };
}

// EstoqueProdutos.curvaAbc: só MATERIAL; retiradas para instalação/manutenção
// e do centro "Projetos antigos", menos devoluções; A até 80%, B até 95%.
async function curvaAbc(query) {
  const q = asMap(query);
  const hoje = hojeIso();
  const normData = (v, padrao) => {
    if (!truthy(v)) return padrao;
    const d = parseDate(v);
    if (!d) throw new ApiError(`Invalid isoformat string: '${str(v)}'`);
    return d;
  };
  const ate = normData(ou(q.ate, ou(q.fim, q.data_fim)), hoje);
  const de = normData(ou(q.de, ou(q.inicio, q.data_inicio)), somarDias(hoje, -182));
  const its = new Map();
  for (const i of await itensCalculados(poolDb)) {
    if (i.ativo !== 0 || num(i.saldo) > 0) its.set(i.id, i);
  }
  const antigos = new Set();
  for (const r of await poolDb.all("SELECT id, nome FROM estoque_centros")) {
    if (norm(r.nome) === "PROJETOS ANTIGOS") antigos.add(r.id);
  }
  const mov = new Map(); // item_id -> [qtd, valor, retiradas, instalacao, manutencao]
  for (const linha of await poolDb.all(
    `SELECT s.item_id, s.qtd, s.valor, s.vinc_tab, s.centro_id, s.custo_unit,
            COALESCE((SELECT SUM(d.qtd) FROM estoque_devolucoes d WHERE d.saida_id=s.id),0) AS dev
     FROM estoque_saidas s WHERE s.data>=$1 AND s.data<=$2`, [de, ate])) {
    const vt = linha.vinc_tab;
    if (vt !== "instalacao" && vt !== "manutencao" &&
        !(linha.centro_id !== null && linha.centro_id !== undefined && antigos.has(linha.centro_id))) continue;
    const it = its.get(linha.item_id);
    if (!it || !deGiro(it)) continue;
    if (!mov.has(linha.item_id)) mov.set(linha.item_id, [0, 0, 0, 0, 0]);
    const x = mov.get(linha.item_id);
    const qtd = num(linha.qtd) - num(linha.dev);
    const v = num(linha.valor) - num(linha.dev) * num(linha.custo_unit);
    x[0] += qtd;
    x[1] += v;
    x[2] += 1;
    x[vt === "manutencao" ? 4 : 3] += v;
  }
  const dias = Math.max(diffDias(de, ate) + 1, 1);
  const linhas = [];
  for (const [iid, x] of mov) {
    const it = its.get(iid);
    if (x[0] <= 0 && x[1] <= 0) continue;
    const diario = x[0] / dias;
    const saldo = num(it.saldo);
    const cob = diario > 0 && saldo > 0 ? round(saldo / diario, 0) : diario > 0 ? 0 : null;
    linhas.push({ id: iid, codigo: it.codigo, nome: it.nome, categoria: it.categoria,
      unidade: it.unidade, qtd: round(x[0], 3), valor: round2(x[1]), retiradas: Math.trunc(x[2]),
      instalacao: round2(x[3]), manutencao: round2(x[4]), saldo, valor_estoque: it.valor,
      cobertura_dias: cob });
  }
  const classificar = (campo) => {
    let tot = linhas.reduce((a, l) => a + Math.max(num(l[campo]), 0), 0);
    if (tot === 0) tot = 1;
    let acum = 0;
    for (const l of [...linhas].sort((a, b) => num(b[campo]) - num(a[campo]))) {
      const antes = acum;
      acum += Math.max(num(l[campo]), 0);
      l[`classe_${campo}`] = antes / tot < 0.8 ? "A" : antes / tot < 0.95 ? "B" : "C";
      l[`pct_${campo}`] = round2((Math.max(num(l[campo]), 0) / tot) * 100);
      l[`acum_${campo}`] = round2((acum / tot) * 100);
    }
  };
  classificar("valor");
  classificar("qtd");
  const resumo = {};
  for (const campo of ["valor", "qtd"]) {
    const r = {};
    for (const c of ["A", "B", "C"]) r[c] = { itens: 0, valor: 0, qtd: 0, estoque: 0 };
    for (const l of linhas) {
      const c = r[l[`classe_${campo}`]];
      c.itens += 1;
      c.valor = round2(c.valor + num(l.valor));
      c.qtd = round(c.qtd + num(l.qtd), 3);
      c.estoque = round2(c.estoque + num(l.valor_estoque));
    }
    resumo[campo] = r;
  }
  const parados = [];
  const fora = new Map();
  for (const i of its.values()) {
    if (deGiro(i) && num(i.valor) > 0 && !mov.has(i.id)) {
      parados.push({ id: i.id, codigo: i.codigo, nome: i.nome, categoria: i.categoria,
        saldo: i.saldo, valor: i.valor });
    }
    if (!deGiro(i) && num(i.valor) > 0) {
      if (!fora.has(str(i.tipo))) fora.set(str(i.tipo), { tipo: str(i.tipo), itens: 0, valor: 0 });
      const f = fora.get(str(i.tipo));
      f.itens += 1;
      f.valor = round2(f.valor + num(i.valor));
    }
  }
  parados.sort((a, b) => num(b.valor) - num(a.valor));
  const ordenadas = [...linhas].sort((a, b) => num(b.valor) - num(a.valor));
  const fg = [...fora.values()].sort((a, b) => b.valor - a.valor);
  return {
    de, ate, dias, linhas: ordenadas, resumo,
    total_valor: round2(linhas.reduce((a, l) => a + num(l.valor), 0)),
    total_qtd: round(linhas.reduce((a, l) => a + num(l.qtd), 0), 3),
    parados, parados_valor: round2(parados.reduce((a, p) => a + num(p.valor), 0)),
    fora_giro: fg,
  };
}

// ------------------------------------------------------------------ patrimônio
const PALAVRAS_FERRAMENTA = /FURADEIRA|PARAFUSADEIRA|ESMERILHADEIRA|LIXADEIRA|\bSERRA\b|SERRA (MARMORE|CIRCULAR|COPO|TICO)|ESCADA|ALICATE|CHAVE (DE |FENDA|PHILIPS|PHILLIPS|BOCA|ALLEN|CATRACA|COMBINADA|ESTRELA|TORX)|MARTELO|MARRETA|TRENA|MULTIMETRO|AMPERIMETRO|MEGOMETRO|TERROMETRO|\bNIVEL\b|CRIMPADOR|TORQUIMETRO|FERRAMENTA|SOPRADOR|PE DE CABRA|CARRINHO DE MAO|ANDAIME|EXTENSAO|LANTERNA|MALETA|COMPRESSOR|GERADOR|MAQUINA DE SOLDA|PISTOLA|DECAPADOR|TALHA|MACACO|NOTEBOOK|CAMERA TERMICA|DRONE/;
const NAO_FERRAMENTA = /PRENSA CABO|SECCIONADORA|DISJUNTOR|MODULO|INVERSOR/;
// EstoquePatrimonio.mesesEntre: meses inteiros completos de a até b.
function mesesEntre(a, b) {
  const m = (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 +
    (Number(b.slice(5, 7)) - Number(a.slice(5, 7)));
  return Math.max(0, m - (Number(b.slice(8, 10)) < Number(a.slice(8, 10)) ? 1 : 0));
}

// EstoquePatrimonio.listar: depreciação linear pela vida útil (padrão 60 meses).
async function patrimonioLista() {
  const hoje = hojeIso();
  const ini = new Map();
  for (const r of await poolDb.all(
    "SELECT item_id, MIN(data) AS d FROM estoque_entradas GROUP BY item_id")) ini.set(r.item_id, r.d);
  for (const r of await poolDb.all(
    "SELECT item_id, MIN(data) AS d FROM estoque_saidas GROUP BY item_id")) {
    if (!ini.has(r.item_id)) ini.set(r.item_id, r.d);
  }
  const linhas = [];
  for (const it of await itensCalculados(poolDb)) {
    if (it.tipo !== "PATRIMONIO") continue;
    const vida = toInt(ou(it.vida_util_meses, VIDA_UTIL_PADRAO));
    const aq = ou(ou(it.aquisicao, ini.get(it.id)), hoje);
    const d0 = parseDate(String(aq).slice(0, 10)) || hoje;
    const base = round2(num(it.valor));
    const mensal = vida !== 0 ? round2(base / vida) : 0;
    const meses = Math.min(vida, mesesEntre(d0, hoje));
    const acum = round2(Math.min(base, mensal * meses));
    const fimM = Number(d0.slice(5, 7)) - 1 + vida;
    const fimAno = Number(d0.slice(0, 4)) + Math.floor(fimM / 12);
    const fimMes = ((fimM % 12) + 12) % 12 + 1;
    linhas.push({ id: it.id, codigo: it.codigo, nome: it.nome, categoria: it.categoria,
      saldo: it.saldo, custo_medio: it.custo_medio, valor: base, aquisicao: d0,
      aquisicao_gravada: truthy(it.aquisicao), vida_util_meses: vida, meses,
      depreciacao_mensal: meses < vida ? mensal : 0, depreciacao_acumulada: acum,
      valor_liquido: round2(base - acum),
      fim: `${fimAno}-${String(fimMes).padStart(2, "0")}`, ativo: it.ativo });
  }
  linhas.sort((a, b) => b.valor - a.valor);
  const soma = (k) => round2(linhas.reduce((a, x) => a + num(x[k]), 0));
  return { linhas, valor: soma("valor"), depreciacao_acumulada: soma("depreciacao_acumulada"),
    valor_liquido: soma("valor_liquido"), depreciacao_mes: soma("depreciacao_mensal"),
    vida_padrao: VIDA_UTIL_PADRAO };
}

// EstoquePatrimonio.sugestoes
async function patrimonioSugestoes() {
  const out = [];
  for (const it of await itensCalculados(poolDb)) {
    const n = norm(it.nome);
    if (it.ativo !== 0 && tipoDe(it) === "MATERIAL" && PALAVRAS_FERRAMENTA.test(n) &&
        !NAO_FERRAMENTA.test(n)) {
      out.push({ id: it.id, codigo: it.codigo, nome: it.nome, categoria: it.categoria,
        saldo: it.saldo, valor: it.valor });
    }
  }
  out.sort((a, b) => num(b.valor) - num(a.valor));
  return out;
}

// EstoquePatrimonio.mover: muda o tipo de vários produtos de uma vez.
async function patrimonioMover(body, quem, ip) {
  const d = asMap(body);
  const tipo = s(d.tipo).trim().toUpperCase();
  if (!TIPOS.includes(tipo)) throw new ApiError("Tipo do produto inválido.");
  const ids = [];
  for (const x of asList(d.ids)) {
    const t = str(x).trim();
    if (/^[0-9]+$/.test(t)) ids.push(Number(t));
  }
  if (!ids.length) throw new ApiError("Marque pelo menos um produto.");
  return transacao(async (ctx) => {
    const marcas = ids.map((_, i) => `$${i + 1}`).join(",");
    const antes = await ctx.all(
      `SELECT id, nome, tipo FROM estoque_itens WHERE id IN (${marcas})`, ids);
    const r = await ctx.query(
      `UPDATE estoque_itens SET tipo=$1 WHERE id IN (${ids.map((_, i) => `$${i + 2}`).join(",")})`,
      [tipo, ...ids]);
    for (const a of antes) {
      await registrarTrilha(ctx, quem, ip, "mudar tipo do produto", "estoque_itens", a.id,
        { tipo: a.tipo }, { tipo });
    }
    return { alterados: r.rowCount || 0 };
  });
}

// ------------------------------------------------------------------ DRE / KPIs
// EstoqueRelatorios.saidasInternas: requisições para centros internos entram
// na DRE no mês da retirada; devoluções negativas no mês da devolução.
async function saidasInternas() {
  const cod = "COALESCE(s.codigo_dre, c.codigo_dre)";
  const emp = "COALESCE(s.empresa, c.empresa)";
  const nome = "COALESCE(c.nome, s.centro_custos)";
  const saidas = await poolDb.all(
    `SELECT s.id, s.data, s.valor, ${cod} AS codigo, ${emp} AS empresa, ${nome} AS centro
     FROM estoque_saidas s LEFT JOIN estoque_centros c ON c.id=s.centro_id
     WHERE ${cod} IS NOT NULL AND s.valor IS NOT NULL ORDER BY s.data, s.id`);
  const devolucoes = await poolDb.all(
    `SELECT s.id, d.data, -d.qtd * COALESCE(s.custo_unit, 0) AS valor, ${cod} AS codigo,
            ${emp} AS empresa, ${nome} || ' (devolução)' AS centro
     FROM estoque_devolucoes d JOIN estoque_saidas s ON s.id=d.saida_id
     LEFT JOIN estoque_centros c ON c.id=s.centro_id
     WHERE ${cod} IS NOT NULL ORDER BY d.data, d.id`);
  return [...saidas, ...devolucoes].map((r) => ({ ...r, valor: round2(num(r.valor)) }));
}

// EstoqueRelatorios.requisicaoPorMes: {'AAAA-MM': valor} só das saídas
// (SUM valor por mês − devoluções no mês da devolução), com 0 nos meses sem
// saída desde o primeiro até o mês atual.
async function requisicaoPorMes() {
  const mapa = new Map();
  for (const r of await poolDb.all(
    "SELECT substr(data,1,7) AS ym, SUM(valor) AS v FROM estoque_saidas GROUP BY ym")) {
    const ym = s(r.ym);
    if (/^\d{4}-\d{2}$/.test(ym)) mapa.set(ym, round2(num(r.v)));
  }
  for (const r of await poolDb.all(
    `SELECT substr(d.data,1,7) AS ym, SUM(d.qtd * COALESCE(s.custo_unit,0)) AS v
     FROM estoque_devolucoes d JOIN estoque_saidas s ON s.id=d.saida_id GROUP BY ym`)) {
    const ym = s(r.ym);
    if (/^\d{4}-\d{2}$/.test(ym)) mapa.set(ym, round2((mapa.get(ym) || 0) - num(r.v)));
  }
  const out = {};
  if (!mapa.size) return out;
  let [ano, mes] = [...mapa.keys()].sort()[0].split("-").map(Number);
  const hoje = hojeIso();
  const anoAtual = Number(hoje.slice(0, 4)), mesAtual = Number(hoje.slice(5, 7));
  while (ano < anoAtual || (ano === anoAtual && mes <= mesAtual)) {
    const ym = `${ano}-${String(mes).padStart(2, "0")}`;
    out[ym] = mapa.has(ym) ? mapa.get(ym) : 0;
    if (mes === 12) { ano += 1; mes = 1; } else mes += 1;
  }
  // Meses futuros com lançamento (depois do mês atual) também entram.
  for (const ym of [...mapa.keys()].sort()) if (!(ym in out)) out[ym] = mapa.get(ym);
  return out;
}

// ------------------------------------------------------------------ importação / conciliação
// Importação de planilha em JSON: cria/atualiza item por nome normalizado sem
// apagar movimentações; saldo_inicial só define a abertura de item novo;
// linhas com qtd viram entradas origem='planilha' deduplicadas por
// (item, data, qtd, nf, fornecedor). Movimentações posteriores somam, pois o
// saldo é sempre recalculado do histórico.
async function importarEstoque(body, quem, ip) {
  const d = asMap(body);
  const linhas = Array.isArray(body) ? body : asList(ou(d.linhas, d.itens));
  const resultado = { itens_criados: 0, itens_atualizados: 0,
    entradas_lancadas: 0, entradas_repetidas: 0 };
  if (!linhas.length) return resultado;
  return transacao(async (ctx) => {
    const porNome = new Map(), porCodigo = new Map();
    for (const it of await ctx.all("SELECT * FROM estoque_itens")) {
      porNome.set(norm(it.nome), it);
      if (truthy(it.codigo)) porCodigo.set(norm(it.codigo), it);
    }
    const chaveEntrada = (itemId, data, qtd, nf, fornecedor) =>
      `${itemId}|${data}|${num(qtd)}|${norm(nf)}|${norm(fornecedor)}`;
    const entradasVistas = new Set();
    for (const e of await ctx.all(
      "SELECT item_id, data, qtd, nf, fornecedor FROM estoque_entradas")) {
      entradasVistas.add(chaveEntrada(e.item_id, e.data, e.qtd, e.nf, e.fornecedor));
    }
    let indice = 0;
    for (const o of linhas) {
      indice += 1;
      const l = asMap(o);
      const nome = s(l.nome).trim();
      const codigo = txtOuNulo(l.codigo);
      let item = nome !== "" ? porNome.get(norm(nome)) : null;
      if (!item && nome === "" && codigo) item = porCodigo.get(norm(codigo));
      if (!item && nome === "") {
        throw new ApiError(`Linha ${indice}: informe o nome do item.`);
      }
      let tipo = s(l.tipo).trim().toUpperCase();
      if (tipo === "FERRAMENTA") tipo = "PATRIMONIO";
      if (tipo !== "" && !TIPOS.includes(tipo)) throw new ApiError("Tipo do produto inválido.");
      const categoria = s(l.categoria).trim().toUpperCase() || null;
      const unidade = txtOuNulo(s(l.unidade).trim().toUpperCase());
      if (!item) {
        item = await ctx.one(
          `INSERT INTO estoque_itens (codigo, nome, categoria, minimo, maximo, saldo_inicial,
           custo_inicial, ativo, origem, tipo, unidade)
           VALUES ($1,$2,$3,$4,$5,$6,$7,1,'planilha',$8,$9) RETURNING *`,
          [codigo, nome, categoria, num(l.minimo), num(l.maximo),
           num(ou(l.saldo_inicial, l.saldo)), num(ou(l.custo_inicial, l.custo)),
           tipo === "" ? null : tipo, unidade]);
        porNome.set(norm(item.nome), item);
        if (truthy(item.codigo)) porCodigo.set(norm(item.codigo), item);
        resultado.itens_criados += 1;
      } else {
        // Atualiza só o cadastro presente na linha; abertura e movimentações ficam.
        const sets = [], vals = [];
        const poe = (coluna, valor) => { vals.push(valor); sets.push(`${coluna}=$${vals.length}`); };
        if (codigo && !truthy(item.codigo)) poe("codigo", codigo);
        if (categoria) poe("categoria", categoria);
        if (unidade) poe("unidade", unidade);
        if (tipo !== "") poe("tipo", tipo);
        if ("minimo" in l && truthy(l.minimo)) poe("minimo", num(l.minimo));
        if ("maximo" in l && truthy(l.maximo)) poe("maximo", num(l.maximo));
        if (sets.length) {
          vals.push(item.id);
          await ctx.query(
            `UPDATE estoque_itens SET ${sets.join(", ")} WHERE id=$${vals.length}`, vals);
          item = await ctx.one("SELECT * FROM estoque_itens WHERE id=$1", [item.id]);
          porNome.set(norm(item.nome), item);
          if (truthy(item.codigo)) porCodigo.set(norm(item.codigo), item);
        }
        resultado.itens_atualizados += 1;
      }
      const qtd = num(l.qtd);
      if (qtd < 0) throw new ApiError("Informe a quantidade comprada.");
      if (qtd > 0) {
        const data = truthy(l.data) ? dataOk(l.data) : hojeIso();
        const preco = num("preco_unit" in l ? l.preco_unit
          : "preco" in l ? l.preco : ou(l.custo_inicial, l.custo));
        if (preco < 0) throw new ApiError("Preço inválido.");
        const fornecedor = txtOuNulo(l.fornecedor);
        const nf = txtOuNulo(ou(l.nf, l.numero));
        const chave = chaveEntrada(item.id, data, qtd, nf, fornecedor);
        if (entradasVistas.has(chave)) {
          resultado.entradas_repetidas += 1;
        } else {
          await ctx.query(
            `INSERT INTO estoque_entradas (data, fornecedor, nf, item_id, qtd, preco_unit, origem, criado_em)
             VALUES ($1,$2,$3,$4,$5,$6,'planilha',$7)`,
            [data, fornecedor, nf, item.id, qtd, preco, agoraTxt()]);
          entradasVistas.add(chave);
          resultado.entradas_lancadas += 1;
        }
      }
    }
    await registrarTrilha(ctx, quem, ip, "importar planilha de estoque", "estoque_itens",
      null, null, { ...resultado });
    return resultado;
  });
}

// ------------------------------------------------------------------ planilha atualizada
// Botão "Adicionar planilha de estoque atualizada" (aba Base_Estoque):
// a planilha é uma foto do saldo na data da importação. Item novo nasce com
// esse saldo/custo; item existente recebe só a diferença como ajuste de
// inventário (entrada/saída origem='planilha'), então reimportar a mesma
// planilha não duplica e movimentações posteriores somam normalmente.
// Item que não está na planilha NÃO é apagado nem zerado.
function numeroPlanilha(v) {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  let t = String(v).trim().replace(/R\$/gi, "").replace(/\s/g, "");
  if (!t || /^#/.test(t)) return null;
  if (t.includes(",") && t.includes(".")) {
    t = t.lastIndexOf(",") > t.lastIndexOf(".")
      ? t.replace(/\./g, "").replace(",", ".") : t.replace(/,/g, "");
  } else t = t.replace(",", ".");
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function linhasPlanilhaEstoque(body) {
  const d = asMap(body);
  const brutas = Array.isArray(body) ? body : asList(ou(d.linhas, d.itens));
  if (!brutas.length) {
    throw new ApiError("A planilha não trouxe linhas. Confira se a aba Base_Estoque tem CÓDIGO, ITEM e SALDO ATUAL.");
  }
  if (brutas.length > 10000) throw new ApiError("A planilha ultrapassa o limite de 10.000 itens.");
  const linhas = [], ignoradas = [], divergencias = [];
  const vistosExatos = new Map(), vistosNome = new Map(), codigos = new Map();
  brutas.forEach((o, indice) => {
    const l = asMap(o);
    const linha = Math.trunc(num(ou(l.linha, l.sourceRow))) || indice + 2;
    const codigo = s(ou(l.codigo, l.internalCode)).trim();
    const nome = s(ou(l.nome, l.name)).trim().replace(/\s+/g, " ");
    const presente = (...vals) => vals.find((v) => v !== null && v !== undefined && v !== "");
    const saldo = numeroPlanilha(presente(l.saldo, l.quantity, l.saldo_atual));
    const custo = numeroPlanilha(presente(l.custo, l.custo_medio, l.averageCost));
    const minimo = numeroPlanilha(presente(l.minimo, l.minQuantity));
    const maximo = numeroPlanilha(presente(l.maximo, l.maxQuantity));
    const categoria = s(l.categoria || l.category).trim().replace(/\s+/g, " ").toUpperCase() || null;
    const unidade = txtOuNulo(s(l.unidade || l.unit).trim().toUpperCase());
    const ignorar = (motivo) => ignoradas.push({ linha, codigo: codigo || null, nome: nome || null, motivo });
    if (!nome && !codigo && saldo === null) return ignorar("linha vazia");
    if (!nome) return ignorar("ITEM vazio");
    if (saldo === null) return ignorar("SALDO ATUAL vazio ou inválido");
    if (custo !== null && custo < 0) return ignorar("CUSTO MÉDIO negativo");
    if (minimo !== null && minimo < 0) return ignorar("MÍN negativo");
    if (maximo !== null && maximo < 0) return ignorar("MÁX negativo");
    if (minimo !== null && maximo !== null && maximo > 0 && minimo > maximo) {
      return ignorar("MÍN maior que MÁX");
    }
    const chaveExata = `${norm(codigo)}|${norm(nome)}`;
    if (vistosExatos.has(chaveExata)) {
      return ignorar(`duplicada da linha ${vistosExatos.get(chaveExata)} (mesmo código e item)`);
    }
    if (vistosNome.has(norm(nome))) {
      return ignorar(`item repetido na planilha (linha ${vistosNome.get(norm(nome))}); códigos diferentes para o mesmo nome são ambíguos`);
    }
    vistosExatos.set(chaveExata, linha);
    vistosNome.set(norm(nome), linha);
    if (codigo) {
      if (!codigos.has(norm(codigo))) codigos.set(norm(codigo), []);
      codigos.get(norm(codigo)).push({ linha, nome });
    }
    if (saldo < 0) divergencias.push({ linha, codigo: codigo || null, nome, tipo: "saldo_negativo",
      detalhe: `saldo negativo na planilha (${g(saldo)}); será importado como está` });
    if (!codigo) divergencias.push({ linha, codigo: null, nome, tipo: "sem_codigo",
      detalhe: "sem CÓDIGO; o casamento será pelo nome do item" });
    linhas.push({ linha, codigo: codigo || null, nome, categoria,
      minimo: minimo ?? 0, maximo: maximo ?? 0, saldo: round4(saldo),
      custo: custo === null ? null : round4(custo), unidade });
  });
  for (const [codigo, usos] of codigos) {
    if (usos.length > 1) {
      divergencias.push({ linha: usos[0].linha, codigo, nome: usos.map((u) => u.nome).join(" · "),
        tipo: "codigo_repetido",
        detalhe: `código repetido em ${usos.length} itens diferentes (linhas ${usos.map((u) => u.linha).join(", ")}); cada item casa pelo nome` });
    }
  }
  return { linhas, ignoradas, divergencias, totalLinhas: brutas.length };
}

function planoPlanilhaEstoque(body, existentes) {
  const { linhas, ignoradas, divergencias, totalLinhas } = linhasPlanilhaEstoque(body);
  const porNome = new Map(), porCodigo = new Map();
  for (const it of existentes) {
    if (!porNome.has(norm(it.nome))) porNome.set(norm(it.nome), []);
    porNome.get(norm(it.nome)).push(it);
    if (truthy(it.codigo)) {
      if (!porCodigo.has(norm(it.codigo))) porCodigo.set(norm(it.codigo), []);
      porCodigo.get(norm(it.codigo)).push(it);
    }
  }
  const plano = [], casados = new Set();
  for (const l of linhas) {
    const peloNome = porNome.get(norm(l.nome)) || [];
    const peloCodigo = l.codigo ? (porCodigo.get(norm(l.codigo)) || []) : [];
    let item = peloNome.length === 1 ? peloNome[0] : null;
    let casamento = item ? "nome" : null;
    if (!item && peloNome.length > 1) {
      ignoradas.push({ linha: l.linha, codigo: l.codigo, nome: l.nome,
        motivo: "mais de um item no sistema com este nome; corrija o cadastro antes de importar" });
      continue;
    }
    if (!item && peloCodigo.length === 1) { item = peloCodigo[0]; casamento = "codigo"; }
    if (!item && peloCodigo.length > 1) {
      ignoradas.push({ linha: l.linha, codigo: l.codigo, nome: l.nome,
        motivo: "código repetido no sistema e nome não encontrado; casamento ambíguo" });
      continue;
    }
    if (item && casados.has(item.id)) {
      ignoradas.push({ linha: l.linha, codigo: l.codigo, nome: l.nome,
        motivo: "outra linha da planilha já casou com este item do sistema" });
      continue;
    }
    if (item) casados.add(item.id);
    const avisos = [];
    if (item && l.codigo && truthy(item.codigo) && norm(item.codigo) !== norm(l.codigo)) {
      const dono = (porCodigo.get(norm(l.codigo)) || []).find((x) => x.id !== item.id);
      avisos.push(dono
        ? `código da planilha (${l.codigo}) já é de outro item; o código atual (${item.codigo}) será mantido`
        : `código muda de ${item.codigo} para ${l.codigo}`);
    }
    if (item && casamento === "codigo" && norm(item.nome) !== norm(l.nome)) {
      avisos.push(`nome muda de "${item.nome}" para "${l.nome}"`);
    }
    if (item && item.ativo === 0) avisos.push("item estava inativo e volta a ficar ativo");
    const saldoSistema = item ? round4(num(item.saldo)) : 0;
    const diferenca = round4(l.saldo - saldoSistema);
    const cadastroMuda = !!item && (
      (l.categoria && norm(item.categoria) !== norm(l.categoria)) ||
      Math.abs(num(item.minimo) - l.minimo) > 1e-9 ||
      Math.abs(num(item.maximo) - l.maximo) > 1e-9 ||
      (l.unidade && norm(item.unidade) !== norm(l.unidade)) ||
      item.ativo === 0 || avisos.length > 0);
    plano.push({ ...l, item_id: item ? item.id : null, casamento,
      saldo_sistema: item ? saldoSistema : null, diferenca,
      custo_sistema: item ? round4(num(item.custo_medio)) : null,
      novo: !item, cadastro_muda: cadastroMuda, avisos });
    for (const detalhe of avisos) {
      divergencias.push({ linha: l.linha, codigo: l.codigo, nome: l.nome, tipo: "cadastro", detalhe });
    }
  }
  const ausentes = existentes.filter((it) => it.ativo !== 0 && !casados.has(it.id));
  const novos = plano.filter((p) => p.novo).length;
  const atualizados = plano.filter((p) => !p.novo && (p.cadastro_muda || Math.abs(p.diferenca) > 1e-9)).length;
  return {
    plano, ignoradas, divergencias, ausentes,
    resumo: {
      arquivo: s(asMap(body).arquivo || asMap(body).sourceFile).trim() || null,
      total_linhas: totalLinhas,
      validas: plano.length,
      novos,
      atualizados,
      sem_alteracao: plano.length - novos - atualizados,
      ajustes_saldo: plano.filter((p) => !p.novo && Math.abs(p.diferenca) > 1e-9).length,
      ignoradas: ignoradas.length,
      divergencias: divergencias.length,
      ausentes: ausentes.length,
      saldo_total_planilha: round4(plano.reduce((a, p) => a + p.saldo, 0)),
      valor_total_planilha: round2(plano.reduce((a, p) => a + Math.max(p.saldo, 0) * num(p.custo), 0)),
    },
  };
}

function previaPublicaPlanilha(p) {
  return {
    ...p.resumo,
    itens: p.plano.map((x) => ({ linha: x.linha, codigo: x.codigo, nome: x.nome,
      categoria: x.categoria, minimo: x.minimo, maximo: x.maximo,
      saldo_planilha: x.saldo, saldo_sistema: x.saldo_sistema, diferenca: x.diferenca,
      custo_planilha: x.custo, custo_sistema: x.custo_sistema,
      situacao: x.novo ? "novo" : (x.cadastro_muda || Math.abs(x.diferenca) > 1e-9 ? "atualizar" : "sem alteração"),
      avisos: x.avisos })),
    divergencias: p.divergencias,
    ignoradas: p.ignoradas,
    ausentes_amostra: p.ausentes.slice(0, 30).map((it) => ({
      codigo: it.codigo || null, nome: it.nome, saldo: round4(num(it.saldo)) })),
    aviso_ausentes: p.ausentes.length
      ? `${p.ausentes.length} item(ns) do sistema não estão na planilha e serão mantidos como estão (nada é apagado nem zerado).`
      : null,
  };
}

async function previaPlanilhaEstoque(body) {
  const existentes = await itensCalculados(poolDb);
  return previaPublicaPlanilha(planoPlanilhaEstoque(body, existentes));
}

async function importarPlanilhaEstoque(body, quem, ip) {
  const arquivo = s(asMap(body).arquivo || asMap(body).sourceFile).trim() || "planilha de estoque";
  return transacao(async (ctx) => {
    const existentes = await itensCalculados(ctx);
    const p = planoPlanilhaEstoque(body, existentes);
    if (!p.plano.length) {
      throw new ApiError("Nenhuma linha válida para importar. Veja a prévia: confira CÓDIGO, ITEM e SALDO ATUAL na aba Base_Estoque.");
    }
    const data = hojeIso();
    const centro = p.plano.some((x) => !x.novo && x.diferenca < -1e-9)
      ? await centroEspecial(ctx, AJUSTE, null) : null;
    const porIdExistente = new Map(existentes.map((it) => [it.id, it]));
    const codigosUsados = new Map();
    for (const it of existentes) if (truthy(it.codigo)) codigosUsados.set(norm(it.codigo), it.id);
    let criados = 0, atualizados = 0, ajustes = 0, entradasAjuste = 0, saidasAjuste = 0;
    for (const l of p.plano) {
      if (l.novo) {
        await ctx.query(
          `INSERT INTO estoque_itens (codigo, nome, categoria, minimo, maximo, saldo_inicial,
           custo_inicial, ativo, origem, tipo, unidade)
           VALUES ($1,$2,$3,$4,$5,$6,$7,1,'planilha',$8,$9)`,
          [l.codigo, l.nome, l.categoria, l.minimo, l.maximo, l.saldo,
           num(l.custo), tipoPadrao(l.categoria), l.unidade]);
        criados += 1;
        continue;
      }
      const atual = porIdExistente.get(l.item_id);
      const sets = [], vals = [];
      const poe = (coluna, valor) => { vals.push(valor); sets.push(`${coluna}=$${vals.length}`); };
      if (l.casamento === "codigo" && norm(atual.nome) !== norm(l.nome)) poe("nome", l.nome);
      if (l.codigo && norm(atual.codigo) !== norm(l.codigo)) {
        const dono = codigosUsados.get(norm(l.codigo));
        if (!dono || dono === atual.id) poe("codigo", l.codigo);
      }
      if (l.categoria) poe("categoria", l.categoria);
      poe("minimo", l.minimo);
      poe("maximo", l.maximo);
      if (l.unidade) poe("unidade", l.unidade);
      poe("ativo", 1);
      vals.push(atual.id);
      await ctx.query(`UPDATE estoque_itens SET ${sets.join(", ")} WHERE id=$${vals.length}`, vals);
      if (l.cadastro_muda || Math.abs(l.diferenca) > 1e-9) atualizados += 1;
      if (Math.abs(l.diferenca) <= 1e-9) continue;
      ajustes += 1;
      const custoAjuste = l.custo !== null && l.custo > 0 ? l.custo : num(atual.custo_medio);
      const obs = `Planilha atualizada ${arquivo} (linha ${l.linha}): sistema ${g(l.saldo_sistema)}, planilha ${g(l.saldo)}`;
      if (l.diferenca > 0) {
        entradasAjuste += 1;
        await ctx.query(
          `INSERT INTO estoque_entradas (data, fornecedor, nf, item_id, qtd, preco_unit, origem, criado_em)
           VALUES ($1,$2,NULL,$3,$4,$5,'planilha',$6)`,
          [data, AJUSTE, atual.id, l.diferenca, custoAjuste, agoraTxt()]);
      } else {
        saidasAjuste += 1;
        await ctx.query(
          `INSERT INTO estoque_saidas (data, quem, destino_texto, item_id, qtd, custo_unit, valor,
           vinc_tab, vinc_ref, centro_id, obs, origem, criado_em, lancado_por)
           VALUES ($1,$2,$3,$4,$5,$6,$7,NULL,NULL,$8,$9,'planilha',$10,$11)`,
          [data, quem || "Importação de planilha", AJUSTE, atual.id, -l.diferenca,
           custoAjuste, round2(-l.diferenca * custoAjuste), centro.id, obs,
           agoraTxt(), quem || null]);
      }
    }
    const resultado = {
      arquivo, data,
      total_linhas: p.resumo.total_linhas,
      validas: p.resumo.validas,
      itens_criados: criados,
      itens_atualizados: atualizados,
      sem_alteracao: p.resumo.sem_alteracao,
      ajustes_saldo: ajustes,
      entradas_ajuste: entradasAjuste,
      saidas_ajuste: saidasAjuste,
      ignoradas: p.ignoradas.length,
      divergencias: p.divergencias.length,
      ausentes_mantidos: p.ausentes.length,
      saldo_total_planilha: p.resumo.saldo_total_planilha,
      valor_total_planilha: p.resumo.valor_total_planilha,
    };
    await registrarTrilha(ctx, quem, ip, "adicionar planilha de estoque atualizada",
      "estoque_itens", null, null, { ...resultado,
        ignoradas_detalhe: p.ignoradas.slice(0, 50),
        divergencias_detalhe: p.divergencias.slice(0, 50) });
    return resultado;
  });
}

// Conciliação: saldo do item contra a cadeia de movimentações recalculada
// (abertura + entradas − saídas + devoluções), com alertas de NF duplicada.
async function conciliacao(query) {
  const busca = buscaDe(query);
  const its = (await itensCalculados(poolDb))
    .filter((i) => casaCampos([i.nome, i.codigo, i.categoria], busca));
  const entradas = await entradasPorItem(poolDb);
  const saiQtd = new Map(), devQtd = new Map();
  for (const r of await poolDb.all(
    "SELECT item_id, SUM(qtd) AS q FROM estoque_saidas GROUP BY item_id")) {
    saiQtd.set(r.item_id, num(r.q));
  }
  for (const r of await poolDb.all(
    `SELECT s.item_id, SUM(d.qtd) AS q FROM estoque_devolucoes d
     JOIN estoque_saidas s ON s.id=d.saida_id GROUP BY s.item_id`)) {
    devQtd.set(r.item_id, num(r.q));
  }
  let divergencias = 0, totalValor = 0;
  const itens = its.map((i) => {
    const ent = (entradas.get(i.id) || []).reduce((a, e) => a + num(e.qtd), 0);
    const saldoCadeia = round4(num(i.saldo_inicial) + ent -
      (saiQtd.get(i.id) || 0) + (devQtd.get(i.id) || 0));
    const confere = Math.abs(saldoCadeia - num(i.saldo)) < 0.0001;
    const alertas = [];
    if (!confere) alertas.push("Saldo não confere com a cadeia de movimentações");
    if (i.nf_duplicada) alertas.push("NF duplicada para este item (mesma NF e fornecedor)");
    if (num(i.saldo) < 0) alertas.push("Saldo negativo");
    if (!confere || i.nf_duplicada) divergencias += 1;
    totalValor += num(i.valor);
    return { id: i.id, nome: i.nome, codigo: i.codigo, categoria: i.categoria,
      saldo: i.saldo, saldo_cadeia: saldoCadeia, confere,
      entradas: i.entradas, saidas: i.saidas, nf_duplicada: i.nf_duplicada,
      valor: i.valor, status: i.status, alertas };
  });
  return { itens, total_valor: round2(totalValor), divergencias };
}

module.exports = {
  painel, opcoes, itensLista, salvarItem, excluirItem, entradasLista, salvarEntrada,
  excluirEntrada, saidasLista, salvarSaida, excluirSaida, devolver, excluirDevolucao,
  loteSaidas, contagem, aplicarMinmax, destinosLista, vincularDestinos, salvarCentro,
  pessoasAtivas, devolverLote, reposicao, produtoDetalhe, curvaAbc, patrimonioLista,
  patrimonioSugestoes, patrimonioMover, saidasInternas, requisicaoPorMes,
  importarEstoque, previaPlanilhaEstoque, importarPlanilhaEstoque,
  linhasPlanilhaEstoque, planoPlanilhaEstoque, conciliacao,
};
