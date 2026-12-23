"use strict";
// Banco — conciliação, extrato e fluxo (Fase 5): porte de banco/
// BancoConciliacao.java (sugestões, conciliar, desvincular, buscar, tela),
// Banco.java (novoLancamento, transferencia) e BancoRelatorios.java
// (linhas, extrato, fluxo), com o mesmo contrato JSON do Java.
// Os títulos vêm de financeiro.titulosConciliados (montar + cruzamento);
// aqui só o vínculo com as linhas do extrato (extrato_mov/conc_link).
const { one, all, query, transacao } = require("../core/database");
const { ApiError, trilha } = require("../core/auth-util");
const {
  truthy, ou, s, str, num, toInt, parseDate, diffDias, diasNoMes, mm,
  asList, asMap,
} = require("./_util");
const {
  titulosConciliados, baixasSemExtrato, baixasNoSaldo, baixarInterno, criarConta,
  tabelasDelete, round2, brl, normTxt, poolDb,
} = require("./financeiro");

// BancoConciliacao.INVEST_PALAVRAS: descrição que indica aplicação/resgate.
const INVEST_PALAVRAS = ["resgate", "aplicacao", "aplic ", "fundo", "invest", "cdb",
  "conta max", "poupanca", "rdb", "lci", "lca"];
// BancoBase.ESPELHO: marca da movimentação criada na conta de destino.
const ESPELHO = "[espelho]";
const ORIGENS_PROJETO = ["instalacao", "manutencao", "continua", "seguros"];

const agora = () => {
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
// BancoBase.lng: inteiro ou null (sem estourar).
function lng(x) {
  if (x === null || x === undefined || x === "") return null;
  try { return toInt(x); } catch { return null; }
}
const nDe = (t) => (truthy(t.n) ? toInt(t.n) : 0);
const chaveDe = (t) => `${str(t.origem)}:${str(t.ref)}:${nDe(t)}`;
const ehInvestimento = (descricao) => {
  const d = normTxt(descricao);
  return INVEST_PALAVRAS.some((p) => d.includes(p));
};

// BancoBase.mov / BancoBase.conta (config volta parseado, como no Java).
async function movOuErro(movId) {
  const id = lng(movId);
  const m = id === null ? null : await one("SELECT * FROM extrato_mov WHERE id=$1", [id]);
  if (!m) throw new ApiError("Movimentação não encontrada.");
  return m;
}
async function contaOuErro(contaId) {
  const id = lng(contaId);
  const c = id === null ? null : await one("SELECT * FROM contas_fin WHERE id=$1", [id]);
  if (!c) throw new ApiError("Conta financeira não encontrada.");
  let config = null;
  if (truthy(c.config)) {
    try { config = JSON.parse(str(c.config)); } catch { config = null; }
  }
  return { ...c, config };
}
const temLink = async (db, movId) =>
  !!(await db.one("SELECT 1 AS ok FROM conc_link WHERE mov_id=$1", [movId]));

// BancoConciliacao.resumoTitulo: o candidato como a tela o consome.
function resumoTitulo(t, gap) {
  return {
    chave: chaveDe(t),
    origem: t.origem,
    ref: t.ref,
    n: nDe(t),
    tipo: t.tipo,
    descricao: t.descricao,
    cliente: t.cliente ?? null,
    cliente_codigo: t.cliente_codigo ?? null,
    cliente_codigo_legado: t.cliente_codigo_legado ?? null,
    valor: t.valor,
    vencimento: t.data_efetiva ?? null,
    categoria: t.categoria ?? null,
    centro_custos: t.centro_custos ?? null,
    empresa: t.empresa,
    banco: t.banco ?? null,
    conta_id: t.conta_id ?? null,
    baixado: t.status === "Baixado",
    status: t.status,
    cod: t.cod ?? null,
    gap: gap === undefined ? null : gap,
  };
}

// ------------------------------------------------------------------ sugestões
// BancoConciliacao.sugestoes: mesmo valor (centavo), conta/empresa compatível,
// data a até 60 dias; auto = um único candidato dentro da tolerância e a
// linha não parece investimento. Devolve Map mov_id -> {candidatos, auto}.
async function sugestoes(titulos, hoje) {
  const tits = titulos || (await titulosConciliados(poolDb)).titulos;
  void hoje;
  let tol = 3;
  try {
    const p = await one("SELECT valor FROM params WHERE chave=$1", ["tolerancia_dias"]);
    tol = Math.max(toInt(ou(p && p.valor, 0)), 3);
  } catch { tol = 3; }
  const contasFin = new Map();
  for (const r of await all("SELECT * FROM contas_fin")) contasFin.set(r.id, r);
  const kTipoValor = (tipo, v) => `${str(tipo)}|${round2(v) === 0 ? 0 : round2(v)}`;
  const porValor = new Map();
  for (const t of tits) {
    if (t.link_mov !== null && t.link_mov !== undefined) continue;
    if (truthy(t.sem_valor) || !truthy(t.valor)) continue;
    const k = kTipoValor(t.tipo, num(t.valor));
    if (!porValor.has(k)) porValor.set(k, []);
    porValor.get(k).push(t);
  }
  const links = new Set(
    (await all("SELECT DISTINCT mov_id FROM conc_link")).map((r) => r.mov_id)
  );
  const out = new Map();
  for (const m of await all("SELECT * FROM extrato_mov WHERE arquivado=0 ORDER BY id")) {
    if (links.has(m.id) || m.valor === null || m.valor === undefined) continue;
    const conta = contasFin.get(m.conta_id) || {};
    const mv = num(m.valor);
    const tipo = mv > 0 ? "receber" : "pagar";
    const d0 = parseDate(m.data);
    const cands = [];
    for (const t of porValor.get(kTipoValor(tipo, Math.abs(mv))) || []) {
      const tc = lng(t.conta_id);
      if (tc !== null && tc !== m.conta_id) continue;
      const empresaDefinida = t.empresa_definida === undefined || truthy(t.empresa_definida);
      if (tc === null && empresaDefinida && truthy(t.empresa) && truthy(conta.empresa) &&
          t.empresa !== conta.empresa) continue;
      const ref = parseDate(t.data_efetiva) ?? parseDate(t.baixa_data);
      const gap = d0 !== null && ref !== null ? Math.abs(diffDias(ref, d0)) : null;
      if (gap !== null && gap > 60) continue;
      cands.push({ gap, ordem: gap === null ? 999 : gap, baixado: t.status === "Baixado" ? 1 : 0, t });
    }
    if (cands.length === 0) continue;
    cands.sort((a, b) => a.ordem - b.ordem || a.baixado - b.baixado ||
      (s(a.t.cliente) < s(b.t.cliente) ? -1 : s(a.t.cliente) > s(b.t.cliente) ? 1 : 0));
    const candidatos = cands.slice(0, 6).map((c) => resumoTitulo(c.t, c.gap));
    const dentro = candidatos.filter((c) => c.gap !== null && c.gap <= tol);
    out.set(m.id, {
      candidatos,
      auto: dentro.length === 1 && candidatos[0] === dentro[0] && !ehInvestimento(m.descricao),
    });
  }
  return out;
}

// ------------------------------------------------------------------ conciliar
// Reserva os vínculos numa transação só: re-checa a linha e cada título
// livres antes de inserir (o Java fazia o mesmo em reservarVinculos).
async function reservarVinculos(m, pares) {
  return transacao(async (ctx) => {
    if (await temLink(ctx, m.id)) throw new ApiError("Esta linha já está conciliada.");
    const ids = [];
    for (const { t } of pares) {
      const msg = `"${str(t.descricao)}" já está conciliado com outra linha do extrato.`;
      const ja = await ctx.one(
        "SELECT 1 AS ok FROM conc_link WHERE origem=$1 AND ref=$2 AND n=$3 " +
        "AND origem NOT IN ('transferencia', 'ajuste')",
        [str(t.origem), str(t.ref), nDe(t)]
      );
      if (ja) throw new ApiError(msg);
      const r = await ctx.one(
        "INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) " +
        "VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
        [m.id, str(t.origem), str(t.ref), nDe(t), num(t.valor),
         t.status === "Baixado" ? 1 : 0, agora()]
      );
      ids.push(r.id);
    }
    return ids;
  });
}

// Baixa do lançamento já reservado. Devolve [baixa_previa, n] para o vínculo:
// 1 = já estava baixado, 2 = a baixa criou a parcela (desvincular apaga),
// 0 = baixa feita aqui (desvincular desfaz).
async function gravarVinculo(m, t, valorReal) {
  let previa = t.status === "Baixado" ? 1 : 0;
  let n = nDe(t);
  if (previa === 0) {
    const avulso = t.origem === "custo" || t.origem === "lancamento";
    if (avulso && Math.abs(valorReal - num(t.valor)) > 0.005) {
      const tab = t.origem === "custo" ? "custos" : "lancamentos";
      await query(`UPDATE ${tab} SET valor=$1 WHERE id=$2`, [valorReal, toInt(t.ref)]);
    }
    const nReal = await baixarInterno(t.origem, t.ref, n, m.data, valorReal);
    if (ORIGENS_PROJETO.includes(t.origem) && t.origem !== "continua" && n === 0 &&
        truthy(nReal)) {
      previa = 2;
      n = toInt(nReal);
    }
  }
  return [previa, n];
}

async function conciliarComTitulos(movId, itens, forcar, quem, ip, tits) {
  const m = await movOuErro(movId);
  if (truthy(m.arquivado)) {
    throw new ApiError("Esta linha está arquivada. Desarquive para conciliar.");
  }
  if (await temLink(poolDb, m.id)) throw new ApiError("Esta linha já está conciliada.");
  const lista = asList(itens);
  if (lista.length === 0) throw new ApiError("Escolha pelo menos um lançamento.");
  const mv = num(m.valor);
  const escolhidos = [];
  for (const it0 of lista) {
    const it = asMap(it0);
    const chave = `${str(it.origem)}:${str(it.ref)}:${truthy(it.n) ? toInt(it.n) : 0}`;
    const t = tits.get(chave);
    if (!t) {
      throw new ApiError("Lançamento não encontrado (talvez já tenha sido alterado). Atualize a tela.");
    }
    if (t.link_mov !== null && t.link_mov !== undefined) {
      throw new ApiError(`"${str(t.descricao)}" já está conciliado com outra linha do extrato.`);
    }
    if (truthy(t.sem_valor)) {
      throw new ApiError(`"${str(t.descricao)}" ainda está sem valor: preencha o valor antes de conciliar.`);
    }
    if ((t.tipo === "receber") !== (mv > 0)) {
      throw new ApiError("Recebimentos só conciliam com entradas e pagamentos com saídas do extrato.");
    }
    escolhidos.push(t);
  }
  const soma = round2(escolhidos.reduce((acc, t) => acc + num(t.valor), 0));
  const dif = round2(Math.abs(mv) - soma);
  const umForcado = truthy(forcar) && escolhidos.length === 1;
  if (Math.abs(dif) > 0.01 && !umForcado) {
    throw new ApiError(
      `A soma dos lançamentos (R$ ${brl(soma)}) é diferente da linha do extrato ` +
      `(R$ ${brl(Math.abs(mv))}); diferença de R$ ${brl(Math.abs(dif))}. ` +
      "Se for juros, multa ou desconto, confirme para ajustar o valor do lançamento.",
      409
    );
  }
  const pares = escolhidos.map((t) => ({ t, valorReal: umForcado ? Math.abs(mv) : num(t.valor) }));
  const ids = await reservarVinculos(m, pares);
  try {
    for (let i = 0; i < pares.length; i++) {
      const [previa, n] = await gravarVinculo(m, pares[i].t, pares[i].valorReal);
      await query("UPDATE conc_link SET baixa_previa=$1, n=$2 WHERE id=$3", [previa, n, ids[i]]);
    }
  } catch (e) {
    // Algo falhou no meio: desfaz as baixas e os vínculos desta conciliação
    // (baixarInterno tem transação própria, então a compensação é sequencial).
    try { await desvincular(m.id, quem, ip); } catch { /* mantém o erro original */ }
    throw e;
  }
  await trilha(quem, ip, "conciliar", "extrato_mov", m.id, null, {
    data: m.data,
    valor: m.valor,
    vinculos: escolhidos.map((t) => ({
      origem: t.origem, ref: str(t.ref), n: nDe(t), valor: num(t.valor),
    })),
  });
  return { ok: true, vinculados: escolhidos.length };
}

// Liga a linha do extrato a um ou mais lançamentos (lote) e dá a baixa com a
// data e o valor do extrato.
async function conciliar(movId, itens, forcar, quem, ip) {
  const { titulos } = await titulosConciliados(poolDb);
  const tits = new Map(titulos.map((t) => [chaveDe(t), t]));
  return conciliarComTitulos(movId, itens, forcar, quem, ip, tits);
}

// Concilia de uma vez todas as linhas com UMA sugestão inequívoca (auto).
async function conciliarSugestoes(contaId, quem, ip) {
  const { titulos, hoje } = await titulosConciliados(poolDb);
  const sug = await sugestoes(titulos, hoje);
  const tits = new Map(titulos.map((t) => [chaveDe(t), t]));
  let contaPorMov = null;
  if (truthy(contaId)) {
    contaPorMov = new Map();
    if (sug.size > 0) {
      for (const r of await all(
        "SELECT id, conta_id FROM extrato_mov WHERE id = ANY($1::bigint[])", [[...sug.keys()]])) {
        contaPorMov.set(r.id, r.conta_id);
      }
    }
  }
  let conciliadas = 0, puladas = 0;
  for (const [mid, sg] of sug) {
    if (!sg.auto) continue;
    if (contaPorMov && contaPorMov.get(mid) !== lng(contaId)) continue;
    const c = sg.candidatos[0];
    try {
      await conciliarComTitulos(mid, [{ origem: c.origem, ref: c.ref, n: c.n }], false, quem, ip, tits);
      const t = tits.get(c.chave);
      if (t) { t.link_mov = mid; t.status = "Baixado"; }
      conciliadas++;
    } catch (e) {
      if (!(e instanceof ApiError)) throw e;
      puladas++;
    }
  }
  return { conciliadas, puladas };
}

// Desfaz a conciliação: transferência some dos dois lados (e o espelho),
// parcela criada pela baixa é apagada, baixa feita aqui é desfeita.
async function desvincular(movId, quem, ip) {
  const m = await movOuErro(movId);
  if (truthy(m.manual) && s(m.descricao).endsWith(ESPELHO)) {
    const par = await one(
      "SELECT ref FROM conc_link WHERE mov_id=$1 AND origem='transferencia'", [m.id]);
    if (par && /^\d+$/.test(s(par.ref))) return desvincular(toInt(par.ref), quem, ip);
  }
  const links = await all("SELECT * FROM conc_link WHERE mov_id=$1 ORDER BY id", [m.id]);
  if (links.length === 0) throw new ApiError("Esta linha não está conciliada.");
  for (const l of links) {
    if (l.origem === "ajuste") {
      throw new ApiError("Depósito/retirada não é conciliação: use Excluir para remover o lançamento.");
    }
  }
  for (const l of links) {
    if (l.origem === "transferencia") {
      const ref = s(l.ref);
      if (/^\d+$/.test(ref)) {
        const outro = toInt(ref);
        await transacao(async (ctx) => {
          await ctx.query(
            "DELETE FROM conc_link WHERE mov_id=$1 AND origem='transferencia'", [outro]);
          await ctx.query(
            "DELETE FROM extrato_mov WHERE id=$1 AND manual=1 AND descricao LIKE $2",
            [outro, `%${ESPELHO}`]);
        });
      }
      continue;
    }
    const bp = lng(l.baixa_previa) ?? 0;
    if (bp === 2) {
      await query(
        "DELETE FROM contas_parcelas WHERE origem=$1 AND ref=$2 AND n=$3",
        [str(l.origem), str(l.ref), lng(l.n) ?? 0]);
    } else if (bp === 0) {
      try {
        await baixarInterno(l.origem, l.ref, l.n, "", null);
      } catch (e) {
        if (!(e instanceof ApiError)) throw e;
        // lançamento já excluído: só some o vínculo
      }
    }
  }
  await query("DELETE FROM conc_link WHERE mov_id=$1", [m.id]);
  await trilha(quem, ip, "desvincular conciliação", "extrato_mov", m.id, {
    data: m.data,
    valor: m.valor,
    vinculos: links.map((l) => ({ origem: l.origem, ref: l.ref, n: l.n, valor: l.valor })),
  }, null);
  return { ok: true };
}

// ------------------------------------------------------------------ buscar
// Busca manual de lançamentos para ligar a uma linha do extrato.
async function buscarTitulos(queryParams) {
  const q = asMap(queryParams);
  const { titulos } = await titulosConciliados(poolDb);
  let tipo = truthy(q.tipo) ? str(q.tipo) : null;
  if (truthy(q.mov_id)) {
    const m = await movOuErro(q.mov_id);
    if (!tipo) tipo = num(m.valor) > 0 ? "receber" : "pagar";
  }
  const qn = normTxt(q.q);
  const abertos = !(q.abertos === 0 || q.abertos === "0" || q.abertos === false ||
    q.abertos === "false" || q.abertos === "False");
  const out = [];
  for (const t of titulos) {
    if (t.link_mov !== null && t.link_mov !== undefined) continue;
    if (truthy(t.sem_valor)) continue;
    if (tipo && tipo !== t.tipo) continue;
    if (abertos && t.status === "Baixado" && !truthy(q.q)) continue;
    const d = t.data_efetiva;
    if (truthy(q.de) && (!truthy(d) || str(d) < str(q.de))) continue;
    if (truthy(q.ate) && (!truthy(d) || str(d) > str(q.ate))) continue;
    if (q.valor !== null && q.valor !== undefined && q.valor !== "" &&
        Math.abs(num(t.valor) - Math.abs(num(q.valor))) > 0.01) continue;
    if (qn !== "" && !normTxt(`${str(t.cliente)} ${str(t.descricao)} ${s(t.categoria)} ` +
        `${str(t.valor)} ${s(t.cod)}`).includes(qn)) continue;
    out.push(resumoTitulo(t, null));
    if (out.length >= 60) break;
  }
  return out;
}

// ------------------------------------------------------------------ novo lançamento / transferência
// Cria o lançamento que falta (conta a pagar em Custos ou conta a receber) a
// partir da linha do banco e já concilia; se conciliar falhar, apaga o criado.
async function novoLancamento(movId, body, quem, ip) {
  const d = asMap(body);
  const m = await movOuErro(movId);
  if (await temLink(poolDb, m.id)) throw new ApiError("Esta linha já está conciliada.");
  const conta = await contaOuErro(m.conta_id);
  const mv = num(m.valor);
  const pagar = mv < 0;
  let nome = s(d.fornecedor_cliente).trim() || s(d.descricao).trim();
  if (nome === "") {
    nome = truthy(m.descricao) ? s(m.descricao).slice(0, 60) : "Movimentação";
  }
  const descricao = s(d.descricao).trim();
  const ids = await criarConta({
    tipo: pagar ? "Pagar" : "Receber",
    vencimento: m.data,
    valor: Math.abs(mv),
    fornecedor_cliente: nome,
    descricao: descricao === "" ? nome : descricao,
    categoria: d.categoria,
    centro_custos: d.centro_custos,
    empresa: ou(d.empresa, conta.empresa),
    conta_id: m.conta_id,
    forma: d.forma,
    codigo: d.codigo,
    so_pagamento: d.so_pagamento,
    parcelas: 1,
    observacao: d.observacao,
  });
  try {
    return await conciliar(m.id, [{ origem: pagar ? "custo" : "lancamento", ref: ids[0], n: 0 }],
      false, quem, ip);
  } catch (e) {
    try { await tabelasDelete(pagar ? "custos" : "lancamentos", ids[0], quem, ip); } catch { /* relança o original */ }
    throw e;
  }
}

// Linha da outra conta com o valor oposto, até 5 dias: livre, ou ligada só
// "à conta" desta linha (órfã). Devolve {id, orfa} ou null (menor gap).
async function acharPar(db, m, contaDestinoId) {
  const d0 = parseDate(m.data);
  let par = null;
  const rows = await db.all(
    "SELECT * FROM extrato_mov WHERE conta_id=$1 AND arquivado=0 AND ABS(valor + $2) < 0.005 ORDER BY id",
    [contaDestinoId, num(m.valor)]);
  for (const o of rows) {
    const links = await db.all("SELECT origem, ref FROM conc_link WHERE mov_id=$1", [o.id]);
    const orfa = links.length === 1 && links[0].origem === "transferencia" &&
      s(links[0].ref) === `conta:${str(m.conta_id)}`;
    if (links.length > 0 && !orfa) continue;
    const d1 = parseDate(o.data);
    if (d0 === null || d1 === null) continue;
    const gap = Math.abs(diffDias(d0, d1));
    if (gap <= 5 && (par === null || gap < par.gap)) par = { gap, id: o.id, orfa };
  }
  return par;
}

async function criarEspelho(db, m, dest) {
  const origem = await db.one("SELECT nome FROM contas_fin WHERE id=$1", [m.conta_id]);
  const nome = origem ? str(origem.nome) : "outra conta";
  const mv = num(m.valor);
  const desc = ("Aplicação" === dest.tipo
    ? (-mv > 0 ? `Aplicação vinda de ${nome}` : `Resgate para ${nome}`)
    : (-mv > 0 ? `Transferência recebida de ${nome}` : `Transferência enviada para ${nome}`)) +
    ` ${ESPELHO}`;
  const r = await db.one(
    "INSERT INTO extrato_mov (conta_id, data, descricao, valor, arquivado, manual, criado_em) " +
    "VALUES ($1,$2,$3,$4,0,1,$5) RETURNING id",
    [dest.id, m.data, desc, round2(-mv), agora()]);
  return r.id;
}

// Transferência entre contas: não é receita nem despesa; só move os saldos
// (liga com a linha da outra conta ou cria o espelho nela).
async function transferencia(movId, contaDestinoId, quem, ip) {
  void quem; void ip;
  const m = await movOuErro(movId);
  const dest = await contaOuErro(contaDestinoId);
  if (dest.id === m.conta_id) {
    throw new ApiError("Escolha uma conta diferente da conta desta linha.");
  }
  const av = Math.abs(num(m.valor));
  return transacao(async (ctx) => {
    if (await temLink(ctx, m.id)) throw new ApiError("Esta linha já está conciliada.");
    const par = await acharPar(ctx, m, dest.id);
    const espelho = par === null;
    const parId = espelho ? await criarEspelho(ctx, m, dest) : par.id;
    await ctx.query(
      "INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) " +
      "VALUES ($1,'transferencia',$2,0,$3,0,$4)",
      [m.id, str(parId), av, agora()]);
    if (par && par.orfa) {
      await ctx.query(
        "UPDATE conc_link SET ref=$1 WHERE mov_id=$2 AND origem='transferencia'",
        [str(m.id), parId]);
    } else {
      await ctx.query(
        "INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) " +
        "VALUES ($1,'transferencia',$2,0,$3,0,$4)",
        [parId, str(m.id), av, agora()]);
    }
    return { ok: true, par_encontrado: !espelho, espelho };
  });
}

// ------------------------------------------------------------------ tela de conciliação
// Conciliacao.categoriaSugerida: primeira palavra do de-para contida (upper).
function categoriaSugerida(descricao, depara) {
  const up = s(descricao).toUpperCase();
  for (const d of depara) {
    const palavra = s(d.palavra);
    if (palavra !== "" && up.includes(palavra.toUpperCase())) return d.categoria;
  }
  return "";
}

// Conta de aplicação sugerida para uma linha que parece aplicação/resgate
// (mesma empresa; nome parecido com a descrição e com o banco de origem).
function transfSugerida(m, contaOrigem, aplicacoes) {
  if (!ehInvestimento(m.descricao)) return null;
  if (!contaOrigem || contaOrigem.tipo === "Aplicação") return null;
  let cands = aplicacoes.filter((c) => c.empresa === contaOrigem.empresa);
  if (cands.length === 0) cands = [...aplicacoes];
  if (cands.length === 0) return null;
  const palavras = [...new Set(normTxt(m.descricao).split(" ").filter((w) => w.length >= 4))];
  const bancoO = normTxt(ou(contaOrigem.banco, contaOrigem.nome)).split(" ");
  const nota = (c) => {
    const n = normTxt(c.nome);
    let v = 0;
    for (const w of palavras) if (n.includes(w)) v += 2;
    for (const w of bancoO) if (w.length >= 4 && n.includes(w)) v++;
    return v;
  };
  cands.sort((a, b) => nota(b) - nota(a));
  return lng(cands[0].id);
}

function vinculosDesc(lista, tits, contasFin, contaPorMov) {
  const out = [];
  for (const l of lista) {
    if (l.origem === "ajuste") {
      out.push({ origem: "ajuste", descricao: l.ref === "deposito" ? "Depósito" : "Retirada", valor: l.valor });
      continue;
    }
    if (l.origem === "transferencia") {
      const r = s(l.ref);
      let outra = null;
      if (/^\d+$/.test(r)) {
        outra = contasFin.get(contaPorMov.get(toInt(r))) || null;
      } else {
        const ps = r.split(":");
        const cid = ps[ps.length - 1];
        outra = /^\d+$/.test(cid) ? contasFin.get(toInt(cid)) || null : null;
      }
      out.push({
        origem: "transferencia",
        descricao: "Transferência" + (outra ? ` · ${str(outra.nome)}` : ""),
        valor: l.valor,
      });
      continue;
    }
    const t = tits.get(`${str(l.origem)}:${str(l.ref)}:${str(l.n)}`);
    out.push({
      origem: l.origem,
      ref: l.ref,
      n: l.n,
      valor: l.valor,
      descricao: t ? t.descricao : "(lançamento excluído)",
      cliente: t ? t.cliente ?? null : null,
      categoria: t ? t.categoria ?? null : null,
      cod: t ? t.cod ?? null : null,
    });
  }
  return out;
}

// Cartões da tela de conciliação de uma conta financeira.
async function telaConciliacao(contaId, queryParams) {
  const q = asMap(queryParams);
  const conta = await contaOuErro(contaId);
  const tab = s(q.tab) || "pendentes";
  const tipo = s(q.tipo) || "todos";
  const arquivados = q.arquivados === true || q.arquivados === 1 ||
    q.arquivados === "1" || q.arquivados === "true";
  const links = new Map();
  for (const r of await all("SELECT * FROM conc_link ORDER BY id")) {
    if (!links.has(r.mov_id)) links.set(r.mov_id, []);
    links.get(r.mov_id).push(r);
  }
  const { titulos, hoje } = await titulosConciliados(poolDb);
  const tits = new Map(titulos.map((t) => [chaveDe(t), t]));
  const sug = await sugestoes(titulos, hoje);
  const movs = await all(
    "SELECT * FROM extrato_mov WHERE conta_id=$1 ORDER BY data DESC, id DESC", [conta.id]);
  const depara = await all("SELECT palavra, categoria FROM depara_extrato ORDER BY id");
  const aplicacoes = await all(
    "SELECT * FROM contas_fin WHERE tipo='Aplicação' AND COALESCE(ativa,1)=1 ORDER BY id");
  const contasFin = new Map((await all("SELECT * FROM contas_fin")).map((r) => [r.id, r]));
  const contaPorMov = new Map(
    (await all("SELECT id, conta_id FROM extrato_mov")).map((r) => [r.id, r.conta_id]));
  const qn = normTxt(q.q);
  let pendentes = 0, arqTotal = 0, sugeridas = 0;
  for (const m of movs) {
    if (!truthy(m.arquivado) && !links.has(m.id)) pendentes++;
    if (truthy(m.arquivado)) arqTotal++;
    if (sug.has(m.id) && sug.get(m.id).auto && !links.has(m.id)) sugeridas++;
  }
  const cards = [];
  for (const m of movs) {
    const ligado = links.has(m.id);
    const v = num(m.valor);
    if (tab === "pendentes" && (ligado || truthy(m.arquivado) !== arquivados)) continue;
    if (tipo === "recebimentos" && v <= 0) continue;
    if (tipo === "pagamentos" && v >= 0) continue;
    if (truthy(q.de) && str(m.data) < str(q.de)) continue;
    if (truthy(q.ate) && str(m.data) > str(q.ate)) continue;
    if (qn !== "" && !normTxt(`${str(m.descricao)} ${str(m.valor)}`).includes(qn)) continue;
    const c = {
      id: m.id,
      conta_id: m.conta_id,
      data: m.data,
      descricao: m.descricao,
      valor: m.valor,
      arquivado: truthy(m.arquivado),
      manual: truthy(m.manual),
      conciliado: ligado,
      ajuste: ligado && links.get(m.id)[0].origem === "ajuste",
    };
    if (ligado) {
      c.vinculos = vinculosDesc(links.get(m.id), tits, contasFin, contaPorMov);
    } else {
      const sg = sug.get(m.id);
      c.candidatos = sg ? sg.candidatos : [];
      c.auto = !!(sg && sg.auto);
      c.categoria_sugerida = categoriaSugerida(m.descricao, depara);
      c.transf_sugerida = transfSugerida(m, conta, aplicacoes);
    }
    cards.push(c);
    if (cards.length >= 400) break;
  }
  return {
    conta, cards, pendentes, arquivadas: arqTotal, sugeridas,
    limitado: cards.length >= 400,
  };
}

// ------------------------------------------------------------------ extrato e fluxo (BancoRelatorios)
// _ids: filtro de contas ("todas"/vazio = null; lista; "1,2,3").
function idsFiltro(v) {
  if (v === null || v === undefined || v === "" || v === "todas") return null;
  const out = new Set();
  if (Array.isArray(v)) {
    for (const x of v) out.add(toInt(x));
    return out;
  }
  for (const x of str(v).split(",")) if (/^\d+$/.test(x.trim())) out.add(toInt(x.trim()));
  return out;
}
// Filtro de empresa: ILUMINAR, LUMERIS, SEM (sem empresa definida) ou null.
function fEmpDe(filtros) {
  const e = s(filtros.empresa).trim().toUpperCase();
  return e === "ILUMINAR" || e === "LUMERIS" || e === "SEM" ? e : null;
}
const filtroContas = (f) => ou(f.contas, f.conta_id);
// BancoBase.saldoExposto: só conta corrente tem o saldo à mostra.
const saldoExposto = (tipo) => s(tipo).trim().toLowerCase().startsWith("conta corrente");
const falso = (x) => ["0", "false", "False"].includes(str(x));

async function contextoRelatorio() {
  const { titulos, hoje } = await titulosConciliados(poolDb);
  const contas = await all("SELECT * FROM contas_fin ORDER BY id");
  const cmap = new Map(contas.map((r) => [r.id, r]));
  const links = new Map();
  for (const r of await all("SELECT * FROM conc_link ORDER BY id")) {
    if (!links.has(r.mov_id)) links.set(r.mov_id, []);
    links.get(r.mov_id).push(r);
  }
  const movs = await all("SELECT * FROM extrato_mov ORDER BY data, id");
  const baixas = await baixasSemExtrato(poolDb, titulos);
  const baixasSaldo = await baixasNoSaldo(poolDb, baixas);       // saldo pelo extrato: o que entra no saldo
  return { titulos, hoje, contas, cmap, links, movs, baixas, baixasSaldo };
}

function idsExpostas(ctx) {
  const out = new Set(ctx.contas.filter((c) => saldoExposto(c.tipo)).map((c) => c.id));
  if (out.size === 0) out.add(-1);
  return out;
}

// BancoRelatorios.linhas: movimentações do banco + títulos sem vínculo
// (baixados sem extrato e em aberto), já filtrados por conta/empresa/
// categoria/centro; período e situação são recortados depois.
function linhasRelatorio(ctx, filtros) {
  let fContas = idsFiltro(filtroContas(filtros));
  const fEmp = fEmpDe(filtros);
  const fCat = s(filtros.categoria).trim();
  const fCc = s(filtros.centro_custos).trim();
  const porChave = new Map(ctx.titulos.map((t) => [chaveDe(t), t]));
  const expostas = fContas !== null && fContas.size > 0 ? null : idsExpostas(ctx);
  if (fContas !== null && fContas.size === 0) fContas = null;
  const contaPorMov = new Map(ctx.movs.map((m) => [m.id, m.conta_id]));
  const linhas = [];
  for (const m of ctx.movs) {
    const c = ctx.cmap.get(m.conta_id) || {};
    if (fContas !== null && !fContas.has(m.conta_id)) continue;
    if (expostas !== null && !expostas.has(m.conta_id)) continue;
    if (fEmp !== null && fEmp !== "SEM" && fEmp !== c.empresa) continue;
    const v = num(m.valor);
    const L = {
      fonte: "banco",
      mov_id: m.id,
      data: m.data,
      valor: m.valor,
      conta_id: m.conta_id ?? null,
      conta: c.nome ?? null,
      empresa: c.empresa ?? null,
      arquivado: truthy(m.arquivado),
      banco_desc: m.descricao,
      resumo: ou(m.descricao, "Movimentação"),
      cliente: null,
      categoria: null,
      centro_custos: null,
      situacao: "Não conciliado",
      tipo: v > 0 ? "receita" : "despesa",
      sem_extrato: false,
      n_vinculos: 0,
      origem: null,
      ref: null,
      n: null,
      sem_empresa: false,
      saldo: null,
    };
    const ls = ctx.links.get(m.id) || [];
    if (ls.length > 0) {
      const o0 = ls[0].origem;
      if (o0 === "ajuste") {
        L.situacao = v > 0 ? "Depósito" : "Retirada";
      } else if (o0 === "transferencia") {
        L.tipo = "transferencia";
        L.situacao = "Transferido";
        L.resumo = "Transferência entre contas";
        const r = s(ls[0].ref);
        let outra = null;
        if (/^\d+$/.test(r)) {
          outra = ctx.cmap.get(contaPorMov.get(toInt(r))) || null;
        } else {
          const ps = r.split(":");
          const cid = ps[ps.length - 1];
          outra = /^\d+$/.test(cid) ? ctx.cmap.get(toInt(cid)) || null : null;
        }
        if (outra) {
          L.resumo += (v < 0 ? " para " : " de ") + str(outra.nome);
          if (expostas !== null && !expostas.has(outra.id)) {
            L.tipo = "investimento";
            L.situacao = v < 0 ? "Aplicação" : "Resgate";
            L.resumo = (v < 0 ? "Aplicação em " : "Resgate de ") + str(outra.nome);
          }
        }
      } else {
        const ts = [];
        for (const l of ls) {
          const t = porChave.get(`${str(l.origem)}:${str(l.ref)}:${str(l.n)}`);
          if (t) ts.push(t);
        }
        L.situacao = v > 0 ? "Recebido" : "Pago";
        L.n_vinculos = ls.length;
        if (ts.length === 1) {
          const t = ts[0];
          L.resumo = t.descricao;
          L.cliente = t.cliente ?? null;
          L.categoria = t.categoria ?? null;
          L.centro_custos = t.centro_custos ?? null;
          L.origem = t.origem;
          L.ref = t.ref;
          L.n = nDe(t);
        } else if (ts.length > 1) {
          L.resumo = `Lote de ${ts.length} lançamentos`;
          const clis = [...new Set(ts.filter((t) => truthy(t.cliente)).map((t) => s(t.cliente)))].sort();
          L.cliente = clis.join(", ").slice(0, 80);
          const cats = new Set(ts.map((t) => t.categoria ?? null));
          const ccs = new Set(ts.map((t) => t.centro_custos ?? null));
          L.categoria = cats.size === 1 ? ts[0].categoria ?? null : "Várias";
          L.centro_custos = ccs.size === 1 ? ts[0].centro_custos ?? null : null;
        }
        L.sem_empresa = ts.length > 0 && ts.every((t) => truthy(t.sem_empresa));
      }
    }
    if (fEmp === "SEM" && !truthy(L.sem_empresa)) continue;
    linhas.push(L);
  }
  for (const t of ctx.titulos) {
    if (t.link_mov !== null && t.link_mov !== undefined) continue;
    if (truthy(t.sem_valor) || truthy(t.historico)) continue;
    const tc = truthy(t.conta_id) ? lng(t.conta_id) : null;
    if (fContas !== null && !fContas.has(tc)) continue;
    if (expostas !== null && tc !== null && ctx.cmap.has(tc) && !expostas.has(tc)) continue;
    if (fEmp === "SEM") {
      if (!truthy(t.sem_empresa)) continue;
    } else if (fEmp !== null && fEmp !== t.empresa) continue;
    const baixado = t.status === "Baixado";
    const data = baixado ? t.baixa_data : t.data_efetiva;
    if (!truthy(data)) continue;
    const rec = t.tipo === "receber";
    const c = ctx.cmap.get(tc) || {};
    const tv = num(t.valor);
    linhas.push({
      fonte: baixado ? "baixa" : "aberto",
      mov_id: null,
      data,
      valor: rec ? tv : -tv,
      conta_id: t.conta_id ?? null,
      conta: c.nome ?? null,
      empresa: t.empresa,
      arquivado: false,
      banco_desc: null,
      resumo: t.descricao,
      cliente: t.cliente ?? null,
      cliente_codigo: t.cliente_codigo ?? null,
      cliente_codigo_legado: t.cliente_codigo_legado ?? null,
      categoria: t.categoria ?? null,
      centro_custos: t.centro_custos ?? null,
      situacao: baixado ? (rec ? "Recebido" : "Pago")
        : (t.status === "Vencido" ? "Vencido" : "Em aberto"),
      tipo: rec ? "receita" : "despesa",
      sem_extrato: baixado,
      n_vinculos: 0,
      origem: t.origem,
      ref: t.ref,
      n: nDe(t),
      sem_empresa: truthy(t.sem_empresa),
      saldo: null,
    });
  }
  return linhas.filter((l) =>
    (fCat === "" || s(l.categoria) === fCat) && (fCc === "" || s(l.centro_custos) === fCc));
}

// Contas que entram no saldo: as filtradas (ou as expostas), da empresa pedida.
function contasDoSaldo(ctx, fContas, fEmp) {
  const ids = fContas === null || fContas.size === 0 ? idsExpostas(ctx) : fContas;
  return ctx.contas.filter((c) => ids.has(c.id) && (fEmp === null || fEmp === c.empresa));
}

// _saldo_antes: saldo inicial + banco + baixas sem extrato antes da data.
function saldoAntes(ctx, fContas, fEmp, antesDe) {
  const cs = contasDoSaldo(ctx, fContas, fEmp);
  const idsOk = new Set(cs.map((c) => c.id));
  let tot = 0;
  for (const b of ctx.baixasSaldo) {
    if (idsOk.has(lng(b.conta_id)) && str(b.data) < antesDe) tot += num(b.valor);
  }
  for (const c of cs) tot += num(c.saldo_inicial);
  for (const m of ctx.movs) {
    if (idsOk.has(m.conta_id) && str(m.data) < antesDe) tot += num(m.valor);
  }
  return round2(tot);
}

// _saldos: saldo antes de `de` e o saldo após cada evento (mov_id ou chave
// da baixa), somando só as contas do saldo.
function saldosMapa(ctx, fContas, fEmp, de) {
  const cs = contasDoSaldo(ctx, fContas, fEmp);
  if (cs.length === 0) return { antes: 0, mapa: new Map() };
  const ids = new Set(cs.map((c) => c.id));
  const ev = [];
  for (const m of ctx.movs) {
    if (ids.has(m.conta_id)) ev.push([str(m.data), 0, m.id, m.id, num(m.valor)]);
  }
  ctx.baixasSaldo.forEach((b, i) => {
    if (ids.has(lng(b.conta_id))) ev.push([str(b.data), 1, i, b.chave, num(b.valor)]);
  });
  ev.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1] || a[2] - b[2]));
  let acc = round2(cs.reduce((acc2, c) => acc2 + num(c.saldo_inicial), 0));
  let antes = null;
  const mapa = new Map();
  for (const e of ev) {
    if (antes === null && e[0] >= de) antes = acc;
    acc = round2(acc + e[4]);
    mapa.set(e[3], acc);
  }
  return { antes: antes === null ? acc : antes, mapa };
}

// Extrato de movimentações: realizado + previsto, com filtros e cards.
async function extrato(queryParams) {
  const filtros = asMap(queryParams);
  const ctx = await contextoRelatorio();
  const de = truthy(filtros.de) ? str(filtros.de) : "0000-01-01";
  const ate = truthy(filtros.ate) ? str(filtros.ate) : "9999-12-31";
  const sit = truthy(filtros.situacao) ? str(filtros.situacao).toLowerCase() : "todas";
  const q = normTxt(filtros.q);
  const incluirSem = !falso("sem_extrato" in filtros ? filtros.sem_extrato : "1");
  const fContas = idsFiltro(filtroContas(filtros));
  const fEmp = fEmpDe(filtros);
  const sel = [];
  for (const l of linhasRelatorio(ctx, filtros)) {
    if (truthy(l.arquivado) && sit !== "arquivado") continue;
    const data = str(l.data);
    if (!(de <= data && data <= ate)) continue;
    if (truthy(l.sem_extrato) && !incluirSem) continue;
    const st = str(l.situacao);
    if (sit === "recebido" && st !== "Recebido") continue;
    if (sit === "pago" && st !== "Pago") continue;
    if (sit === "transferido" && !["Transferido", "Aplicação", "Resgate"].includes(st)) continue;
    if (sit === "deposito" && !["Depósito", "Retirada"].includes(st)) continue;
    if (sit === "aberto" && !["Em aberto", "Vencido"].includes(st)) continue;
    if (sit === "nao_conciliado" && st !== "Não conciliado") continue;
    if (q !== "" && !require("./cliente-codigo").casaCodigo(filtros.q, l.cliente_codigo, l.cliente_codigo_legado) &&
        !normTxt(`${str(l.resumo)} ${str(l.cliente)} ${str(l.cliente_codigo)} ${str(l.categoria)} ` +
        `${str(l.banco_desc)} ${str(l.valor)} ${str(l.conta)}`).includes(q)) continue;
    sel.push(l);
  }
  sel.sort((a, b) => {
    const da = str(a.data), db = str(b.data);
    if (da !== db) return da < db ? -1 : 1;
    const fa = a.fonte === "banco" ? 0 : 1, fb = b.fonte === "banco" ? 0 : 1;
    if (fa !== fb) return fa - fb;
    return (truthy(a.mov_id) ? toInt(a.mov_id) : 0) - (truthy(b.mov_id) ? toInt(b.mov_id) : 0);
  });
  const ss = saldosMapa(ctx, fContas, fEmp, de);
  const saldoIni = ss.antes;
  let saldo = saldoIni;
  const cards = [0, 0, 0, 0]; // receitas_aberto, receitas_realizadas, despesas_aberto, despesas_realizadas
  for (const l of sel) {
    if (l.fonte === "banco") {
      const sv = ss.mapa.get(lng(l.mov_id));
      l.saldo = sv === undefined ? null : sv;
      if (sv !== undefined) saldo = sv;
    } else if (l.fonte === "baixa") {
      const sv = ss.mapa.get(`${str(l.origem)}:${str(l.ref)}:${str(l.n)}`);
      l.saldo = sv === undefined ? null : sv;
      if (sv !== undefined) saldo = sv;
    }
    const v = Math.abs(num(l.valor));
    const receita = l.tipo === "receita";
    if (l.situacao === "Em aberto" || l.situacao === "Vencido") cards[receita ? 0 : 2] += v;
    else if (l.situacao === "Recebido" || l.situacao === "Pago") cards[receita ? 1 : 3] += v;
  }
  return {
    linhas: sel,
    cards: {
      receitas_aberto: round2(cards[0]),
      receitas_realizadas: round2(cards[1]),
      despesas_aberto: round2(cards[2]),
      despesas_realizadas: round2(cards[3]),
      total_periodo: round2(round2(cards[1]) - round2(cards[3])),
    },
    saldo_inicial: saldoIni,
    saldo_final: saldo,
    hoje: ctx.hoje,
  };
}

// Fluxo de caixa no formato Conta Azul: diário (um mês) ou mensal (um ano).
async function fluxo(queryParams) {
  const filtros = asMap(queryParams);
  const ctx = await contextoRelatorio();
  const hoje = ctx.hoje;
  const modo = s(filtros.modo).toLowerCase().startsWith("m") ? "mensal" : "diario";
  const ano = toInt(ou(filtros.ano, Number(hoje.slice(0, 4))));
  const mes = toInt(ou(filtros.mes, Number(hoje.slice(5, 7))));
  const previstos = !falso("previstos" in filtros ? filtros.previstos : "1");
  const se = "sem_extrato" in filtros ? filtros.sem_extrato : "1";
  const incluirSem = ["1", "true", "True"].includes(str(se));
  const fContas = idsFiltro(filtroContas(filtros));
  const fEmp = fEmpDe(filtros);
  const diario = modo === "diario";
  let iniS, fimS;
  const chaves = [];
  if (diario) {
    if (mes < 1 || mes > 12) throw new ApiError("Mês inválido.");
    iniS = `${ano}-${mm(mes)}-01`;
    fimS = `${ano}-${mm(mes)}-${mm(diasNoMes(ano, mes))}`;
    for (let d = 1; d <= diasNoMes(ano, mes); d++) chaves.push(`${ano}-${mm(mes)}-${mm(d)}`);
  } else {
    iniS = `${ano}-01-01`;
    fimS = `${ano}-12-31`;
    for (let m = 1; m <= 12; m++) chaves.push(`${ano}-${mm(m)}`);
  }
  // rec_real, rec_prev, pag_real, pag_prev, transf_ent, transf_sai, inv_ent, inv_sai
  const P = new Map(chaves.map((k) => [k, [0, 0, 0, 0, 0, 0, 0, 0]]));
  for (const l of linhasRelatorio(ctx, filtros)) {
    const data = str(l.data);
    if (truthy(l.arquivado) || !(iniS <= data && data <= fimS)) continue;
    const p = P.get(diario ? data : data.slice(0, 7));
    if (!p) continue;
    const v = num(l.valor);
    if (l.fonte === "banco") {
      if (l.tipo === "transferencia") p[v > 0 ? 4 : 5] += Math.abs(v);
      else if (l.tipo === "investimento") p[v > 0 ? 6 : 7] += Math.abs(v);
      else if (v > 0) p[0] += v;
      else p[2] += -v;
    } else if (l.fonte === "baixa") {
      if (incluirSem) p[v > 0 ? 0 : 2] += Math.abs(v);
    } else if (previstos) {
      p[v > 0 ? 1 : 3] += Math.abs(v);
    }
  }
  const saldoIni = saldoAntes(ctx, fContas, fEmp, iniS);
  let saldo = saldoIni;
  const out = [];
  let tRec = 0, tPag = 0, tEnt = 0, tSai = 0, tIent = 0, tIsai = 0;
  for (const k of chaves) {
    const p = P.get(k);
    const rec = p[0] + p[1], pag = p[2] + p[3];
    saldo = round2(saldo + rec - pag + p[4] - p[5] + p[6] - p[7]);
    out.push({
      periodo: k,
      recebimentos: round2(rec),
      pagamentos: round2(pag),
      recebimentos_previstos: round2(p[1]),
      pagamentos_previstos: round2(p[3]),
      transf_entrada: round2(p[4]),
      transf_saida: round2(p[5]),
      invest_entrada: round2(p[6]),
      invest_saida: round2(p[7]),
      saldo_final: saldo,
    });
    tRec += rec; tPag += pag; tEnt += p[4]; tSai += p[5]; tIent += p[6]; tIsai += p[7];
  }
  return {
    modo,
    ano,
    mes,
    saldo_inicial: saldoIni,
    linhas: out,
    previstos,
    totais: {
      recebimentos: round2(tRec),
      pagamentos: round2(tPag),
      transf_entrada: round2(tEnt),
      transf_saida: round2(tSai),
      invest_entrada: round2(tIent),
      invest_saida: round2(tIsai),
      saldo_final: saldo,
    },
    hoje,
  };
}

module.exports = {
  sugestoes, conciliar, conciliarSugestoes, desvincular, buscarTitulos,
  novoLancamento, transferencia, telaConciliacao, extrato, fluxo,
};
