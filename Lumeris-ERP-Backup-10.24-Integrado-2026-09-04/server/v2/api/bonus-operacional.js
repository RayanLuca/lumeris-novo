"use strict";
// Bonificação operacional (Pessoas › Bonificação operacional): as mesmas regras do Financeiro do notebook.
// - Obras de INSTALAÇÃO com data de conclusão (entrega técnica) no mês, pelo nº de módulos do projeto, a partir de
//   novembro/2026 (param bonus_inicio).
// - Coordenador: todas as obras do mês + um valor por obra homologada no mês. Ajudante: as obras em que aparece no
//   Controle de presença. Terceiro: marcado na obra; o valor é o campo Instalação do projeto (linha 20 da DRE).
// - Descontos por pessoa e mês; total negativo passa para o mês seguinte. Não gera conta a pagar.
// - A parte da equipe própria entra no custo da obra e na DRE, linha 73. Terceiros não entram de novo.
const { query, one, all, transacao } = require("../core/database");
const { ApiError } = require("../core/auth-util");
const { truthy, s, str, num, toInt, parseDate, hojeIso } = require("./_util");

const PAPEIS = { coordenador: "Coordenador (todas as obras + homologação)", ajudante: "Ajudante (obras em que trabalhou)",
  terceiro: "Terceiro (valor da Instalação do projeto)" };
const INICIO_PADRAO = "2026-11";
const r2 = (v) => { const x = Number(v) || 0; return Math.sign(x) * Math.round((Math.abs(x) + 1e-9) * 100) / 100 || 0; };
const dd = (n) => String(n).padStart(2, "0");
const anoMes = (a, m) => `${a}-${dd(m)}`;
const mesDe = (d) => { const x = parseDate(d); return x ? x.slice(0, 7) : null; };
const proximo = (am) => { const [a, m] = am.split("-").map(Number); return m === 12 ? anoMes(a + 1, 1) : anoMes(a, m + 1); };
const fimDoMes = (am) => { const [a, m] = am.split("-").map(Number); return `${am}-${dd(new Date(Date.UTC(a, m, 0)).getUTCDate())}`; };
const vazio = (v) => v === null || v === undefined || v === "";
const marcado = (v) => v === 1 || v === "1" || v === true;

async function participantes(ctx = { all }) {
  const vals = new Map();
  for (const r of await ctx.all("SELECT * FROM bonus_valores ORDER BY inicio")) {
    if (!vals.has(r.part_id)) vals.set(r.part_id, []);
    vals.get(r.part_id).push(r);
  }
  return (await ctx.all("SELECT * FROM bonus_participantes ORDER BY ativo DESC, COALESCE(ordem, 99), id"))
    .map((r) => ({ ...r, valores: vals.get(r.id) || [] }));
}
// valores em vigor numa data (o último "a partir de" até ela); sem nenhum, zero
function valorEm(part, data) {
  let v = { valor_modulo: 0, valor_homologacao: 0 };
  for (const x of part.valores)
    if (str(x.inicio) <= s(data).slice(0, 10)) v = { valor_modulo: num(x.valor_modulo), valor_homologacao: num(x.valor_homologacao) };
  return v;
}
async function base() {
  const p = await one("SELECT valor FROM params WHERE chave='bonus_inicio'");
  const inicio = /^\d{4}-\d{2}/.test(s(p && p.valor)) ? s(p.valor).slice(0, 7) : INICIO_PADRAO;
  const parts = await participantes();
  const obras = await all("SELECT id, id_projeto, cliente, data_conclusao, modulos, equipe, empresa, instalacao, homologado, data_homologacao FROM instalacao");
  const pres = new Set((await all("SELECT DISTINCT func_id, destino FROM presenca_locais WHERE destino LIKE 'instalacao:%'"))
    .map((r) => `${str(r.destino).split(":")[1]}|${r.func_id}`));
  const marc = new Map((await all("SELECT * FROM bonus_obra")).map((r) => [`${r.ref}|${r.part_id}`, truthy(r.incluido)]));
  const funcs = new Map((await all("SELECT id, ativo, desligamento FROM funcionarios")).map((r) => [r.id, r]));
  for (const x of parts) {                       // desligado não aparece (nem conta no custo) a partir do mês da saída
    const f = x.func_id ? funcs.get(x.func_id) : null;
    const saida = f ? parseDate(f.desligamento) : null;
    x._saida = f ? (saida || (truthy(f.ativo) ? null : "0001-01-01")) : null;
  }
  return { inicio, parts, obras, pres, marc };
}
const noQuadro = (x, am) => truthy(x.ativo) && (x._saida === null || x._saida > fimDoMes(am));
function celula(part, o, b) {
  const naPresenca = !!part.func_id && b.pres.has(`${o.id}|${part.func_id}`);
  const padrao = part.papel === "coordenador" || (part.papel === "ajudante" && naPresenca);
  const m = b.marc.get(`${o.id}|${part.id}`);
  return { incluido: m === undefined ? padrao : m, padrao, na_presenca: naPresenca };
}
const porData = (campo) => (a, b) => (str(a[campo]) < str(b[campo]) ? -1 : str(a[campo]) > str(b[campo]) ? 1 : a.id - b.id);

function brutoMes(b, am) {
  const vale = am >= b.inicio;
  const ativos = b.parts.filter((x) => noQuadro(x, am));
  const doMes = vale ? b.obras.filter((o) => mesDe(o.data_conclusao) === am).sort(porData("data_conclusao")) : [];
  const pp = new Map(b.parts.map((x) => [x.id, { modulos: 0, obras: 0, valor_obras: 0, homologacoes: 0, valor_homologacao: 0 }]));
  const linhas = doMes.map((o) => {
    const mod = num(o.modulos), celulas = {};
    for (const x of ativos) {
      const c = celula(x, o, b), taxa = valorEm(x, o.data_conclusao).valor_modulo;
      const v = !c.incluido ? 0 : x.papel === "terceiro" ? num(o.instalacao) : mod * taxa;
      celulas[x.id] = { ...c, valor: r2(v), taxa };
      if (!c.incluido) continue;
      const q = pp.get(x.id);
      if (x.papel !== "terceiro") q.modulos += mod;
      q.obras += 1; q.valor_obras += v;
    }
    return { id: o.id, id_projeto: o.id_projeto, cliente: o.cliente, data: o.data_conclusao, modulos: o.modulos, equipe: o.equipe,
      empresa: o.empresa, instalacao: o.instalacao, homologado: o.homologado, data_homologacao: o.data_homologacao, celulas };
  });
  const homolog = vale ? b.obras.filter((o) => s(o.homologado) === "Sim" && mesDe(o.data_homologacao) === am).sort(porData("data_homologacao")) : [];
  for (const x of ativos.filter((y) => y.papel === "coordenador"))
    for (const o of homolog) {
      pp.get(x.id).homologacoes += 1;
      pp.get(x.id).valor_homologacao += valorEm(x, o.data_homologacao).valor_homologacao;
    }
  return { linhas, homolog, pp, vale };
}

async function calcular(ano, mes) {
  const am = anoMes(ano, mes), b = await base();
  const desc = new Map((await all("SELECT * FROM bonus_descontos")).map((r) => [`${anoMes(r.ano, r.mes)}|${r.part_id}`, r]));
  const desconto = (m, x) => num((desc.get(`${m}|${x.id}`) || {}).valor);
  // saldo negativo que passa de um mês para o outro, desde o início
  const saldo = new Map(b.parts.map((x) => [x.id, 0]));
  for (let cur = b.inicio; cur < am; cur = proximo(cur)) {
    const { pp } = brutoMes(b, cur);
    for (const x of b.parts) {
      const q = pp.get(x.id), t = q.valor_obras + q.valor_homologacao + desconto(cur, x) + saldo.get(x.id);
      saldo.set(x.id, t < 0 ? t : 0);
    }
  }
  const { linhas, homolog, pp, vale } = brutoMes(b, am);
  const pessoas = b.parts.filter((x) => noQuadro(x, am)).map((x) => {
    const q = pp.get(x.id), dv = desconto(am, x), bruto = q.valor_obras + q.valor_homologacao, v = valorEm(x, `${am}-28`);
    return { id: x.id, nome: x.nome, papel: x.papel, func_id: x.func_id ?? null, ativo: x.ativo,
      valor_modulo: v.valor_modulo, valor_homologacao: v.valor_homologacao, modulos: q.modulos, obras: q.obras,
      valor_obras: r2(q.valor_obras), homologacoes: q.homologacoes, valor_homologacao_total: r2(q.valor_homologacao),
      bruto: r2(bruto), desconto: r2(dv), desconto_obs: (desc.get(`${am}|${x.id}`) || {}).obs ?? null,
      saldo_anterior: r2(saldo.get(x.id)), total: r2(bruto + dv + saldo.get(x.id)) };
  });
  const tot = (f) => r2(pessoas.filter(f).reduce((t, x) => t + Math.max(x.total, 0), 0));
  const hoje = hojeIso();
  return {
    ano, mes, vale, inicio: b.inicio, obras: linhas,
    homologacoes: homolog.map((o) => ({ id: o.id, id_projeto: o.id_projeto, cliente: o.cliente, data: o.data_homologacao, empresa: o.empresa })),
    pessoas, papeis: PAPEIS, sem_modulos: linhas.filter((o) => num(o.modulos) <= 0).map((o) => o.id_projeto || o.cliente),
    participantes: b.parts.map(({ _saida, ...x }) => ({ ...x, no_mes: noQuadro({ ...x, _saida }, am), desligado: _saida !== null && _saida <= hoje })),
    modulos_mes: linhas.reduce((t, o) => t + num(o.modulos), 0),
    totais: { geral: tot(() => true), equipe: tot((x) => x.papel !== "terceiro"), terceiros: tot((x) => x.papel === "terceiro") },
    funcionarios: await all("SELECT id, nome, funcao, tipo FROM funcionarios WHERE ativo=1 AND (desligamento IS NULL OR desligamento='' OR desligamento > $1) ORDER BY nome", [hoje]),
    pagamento: `${proximo(am)}-01`,
  };
}

// ------------------------------------------------------------------ custo da obra e DRE (linha 73)
// Um item por obra e mês: módulos no mês da entrega técnica e homologação no mês dela. Só a equipe própria.
async function custosEquipe() {
  const b = await base(), out = [];
  const equipe = b.parts.filter((x) => truthy(x.ativo) && x.papel !== "terceiro");
  const item = (o, data, v, rot) => { if (v) out.push({ ref: o.id, data: parseDate(data), valor: r2(v), empresa: o.empresa, rotulo: `${rot} · ${s(o.id_projeto)} · ${s(o.cliente)}` }); };
  for (const o of b.obras) {
    const m = mesDe(o.data_conclusao), h = mesDe(o.data_homologacao);
    if (m && m >= b.inicio && num(o.modulos) > 0)
      item(o, o.data_conclusao, equipe.filter((x) => noQuadro(x, m) && celula(x, o, b).incluido)
        .reduce((t, x) => t + num(o.modulos) * valorEm(x, o.data_conclusao).valor_modulo, 0), "Bônus por módulo");
    if (s(o.homologado) === "Sim" && h && h >= b.inicio)
      item(o, o.data_homologacao, equipe.filter((x) => x.papel === "coordenador" && noQuadro(x, h))
        .reduce((t, x) => t + valorEm(x, o.data_homologacao).valor_homologacao, 0), "Bônus de homologação");
  }
  return out;
}
async function porObra() {
  const out = {};
  for (const x of await custosEquipe()) out[x.ref] = r2((out[x.ref] || 0) + x.valor);
  return out;
}

// ------------------------------------------------------------------ gravações
async function salvarValor(d, ctx = { query, one }) {
  const inicio = parseDate(d.inicio), pid = toInt(d.part_id), vm = num(d.valor_modulo), vh = num(d.valor_homologacao);
  if (!inicio) throw new ApiError("Informe a data em que o valor passa a valer.");
  if (!(await ctx.one("SELECT 1 AS x FROM bonus_participantes WHERE id=$1", [pid]))) throw new ApiError("Participante não encontrado.");
  if (vm < 0 || vh < 0) throw new ApiError("Valor não pode ser negativo.");
  await ctx.query(
    "INSERT INTO bonus_valores (part_id, inicio, valor_modulo, valor_homologacao) VALUES ($1,$2,$3,$4) " +
    "ON CONFLICT(part_id, inicio) DO UPDATE SET valor_modulo=excluded.valor_modulo, valor_homologacao=excluded.valor_homologacao",
    [pid, inicio, vm, vh]);
}
async function salvarParticipante(d) {
  const nome = s(d.nome).trim().replace(/\s+/g, " ").slice(0, 80);
  if (!nome) throw new ApiError("Informe o nome.");
  if (!Object.prototype.hasOwnProperty.call(PAPEIS, s(d.papel))) throw new ApiError("Papel inválido.");
  const fid = /^\d+$/.test(s(d.func_id)) ? Number(d.func_id) : null;
  if (d.papel === "ajudante" && !fid)
    throw new ApiError("Escolha o funcionário: o ajudante recebe pelas obras em que aparece no Controle de presença.");
  const ativo = [0, "0", false].includes(d.ativo) ? 0 : 1;
  await transacao(async (ctx) => {
    if (truthy(d.id)) {
      await ctx.query("UPDATE bonus_participantes SET nome=$1, papel=$2, func_id=$3, ativo=$4 WHERE id=$5", [nome, d.papel, fid, ativo, toInt(d.id)]);
      return;
    }
    const r = await ctx.one("INSERT INTO bonus_participantes (nome, papel, func_id, ativo, criado_em) VALUES ($1,$2,$3,$4,$5) RETURNING id",
      [nome, d.papel, fid, ativo, `${hojeIso()}T00:00:00`]);
    if (!vazio(d.valor_modulo)) await salvarValor({ ...d, part_id: r.id }, ctx);
  });
}
async function salvarProjeto(d) {
  const ref = toInt(d.ref);
  const atual = await one("SELECT data_homologacao FROM instalacao WHERE id=$1", [ref]);
  if (!atual) throw new ApiError("Obra não encontrada.");
  const pay = {};
  for (const k of ["modulos", "instalacao"]) if (k in d) pay[k] = vazio(d[k]) ? null : num(d[k]);
  if ("data_homologacao" in d) pay.data_homologacao = parseDate(d.data_homologacao);
  if ("homologado" in d) {
    const h = { sim: "Sim", "não": "Não", nao: "Não" }[s(d.homologado).trim().toLowerCase()] || null;
    pay.homologado = h;
    if (h !== "Sim") pay.data_homologacao = null;
    else if (!truthy(d.data_homologacao)) pay.data_homologacao = atual.data_homologacao || hojeIso();
  }
  const ks = Object.keys(pay);
  if (ks.length) await query(`UPDATE instalacao SET ${ks.map((k, i) => `${k}=$${i + 1}`).join(",")} WHERE id=$${ks.length + 1}`, [...ks.map((k) => pay[k]), ref]);
}
async function marcarObra(d) {
  const ref = toInt(d.ref), pid = toInt(d.part_id);
  const part = (await participantes()).find((x) => x.id === pid);
  const obra = await one("SELECT * FROM instalacao WHERE id=$1", [ref]);
  if (!part || !obra) throw new ApiError("Obra ou participante não encontrado.");
  if (vazio(d.incluido)) await query("DELETE FROM bonus_obra WHERE ref=$1 AND part_id=$2", [ref, pid]);
  else await query("INSERT INTO bonus_obra (ref, part_id, incluido) VALUES ($1,$2,$3) ON CONFLICT(ref, part_id) DO UPDATE SET incluido=excluded.incluido",
    [ref, pid, marcado(d.incluido) ? 1 : 0]);
  // terceiro marcado numa obra sem Instalação: grava módulos × valor dele (é o que vai à DRE na linha 20)
  if (part.papel === "terceiro" && marcado(d.incluido) && num(obra.instalacao) <= 0) {
    const v = num(obra.modulos) * valorEm(part, obra.data_conclusao).valor_modulo;
    if (v > 0) await salvarProjeto({ ref, instalacao: r2(v) });
  }
}
async function salvarDesconto(d) {
  const k = [toInt(d.ano), toInt(d.mes), toInt(d.part_id)], obs = s(d.obs).trim().slice(0, 200);
  if (vazio(d.valor) && !obs) await query("DELETE FROM bonus_descontos WHERE ano=$1 AND mes=$2 AND part_id=$3", k);
  else await query("INSERT INTO bonus_descontos (ano, mes, part_id, valor, obs) VALUES ($1,$2,$3,$4,$5) " +
    "ON CONFLICT(ano, mes, part_id) DO UPDATE SET valor=excluded.valor, obs=excluded.obs", [...k, -Math.abs(num(d.valor)), obs || null]);
}
async function rotaBonus(method, partes, body, qs) {
  const acao = partes[2] || "", id = partes[3] || "";
  const hoje = hojeIso(), anterior = Number(hoje.slice(5, 7)) > 1
    ? [Number(hoje.slice(0, 4)), Number(hoje.slice(5, 7)) - 1] : [Number(hoje.slice(0, 4)) - 1, 12];
  const ano = toInt(qs.ano || body.ano || anterior[0]), mes = toInt(qs.mes || body.mes || anterior[1]);
  const acoes = { participante: salvarParticipante, valor: salvarValor, obra: marcarObra, projeto: salvarProjeto,
    desconto: (d) => salvarDesconto({ ano, mes, ...d }) };
  if (method === "PUT" && Object.prototype.hasOwnProperty.call(acoes, acao)) await acoes[acao](body);
  else if (method === "DELETE" && acao === "valor" && /^\d+$/.test(id)) await query("DELETE FROM bonus_valores WHERE id=$1", [Number(id)]);
  else if (method === "DELETE" && acao === "participante" && /^\d+$/.test(id)) {
    await transacao(async (ctx) => {
      for (const t of ["bonus_valores", "bonus_obra", "bonus_descontos"]) await ctx.query(`DELETE FROM ${t} WHERE part_id=$1`, [Number(id)]);
      await ctx.query("DELETE FROM bonus_participantes WHERE id=$1", [Number(id)]);
    });
  } else if (method !== "GET") throw new ApiError("Rota de bonificação não encontrada.", 404);
  return calcular(ano, mes);
}

module.exports = { rotaBonus, calcular, custosEquipe, porObra };
