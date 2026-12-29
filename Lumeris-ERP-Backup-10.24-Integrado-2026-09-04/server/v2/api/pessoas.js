"use strict";
// Pessoas: porte de pessoas/PessoasCadastro.java + PessoasPresenca.java
// (funcionários, feriados, grade de presença, escala, alocar, confirmar),
// com as regras de PessoasBase e a checagem de documentos de obra do Rh.
// Folha, bônus, rescisões, terceiros e rh/* ficam para as próximas fases (501).
const { query, one, all, transacao } = require("../core/database");
const { ApiError } = require("../core/auth-util");
const cadastros = require("./cadastros");
const {
  truthy, ou, s, str, num, toInt, idDaRota, parseDate, diasNoMes, mm, isoDia,
  wd, somarDias, diffDias, hojeIso, br, normEmpresa, digitos, asList,
} = require("./_util");

const TIPOS = ["CLT", "COOPERADO", "ESTAGIARIO", "TERCEIRIZADO"];
const AREAS = ["OBRA", "ADM", "COMERCIAL"];
const SITUACOES = { P: "Presente", M: "Meio período", F: "Falta", A: "Atestado", FE: "Férias", FO: "Folga" };
const TRABALHO = new Set(["P", "M"]);
const ESCRITORIO = "escritorio";

// campo -> tipo ("str", "data", "float", "int"), na ordem do Java
const CAMPOS_FUNC = [
  ["nome", "str"], ["funcao", "str"], ["tipo", "str"], ["area", "str"], ["empresa", "str"], ["admissao", "data"],
  ["desligamento", "data"], ["ativo", "int"], ["ordem", "int"], ["remuneracao_base", "str"], ["salario", "float"],
  ["vt_dia", "float"], ["flash_valor", "float"], ["flash_base", "str"], ["adiantamento_pct", "float"],
  ["taxa_coop_pct", "float"], ["outros_beneficios", "float"], ["obs", "str"], ["diaria_obra", "float"],
  ["va_mensal", "float"], ["cpf", "str"], ["nascimento", "data"], ["telefone", "str"], ["cnh_categoria", "str"],
  ["contato_emergencia", "str"], ["rg", "str"], ["endereco", "str"], ["pis", "str"], ["banco_pix", "str"],
  ["escolaridade", "str"], ["dependentes", "str"], ["tam_camiseta", "str"], ["tam_calca", "str"], ["tam_botina", "str"],
  ["cep", "str"],
];

// ------------------------------------------------------------------ funcionários
async function funcionarios() {
  return all("SELECT * FROM funcionarios ORDER BY ativo DESC, ordem, lower(nome)");
}

async function salvarFuncionario(d, fid) {
  const vals = {};
  for (const [k, t] of CAMPOS_FUNC) {
    if (!(k in d)) continue;
    let v = d[k];
    if (t === "data") v = parseDate(v);
    else if (t === "float") v = v === null || v === undefined || v === "" ? null : num(v);
    else if (t === "int") {
      const zero = (typeof v === "number" && v === 0) || v === "0" || v === false;
      if (zero) v = 0;
      else {
        const texto = str(v).replace(/^-+/, "");
        v = digitos(texto) ? toInt(v) : 1;
      }
    } else if (v !== null && v !== undefined) {
      const texto = str(v).trim();
      v = texto === "" ? null : texto;
    }
    vals[k] = v === undefined ? null : v;
  }
  if (fid === null && !truthy(vals.nome)) throw new ApiError("Informe o nome do funcionário.");
  if ("nome" in vals && !truthy(vals.nome)) throw new ApiError("Informe o nome do funcionário.");
  if (truthy(vals.tipo) && !TIPOS.includes(str(vals.tipo).toUpperCase())) throw new ApiError("Tipo inválido.");
  if (truthy(vals.area) && !AREAS.includes(str(vals.area).toUpperCase())) throw new ApiError("Área inválida.");
  for (const k of ["tipo", "area"]) if (truthy(vals[k])) vals[k] = str(vals[k]).toUpperCase();
  if ("empresa" in vals) vals.empresa = normEmpresa(vals.empresa, "ILUMINAR");

  return transacao(async (ctx) => {
    if (fid !== null) {
      if (!(await ctx.one("SELECT 1 AS ok FROM funcionarios WHERE id=$1", [fid]))) {
        throw new ApiError("Funcionário não encontrado.", 404);
      }
      const chaves = Object.keys(vals);
      if (chaves.length) {
        const sets = chaves.map((k, i) => `${k}=$${i + 1}`).join(",");
        await ctx.query(`UPDATE funcionarios SET ${sets} WHERE id=$${chaves.length + 1}`,
          [...chaves.map((k) => vals[k]), fid]);
      }
      return fid;
    }
    if (!("empresa" in vals)) vals.empresa = "ILUMINAR";
    const chaves = Object.keys(vals);
    const r = await ctx.one(
      `INSERT INTO funcionarios (${chaves.join(",")}) VALUES (${chaves.map((_, i) => `$${i + 1}`).join(",")}) RETURNING id`,
      chaves.map((k) => vals[k])
    );
    return r.id;
  });
}

async function excluirFuncionario(fid) {
  if (await one("SELECT 1 AS ok FROM presenca WHERE func_id=$1 LIMIT 1", [fid])) {
    throw new ApiError("Funcionário com presença lançada não pode ser excluído: informe a data de desligamento ou desative.");
  }
  await query("DELETE FROM funcionarios WHERE id=$1", [fid]);
}

// ------------------------------------------------------------------ feriados
async function feriados(ano) {
  if (truthy(ano)) {
    return all("SELECT * FROM feriados WHERE substr(data,1,4)=$1 ORDER BY data", [str(ano)]);
  }
  return all("SELECT * FROM feriados ORDER BY data");
}
async function salvarFeriado(d) {
  const data = parseDate(d.data);
  if (!data) throw new ApiError("Data inválida.");
  const nome = s(d.nome).trim();
  await query(
    "INSERT INTO feriados (data, nome) VALUES ($1,$2) ON CONFLICT (data) DO UPDATE SET nome=excluded.nome",
    [data, nome || "Feriado"]
  );
}
async function excluirFeriado(data) {
  await query("DELETE FROM feriados WHERE data=$1", [data]);
}

// ------------------------------------------------------------------ calendário/vínculo
const vinculado = (f, iso) => {
  const a = parseDate(f.admissao), saida = parseDate(f.desligamento);
  return (!a || iso >= a) && (!saida || iso <= saida);
};
function diasDoMes(ano, mes) {
  const out = [];
  for (let d = 1; d <= diasNoMes(ano, mes); d++) out.push(isoDia(ano, mes, d));
  return out;
}
const noMes = (f, ano, mes) => diasDoMes(ano, mes).some((d) => vinculado(f, d));

// Regras da folha que a grade expõe (PessoasBase.regras): só o mapa da tela.
function regras(p) {
  let faixas;
  try {
    const o = JSON.parse(truthy(p.folha_inss_faixas) ? str(p.folha_inss_faixas) : "[]");
    if (!Array.isArray(o) || !o.length || o.some((x) => !Array.isArray(x) || x.length !== 2)) throw new Error("faixas");
    faixas = o.map((x) => [Number(x[0]), Number(x[1])]);
    if (faixas.some(([a, b]) => !Number.isFinite(a) || !Number.isFinite(b))) throw new Error("faixas");
  } catch {
    faixas = [[1621.00, 7.5], [2902.84, 9.0], [4354.27, 12.0], [8475.55, 14.0]];
  }
  const vazio = (k) => p[k] === null || p[k] === undefined || p[k] === "";
  let adicional = num(p.folha_adicional_extra_pct);
  adicional = (adicional !== 0 ? adicional : 50) / 100;
  const jornada = num(p.folha_jornada_horas) || 8;
  const meio = num(p.folha_meio_periodo_horas) || 4;
  return {
    jornada,
    meio,
    horas_mes: num(p.folha_horas_mes) || 220,
    horas_mes_clt: num(p.folha_horas_mes_clt) || 210,
    adicional,
    adicional_clt: !vazio("folha_adicional_extra_clt_pct") ? num(p.folha_adicional_extra_clt_pct) / 100 : adicional,
    adicional_100: (num(p.folha_adicional_domingo_pct) || 100) / 100,
    vt_desconto: (!vazio("folha_vt_desconto_pct") ? num(p.folha_vt_desconto_pct) : 6) / 100,
    contribuicao: (!vazio("folha_contribuicao_pct") ? num(p.folha_contribuicao_pct) : 1) / 100,
    inss_faixas: faixas,
    tolerancia_atraso: !vazio("folha_tolerancia_atraso_min") ? num(p.folha_tolerancia_atraso_min) : 10,
  };
}

// ------------------------------------------------------------------ destinos/escala
// Escritório + todos os projetos, em qualquer situação (a equipe volta em obra concluída por pós-venda): instalação,
// manutenção, contratos de preventiva, seguros e monitoramentos. O repetido vem com `oculto` (projetos-iguais.js).
const FONTES_DESTINO = [
  ["instalacao", "Instalação", "SELECT id, id_projeto AS codigo, cliente, cliente_id, venda_valor, status_projeto AS st FROM instalacao ORDER BY id DESC"],
  ["manutencao", "Manutenção", "SELECT id, id_projeto AS codigo, cliente, cliente_id, venda_valor, status_fin AS st FROM manutencao ORDER BY id DESC"],
  ["preventiva", "Preventiva", "SELECT id, id_contrato AS codigo, cliente, cliente_id, venda_valor, status_fin AS st, vig_inicio, vig_fim FROM preventiva ORDER BY id DESC"],
  ["seguros", "Seguro", "SELECT id, numero AS codigo, cliente, cliente_id, valor AS venda_valor, status_fin AS st FROM seguros ORDER BY id DESC"],
];
async function destinos() {
  const usos = new Map((await all("SELECT destino, COUNT(*) AS n FROM presenca_locais GROUP BY destino")).map((r) => [r.destino, toInt(r.n)]));
  const projetos = [];
  for (const [tab, tipo, sql] of FONTES_DESTINO) {
    const linhas = await require("./cliente-codigo").enriquecerCodigos(all, await all(sql));
    for (const r of linhas) {
      projetos.push({
        valor: `${tab}:${r.id}`, tab, id: r.id, codigo: s(r.codigo), cliente: s(r.cliente), valor_venda: num(r.venda_valor),
        usos: usos.get(`${tab}:${r.id}`) || 0, vig_inicio: r.vig_inicio, vig_fim: r.vig_fim,
        cliente_codigo: r.cliente_codigo, cliente_codigo_legado: r.cliente_codigo_legado,
        tipo: tab === "seguros" && /^\s*IMS/i.test(s(r.codigo)) ? "Monitoramento" : tipo, status: r.st,
      });
    }
  }
  return [{ valor: ESCRITORIO, rotulo: "Escritório", curto: "ESC", tipo: "Escritório" },
    ...require("../projetos-iguais").semRepetir(projetos).map(({ tab, id, codigo, cliente, valor_venda, usos: u, vig_inicio, vig_fim, ...d }) =>
      ({ ...d, curto: d.rotulo.split(" ").slice(0, 2).join(" ") }))];
}

async function previstos(funcs, dias, ferSet) {
  const out = {};
  if (!dias.length) return out;
  const esc = new Map();
  for (const r of await all("SELECT * FROM escala WHERE de<=$1 AND ate>=$2 ORDER BY id",
    [dias[dias.length - 1], dias[0]])) {
    if (!esc.has(r.func_id)) esc.set(r.func_id, []);
    esc.get(r.func_id).push(r);
  }
  for (const f of funcs) {
    for (const di of dias) {
      if (wd(di) >= 5 || ferSet.has(di) || !vinculado(f, di)) continue;
      const locs = [];
      for (const r of esc.get(f.id) || []) {
        if (str(r.de) <= di && di <= str(r.ate) && !locs.includes(r.destino)) locs.push(r.destino);
      }
      if (!locs.length && (f.area === "ADM" || f.area === "COMERCIAL")) locs.push(ESCRITORIO);
      if (locs.length) out[`${f.id}:${di}`] = locs;
    }
  }
  return out;
}

async function escalaLista(de, ate) {
  const rot = {};
  for (const d of await destinos()) rot[d.valor] = d.rotulo;
  const nomes = {};
  for (const f of await funcionarios()) nomes[f.id] = f.nome;
  let sql = "SELECT * FROM escala";
  const args = [];
  if (truthy(de) && truthy(ate)) { sql += " WHERE de<=$1 AND ate>=$2"; args.push(ate, de); }
  const out = [];
  for (const r of await all(`${sql} ORDER BY de DESC, id DESC`, args)) {
    out.push({ ...r, nome: nomes[r.func_id] === undefined ? "?" : nomes[r.func_id],
               rotulo: rot[r.destino] === undefined ? r.destino : rot[r.destino] });
  }
  return out;
}

// Rh.checarEscala: ASO/NR35/NR10 vencidos bloqueiam escalar em obra.
const DOC_OBRA = { ASO: "ASO", NR35: "NR-35", NR10: "NR-10" };
async function checarEscala(fids, ini, fim) {
  const probs = [];
  const hoje = hojeIso();
  for (const fid of fids) {
    for (const t of Object.keys(DOC_OBRA)) {
      const r = await one(
        "SELECT d.validade, f.nome FROM rh_documentos d JOIN funcionarios f ON f.id=d.func_id " +
        "WHERE d.func_id=$1 AND d.tipo=$2 ORDER BY COALESCE(d.validade, d.emissao) DESC, d.id DESC LIMIT 1",
        [fid, t]
      );
      const v = r ? parseDate(r.validade) : null;
      if (v && v < fim) {
        const ref = ini > hoje ? ini : hoje;
        probs.push(`${r.nome}: ${DOC_OBRA[t]} ${v < ref ? "venceu" : "vence"} em ${br(v)}`);
      }
    }
  }
  if (probs.length) {
    throw new ApiError("Não dá para escalar em obra com documento de segurança vencido — " +
      probs.join("; ") + ". Renove e atualize em RH › Vencimentos.");
  }
}

function ids(lista) {
  const out = [];
  const l = truthy(lista) ? lista : [];
  if (typeof l === "string") {
    for (const c of l) out.push(toInt(c));
    return out;
  }
  for (const x of asList(l)) out.push(toInt(x));
  return out;
}

async function salvarEscala(d) {
  const ini = parseDate(d.de), fim = parseDate(d.ate);
  if (!ini || !fim || fim < ini) throw new ApiError("Informe o período (de / até).");
  if (diffDias(ini, fim) > 366) throw new ApiError("Período muito longo (máx. 1 ano).");
  const dest = s(d.destino);
  if (!(await destinos()).some((x) => dest === x.valor)) throw new ApiError("Escolha o projeto ou local.");
  const fids = ids(d.funcionarios);
  const validos = new Set((await funcionarios()).map((f) => f.id));
  if (!fids.length || !fids.every((id) => validos.has(id))) throw new ApiError("Escolha pelo menos uma pessoa.");
  if (dest !== ESCRITORIO) await checarEscala(fids, ini, fim);
  const agora = new Date();
  const p = (n) => String(n).padStart(2, "0");
  const criado = `${agora.getFullYear()}-${p(agora.getMonth() + 1)}-${p(agora.getDate())} ${p(agora.getHours())}:${p(agora.getMinutes())}:${p(agora.getSeconds())}`;
  await transacao(async (ctx) => {
    for (const fid of fids) {
      await ctx.query("INSERT INTO escala (func_id, destino, de, ate, criado_em) VALUES ($1,$2,$3,$4,$5)",
        [fid, dest, ini, fim, criado]);
    }
  });
  return { criadas: fids.length };
}

async function excluirEscala(eid) {
  await query("DELETE FROM escala WHERE id=$1", [eid]);
}

// ------------------------------------------------------------------ presença
async function grade(anoObj, mesObj) {
  // Sem ano/mês (ex.: PUT de marcações fora da tela), vale o mês atual —
  // antes a marcação gravava e a resposta caía em 400 'None'.
  const agora = new Date();
  const ano = truthy(anoObj) ? toInt(anoObj) : agora.getFullYear();
  const mes = truthy(mesObj) ? toInt(mesObj) : agora.getMonth() + 1;
  const am = `${ano}-${mm(mes)}`;
  const fer = {};
  for (const r of await all("SELECT * FROM feriados WHERE substr(data,1,7)=$1", [am])) fer[str(r.data)] = r.nome;
  const diasIso = diasDoMes(ano, mes);
  const dias = diasIso.map((data) => ({
    data, dia: Number(data.slice(8, 10)), semana: wd(data), fim_semana: wd(data) >= 5,
    feriado: fer[data] === undefined ? null : fer[data],
  }));
  const ini = `${am}-01`, fim = `${am}-31`;
  // quem já saiu continua na grade dos meses em que tem dia marcado
  const comDia = new Set((await all("SELECT DISTINCT func_id FROM presenca WHERE data BETWEEN $1 AND $2", [ini, fim])).map((r) => r.func_id));
  const funcs = (await funcionarios()).filter((f) => (truthy(f.ativo) || comDia.has(f.id)) && noMes(f, ano, mes));
  const marc = {};
  for (const r of await all("SELECT * FROM presenca WHERE data BETWEEN $1 AND $2", [ini, fim])) {
    marc[`${r.func_id}:${r.data}`] = {
      situacao: r.situacao, obs: r.obs, locais: [],
      horas_extra: ou(r.horas_extra, 0), atraso_min: ou(r.atraso_min, 0),
    };
  }
  for (const r of await all("SELECT * FROM presenca_locais WHERE data BETWEEN $1 AND $2 ORDER BY destino", [ini, fim])) {
    const k = `${r.func_id}:${r.data}`;
    if (marc[k]) marc[k].locais.push(r.destino);
  }
  // Ultimo local de todos numa query so (era 1-2 queries por funcionario).
  const ultimos = new Map();
  for (const r of await all(
    "SELECT func_id, destino FROM presenca_locais pl WHERE pl.data < $1 AND pl.data = " +
    "(SELECT MAX(data) FROM presenca_locais WHERE func_id = pl.func_id AND data < $1)", [ini])) {
    if (!ultimos.has(r.func_id)) ultimos.set(r.func_id, []);
    ultimos.get(r.func_id).push(r.destino);
  }
  for (const f of funcs) {
    f.vinculo = diasIso.filter((d) => vinculado(f, d));
    f.ultimo_local = ultimos.get(f.id) || [];
  }
  const prev = {};
  for (const [k, v] of Object.entries(await previstos(funcs, diasIso, new Set(Object.keys(fer))))) {
    if (!marc[k]) prev[k] = v;
  }
  return {
    ano, mes, dias, funcionarios: funcs, marcacoes: marc, situacoes: SITUACOES,
    destinos: await destinos(), regras: regras(await cadastros.paramsGet()),
    previstos: prev, escala: await escalaLista(ini, fim),
  };
}

async function avisosDocumentoObra(lista) {
  // Aviso (sem bloquear): presenca em obra com ASO/NR vencido na data.
  // Bloquear e decisao do dono; a escala ja bloqueia (checarEscala).
  const obra = lista.filter((o) => o && TRABALHO.has(o.situacao) &&
    asList(ou(o.locais, [])).some((l) => l !== ESCRITORIO));
  if (!obra.length) return [];
  const fids = [...new Set(obra.map((o) => toInt(ou(o.func_id, 0))))].filter(Boolean);
  if (!fids.length) return [];
  const docs = await all(
    "SELECT DISTINCT ON (d.func_id, d.tipo) d.func_id, d.tipo, d.validade, f.nome " +
    "FROM rh_documentos d JOIN funcionarios f ON f.id=d.func_id " +
    "WHERE d.func_id = ANY($1::bigint[]) AND d.tipo IN ('ASO','NR35','NR10') " +
    "ORDER BY d.func_id, d.tipo, COALESCE(d.validade, d.emissao) DESC, d.id DESC", [fids]);
  const avisos = [];
  for (const o of obra) {
    const d = parseDate(o.data);
    if (!d) continue;
    for (const doc of docs) {
      if (doc.func_id !== toInt(ou(o.func_id, 0))) continue;
      const v = parseDate(doc.validade);
      if (v && v < d) avisos.push(`${doc.nome}: ${DOC_OBRA[doc.tipo]} venceu em ${br(v)} (presença em obra em ${br(d)})`);
    }
  }
  return [...new Set(avisos)];
}

async function marcar(lista) {
  const validos = new Set((await destinos()).map((d) => d.valor));
  const rg = regras(await cadastros.paramsGet());
  await transacao(async (ctx) => {
    for (const o of lista) {
      const x = o && typeof o === "object" ? o : {};
      const fid = toInt(ou(x.func_id, 0));
      const d = parseDate(x.data);
      if (fid === 0 || !d) throw new ApiError("Marcação inválida.");
      const sit = x.situacao;
      await ctx.query("DELETE FROM presenca_locais WHERE func_id=$1 AND data=$2", [fid, d]);
      if (!truthy(sit)) {
        await ctx.query("DELETE FROM presenca WHERE func_id=$1 AND data=$2", [fid, d]);
        continue;
      }
      if (typeof sit !== "string" || !(sit in SITUACOES)) throw new ApiError("Situação inválida.");
      const trab = TRABALHO.has(sit);
      const he = trab ? num(x.horas_extra) : 0;
      if (he < 0 || he > 16) throw new ApiError("Horas extras inválidas.");
      let at;
      if (!trab) at = 0;
      else if ("atraso_min" in x) {
        const a = num(x.atraso_min);
        const jornadaMin = (sit === "P" ? rg.jornada : rg.meio) * 60;
        if (a < 0 || a > jornadaMin || a !== Math.trunc(a)) {
          throw new ApiError("Atraso inválido: informe os minutos (até a jornada do dia).");
        }
        at = Math.trunc(a);
      } else at = null;
      const obs = s(x.obs).trim();
      await ctx.query(
        "INSERT INTO presenca (func_id, data, situacao, obs, horas_extra, atraso_min) VALUES ($1,$2,$3,$4,$5,$6) " +
        "ON CONFLICT (func_id, data) DO UPDATE SET situacao=excluded.situacao, obs=excluded.obs, " +
        "horas_extra=excluded.horas_extra, atraso_min=COALESCE(excluded.atraso_min, presenca.atraso_min)",
        [fid, d, sit, obs || null, he !== 0 ? he : null, at]
      );
      if (trab) {
        for (const loc of new Set(asList(ou(x.locais, [])))) {
          if (!validos.has(loc)) throw new ApiError("Local inválido.");
          await ctx.query(
            "INSERT INTO presenca_locais (func_id, data, destino) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
            [fid, d, loc]
          );
        }
      }
    }
  });
  return avisosDocumentoObra(lista);
}

async function confirmarPrevistos(de, ate) {
  const hoje = hojeIso();
  const ini = parseDate(de);
  let fim = parseDate(ate);
  if (!ini || !fim || fim < ini || diffDias(ini, fim) > 62) {
    throw new ApiError("Período inválido (máx. 2 meses).");
  }
  if (hoje < fim) fim = hoje;
  if (fim < ini) return { confirmados: 0 };
  const dias = [];
  for (let x = ini; x <= fim; x = somarDias(x, 1)) dias.push(x);
  const fer = new Set((await all("SELECT data FROM feriados")).map((r) => str(r.data)));
  const ocupados = new Set(
    (await all("SELECT func_id, data FROM presenca WHERE data BETWEEN $1 AND $2", [ini, fim]))
      .map((r) => `${r.func_id}:${r.data}`)
  );
  const ativos = (await funcionarios()).filter((f) => truthy(f.ativo));
  const lista = [];
  for (const [k, locais] of Object.entries(await previstos(ativos, dias, fer))) {
    if (ocupados.has(k)) continue;
    const [fid, data] = k.split(":");
    lista.push({ func_id: Number(fid), data, situacao: "P", locais });
  }
  const avisos = await marcar(lista);
  return { confirmados: lista.length, avisos_documento: avisos };
}

async function alocar(d) {
  const ini = parseDate(d.de), fim = parseDate(d.ate);
  if (!ini || !fim || fim < ini) throw new ApiError("Informe o período (de / até).");
  if (diffDias(ini, fim) > 62) throw new ApiError("Período muito longo (máx. 2 meses por vez).");
  const fids = ids(d.funcionarios);
  if (!fids.length) throw new ApiError("Escolha pelo menos uma pessoa.");
  const sit = ou(d.situacao, "P");
  const locais = asList(ou(d.locais, []));
  const obra = locais.some((x) => x !== ESCRITORIO);
  if (TRABALHO.has(sit) && obra) await checarEscala(fids, ini, fim);
  const fer = new Set((await all("SELECT data FROM feriados")).map((r) => str(r.data)));
  const funcs = {};
  for (const f of await funcionarios()) funcs[f.id] = f;
  const ocupados = new Set(
    (await all("SELECT func_id, data FROM presenca WHERE data BETWEEN $1 AND $2", [ini, fim]))
      .map((r) => `${r.func_id}:${r.data}`)
  );
  const lista = [];
  for (let dia = ini; dia <= fim; dia = somarDias(dia, 1)) {
    const util = wd(dia) < 5 && !fer.has(dia);
    if (util || truthy(d.fins_de_semana)) {
      for (const fid of fids) {
        const f = funcs[fid];
        if (f && vinculado(f, dia) && (truthy(d.sobrescrever) || !ocupados.has(`${fid}:${dia}`))) {
          lista.push({ func_id: fid, data: dia, situacao: sit, locais });
        }
      }
    }
  }
  await marcar(lista);
  return { marcados: lista.length };
}

// ------------------------------------------------------------------ despacho
// Sub-rotas de pessoas fora desta fase e rh/* retornam tratado=false (501 no index),
// exceto sub-rota desconhecida de pessoas, que o Java responde 404.
const PESSOAS_DEPOIS = ["folha", "rateio", "bonus", "contabil", "holerite", "terceiros", "prestadoras", "rescisoes"];

async function rotaPessoas(method, sub, body, queryParams) {
  const partes = sub.split("/");
  if (partes[0] === "rh") return { tratado: false };
  if (partes[0] !== "pessoas") return { tratado: false };
  const nome = partes[1];
  const rid = partes.length > 2 ? partes.slice(2).join("/") : null;
  const ano = ou(queryParams.ano, body.ano);
  const mes = ou(queryParams.mes, body.mes);

  switch (nome) {
    case "funcionarios": {
      if (method === "POST") return { tratado: true, valor: { id: await salvarFuncionario(body, null) } };
      if (method === "PUT" && rid !== null) {
        await salvarFuncionario(body, idDaRota(rid, "Funcionário não encontrado."));
      } else if (method === "DELETE" && rid !== null) {
        await excluirFuncionario(idDaRota(rid, "Funcionário não encontrado."));
      }
      return { tratado: true, valor: await funcionarios() };
    }
    case "feriados": {
      if (method === "POST") await salvarFeriado(body);
      else if (method === "DELETE" && rid !== null) await excluirFeriado(rid);
      return { tratado: true, valor: await feriados(queryParams.ano) };
    }
    case "presenca": {
      let avisos = [];
      if (method === "PUT") avisos = await marcar(asList(ou(body.marcacoes, [])));
      const g = await grade(ano, mes);
      if (avisos.length) g.avisos_documento = avisos;
      return { tratado: true, valor: g };
    }
    case "escala": {
      if (method === "POST") await salvarEscala(body);
      else if (method === "DELETE" && rid !== null) await excluirEscala(idDaRota(rid, "Escala não encontrada."));
      return { tratado: true, valor: await escalaLista(null, null) };
    }
    case "alocar": {
      if (method === "POST") return { tratado: true, valor: await alocar(body) };
      break;
    }
    case "confirmar": {
      if (method === "POST") return { tratado: true, valor: await confirmarPrevistos(body.de, body.ate) };
      break;
    }
    default:
      if (PESSOAS_DEPOIS.includes(nome)) return { tratado: false };
  }
  throw new ApiError("Rota de Pessoas não encontrada.", 404);
}

module.exports = { rotaPessoas, funcionarios, grade, escalaLista };
