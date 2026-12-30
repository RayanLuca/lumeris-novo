"use strict";
// Agenda e cronograma semanal: porte fiel de rotina/Agenda.java (Aplicação 3).
// Compromissos (única/semanal/mensal/anual; semanal em 21/12/2026: "dia" = dia da semana, 0 = segunda), rotinas por dia da semana, feito/não
// feito, agenda de cada login com a trava da agenda de todos e as tarefas do
// CRM do responsável. Permissões internas do Java (Trilha.chefe/gestor/
// funcao/naEquipe) reconstruídas a partir de `usuario` (linha processada de
// acesso_usuarios); a equipe do gestor é calculada como em
// AcessoUsuarios.equipeDe (áreas do funcionário + equipe_mais - equipe_menos).
// IllegalArgumentException do Java vira ApiError 400; SecurityException, 403.
const { one, all, transacao } = require("../core/database");
const { ApiError, trilha, trilhaLinha } = require("../core/auth-util");
const {
  truthy, ou, s, str, toInt, parseDate, diasNoMes, isoDia, wd, somarDias,
  diffDias, hojeIso, br, asList, asMap,
} = require("./_util");

const CATEGORIAS = ["Bancos", "Contas a pagar", "Contas a receber", "Faturamento", "Folha e RH", "Contabilidade",
  "Impostos", "Projetos", "Estoque", "Gestão", "Outros"];
const RECS = ["unica", "semanal", "mensal", "anual"];
const MODOS = ["dia", "dia_util", "ultimo_util"];
const AJUSTES = ["antecipar", "adiar", "manter"];
const TELAS = {};
for (const [k, v] of [["", ""], ["conciliacao", "Conciliação bancária"], ["pagar", "Contas a pagar"], ["receber", "Contas a receber"],
  ["continua", "Manutenção preventiva"], ["instalacao", "Projetos instalação"], ["manutencao", "Projetos manutenção"],
  ["projeto360", "Projeto 360°"], ["estoque", "Estoque de materiais"], ["presenca", "Controle de presença"], ["rh", "RH e Pessoas"],
  ["folha", "Folha de pagamento"], ["relatorio", "Relatório semanal / mensal"], ["painel", "Painel executivo"], ["dre", "DRE"],
  ["custos", "Contas fixas / variáveis"], ["fluxo", "Fluxo de caixa"], ["extrato", "Extrato de movimentações"],
  ["comercial", "Relatórios › Comercial"]]) TELAS[k] = v;

const erro = (msg) => new ApiError(msg, 400);
const proibido = (msg) => new ApiError(msg, 403);

function agora() {
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function txt(v) {
  const t = s(v).trim();
  return t === "" ? null : t;
}
// Agenda.hora: "H:MM" estrito, devolve "HH:MM".
function hora(v, nome) {
  const p = s(v).trim().split(":");
  const inteiro = (x) => (/^[+-]?\d+$/.test(x.trim()) ? Number(x.trim()) : NaN);
  const h = p.length === 2 ? inteiro(p[0]) : NaN, m = p.length === 2 ? inteiro(p[1]) : NaN;
  if (!(h >= 0 && h <= 23 && m >= 0 && m <= 59)) throw erro(`${nome} inválido (use HH:MM).`);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}
const horaOpc = (v, nome) => (s(v).trim() === "" ? null : hora(v, nome));
// Long.parseLong do Java: número trunca; texto só dígitos com sinal opcional.
function parseLong(v, msg) {
  if (typeof v === "number" && Number.isFinite(v)) return Math.trunc(v);
  const t = str(v).trim();
  if (!/^[+-]?\d+$/.test(t)) throw erro(msg);
  return Number(t);
}

async function feriados() {
  const conj = new Set();
  for (const r of await all("SELECT data FROM feriados")) conj.add(str(r.data));
  return conj;
}
const util = (iso, fer) => wd(iso) <= 4 && !fer.has(iso); // seg..sex, fora feriado

// ------------------------------------------------------------------ contexto (Trilha)
function semAcento(t) { return s(t).normalize("NFKD").replace(/[̀-ͯ]/g, ""); }
const chaveArea = (a) => semAcento(a).trim().toLowerCase();

// AcessoUsuarios.equipeDe: null = vê todos (admin/master); senão ids da
// equipe, o próprio incluído. Colaborador: só ele mesmo.
async function equipeDe(u) {
  if (!u || u.tipo === "admin" || u.tipo === "master") return null;
  const uid = toInt(u.id);
  const ids = new Set([uid]);
  if (!truthy(u.gestor)) return ids;
  const areas = new Set(asList(u.areas).map(chaveArea));
  if (areas.size) {
    const rows = await all(
      "SELECT a.id, f.area FROM acesso_usuarios a JOIN funcionarios f ON f.id=a.func_id WHERE a.tipo='operacional'");
    for (const r of rows) if (areas.has(chaveArea(r.area))) ids.add(toInt(r.id));
  }
  const validos = new Set((await all("SELECT id FROM acesso_usuarios WHERE tipo='operacional'")).map((r) => toInt(r.id)));
  for (const x of asList(u.equipe_mais)) if (validos.has(toInt(x))) ids.add(toInt(x));
  for (const x of asList(u.equipe_menos)) ids.delete(toInt(x));
  ids.add(uid);
  return ids;
}

async function contexto(quem, ip, usuario) {
  const u = usuario || null;
  const chefe = !u || u.tipo === "admin" || u.tipo === "master";
  const equipe = await equipeDe(u);
  return {
    quem, ip, usuario: u, chefe, equipe,
    eu: u ? toInt(u.id) : null,
    gestor: !!u && truthy(u.gestor) && !chefe,
    funcao: (nome) => chefe || asList(u && u.funcoes).includes(nome),
    naEquipe: (uid) => equipe === null || (uid !== null && uid !== undefined && equipe.has(toInt(uid))),
    // Trilha.autor: com login vale o nome; sem pessoa, o que veio digitado.
    autor: (digitado) => {
      const nome = u ? s(u.nome) : "";
      if (nome !== "") return nome;
      if (digitado === null || digitado === undefined) return null;
      const t = str(digitado).trim();
      return t === "" ? null : t;
    },
  };
}

// ------------------------------------------------------------------ agenda de cada login
// 30/12/2026: o que veio do sistema antigo tem só o nome digitado em "responsável", sem login. Quando esse nome é de
// um único login, o compromisso é dele; quando não dá para saber, fica como "sem dono" e não entra na agenda de ninguém.
async function donosPorNome() {
  const rows = await all("SELECT id, usuario, nome FROM acesso_usuarios WHERE bloqueado=0");
  const n = (v) => semAcento(v).trim().toLowerCase().replace(/\s+/g, " ");
  return (x) => {
    if (truthy(x.bloqueio) || truthy(x.dono_id) || !truthy(x.responsavel)) return x;
    const r = n(x.responsavel);
    const exatos = rows.filter((u) => n(u.usuario) === r || n(u.nome) === r);
    const achou = exatos.length ? exatos : rows.filter((u) => n(u.nome).split(" ").includes(r));
    return achou.length === 1 ? { ...x, dono_id: achou[0].id } : x;
  };
}
async function pessoas(ctx, soEquipe) {
  let rows;
  try {
    rows = (await all("SELECT id, nome FROM acesso_usuarios WHERE bloqueado=0 ORDER BY lower(nome)"))
      .map((r) => ({ id: r.id, nome: r.nome }));
  } catch { return []; }
  if (soEquipe) rows = rows.filter((r) => ctx.naEquipe(r.id));
  return rows;
}
async function visiveis(ctx) {
  if (ctx.chefe || ctx.funcao("ver_agenda_todos")) return pessoas(ctx, false);
  return ctx.gestor ? pessoas(ctx, true) : [];
}

async function dono(ctx, d, atual) {
  if (!ctx.chefe && !ctx.gestor) return ctx.eu;
  const v = "dono_id" in d ? d.dono_id : (atual !== null && atual !== undefined ? atual : ctx.eu);
  if (v === null || v === undefined || v === "") return ctx.eu;
  const id = parseLong(v, "Dono da agenda inválido.");
  if (!(await one("SELECT 1 AS ok FROM acesso_usuarios WHERE id=$1", [id]))) {
    throw erro("Login não encontrado para esta agenda.");
  }
  if (!ctx.naEquipe(id)) throw proibido("Esta pessoa não é da sua equipe.");
  return id;
}

async function podeMexer(ctx, row0, acao) {
  if (ctx.chefe) return;
  const row = (await donosPorNome())(row0);
  if (truthy(row.bloqueio)) {
    if (ctx.funcao("travar_agenda")) return;
    throw proibido('Só quem tem acesso total ou a função "Travar a agenda de todos" mexe na trava da agenda.');
  }
  if (row.dono_id === null || row.dono_id === undefined || !ctx.naEquipe(row.dono_id)) {
    throw proibido(`Só o dono deste compromisso (ou o gestor da equipe dele) pode ${acao}.`);
  }
}

async function conflito(data0, horaIni, ignorar) {
  const data = parseDate(data0);
  if (data === null) return null;
  const rows = await all(
    "SELECT * FROM agenda_itens WHERE bloqueio=1 AND ativo=1 AND data<=$1 AND COALESCE(ate_data, data)>=$1",
    [data]);
  for (const r of rows) {
    if (ignorar !== null && ignorar !== undefined && r.id === ignorar) continue;
    const hi = s(r.hora_ini);
    if (hi === "" || (horaIni !== null && horaIni !== undefined && horaIni !== "" && hi <= horaIni &&
        horaIni < (truthy(r.hora_fim) ? str(r.hora_fim) : "24:00"))) return r;
  }
  return null;
}

async function checarTrava(data, horaIni) {
  const b = await conflito(data, horaIni, null);
  if (b !== null) {
    const faixa = truthy(b.hora_ini) ? `${b.hora_ini} às ${b.hora_fim}` : "o dia todo";
    throw erro(`Agenda travada em ${br(parseDate(data))} (${faixa}): ${b.titulo}. Escolha outro dia ou horário.`);
  }
}

// ------------------------------------------------------------------ cadastro
const itens = () => all("SELECT * FROM agenda_itens ORDER BY ativo DESC, rec, COALESCE(dia, 99), data, lower(titulo)");
const sim = (v) => (typeof v === "boolean" ? v : typeof v === "number" ? v === 1 : v === "1" || v === "true");
const desligado = (v) => (typeof v === "boolean" ? !v : typeof v === "number" ? v === 0 : v === "0");

// Trilha.registrar com antes/depois: só as chaves que mudaram; nada mudou, nada grava.
async function registrarTrava(ctx, acao, iid, antes, depois) {
  let a = antes, d = depois;
  if (antes && depois) {
    a = {}; d = {};
    for (const k of new Set([...Object.keys(antes), ...Object.keys(depois)])) {
      const x = antes[k] === undefined ? null : antes[k], y = depois[k] === undefined ? null : depois[k];
      if (!(typeof x === "number" && typeof y === "number" ? x === y : x === y)) { a[k] = x; d[k] = y; }
    }
    if (!Object.keys(a).length) return;
  }
  await trilha(ctx.quem, ctx.ip, acao, "agenda_itens", iid, a, d);
}

async function salvarItem(ctx, d, iid0) {
  let antes = null;
  if (iid0 !== null) {
    antes = await one("SELECT * FROM agenda_itens WHERE id=$1", [iid0]);
    if (!antes) throw erro("Compromisso não encontrado.");
    await podeMexer(ctx, antes, "alterar");
  }
  const bloqueio = sim(d.bloqueio) ? 1 : 0;
  if (bloqueio === 1 && !ctx.funcao("travar_agenda")) {
    throw proibido('Só quem tem acesso total ou a função "Travar a agenda de todos" trava a agenda de todos.');
  }
  const titulo = txt(d.titulo);
  if (titulo === null) throw erro(bloqueio === 0 ? "Informe o que precisa ser feito." : "Informe o motivo da trava (ex.: reunião geral).");
  const rec = truthy(d.rec) ? str(d.rec) : "unica";
  if (!RECS.includes(rec)) throw erro("Repetição inválida.");
  if (bloqueio === 1 && rec !== "unica") throw erro("A trava da agenda vale para uma data ou um período (sem repetição).");
  const hi = horaOpc(d.hora_ini, "Horário de início"), hf = horaOpc(d.hora_fim, "Horário de fim");
  if ((hi !== null) !== (hf !== null) && bloqueio === 1) {
    throw erro("Informe o horário de início e de fim da trava (ou deixe os dois vazios para o dia todo).");
  }
  if (hi !== null && hf !== null && hf <= hi) throw erro("O horário de fim precisa ser depois do início.");
  let data = parseDate(d.data);
  let modo = truthy(d.modo) ? str(d.modo) : "dia";
  let dia = null;
  if (rec === "unica" || rec === "anual") {
    if (data === null) throw erro("Informe a data.");
    modo = "dia";
  } else if (rec === "semanal") {
    dia = parseLong(d.dia, "Informe o dia da semana.");
    if (dia < 0 || dia > 6) throw erro("Dia da semana inválido.");
    modo = "dia";
    data = null;
  } else {
    if (!MODOS.includes(modo)) throw erro("Tipo de dia inválido.");
    if (modo !== "ultimo_util") {
      dia = parseLong(d.dia, "Informe o dia do mês.");
      if (dia < 1 || dia > (modo === "dia" ? 31 : 23)) {
        throw erro(modo === "dia" ? "Dia do mês inválido." : "O dia útil vai de 1 a 23.");
      }
    }
    data = null;
  }
  const ajuste = truthy(d.ajuste) ? str(d.ajuste) : "antecipar";
  if (!AJUSTES.includes(ajuste)) throw erro("Ajuste de fim de semana inválido.");
  let ini = parseDate(d.inicio);
  const fim = parseDate(d.fim);
  if (rec !== "unica" && ini === null && iid0 === null) ini = hojeIso();
  if (ini !== null && fim !== null && fim < ini) throw erro("O fim da vigência é antes do início.");
  const tela = truthy(d.tela) ? str(d.tela) : "";
  const ateData = bloqueio === 1 ? parseDate(d.ate_data) : null;
  if (ateData !== null && data !== null && ateData < data) throw erro("O fim da trava é antes do início.");
  const donoId = bloqueio === 1 ? null : await dono(ctx, d, antes ? antes.dono_id : null);
  if (bloqueio === 0 && rec === "unica" && data !== null) await checarTrava(data, hi);
  let nomeDono = null;
  if (donoId !== null && donoId !== 0) {
    const r = await one("SELECT nome FROM acesso_usuarios WHERE id=$1", [donoId]);
    nomeDono = r ? str(r.nome) : null;
  }
  const cat = bloqueio === 1 ? "Gestão" : (txt(d.categoria) !== null ? txt(d.categoria) : "Outros");
  const resp = bloqueio === 1 ? "Todos" : (nomeDono !== null ? nomeDono : txt(d.responsavel));
  const vals = [titulo, txt(d.descricao), cat, rec, data, dia, modo, ajuste, ini, fim, resp,
    Object.prototype.hasOwnProperty.call(TELAS, tela) ? tela : "",
    desligado(d.ativo) && d.ativo !== null && d.ativo !== undefined ? 0 : 1,
    donoId, bloqueio, hi, hf, ateData];
  const iid = await transacao(async (tx) => {
    if (iid0 !== null) {
      await tx.query(
        "UPDATE agenda_itens SET titulo=$1, descricao=$2, categoria=$3, rec=$4, data=$5, dia=$6, modo=$7, ajuste=$8, " +
        "inicio=$9, fim=$10, responsavel=$11, tela=$12, ativo=$13, dono_id=$14, bloqueio=$15, hora_ini=$16, hora_fim=$17, ate_data=$18 WHERE id=$19",
        [...vals, iid0]);
      return iid0;
    }
    const r = await tx.one(
      "INSERT INTO agenda_itens (titulo, descricao, categoria, rec, data, dia, modo, ajuste, inicio, fim, responsavel, tela, ativo, " +
      "dono_id, bloqueio, hora_ini, hora_fim, ate_data, criado_em) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19) RETURNING id",
      [...vals, agora()]);
    return r.id;
  });
  if (bloqueio === 1) {
    await registrarTrava(ctx, antes === null ? "travar agenda" : "alterar trava da agenda", iid, antes,
      { titulo, data: vals[4], ate: vals[vals.length - 1], hora_ini: hi, hora_fim: hf });
  }
  return iid;
}

async function excluirItem(ctx, iid) {
  const r = await one("SELECT * FROM agenda_itens WHERE id=$1", [iid]);
  if (!r) return;
  await podeMexer(ctx, r, "excluir");
  await transacao(async (tx) => {
    await tx.query("DELETE FROM agenda_feitos WHERE tipo='cal' AND ref=$1", [iid]);
    await tx.query("DELETE FROM agenda_itens WHERE id=$1", [iid]);
  });
}

// ------------------------------------------------------------------ em que dia cai
function diaDoMes(it, ano, mes, fer) {
  const ult = diasNoMes(ano, mes);
  const modo = s(it.modo);
  if (modo === "ultimo_util") {
    let d = isoDia(ano, mes, ult);
    while (!util(d, fer)) d = somarDias(d, -1);
    return d;
  }
  if (modo === "dia_util") {
    let n = 0;
    for (let dia = 1; dia <= ult; dia++) {
      const d = isoDia(ano, mes, dia);
      if (util(d, fer)) { n++; if (n === toInt(it.dia)) return d; }
    }
    return null;
  }
  let d = isoDia(ano, mes, Math.min(truthy(it.dia) ? toInt(it.dia) : 1, ult));
  const passo = s(it.ajuste) === "antecipar" ? -1 : s(it.ajuste) === "adiar" ? 1 : 0;
  while (passo !== 0 && !util(d, fer)) d = somarDias(d, passo);
  return d;
}

function datasItem(it, de, ate, fer) {
  const ini = parseDate(it.inicio), fim = parseDate(it.fim);
  const lo = ini !== null && ini > de ? ini : de;
  const hi = fim !== null && fim < ate ? fim : ate;
  const out = [];
  if (hi < lo) return out;
  const rec = s(it.rec);
  if (rec === "unica") {
    const d = parseDate(it.data);
    if (d !== null) out.push(d);
  } else if (rec === "anual") {
    const b = parseDate(it.data);
    if (b !== null) {
      const mes = Number(b.slice(5, 7)), dia = Number(b.slice(8, 10));
      for (let ano = Number(lo.slice(0, 4)); ano <= Number(hi.slice(0, 4)); ano++) {
        out.push(isoDia(ano, mes, Math.min(dia, diasNoMes(ano, mes))));
      }
    }
  } else if (rec === "semanal") {
    // uma semana antes e uma depois: o ajuste de feriado pode trazer a data para dentro (ou levar para fora) do período
    const passo = s(it.ajuste) === "antecipar" ? -1 : s(it.ajuste) === "adiar" ? 1 : 0;
    let d = somarDias(lo, -7);
    d = somarDias(d, (((truthy(it.dia) ? toInt(it.dia) : 0) - wd(d)) % 7 + 7) % 7);
    const limite = somarDias(hi, 7);
    while (d <= limite) {
      let x = d;
      while (passo !== 0 && !util(x, fer)) x = somarDias(x, passo);
      out.push(x);
      d = somarDias(d, 7);
    }
  } else {
    let a = Number(lo.slice(0, 4)), m = Number(lo.slice(5, 7));
    if (m > 1) m--; else { a--; m = 12; }
    let fa = Number(hi.slice(0, 4)), fm = Number(hi.slice(5, 7));
    if (fm < 12) fm++; else { fa++; fm = 1; }
    while (a < fa || (a === fa && m <= fm)) {
      const d = diaDoMes(it, a, m, fer);
      if (d !== null) out.push(d);
      if (m < 12) m++; else { a++; m = 1; }
    }
  }
  return out.filter((d) => d >= lo && d <= hi);
}

// ------------------------------------------------------------------ cronograma semanal
const rotinas = () => all("SELECT * FROM agenda_rotinas ORDER BY dia_semana, hora_ini, lower(titulo)");

function camposRotina(d, base) {
  const b = base || {};
  const g = (k) => (k in d ? d[k] : b[k]);
  const titulo = txt(g("titulo"));
  if (titulo === null) throw erro("Informe a atividade.");
  const hi = hora(g("hora_ini"), "Horário de início"), hf = hora(g("hora_fim"), "Horário de fim");
  if (hf <= hi) throw erro("O horário de fim precisa ser depois do início.");
  const de = parseDate(g("de")), ate = parseDate(g("ate"));
  if (de !== null && ate !== null && ate < de) throw erro("O fim da vigência é antes do início.");
  const tela = truthy(g("tela")) ? str(g("tela")) : "";
  const at = g("ativo");
  return {
    titulo, descricao: txt(g("descricao")),
    categoria: txt(g("categoria")) !== null ? txt(g("categoria")) : "Outros",
    hora_ini: hi, hora_fim: hf, de, ate, responsavel: txt(g("responsavel")),
    tela: Object.prototype.hasOwnProperty.call(TELAS, tela) ? tela : "",
    ativo: at !== null && at !== undefined && desligado(at) ? 0 : 1,
    dono_id: b.dono_id === undefined ? null : b.dono_id,
  };
}

async function comDono(ctx, c, d, atual) {
  const dn = await dono(ctx, d, atual);
  c.dono_id = dn;
  if (dn !== null && dn !== 0) {
    const r = await one("SELECT nome FROM acesso_usuarios WHERE id=$1", [dn]);
    if (r) c.responsavel = r.nome;
  }
  return c;
}

function diaSemana(v) {
  const x = parseLong(v, "Dia da semana inválido.");
  if (x < 0 || x > 6) throw erro("Dia da semana inválido.");
  return x;
}

async function inserirRotina(tx, c, dia) {
  const r = await tx.one(
    "INSERT INTO agenda_rotinas (titulo, descricao, categoria, dia_semana, hora_ini, hora_fim, de, ate, responsavel, tela, ativo, " +
    "dono_id, criado_em) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id",
    [c.titulo, c.descricao, c.categoria, dia, c.hora_ini, c.hora_fim, c.de, c.ate, c.responsavel, c.tela, c.ativo,
     c.dono_id, agora()]);
  return r.id;
}

async function criarRotinas(ctx, d) {
  const c = await comDono(ctx, camposRotina(d, null), d, null);
  const dias = [...new Set(asList(ou(d.dias, [])).map(diaSemana))].sort((x, y) => x - y);
  if (!dias.length) throw erro("Escolha pelo menos um dia da semana.");
  return transacao(async (tx) => {
    const ids = [];
    for (const dia of dias) ids.push(await inserirRotina(tx, c, dia));
    return ids;
  });
}

async function salvarRotina(ctx, rid, d) {
  const r = await one("SELECT * FROM agenda_rotinas WHERE id=$1", [rid]);
  if (!r) throw erro("Rotina não encontrada.");
  await podeMexer(ctx, r, "alterar");
  const dia = "dia_semana" in d ? diaSemana(d.dia_semana) : toInt(r.dia_semana);
  const corte = parseDate(d.a_partir);
  const ini = parseDate(r.de);
  if (corte !== null && (ini === null || corte > ini)) {
    if (truthy(r.ate) && corte > str(r.ate)) {
      throw erro("A data de início da mudança é depois do fim da vigência desta rotina.");
    }
    const d2 = { ...d, de: corte, ate: "ate" in d ? d.ate : r.ate };
    const c = await comDono(ctx, camposRotina(d2, r), d, r.dono_id);
    return transacao(async (tx) => {
      await tx.query("UPDATE agenda_rotinas SET ate=$1 WHERE id=$2", [somarDias(corte, -1), r.id]);
      return inserirRotina(tx, c, dia);
    });
  }
  const c = await comDono(ctx, camposRotina(d, r), d, r.dono_id);
  await transacao(async (tx) => {
    await tx.query(
      "UPDATE agenda_rotinas SET titulo=$1, descricao=$2, categoria=$3, dia_semana=$4, hora_ini=$5, hora_fim=$6, de=$7, ate=$8, " +
      "responsavel=$9, tela=$10, ativo=$11, dono_id=$12 WHERE id=$13",
      [c.titulo, c.descricao, c.categoria, dia, c.hora_ini, c.hora_fim, c.de, c.ate, c.responsavel, c.tela, c.ativo,
       c.dono_id, r.id]);
  });
  return toInt(r.id);
}

async function excluirRotina(ctx, rid, aPartir) {
  const corte = parseDate(aPartir);
  const r = await one("SELECT * FROM agenda_rotinas WHERE id=$1", [rid]);
  if (r) await podeMexer(ctx, r, "remover");
  await transacao(async (tx) => {
    if (corte !== null) await tx.query("UPDATE agenda_rotinas SET ate=$1 WHERE id=$2", [somarDias(corte, -1), rid]);
    else {
      await tx.query("DELETE FROM agenda_feitos WHERE tipo='rot' AND ref=$1", [rid]);
      await tx.query("DELETE FROM agenda_rotinas WHERE id=$1", [rid]);
    }
  });
}

// ------------------------------------------------------------------ feito / não feito
async function marcar(ctx, d) {
  const tipo = d.tipo;
  const ref = truthy(d.ref) ? toInt(d.ref) : 0;
  const data = parseDate(d.data);
  const desfazer = d.feito !== null && d.feito !== undefined && desligado(d.feito);
  if (tipo === "crm" && ref !== 0) {
    const a = await one("SELECT responsavel_id FROM crm_atividades WHERE id=$1", [ref]);
    if (!a) throw erro("Tarefa não encontrada.");
    if (!ctx.naEquipe(a.responsavel_id)) throw proibido("Esta tarefa do CRM é de outra pessoa.");
    // Gancho do BlocoVendas (Agenda.concluirCrm -> VendasCrm.concluirAtividade):
    // require preguiçoso para não quebrar enquanto crm.js não existe.
    let crm = null;
    try { crm = require("./crm"); } catch { crm = null; }
    if (!crm || typeof crm.concluirAtividade !== "function") {
      throw new ApiError("CRM não ligado: concluir tarefa do CRM pela agenda ainda não está disponível.", 501);
    }
    await crm.concluirAtividade(ref, { reabrir: desfazer }, ctx.quem, ctx.ip, ctx.usuario);
    return;
  }
  if (!(tipo === "cal" || tipo === "rot") || ref === 0 || data === null) throw erro("Marcação inválida.");
  const tab = tipo === "cal" ? "agenda_itens" : "agenda_rotinas";
  const row = await one(`SELECT * FROM ${tab} WHERE id=$1`, [ref]);
  if (!row) throw erro("Tarefa não encontrada.");
  if (truthy(row.bloqueio)) throw erro("A trava da agenda não é tarefa: não se marca como feita.");
  await podeMexer(ctx, row, "marcar como feito");
  await transacao(async (tx) => {
    if (desfazer) {
      await tx.query("DELETE FROM agenda_feitos WHERE tipo=$1 AND ref=$2 AND data=$3", [tipo, ref, data]);
    } else {
      await tx.query(
        "INSERT INTO agenda_feitos (tipo, ref, data, por, obs, feito_em) VALUES ($1,$2,$3,$4,$5,$6) " +
        "ON CONFLICT (tipo, ref, data) DO UPDATE SET por=EXCLUDED.por, obs=EXCLUDED.obs, feito_em=EXCLUDED.feito_em",
        [tipo, ref, data, ctx.autor(d.por), txt(d.obs), agora()]);
    }
  });
}

// 30/12/2026: muda a data (e a hora) direto na janela do compromisso. Só o que acontece uma vez; o que se repete muda no cadastro.
async function reagendar(ctx, d) {
  const ref = truthy(d.ref) ? toInt(d.ref) : 0, data = parseDate(d.data), hi = horaOpc(d.hora, "Horário");
  if (data === null || ref === 0) throw erro("Escolha a nova data.");
  if (data < hojeIso()) throw erro("A nova data já passou.");
  if (d.tipo === "crm") {
    const a = await one("SELECT responsavel_id, feito_em FROM crm_atividades WHERE id=$1", [ref]);
    if (!a) throw erro("Tarefa não encontrada.");
    if (!ctx.naEquipe(a.responsavel_id)) throw proibido("Esta tarefa do CRM é de outra pessoa.");
    if (truthy(a.feito_em)) throw erro("Esta tarefa já foi concluída.");
    await require("./crm").concluirAtividade(ref, { data, hora: hi }, ctx.quem, ctx.ip, ctx.usuario);
    return;
  }
  const it = d.tipo === "cal" ? await one("SELECT * FROM agenda_itens WHERE id=$1", [ref]) : null;
  if (!it) throw erro("Compromisso não encontrado.");
  if (it.rec !== "unica" || truthy(it.bloqueio)) throw erro("Este compromisso se repete. Mude a data em Editar cadastro.");
  // mudou a hora: mantém a duração quando ela cabe no mesmo dia
  let hf = null;
  if (hi !== null && truthy(it.hora_ini) && truthy(it.hora_fim)) {
    const m = (h) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5)), fim = m(hi) + m(str(it.hora_fim)) - m(str(it.hora_ini));
    if (fim < 1440) hf = `${String(Math.floor(fim / 60)).padStart(2, "0")}:${String(fim % 60).padStart(2, "0")}`;
  }
  await salvarItem(ctx, { ...it, data, hora_ini: hi, hora_fim: hf }, ref);
}

// 30/12/2026: passa de uma vez os compromissos sem dono (vindos do sistema antigo) para a agenda de uma pessoa.
// Só preenche quem está sem dono: nunca tira de alguém.
// O que nasceu em projetos, instalação, CRM ou comercial vem separado e desmarcado (pedido do usuário).
const TELAS_OUTROS = new Set(["comercial", "crm", "instalacoes", "obras", "entregas", "campo", "projeto360", "statusprojetos"]);
const deOutroModulo = (x) => TELAS_OUTROS.has(s(x.tela)) || /projeto|instala|visita|vistoria|entrega|manuten|crm|comercial/.test(semAcento(x.categoria).toLowerCase());
async function passar(ctx, d) {
  if (!ctx.chefe) throw proibido("Só o administrador define o dono dos compromissos sem dono.");
  const id = parseLong(d.dono_id, "Escolha a pessoa."), p = await one("SELECT nome FROM acesso_usuarios WHERE id=$1 AND bloqueado=0", [id]);
  if (!p) throw erro("Login não encontrado para esta agenda.");
  const ids = (l) => [...new Set(asList(l).map(toInt).filter((x) => x > 0))];
  const pedidos = [["agenda_itens", ids(d.itens)], ["agenda_rotinas", ids(d.rotinas)]];
  if (!pedidos.some(([, l]) => l.length)) throw erro("Marque pelo menos um compromisso.");
  return transacao(async (tx) => {
    let total = 0;
    for (const [tab, l] of pedidos) for (const x of l) {
      const antes = await tx.one(`SELECT id, dono_id, responsavel FROM ${tab} WHERE id=$1 AND dono_id IS NULL${tab === "agenda_itens" ? " AND COALESCE(bloqueio,0)=0" : ""} FOR UPDATE`, [x]);
      if (!antes) continue;
      await tx.query(`UPDATE ${tab} SET dono_id=$1, responsavel=$2 WHERE id=$3`, [id, p.nome, x]);
      await tx.query(...trilhaLinha(ctx.quem, ctx.ip, "definir dono da agenda", tab, x, antes, { ...antes, dono_id: id, responsavel: p.nome }));
      total++;
    }
    return { total, nome: p.nome };
  });
}

// ------------------------------------------------------------------ de quem é a agenda na tela
// alvo: null = todos; número = uma pessoa; Set = equipe.
function alvo(ctx, ver) {
  const todos = ctx.chefe || ctx.funcao("ver_agenda_todos");
  if (!todos && !ctx.gestor) return { alvo: ctx.eu, semDono: false };
  if (ver === "sem" && todos) return { alvo: "sem", semDono: true };
  if (ver === "todos" || (ctx.eu === null && !truthy(ver))) {
    return todos ? { alvo: null, semDono: true } : { alvo: ctx.equipe, semDono: false };
  }
  const vs = s(ver);
  if (vs !== "" && /^\d+$/.test(vs)) {
    const v = Number(vs);
    if (todos || ctx.naEquipe(v)) return { alvo: v, semDono: false };
  }
  return { alvo: ctx.eu, semDono: false };
}

function filtro(al) {
  return (x) => {
    if (truthy(x.bloqueio)) return true;
    if (al.alvo === null) return true;
    const dn = x.dono_id;
    if (al.alvo === "sem") return !truthy(dn);
    if (al.alvo instanceof Set) return dn !== null && dn !== undefined && al.alvo.has(toInt(dn));
    return (dn !== null && dn !== undefined && toInt(dn) === al.alvo) || (al.semDono && (dn === null || dn === undefined));
  };
}

async function tarefasCrm(de, ate, alvoAlvo, hoje) {
  let sql = "SELECT a.*, o.numero, o.cliente_nome, o.cliente_id FROM crm_atividades a JOIN crm_oportunidades o ON o.id=a.oportunidade_id " +
    "WHERE COALESCE(a.agendada, CASE WHEN a.feito_em IS NULL THEN 1 ELSE 0 END)=1 AND a.data IS NOT NULL " +
    "AND ((a.data BETWEEN $1 AND $2) OR (a.feito_em IS NULL AND a.data < $3))";
  const args = [de, ate, hoje];
  if (alvoAlvo instanceof Set) {
    const ord = [...alvoAlvo].sort((x, y) => x - y);
    if (!ord.length) return [];
    sql += ` AND a.responsavel_id IN (${ord.map((_, i) => `$${args.length + i + 1}`).join(",")})`;
    args.push(...ord);
  } else if (alvoAlvo === "sem") {
    sql += " AND a.responsavel_id IS NULL";
  } else if (alvoAlvo !== null) {
    sql += ` AND a.responsavel_id=$${args.length + 1}`;
    args.push(alvoAlvo);
  }
  let rows;
  try { rows = await all(`${sql} ORDER BY a.data, a.hora, a.id`, args); } catch { return []; }
  await require("./cliente-codigo").enriquecerCodigos(all, rows);
  return rows.map((a) => {
    const feito = truthy(a.feito_em);
    return {
      tipo: "crm", ref: a.id, data: a.data,
      titulo: `${truthy(a.tipo) ? str(a.tipo) : "Tarefa"}: ${str(a.descricao)}`,
      descricao: `CRM · ${str(a.cliente_nome)}`,   // 21/12/2026: sem número OP
      categoria: "CRM", responsavel: a.responsavel, tela: "crm", op_id: a.oportunidade_id,
      cliente_codigo: a.cliente_codigo || null, cliente_codigo_legado: a.cliente_codigo_legado || null,
      hora_ini: a.hora, feito, por: null, feito_em: a.feito_em, obs: null,
      atrasada: !feito && str(a.data) < hoje,
    };
  });
}

async function periodo(ctx, de0, ate0, hoje, diasAtraso, ver) {
  if (!hoje) hoje = hojeIso();
  const de = parseDate(de0), ate = parseDate(ate0);
  if (de === null || ate === null || ate < de || diffDias(de, ate) > 800) throw erro("Período inválido.");
  const al = alvo(ctx, ver);
  const ok = filtro(al);
  const fer = await feriados();
  const comDonoCerto = await donosPorNome();
  const todosItens = (await itens()).map(comDonoCerto), todasRotinas = (await rotinas()).map(comDonoCerto);
  const semDono = (l, tipo) => l.filter((x) => truthy(x.ativo) && !truthy(x.bloqueio) && !truthy(x.dono_id))
    .map((x) => ({ tipo, id: x.id, outro: deOutroModulo(x), categoria: x.categoria, titulo: x.titulo, responsavel: x.responsavel, rec: x.rec, data: x.data, dia: x.dia, modo: x.modo, ajuste: x.ajuste, dia_semana: x.dia_semana, hora_ini: x.hora_ini }));
  const orfaos = ctx.chefe || ctx.funcao("ver_agenda_todos") ? [...semDono(todosItens, "cal"), ...semDono(todasRotinas, "rot")] : [];
  const cal = todosItens.filter(ok);
  const rot = todasRotinas.filter(ok);
  const lim = somarDias(hoje, -diasAtraso);
  const lo = de < lim ? de : lim;
  const feitos = new Map();
  for (const r of await all("SELECT * FROM agenda_feitos WHERE data BETWEEN $1 AND $2", [lo, ate])) {
    feitos.set(`${r.tipo}|${toInt(r.ref)}|${r.data}`, r);
  }
  const oc = (tipo, x, d, extra) => {
    const f = feitos.get(`${tipo}|${toInt(x.id)}|${d}`);
    return {
      tipo, ref: x.id, data: d, titulo: x.titulo, descricao: x.descricao, categoria: x.categoria,
      responsavel: x.responsavel, tela: x.tela, feito: !!f,
      por: f ? f.por : null, feito_em: f ? f.feito_em : null, obs: f ? f.obs : null,
      ...(extra || {}),
    };
  };
  const ocs = [], atrasadas = [], travas = [];
  for (const it of cal) {
    if (!truthy(it.ativo)) continue;
    if (truthy(it.bloqueio)) {
      const d0 = parseDate(it.data), d1 = parseDate(ou(it.ate_data, it.data));
      let d = d0 === null ? null : (d0 > de ? d0 : de);
      const fimTrava = d1 !== null && d1 < ate ? d1 : ate;
      while (d !== null && d1 !== null && d <= fimTrava) {
        const o = oc("cal", it, d, { bloqueio: true, hora_ini: it.hora_ini, hora_fim: it.hora_fim, atrasada: false });
        ocs.push(o); travas.push(o);
        d = somarDias(d, 1);
      }
      continue;
    }
    for (const d of datasItem(it, lo, ate, fer)) {
      const o = oc("cal", it, d, { rec: it.rec, hora_ini: it.hora_ini, hora_fim: it.hora_fim });
      const atr = d < hoje && !o.feito;
      o.atrasada = atr;
      if (d >= de && d <= ate) ocs.push(o);
      if (atr && d >= lim) atrasadas.push(o);
    }
  }
  for (let d = de; d <= ate; d = somarDias(d, 1)) {
    if (fer.has(d)) continue;
    for (const r of rot) {
      if (truthy(r.ativo) && toInt(r.dia_semana) === wd(d) &&
          (!truthy(r.de) || str(r.de) <= d) && (!truthy(r.ate) || d <= str(r.ate))) {
        const o = oc("rot", r, d, { hora_ini: r.hora_ini, hora_fim: r.hora_fim });
        o.travada = travas.some((t) => t.data === o.data && (!truthy(t.hora_ini) ||
          (str(t.hora_ini) < str(r.hora_fim) && str(r.hora_ini) < (truthy(t.hora_fim) ? str(t.hora_fim) : "24:00"))));
        ocs.push(o);
      }
    }
  }
  for (const t of await tarefasCrm(de, ate, al.alvo, hoje)) {
    const td = str(t.data);
    if (de <= td && td <= ate) ocs.push(t);
    if (t.atrasada && td >= lim) atrasadas.push(t);
  }
  const cmp = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
  ocs.sort((x, y) => cmp(str(x.data), str(y.data)) || cmp(s(x.hora_ini), s(y.hora_ini)) || cmp(s(x.titulo), s(y.titulo)));
  atrasadas.sort((x, y) => cmp(str(x.data), str(y.data)));
  const fers = {};
  for (const r of await all("SELECT data, nome FROM feriados WHERE data BETWEEN $1 AND $2", [de, ate])) {
    fers[str(r.data)] = r.nome;
  }
  try {
    const { mapaCodigos } = require("./cliente-codigo");
    const mapa = await mapaCodigos(all);
    const porNome = [];
    for (const r of await all("SELECT id, nome FROM fiscal_tomadores")) {
      const c = mapa.get(Number(r.id));
      if (c && str(r.nome).trim().length >= 4) porNome.push([str(r.nome).trim().toUpperCase(), c]);
    }
    for (const o of [...ocs, ...atrasadas, ...cal]) {
      if (o.cliente_codigo) continue;
      const texto = `${str(o.titulo)} ${str(o.descricao)}`.toUpperCase();
      const achou = porNome.filter(([nome]) => texto.includes(nome));
      if (achou.length === 1) {
        o.cliente_codigo = achou[0][1].codigo;
        o.cliente_codigo_legado = achou[0][1].legado;
      }
    }
  } catch { /* agenda segue sem código */ }
  return {
    hoje, de, ate, itens: cal, rotinas: rot, ocorrencias: ocs, atrasadas, feriados: fers,
    categorias: CATEGORIAS, telas: TELAS, chefe: ctx.chefe,
    eu: ctx.usuario ? ctx.usuario.id : null,
    ver: al.alvo === null || al.alvo instanceof Set ? "todos" : al.alvo,
    sem_dono: orfaos.length, sem_dono_lista: al.alvo === "sem" && ctx.chefe ? orfaos : [],
    pessoas: await visiveis(ctx), pode_travar: ctx.funcao("travar_agenda"), gestor: ctx.gestor,
    dono_opcoes: ctx.chefe || ctx.gestor ? await pessoas(ctx, true) : [],
  };
}

async function avisos(ctx) {
  const hoje = hojeIso();
  const p = await periodo(ctx, hoje, somarDias(hoje, 7), hoje, 45, "");
  const pend = p.ocorrencias.filter((o) =>
    (o.tipo === "cal" || o.tipo === "crm") && !truthy(o.bloqueio) && !o.feito && p.hoje === o.data);
  const atras = p.atrasadas.filter((o) => str(o.data) < str(p.hoje));
  const vistos = new Set(), travas = [];
  for (const o of p.ocorrencias) {
    if (truthy(o.bloqueio) && !vistos.has(o.ref)) { vistos.add(o.ref); travas.push(o); }
  }
  const agoraD = new Date(), pad = (n) => String(n).padStart(2, "0");
  return {
    hoje: p.hoje, agora: `${pad(agoraD.getHours())}:${pad(agoraD.getMinutes())}`,
    tarefas: pend, atrasadas: atras, travas, total: pend.length + atras.length,
  };
}

// ------------------------------------------------------------------ modelo inicial
const MODELO_AGENDA = [
  ["Gerar boletos e NFs das manutenções contínuas", "Faturamento", "dia_util", 1, "continua",
    "Conferir os contratos ativos em Manutenção contínua, emitir a NF de cada um e gerar o boleto com o vencimento do contrato."],
  ["Pedir os documentos do mês à contabilidade", "Contabilidade", "dia", 25, "",
    "Solicitar guias, folha e demais documentos do mês. Ao receber, lançar os valores em RH › Folha (campos da contabilidade)."],
  ["Enviar o pagamento do cartão Flash", "Folha e RH", "ultimo_util", null, "folha",
    "Carga do cartão Flash dos cooperados referente ao mês seguinte, faturada a partir do fechamento do dia 25."],
  ["Fechar o cartão Flash do mês seguinte e pedir o faturamento", "Folha e RH", "dia", 25, "folha",
    "Conferir os valores em Folha de pagamento › Flash · dia 25 e pedir o faturamento. O pagamento sai no último dia útil."],
  ["Fechar a folha dos cooperados e enviar à cooperativa", "Folha e RH", "dia", 1, "folha",
    "Folha de pagamento › Cooperados · fechamento dia 01: conferir a presença do mês, copiar o total e enviar à cooperativa (pagamento dia 5)."],
  ["Fechamento do mês: presença, folha e relatório mensal", "Gestão", "dia_util", 3, "folha",
    "Seguir os 5 passos de Folha de pagamento › Resumo e contas a pagar e depois salvar o Relatório mensal com os saldos dos bancos."],
];
const MODELO_ROTINAS = [
  ["Conciliação bancária", "Bancos", [0, 1, 2, 3, 4], "08:00", "09:00", "conciliacao", "Importar o extrato de cada conta e conciliar todas as linhas pendentes."],
  ["Contas a pagar", "Contas a pagar", [0, 1, 2, 3, 4], "09:00", "10:00", "pagar", "Conferir o que vence hoje e nos próximos dias, programar e dar baixa nos pagamentos."],
  ["Contas a receber", "Contas a receber", [0, 1, 2, 3, 4], "10:00", "11:00", "receber", "Conferir recebimentos do dia, cobrar os vencidos e atualizar previsões."],
  ["Emissão de notas fiscais", "Faturamento", [1, 3], "11:00", "12:00", "projeto360", "Emitir as NFs dos projetos concluídos e atualizar a situação da nota no cadastro."],
  ["Estoque", "Estoque", [0, 2], "14:00", "15:00", "estoque", "Lançar retiradas e notas de compra, conferir a aba Reposição e os saldos negativos."],
  ["Manutenção dos projetos", "Projetos", [1, 3], "14:00", "15:30", "projeto360", "Atualizar status, custos e a lista “o que falta” de cada projeto em aberto."],
  ["Manutenção das pastas de projetos", "Projetos", [2], "15:00", "16:00", "", "Organizar contratos, NFs e comprovantes nas pastas de cada projeto."],
  ["Melhorias de processos", "Gestão", [4], "14:00", "15:30", "", "Revisar o que travou na semana e ajustar rotinas, modelos e cadastros."],
  ["Fechamento semanal", "Gestão", [4], "15:30", "17:00", "relatorio", "Salvar o Relatório semanal com os saldos dos bancos e conferir o Painel executivo."],
];

async function carregarModelo(ctx, qual) {
  if (!ctx.chefe) throw proibido("O modelo sugerido (rotina do financeiro) só é carregado pelo administrador ou pelo master.");
  let ag = 0, ro = 0;
  if ((qual === "tudo" || qual === "agenda") && !(await one("SELECT 1 AS ok FROM agenda_itens LIMIT 1"))) {
    for (const m of MODELO_AGENDA) {
      await salvarItem(ctx, { titulo: m[0], categoria: m[1], rec: "mensal", modo: m[2], dia: m[3], tela: m[4], descricao: m[5] }, null);
      ag++;
    }
  }
  if ((qual === "tudo" || qual === "rotinas") && !(await one("SELECT 1 AS ok FROM agenda_rotinas LIMIT 1"))) {
    for (const m of MODELO_ROTINAS) {
      ro += (await criarRotinas(ctx, { titulo: m[0], categoria: m[1], dias: m[2], hora_ini: m[3], hora_fim: m[4], tela: m[5], descricao: m[6] })).length;
    }
  }
  return { agenda: ag, rotinas: ro };
}

// ------------------------------------------------------------------ rotas agenda/*
// Retorna {tratado, valor}: tratado=false deixa o index seguir para o 501.
async function rotaAgenda(method, sub, body, query, quem, ip, usuario) {
  if (sub !== "agenda" && !String(sub).startsWith("agenda/")) return { tratado: false };
  const partes = String(sub).split("/");
  const p1 = partes[1] || "", p2 = partes[2] || "";
  const rid = p2 !== "" && /^\d+$/.test(p2) ? Number(p2) : null;
  const d = asMap(body), q = query || {};
  const conhecida =
    p1 === "itens" || p1 === "rotinas" ||
    (p1 === "feito" && method === "POST") ||
    (p1 === "reagendar" && method === "PUT") ||
    (p1 === "passar" && method === "PUT") ||
    (p1 === "modelo" && method === "POST") ||
    (p1 === "avisos" && method === "GET") ||
    (p1 === "" && method === "GET");
  if (!conhecida) throw new ApiError("Rota da Agenda não encontrada.", 404);
  const ctx = await contexto(quem, ip, usuario);
  const ok = (valor) => ({ tratado: true, valor });
  if (p1 === "itens") {
    if (method === "POST") return ok({ id: await salvarItem(ctx, d, null) });
    if (method === "PUT" && rid !== null && rid !== 0) await salvarItem(ctx, d, rid);
    else if (method === "DELETE" && rid !== null && rid !== 0) await excluirItem(ctx, rid);
    return ok({ ok: true });
  }
  if (p1 === "rotinas") {
    if (method === "POST") return ok({ ids: await criarRotinas(ctx, d) });
    if (method === "PUT" && rid !== null && rid !== 0) return ok({ id: await salvarRotina(ctx, rid, d) });
    if (method === "DELETE" && rid !== null && rid !== 0) await excluirRotina(ctx, rid, q.a_partir);
    return ok({ ok: true });
  }
  if (p1 === "feito") { await marcar(ctx, d); return ok({ ok: true }); }
  if (p1 === "passar") return ok(await passar(ctx, d));
  if (p1 === "reagendar") { await reagendar(ctx, d); return ok({ ok: true }); }
  if (p1 === "modelo") return ok(await carregarModelo(ctx, truthy(d.qual) ? str(d.qual) : "tudo"));
  if (p1 === "avisos") return ok(await avisos(ctx));
  return ok(await periodo(ctx, q.de, q.ate, null, 45, q.ver));
}

// TV Mês (30/12/2026): todos os afazeres agendados do mês, de todos, para o
// calendário que alterna com o ranking — compromissos, rotinas, travas e
// tarefas do CRM, sem filtrar por dono nem tipo.
async function ocorrenciasTvMes(periodoMes) {
  const [ano, mes] = periodoMes.split("-").map(Number);
  const de = isoDia(ano, mes, 1), ate = isoDia(ano, mes, diasNoMes(ano, mes));
  const ctx = await contexto("tv", null, null); // sem login = chefe: vê todos
  const p = await periodo(ctx, de, ate, hojeIso(), 0, "todos");
  return p.ocorrencias;
}
module.exports = { rotaAgenda, ocorrenciasTvMes };
