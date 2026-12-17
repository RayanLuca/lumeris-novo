"use strict";
// Fase 3 — RH e Pessoas: documentos/vencimentos, férias, EPI, indicadores,
// checklist de admissão, banco de horas, avaliações, clima (NR-1), alertas,
// folha/bônus/rescisões/terceiros (pessoas/* que o módulo pessoas.js não
// cobre). Porte de pessoas/Rh.java + RotasPessoas.java (Aplicação 2).
// Bônus operacional e Terceiros eram 501 no Java (Ganchos): implementados
// a partir das telas BonusOperacional.jsx/RhTerceiros.jsx e do schema
// (bonus_*, terceiros, terc_empresas) — inferências documentadas abaixo.
// Folha/contábil/rescisão vivem em ./rh-folha.js.
//
// Contrato: rotaRh(method, sub, body, query, quem, ip, usuario)
//   -> {tratado:false} | {tratado:true, valor} | {tratado:true, arquivo}
// pessoas/funcionarios|feriados|presenca|escala|alocar|confirmar são do
// módulo pessoas.js (despachado antes no roteador); aqui, tratado=false.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { query, one, all, transacao } = require("../core/database");
const { ApiError, trilha } = require("../core/auth-util");
const {
  truthy, ou, s, str, num, toInt, idDaRota, parseDate, diasNoMes, mm, isoDia,
  wd, somarDias, diffDias, hojeIso, br, normEmpresa, asList, asMap,
} = require("./_util");
const F = require("./rh-folha");
const { pyRound, r2, jl, addMeses, paramsGet, feriadosSet } = F;

const agoraIso = () => {
  const d = new Date(); const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};
const txtOuNull = (x) => {
  const t = s(x).trim();
  return t || null;
};
const pastaDados = () => process.env.LUMERIS_DADOS || (process.env.VERCEL ? "/tmp/lumeris-dados" : path.join(process.cwd(), "dados"));

// ------------------------------------------------------------------ documentos
const DOCUMENTOS = {
  ASO: ["ASO – exame médico ocupacional", 12, true],
  NR35: ["NR-35 – trabalho em altura", 24, true],
  NR10: ["NR-10 – segurança em eletricidade", 24, true],
  NR10SEP: ["NR-10 SEP – sistema elétrico de potência", 24, false],
  NR06: ["NR-06 – treinamento de uso de EPI", 12, false],
  NR12: ["NR-12 – máquinas e equipamentos", 24, false],
  NR18: ["NR-18 – construção civil", 24, false],
  CNH: ["CNH – carteira de motorista", null, false],
  CONTRATO: ["Contrato de trabalho / cooperado", null, false],
  OUTRO: ["Outro documento / certificado", null, false],
};
const OBRIGATORIOS_OBRA = ["ASO", "NR35", "NR10"];
const ALERTA_DIAS = 30;
const EXTENSOES = { ".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".png": "image/png", ".webp": "image/webp" };
const rotuloDoc = (tipo) => (DOCUMENTOS[str(tipo)] ? DOCUMENTOS[str(tipo)][0] : str(tipo));
async function funcRh(fid) {
  const f = await one("SELECT * FROM funcionarios WHERE id=$1", [toInt(fid)]);
  if (!f) throw new ApiError("Funcionário não encontrado.");
  return f;
}
async function ativosRh() {
  return all("SELECT * FROM funcionarios WHERE ativo=1 AND (desligamento IS NULL OR desligamento >= $1) " +
    "ORDER BY ordem, lower(nome)", [hojeIso()]);
}
function pastaDocs(fid) {
  const p = path.join(pastaDados(), "rh", String(toInt(fid)));
  fs.mkdirSync(p, { recursive: true });
  return p;
}
function situacaoValidade(validade) {
  const v = parseDate(validade);
  if (!v) return ["sem", null];
  const d = diffDias(hojeIso(), v);
  return [d < 0 ? "vencido" : d <= ALERTA_DIAS ? "vence" : "ok", d];
}
async function documentosRh(fid) {
  let sql = "SELECT d.*, f.nome FROM rh_documentos d JOIN funcionarios f ON f.id=d.func_id";
  const args = [];
  if (truthy(fid)) { sql += " WHERE d.func_id=$1"; args.push(toInt(fid)); }
  const out = [];
  for (const r of await all(`${sql} ORDER BY d.func_id, d.tipo, COALESCE(d.validade, d.emissao) DESC, d.id DESC`, args)) {
    const x = { ...r };
    const [sit, dias] = situacaoValidade(x.validade);
    x.situacao = sit;
    x.dias = dias;
    x.rotulo = rotuloDoc(x.tipo);
    x.tem_arquivo = truthy(x.arquivo);
    delete x.arquivo;
    out.push(x);
  }
  return out;
}
const sufixo = (nome) => {
  const n = path.basename(String(nome || ""));
  const i = n.lastIndexOf(".");
  return i > 0 && i < n.length - 1 ? n.slice(i).toLowerCase() : "";
};
async function salvarDocumento(d0, did) {
  const d = asMap(d0);
  const fid = did === null ? (await funcRh(d.func_id)).id : null;
  const tipo = s(d.tipo).toUpperCase();
  if (did === null && !DOCUMENTOS[tipo]) throw new ApiError("Escolha o tipo do documento.");
  const emissao = parseDate(d.emissao);
  let validade = parseDate(d.validade);
  if (!validade && emissao && DOCUMENTOS[tipo] && DOCUMENTOS[tipo][1] !== null) {
    validade = addMeses(emissao, DOCUMENTOS[tipo][1]);
  }
  if (emissao && validade && validade < emissao) throw new ApiError("A validade não pode ser antes da emissão.");
  let arquivo = null;
  if (truthy(d.arquivo_base64)) {
    const ext = sufixo(s(d.arquivo_nome));
    if (!EXTENSOES[ext]) throw new ApiError("Anexe PDF ou imagem (JPG, PNG, WEBP).");
    const b64 = str(d.arquivo_base64);
    const dados = Buffer.from(b64.slice(b64.lastIndexOf(",") + 1), "base64");
    if (dados.length > 15 * 1024 * 1024) throw new ApiError("Arquivo grande demais (máx. 15 MB).");
    let alvo = fid;
    if (alvo === null) {
      const r = await one("SELECT func_id FROM rh_documentos WHERE id=$1", [did]);
      alvo = r ? r.func_id : null;
    }
    if (alvo === null || alvo === undefined) throw new ApiError("Documento não encontrado.");
    arquivo = crypto.randomBytes(8).toString("hex") + ext;
    fs.writeFileSync(path.join(pastaDocs(alvo), arquivo), dados);
  }
  const vals = { tipo: tipo || null, descricao: txtOuNull(d.descricao), emissao, validade, obs: txtOuNull(d.obs) };
  if (did !== null) {
    if (!(await one("SELECT 1 AS ok FROM rh_documentos WHERE id=$1", [did]))) throw new ApiError("Documento não encontrado.");
    if (vals.tipo === null) delete vals.tipo;
    if (arquivo) vals.arquivo = arquivo;
    const chaves = Object.keys(vals);
    await query(`UPDATE rh_documentos SET ${chaves.map((k, i) => `${k}=$${i + 1}`).join(",")} WHERE id=$${chaves.length + 1}`,
      [...chaves.map((k) => vals[k]), did]);
    return did;
  }
  const r = await one(
    "INSERT INTO rh_documentos (func_id, tipo, descricao, emissao, validade, arquivo, obs, criado_em) " +
    "VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",
    [fid, vals.tipo, vals.descricao, vals.emissao, vals.validade, arquivo, vals.obs, agoraIso()]);
  return r.id;
}
async function excluirDocumento(did) {
  const r = await one("SELECT func_id, arquivo FROM rh_documentos WHERE id=$1", [did]);
  if (!r) throw new ApiError("Documento não encontrado.");
  await query("DELETE FROM rh_documentos WHERE id=$1", [did]);
  if (truthy(r.arquivo)) {
    try { fs.unlinkSync(path.join(pastaDocs(r.func_id), path.basename(str(r.arquivo)))); } catch { /* ignora */ }
  }
}
async function arquivoDocumento(did) {
  const r = await one("SELECT d.*, f.nome FROM rh_documentos d JOIN funcionarios f ON f.id=d.func_id WHERE d.id=$1", [did]);
  if (!r || !truthy(r.arquivo)) throw new ApiError("Arquivo não encontrado.");
  const f = path.join(pastaDocs(r.func_id), path.basename(str(r.arquivo)));
  if (!fs.existsSync(f) || !fs.statSync(f).isFile()) throw new ApiError("Arquivo não encontrado.");
  const nomeArq = path.basename(f);
  const i = nomeArq.lastIndexOf(".");
  const sufOriginal = i > 0 && i < nomeArq.length - 1 ? nomeArq.slice(i) : "";
  return {
    contentType: EXTENSOES[sufixo(nomeArq)] || "application/octet-stream",
    nome: `${rotuloDoc(r.tipo).split(" – ")[0]} ${r.nome}${sufOriginal}`,
    buffer: fs.readFileSync(f),
  };
}
async function vencimentosRh() {
  const ultimo = new Map();
  for (const x of await documentosRh(null)) {
    const k = `${x.func_id}|${x.tipo}`;
    if (!ultimo.has(k)) ultimo.set(k, x);
  }
  const pessoas = [], alertas = [];
  for (const f of await ativosRh()) {
    if (f.tipo === "TERCEIRIZADO") continue;
    const obra = ou(f.area, "OBRA") === "OBRA";
    const docs = {};
    const linha = { func_id: f.id, nome: f.nome, funcao: f.funcao, area: f.area, tipo: f.tipo, docs };
    for (const t of Object.keys(DOCUMENTOS)) {
      const d = ultimo.get(`${f.id}|${t}`);
      if (d) {
        docs[t] = { id: d.id, validade: d.validade, situacao: d.situacao, dias: d.dias, tem_arquivo: d.tem_arquivo };
        if (d.situacao === "vencido" || d.situacao === "vence") {
          alertas.push({ func_id: f.id, nome: f.nome, tipo: t, rotulo: rotuloDoc(t), validade: d.validade,
            situacao: d.situacao, dias: d.dias,
            bloqueia: obra && OBRIGATORIOS_OBRA.includes(t) && d.situacao === "vencido" });
        }
      } else if (obra && OBRIGATORIOS_OBRA.includes(t)) {
        docs[t] = { situacao: "falta" };
        alertas.push({ func_id: f.id, nome: f.nome, tipo: t, rotulo: rotuloDoc(t), validade: null,
          situacao: "falta", dias: null, bloqueia: false });
      }
    }
    linha.pendencias = Object.values(docs).filter((d) => d.situacao === "vencido" || d.situacao === "falta").length;
    pessoas.push(linha);
  }
  const ordem = { vencido: 0, falta: 1, vence: 2 };
  alertas.sort((a, b) => (ordem[a.situacao] ?? 3) - (ordem[b.situacao] ?? 3) ||
    (a.dias ?? 0) - (b.dias ?? 0) || str(a.nome).localeCompare(str(b.nome)));
  const tipos = Object.entries(DOCUMENTOS).map(([tipo, [rotulo, meses, obra]]) => ({ tipo, rotulo, meses, obra }));
  return { tipos, pessoas, alertas, alerta_dias: ALERTA_DIAS };
}
// Trava da escala de obra (usada pela presença; exposta p/ harmonização).
async function checarEscala(fids, de, ate) {
  const ini = parseDate(de);
  const fim = parseDate(ate) || parseDate(de);
  if (!ini) return;
  const probs = [];
  for (const fid of fids) {
    for (const t of OBRIGATORIOS_OBRA) {
      const r = await one(
        "SELECT d.validade, f.nome FROM rh_documentos d JOIN funcionarios f ON f.id=d.func_id " +
        "WHERE d.func_id=$1 AND d.tipo=$2 ORDER BY COALESCE(d.validade, d.emissao) DESC, d.id DESC LIMIT 1", [fid, t]);
      const v = r ? parseDate(r.validade) : null;
      if (v && v < fim) {
        const ref = ini > hojeIso() ? ini : hojeIso();
        probs.push(`${r.nome}: ${rotuloDoc(t).split(" – ")[0]} ${v < ref ? "venceu" : "vence"} em ${br(v)}`);
      }
    }
  }
  if (probs.length) {
    throw new ApiError(`Não dá para escalar em obra com documento de segurança vencido — ${probs.join("; ")}. Renove e atualize em RH › Vencimentos.`);
  }
}

// ------------------------------------------------------------------ férias (programação)
const diasDireito = (faltas) => (faltas <= 5 ? 30 : faltas <= 14 ? 24 : faltas <= 23 ? 18 : faltas <= 32 ? 12 : 0);
async function periodosFerias(f) {
  const h = hojeIso();
  const adm = parseDate(f.admissao);
  const out = [];
  if (!adm) return out;
  const saida = parseDate(f.desligamento);
  const gozos = await all("SELECT * FROM rh_ferias WHERE func_id=$1 ORDER BY inicio", [f.id]);
  for (let k = 0; ; k++) {
    const ini = addMeses(adm, 12 * k);
    if (ini > h || (saida && ini > saida)) break;
    const fimAq = somarDias(addMeses(adm, 12 * (k + 1)), -1);
    const lim = somarDias(addMeses(adm, 12 * (k + 2)), -1);
    const completo = fimAq < h;
    const ate = fimAq < h ? fimAq : h;
    const fr = await one("SELECT COUNT(*) AS n FROM presenca WHERE func_id=$1 AND situacao='F' AND data BETWEEN $2 AND $3",
      [f.id, ini, ate]);
    const fal = Number(fr.n);
    const direito = diasDireito(fal);
    const usados = gozos.filter((g) => g.periodo_inicio === ini);
    const tirados = usados.reduce((t, g) => t + toInt(g.dias) + toInt(ou(g.abono_dias, 0)), 0);
    const saldo = Math.max(direito - tirados, 0);
    const st = !completo ? "aquisicao" : saldo <= 0 ? "quitado" : lim < h ? "vencido"
      : diffDias(h, lim) <= 60 ? "vence" : "aberto";
    out.push({ periodo_inicio: ini, periodo_fim: fimAq, limite: lim, faltas: fal, direito,
      tirados, saldo, situacao: st, dias_limite: diffDias(h, lim), programacoes: usados });
  }
  return out;
}
async function feriasRh() {
  const h = hojeIso();
  const pessoas = [], alertas = [];
  for (const f of await ativosRh()) {
    if (f.tipo !== "CLT" && f.tipo !== "ESTAGIARIO") continue;
    const per = await periodosFerias(f);
    let saldoTotal = 0;
    for (const p of per) {
      if (p.situacao === "vencido" || p.situacao === "vence") {
        alertas.push({ func_id: f.id, nome: f.nome, periodo_inicio: p.periodo_inicio, limite: p.limite,
          saldo: p.saldo, situacao: p.situacao, dias_limite: p.dias_limite });
      }
      if (p.situacao !== "aquisicao") saldoTotal += toInt(p.saldo);
    }
    pessoas.push({ func_id: f.id, nome: f.nome, tipo: f.tipo, admissao: f.admissao,
      salario: num(f.salario), periodos: per, saldo_total: saldoTotal });
  }
  const prox = [];
  for (const r of await all("SELECT g.*, f.nome FROM rh_ferias g JOIN funcionarios f ON f.id=g.func_id ORDER BY g.inicio")) {
    const ini = parseDate(r.inicio);
    if (!ini) continue;
    const fim = somarDias(ini, toInt(r.dias) - 1);
    if (fim >= somarDias(h, -31)) {
      prox.push({ ...r, fim, retorno: somarDias(fim, 1), pagar_ate: somarDias(ini, -2) });
    }
  }
  alertas.sort((a, b) => a.dias_limite - b.dias_limite);
  return { pessoas, alertas, programadas: prox };
}
async function validarFerias(f, periodoInicio, inicio, dias, abono, ignorarId) {
  const p = (await periodosFerias(f)).find((x) => x.periodo_inicio === periodoInicio);
  if (!p) throw new ApiError("Período aquisitivo inválido.");
  if (p.situacao === "aquisicao") {
    throw new ApiError(`Este período ainda está em aquisição (completa em ${br(somarDias(p.periodo_fim, 1))}).`);
  }
  const outros = p.programacoes.filter((g) => ignorarId === null || toInt(g.id) !== ignorarId);
  const usado = outros.reduce((t, g) => t + toInt(g.dias) + toInt(ou(g.abono_dias, 0)), 0);
  const direito = toInt(p.direito);
  if (dias + abono > direito - usado) {
    throw new ApiError(`Saldo do período: ${direito - usado} dia(s). Pedido: ${dias + abono}.`);
  }
  if (abono > Math.floor(direito / 3)) {
    throw new ApiError(`Abono pecuniário (vender dias): no máximo 1/3, ou seja ${Math.floor(direito / 3)} dias.`);
  }
  if (abono && outros.some((g) => toInt(ou(g.abono_dias, 0)))) throw new ApiError("O abono já foi usado neste período.");
  const partes = [...outros.map((g) => toInt(g.dias)), dias];
  if (partes.length > 3) throw new ApiError("As férias podem ser divididas em no máximo 3 partes (CLT art. 134 §1º).");
  if (dias < 5) throw new ApiError("Cada parte das férias precisa ter pelo menos 5 dias corridos.");
  const restante = direito - usado - dias - abono;
  if (Math.max(...partes) < 14 && (restante < 14 || partes.length === 3)) {
    throw new ApiError("Uma das partes precisa ter pelo menos 14 dias corridos (CLT art. 134 §1º).");
  }
  const fer = await feriadosSet();
  for (const k of [1, 2]) {
    const d = somarDias(inicio, k);
    if (wd(d) === 6 || fer.has(d)) {
      throw new ApiError(`As férias não podem começar nos 2 dias antes de feriado ou domingo (${br(d)}). Escolha outro início.`);
    }
  }
  const fim = somarDias(inicio, dias - 1);
  for (const g of await all("SELECT * FROM rh_ferias WHERE func_id=$1", [f.id])) {
    if (ignorarId !== null && toInt(g.id) === ignorarId) continue;
    const gi = parseDate(g.inicio);
    if (!gi) continue;
    const gf = somarDias(gi, toInt(g.dias) - 1);
    if (!(fim < gi || inicio > gf)) throw new ApiError(`Conflita com as férias de ${br(gi)} a ${br(gf)}.`);
  }
  return p;
}
async function desmarcarPresencaFerias(ctx, fid, inicio, dias) {
  if (!inicio) return;
  await ctx.query(
    "DELETE FROM presenca WHERE func_id=$1 AND situacao='FE' AND obs='férias programadas no RH' AND data BETWEEN $2 AND $3",
    [fid, inicio, somarDias(inicio, dias - 1)]);
}
async function salvarFerias(d0, gid) {
  const d = asMap(d0);
  const f = await funcRh(d.func_id);
  const inicio = parseDate(d.inicio);
  if (!inicio) throw new ApiError("Informe o início das férias.");
  const dias = Math.trunc(num(d.dias)), abono = Math.trunc(num(d.abono_dias));
  await validarFerias(f, d.periodo_inicio, inicio, dias, abono, gid);
  const fim = somarDias(inicio, dias - 1);
  const obs = txtOuNull(d.obs);
  const id = await transacao(async (ctx) => {
    let g = gid;
    if (gid !== null) {
      const antigo = await ctx.one("SELECT * FROM rh_ferias WHERE id=$1", [gid]);
      if (antigo) await desmarcarPresencaFerias(ctx, f.id, parseDate(antigo.inicio), toInt(antigo.dias));
      await ctx.query("UPDATE rh_ferias SET periodo_inicio=$1, inicio=$2, dias=$3, abono_dias=$4, obs=$5 WHERE id=$6",
        [d.periodo_inicio, inicio, dias, abono, obs, gid]);
    } else {
      const ins = await ctx.one(
        "INSERT INTO rh_ferias (func_id, periodo_inicio, inicio, dias, abono_dias, obs, criado_em) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
        [f.id, d.periodo_inicio, inicio, dias, abono, obs, agoraIso()]);
      g = ins.id;
    }
    for (let dia = inicio; dia <= fim; dia = somarDias(dia, 1)) {
      await ctx.query(
        "INSERT INTO presenca (func_id, data, situacao, obs) VALUES ($1,$2,'FE','férias programadas no RH') " +
        "ON CONFLICT(func_id, data) DO NOTHING", [f.id, dia]);
    }
    return g;
  });
  const sal = num(f.salario);
  return { id, fim, retorno: somarDias(fim, 1), pagar_ate: somarDias(inicio, -2),
    valor_estimado: sal ? pyRound(((sal / 30) * dias * 4) / 3 + ((sal / 30) * abono * 4) / 3, 2) : null };
}
async function excluirFerias(gid) {
  const g = await one("SELECT * FROM rh_ferias WHERE id=$1", [gid]);
  if (!g) throw new ApiError("Férias não encontradas.");
  await transacao(async (ctx) => {
    await desmarcarPresencaFerias(ctx, g.func_id, parseDate(g.inicio), toInt(g.dias));
    await ctx.query("DELETE FROM rh_ferias WHERE id=$1", [gid]);
  });
}

// ------------------------------------------------------------------ EPI
const primeiroNome = (x) => {
  const t = s(x).normalize("NFD").replace(/[^\x00-\x7F]/g, "").trim().toLowerCase();
  return t ? t.split(" ")[0] : "";
};
async function epiFicha(fid) {
  const f = await funcRh(fid);
  const h = hojeIso();
  const linhas = [];
  for (const r of await all(
    "SELECT e.*, i.nome AS item_nome, i.ca AS item_ca, i.ca_validade AS item_ca_validade, i.vida_util_dias " +
    "FROM rh_epi e LEFT JOIN estoque_itens i ON i.id=e.item_id WHERE e.func_id=$1 ORDER BY e.data DESC, e.id DESC", [f.id])) {
    const x = { ...r };
    x.item = ou(x.descricao, x.item_nome);
    x.ca = ou(x.ca, x.item_ca);
    const caVal = parseDate(ou(x.ca_validade, x.item_ca_validade));
    x.ca_validade = caVal;
    x.ca_situacao = caVal ? situacaoValidade(caVal)[0] : "sem";
    const vida = toInt(ou(x.vida_util_dias, 0));
    const dt = parseDate(x.data);
    const troca = vida && dt && !truthy(x.devolvido_em) ? somarDias(dt, vida) : null;
    x.troca_prevista = troca;
    x.troca_situacao = troca ? (troca < h ? "vencido" : diffDias(h, troca) <= ALERTA_DIAS ? "vence" : "ok") : "sem";
    linhas.push(x);
  }
  const vinc = new Set((await all("SELECT saida_id FROM rh_epi WHERE saida_id IS NOT NULL")).map((r) => r.saida_id));
  const p1 = primeiroNome(f.nome);
  const sugestoes = [];
  for (const r of await all(
    "SELECT s.*, i.nome AS item, i.categoria, COALESCE(c.nome, s.centro_custos) AS centro FROM estoque_saidas s " +
    "JOIN estoque_itens i ON i.id=s.item_id LEFT JOIN estoque_centros c ON c.id=s.centro_id " +
    "WHERE s.centro_id IS NOT NULL OR s.codigo_dre IS NOT NULL ORDER BY s.data DESC")) {
    if (vinc.has(r.id) || primeiroNome(r.quem) !== p1) continue;
    const alvo = `${s(r.centro)} ${s(r.categoria)}`.toUpperCase();
    if (!(alvo.includes("EPI") || alvo.includes("UNIFORME") || alvo.includes("FERRAMENTA"))) continue;
    sugestoes.push({ saida_id: r.id, data: r.data, item: r.item, qtd: r.qtd, centro: r.centro, quem: r.quem });
  }
  const fu = {};
  for (const k of ["id", "nome", "funcao", "cpf", "admissao", "empresa", "area"]) fu[k] = f[k] ?? null;
  return { funcionario: fu, entregas: linhas, sugestoes };
}
async function salvarEpi(d0, eid) {
  const d = asMap(d0);
  const fid = (await funcRh(d.func_id)).id;
  const itens = truthy(d.lista) ? asList(d.lista) : [d];
  const ids = await transacao(async (ctx) => {
    const vals = [];
    for (const o of itens) {
      const x = asMap(o);
      let data = parseDate(x.data);
      if (!data) throw new ApiError("Informe a data da entrega.");
      let qtd = num(x.qtd) || 1;
      let itemId = Math.trunc(num(x.item_id)) || null;
      const desc = txtOuNull(x.descricao);
      const saida = Math.trunc(num(x.saida_id)) || null;
      if (saida && eid === null) {
        const r = await ctx.one("SELECT item_id, qtd, data FROM estoque_saidas WHERE id=$1", [saida]);
        if (!r) throw new ApiError("Requisição do estoque não encontrada.");
        itemId = r.item_id;
        qtd = r.qtd;
        data = parseDate(r.data);
        if (!data) throw new ApiError("Informe a data da entrega.");
      }
      if (!truthy(itemId) && !desc) throw new ApiError("Escolha o item do estoque ou escreva o EPI entregue.");
      const caVal = parseDate(x.ca_validade);
      if (eid !== null) {
        await ctx.query(
          "UPDATE rh_epi SET data=$1, item_id=$2, descricao=$3, qtd=$4, ca=$5, ca_validade=$6, motivo=$7, devolvido_em=$8 WHERE id=$9",
          [data, itemId, desc, qtd, txtOuNull(x.ca), caVal, txtOuNull(x.motivo), parseDate(x.devolvido_em), eid]);
        vals.push(eid);
      } else {
        try {
          const ins = await ctx.one(
            "INSERT INTO rh_epi (func_id, data, item_id, descricao, qtd, ca, ca_validade, saida_id, motivo, criado_em) " +
            "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id",
            [fid, data, itemId, desc, qtd, txtOuNull(x.ca), caVal, saida, txtOuNull(x.motivo), agoraIso()]);
          vals.push(ins.id);
        } catch (e) {
          if (e && e.code === "23505") throw new ApiError("Esta requisição do estoque já está na ficha de EPI.");
          throw e;
        }
      }
    }
    return vals;
  });
  return { ids };
}
async function salvarCaItem(itemId, d0) {
  const d = asMap(d0);
  if (!(await one("SELECT 1 AS ok FROM estoque_itens WHERE id=$1", [itemId]))) throw new ApiError("Item não encontrado.");
  const vida = Math.trunc(num(d.vida_util_dias));
  await query("UPDATE estoque_itens SET ca=$1, ca_validade=$2, vida_util_dias=$3 WHERE id=$4",
    [txtOuNull(d.ca), parseDate(d.ca_validade), vida || null, itemId]);
}
async function epiItens() {
  const out = [];
  for (const r of await all("SELECT id, nome, categoria, ca, ca_validade, vida_util_dias FROM estoque_itens WHERE ativo=1 ORDER BY lower(nome)")) {
    const cat = s(r.categoria).toUpperCase();
    out.push({ ...r, epi: truthy(r.ca) || cat.includes("EPI") || cat.includes("UNIFORME") || cat.includes("SEGURAN"),
      ca_situacao: situacaoValidade(r.ca_validade)[0] });
  }
  return out;
}
async function epiAlertas() {
  const out = [];
  for (const f of await ativosRh()) {
    let fic;
    try { fic = await epiFicha(f.id); } catch { continue; }
    for (const e of fic.entregas) {
      if (e.troca_situacao === "vencido" || e.troca_situacao === "vence") {
        out.push({ func_id: f.id, nome: f.nome, item: e.item, quando: e.troca_prevista,
          motivo: "troca", situacao: e.troca_situacao });
      }
      if (e.ca_situacao === "vencido" && !truthy(e.devolvido_em)) {
        out.push({ func_id: f.id, nome: f.nome, item: e.item, quando: e.ca_validade,
          motivo: "CA vencido", situacao: "vencido" });
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ indicadores
async function indicadoresRh(anoObj, mesObj) {
  const ano = toInt(anoObj), mes = toInt(mesObj);
  const funcs = await all("SELECT * FROM funcionarios WHERE COALESCE(tipo,'CLT') <> 'TERCEIRIZADO'");
  const fer = await feriadosSet();
  const meses = [];
  for (let k = 11; k >= 0; k--) {
    const t = ano * 12 + (mes - 1) - k;
    const a = Math.floor(t / 12), m = ((t % 12) + 12) % 12 + 1;
    const ini = isoDia(a, m, 1), fim = isoDia(a, m, diasNoMes(a, m));
    let noFim = 0, noIni = 0, adm = 0, desl = 0;
    for (const f of funcs) {
      const ad = parseDate(f.admissao), de = parseDate(f.desligamento);
      const vale = truthy(f.ativo) || de !== null;
      if ((!ad || ad <= fim) && (!de || de > fim) && vale) noFim++;
      if ((!ad || ad < ini) && (!de || de >= ini) && vale) noIni++;
      if (ad && ad >= ini && ad <= fim) adm++;
      if (de && de >= ini && de <= fim) desl++;
    }
    let uteis = 0;
    for (let d = 1; d <= diasNoMes(a, m); d++) {
      const x = isoDia(a, m, d);
      if (wd(x) < 5 && !fer.has(x)) uteis++;
    }
    const p = {};
    let lancados = 0;
    for (const r of await all("SELECT situacao, COUNT(*) AS n FROM presenca WHERE data BETWEEN $1 AND $2 GROUP BY situacao", [ini, fim])) {
      p[str(r.situacao)] = Number(r.n);
      lancados += Number(r.n);
    }
    const heRow = await one("SELECT COALESCE(SUM(horas_extra),0) AS h FROM presenca WHERE data BETWEEN $1 AND $2", [ini, fim]);
    let media = (noIni + noFim) / 2;
    if (!media) media = 1;
    const fa = p.F || 0, at = p.A || 0;
    meses.push({ mes: `${a}-${mm(m)}`, headcount: noFim, admissoes: adm, desligamentos: desl,
      turnover: pyRound((((adm + desl) / 2) / media) * 100, 1), faltas: fa, atestados: at,
      absenteismo: noFim && uteis ? pyRound(((fa + at) / (noFim * uteis)) * 100, 1) : 0,
      horas_extras: pyRound(num(heRow.h), 1), dias_lancados: lancados });
  }
  const h = hojeIso();
  const ativos = (await ativosRh()).filter((f) => f.tipo !== "TERCEIRIZADO");
  const casa = ativos.map((f) => parseDate(f.admissao)).filter(Boolean).map((ad) => diffDias(ad, h) / 365.25);
  const faixas = { "até 6 meses": 0, "6 meses a 1 ano": 0, "1 a 2 anos": 0, "2 a 5 anos": 0, "mais de 5 anos": 0 };
  for (const c of casa) {
    faixas[c < 0.5 ? "até 6 meses" : c < 1 ? "6 meses a 1 ano" : c < 2 ? "1 a 2 anos" : c < 5 ? "2 a 5 anos" : "mais de 5 anos"]++;
  }
  const aniversarios = [];
  for (const f of ativos) {
    const nn = parseDate(f.nascimento);
    if (nn && Number(nn.slice(5, 7)) === mes) aniversarios.push({ nome: f.nome, dia: Number(nn.slice(8, 10)) });
    const a0 = parseDate(f.admissao);
    if (a0 && Number(a0.slice(5, 7)) === mes && Number(a0.slice(0, 4)) < ano) {
      aniversarios.push({ nome: f.nome, dia: Number(a0.slice(8, 10)), empresa_anos: ano - Number(a0.slice(0, 4)) });
    }
  }
  aniversarios.sort((x, y) => x.dia - y.dia);
  const ini = isoDia(ano, mes, 1), fim = isoDia(ano, mes, diasNoMes(ano, mes));
  const hePessoa = (await all(
    "SELECT f.nome, SUM(p.horas_extra) AS h FROM presenca p JOIN funcionarios f ON f.id=p.func_id " +
    "WHERE p.data BETWEEN $1 AND $2 AND p.horas_extra > 0 GROUP BY f.id, f.nome ORDER BY h DESC", [ini, fim]))
    .map((r) => ({ nome: r.nome, horas: pyRound(num(r.h), 1) }));
  const faltasPessoa = (await all(
    "SELECT f.nome, SUM(CASE WHEN p.situacao='F' THEN 1 ELSE 0 END) AS f, SUM(CASE WHEN p.situacao='A' THEN 1 ELSE 0 END) AS a " +
    "FROM presenca p JOIN funcionarios f ON f.id=p.func_id WHERE p.data BETWEEN $1 AND $2 AND p.situacao IN ('F','A') " +
    "GROUP BY f.id, f.nome ORDER BY f DESC, a DESC", [addMeses(ini, -11), fim]))
    .map((r) => ({ nome: r.nome, faltas: Number(r.f), atestados: Number(r.a) }));
  const por = (k) => {
    const out = {};
    for (const f of ativos) {
      const v = truthy(f[k]) ? str(f[k]) : "—";
      out[v] = (out[v] || 0) + 1;
    }
    return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
  };
  return {
    meses, ativos: ativos.length,
    tempo_medio_anos: casa.length ? pyRound(casa.reduce((t, c) => t + c, 0) / casa.length, 1) : null,
    tempo_de_casa: faixas, por_tipo: por("tipo"), por_area: por("area"), aniversarios,
    horas_extras_pessoa: hePessoa, faltas_pessoa_12m: faltasPessoa,
    turnover_12m: pyRound(meses.reduce((t, x) => t + x.turnover, 0), 1),
    absenteismo_12m: pyRound(meses.reduce((t, x) => t + x.absenteismo, 0) / 12, 1),
  };
}

// ------------------------------------------------------------------ admissão
const CHECKLIST = {
  CLT: [["docs", "Documentos pessoais (RG, CPF, CTPS digital, título, reservista, certidões)"],
    ["residencia", "Comprovante de residência"], ["aso", "Exame admissional (ASO) antes de começar"],
    ["contrato", "Contrato de trabalho e de experiência (45 + 45 dias) assinados"],
    ["esocial", "Registro no eSocial (S-2200) até o dia anterior ao início"], ["banco", "Conta para salário"],
    ["vt", "Opção / declaração de vale-transporte"], ["dependentes", "Dependentes (salário-família e IR)"],
    ["integracao", "Integração de segurança e ordem de serviço (NR-1)"],
    ["nr06", "Treinamento de EPI (NR-6) e ficha de EPI assinada"],
    ["nrs_obra", "NR-35 e NR-10 válidas (quem vai para obra)"], ["uniforme", "Uniforme entregue"],
    ["presenca", "Cadastro no controle de presença"]],
  COOPERADO: [["docs", "Documentos pessoais e comprovante de residência"],
    ["contrato", "Termo de adesão / contrato com a cooperativa"], ["aso", "ASO válido"],
    ["integracao", "Integração de segurança (NR-1)"],
    ["nr06", "Treinamento de EPI (NR-6) e ficha de EPI assinada"], ["nrs_obra", "NR-35 e NR-10 válidas"],
    ["uniforme", "Uniforme entregue"], ["presenca", "Cadastro no controle de presença"]],
  ESTAGIARIO: [["docs", "Documentos pessoais e comprovante de matrícula"],
    ["tce", "Termo de compromisso de estágio (escola + empresa)"], ["seguro", "Seguro contra acidentes pessoais"],
    ["supervisor", "Supervisor de estágio definido"], ["integracao", "Integração de segurança (NR-1)"],
    ["presenca", "Cadastro no controle de presença"]],
};
async function checklistRh(fid) {
  const h = hojeIso();
  const feitos = new Map();
  for (const r of await all("SELECT * FROM rh_checklist")) {
    if (!feitos.has(r.func_id)) feitos.set(r.func_id, {});
    feitos.get(r.func_id)[str(r.chave)] = r;
  }
  const out = [];
  for (const f of await ativosRh()) {
    if (truthy(fid) && toInt(f.id) !== toInt(fid)) continue;
    const itens = CHECKLIST[str(ou(f.tipo, "CLT"))];
    if (!itens || !itens.length) continue;
    const adm = parseDate(f.admissao);
    const fe = feitos.get(f.id) || {};
    let nf = 0, tot = 0;
    const lista = itens.map(([chave, texto]) => {
      const x = fe[chave] || {};
      const l = { chave, texto, feito: truthy(x.feito_em), feito_em: x.feito_em ?? null,
        obs: x.obs ?? null, na: truthy(x.nao_aplica) };
      if (!l.na) { tot++; if (l.feito) nf++; }
      return l;
    });
    out.push({ func_id: f.id, nome: f.nome, tipo: f.tipo, admissao: f.admissao,
      recente: adm !== null && diffDias(adm, h) <= 90, itens: lista, feitos: nf, total: tot });
  }
  out.sort((a, b) => (a.feitos >= a.total) - (b.feitos >= b.total) ||
    (!truthy(a.recente)) - (!truthy(b.recente)) || str(a.nome).localeCompare(str(b.nome)));
  return out;
}
const CAMPOS_FICHA = ["nome", "cpf", "rg", "nascimento", "telefone", "endereco", "escolaridade",
  "cnh_categoria", "contato_emergencia", "funcao", "area", "admissao", "pis", "banco_pix",
  "dependentes", "tam_camiseta", "tam_calca", "tam_botina"];
const itensVazios = (tipo) => (CHECKLIST[tipo] || []).map(([chave, texto]) => ({ chave, texto, feito: false, na: false }));
async function fichaAdmissao(fid, tipo0, empresa0) {
  let tipo = tipo0, empresa = empresa0;
  const pessoa = {};
  let itens;
  if (truthy(fid)) {
    const f = await funcRh(fid);
    tipo = ou(f.tipo, "CLT");
    for (const k of CAMPOS_FICHA) pessoa[k] = f[k] ?? null;
    const ck = await checklistRh(f.id);
    itens = ck.length ? ck[0].itens : itensVazios(str(tipo));
    empresa = f.empresa;
  } else {
    tipo = typeof tipo === "string" && CHECKLIST[tipo] ? tipo : "CLT";
    for (const k of CAMPOS_FICHA) pessoa[k] = null;
    itens = itensVazios(str(tipo));
  }
  if (!CHECKLIST[tipo]) throw new ApiError("A ficha de admissão é para CLT, cooperado ou estagiário.");
  const e = truthy(empresa) ? str(empresa) : "ILUMINAR";
  const emp = await F.empresaRecibo(e);
  const razao = (await F.empresaCfgFiscal(e)).razao;
  if (truthy(razao)) emp.nome = razao;
  return { tipo, empresa: emp, pessoa, itens };
}
async function marcarChecklist(d0) {
  const d = asMap(d0);
  const fid = (await funcRh(d.func_id)).id;
  const chave = s(d.chave);
  const ok = Object.values(CHECKLIST).some((itens) => itens.some(([k]) => k === chave));
  if (!ok) throw new ApiError("Item inválido.");
  await query(
    "INSERT INTO rh_checklist (func_id, chave, feito_em, nao_aplica, obs) VALUES ($1,$2,$3,$4,$5) " +
    "ON CONFLICT(func_id, chave) DO UPDATE SET feito_em=excluded.feito_em, nao_aplica=excluded.nao_aplica, obs=excluded.obs",
    [fid, chave, truthy(d.feito) ? hojeIso() : null, truthy(d.na) ? 1 : 0, txtOuNull(d.obs)]);
}

// ------------------------------------------------------------------ banco de horas
const VALIDADE_BANCO_MESES = 6;
async function bancoHorasRh() {
  const h = hojeIso();
  const pessoas = [];
  for (const f of await ativosRh()) {
    if (f.tipo === "TERCEIRIZADO") continue;
    const movs = await all("SELECT * FROM rh_banco_horas WHERE func_id=$1 ORDER BY data, id", [f.id]);
    const abertos = [];
    for (const m of movs) {
      const v = num(m.horas);
      if (v > 0) abertos.push([parseDate(m.data), v]);
      else {
        let deb = -v;
        while (deb > 1e-9 && abertos.length) {
          const usa = Math.min(abertos[0][1], deb);
          abertos[0][1] -= usa;
          deb -= usa;
          if (abertos[0][1] <= 1e-9) abertos.shift();
        }
      }
    }
    const vencendo = abertos.filter(([, v]) => v > 1e-9).map(([d, v]) => {
      const vence = addMeses(d, VALIDADE_BANCO_MESES);
      return { data: d, horas: pyRound(v, 2), vence, dias: diffDias(h, vence) };
    });
    pessoas.push({
      func_id: f.id, nome: f.nome,
      saldo: pyRound(movs.reduce((t, m) => t + num(m.horas), 0), 2),
      movimentos: [...movs].reverse(),
      a_vencer: vencendo.filter((x) => x.dias <= 30),
      vencidas: pyRound(vencendo.filter((x) => x.dias < 0).reduce((t, x) => t + x.horas, 0), 2),
    });
  }
  return { pessoas, validade_meses: VALIDADE_BANCO_MESES };
}
async function lancarBanco(d0) {
  const d = asMap(d0);
  const fid = (await funcRh(d.func_id)).id;
  const data = parseDate(d.data);
  const horas = num(d.horas);
  if (!data || !horas) throw new ApiError("Informe a data e as horas (positivo = crédito, negativo = compensação).");
  if (Math.abs(horas) > 24 * 31) throw new ApiError("Horas inválidas.");
  return transacao(async (ctx) => {
    const ins = await ctx.one(
      "INSERT INTO rh_banco_horas (func_id, data, horas, motivo, criado_em) VALUES ($1,$2,$3,$4,$5) RETURNING id",
      [fid, data, horas, txtOuNull(d.motivo), agoraIso()]);
    if (truthy(d.folga) && horas < 0) {
      await ctx.query(
        "INSERT INTO presenca (func_id, data, situacao, obs) VALUES ($1,$2,'FO','folga do banco de horas') " +
        "ON CONFLICT(func_id, data) DO UPDATE SET situacao='FO', obs=excluded.obs", [fid, data]);
      await ctx.query("DELETE FROM presenca_locais WHERE func_id=$1 AND data=$2", [fid, data]);
    }
    return ins.id;
  });
}

// ------------------------------------------------------------------ avaliações
const CRITERIOS = {
  OBRA: [["seguranca", "Segurança: usa EPI e segue os procedimentos"], ["qualidade", "Qualidade da instalação / do serviço"],
    ["produtividade", "Produtividade e cumprimento de prazo"], ["assiduidade", "Pontualidade e assiduidade"],
    ["equipe", "Trabalho em equipe"], ["cuidado", "Cuidado com ferramentas, veículo e material"],
    ["cliente", "Postura com o cliente"], ["iniciativa", "Iniciativa e resolução de problemas"]],
  ADM: [["qualidade", "Qualidade e precisão do trabalho"], ["produtividade", "Organização e cumprimento de prazo"],
    ["assiduidade", "Pontualidade e assiduidade"], ["equipe", "Trabalho em equipe e comunicação"],
    ["cliente", "Atendimento (cliente interno e externo)"], ["iniciativa", "Iniciativa e melhoria contínua"],
    ["conhecimento", "Domínio das ferramentas e processos"]],
};
CRITERIOS.COMERCIAL = CRITERIOS.ADM;
async function avaliacoesRh(fid) {
  let sql = "SELECT v.*, f.nome, f.area FROM rh_avaliacoes v JOIN funcionarios f ON f.id=v.func_id";
  const args = [];
  if (truthy(fid)) { sql += " WHERE v.func_id=$1"; args.push(toInt(fid)); }
  const out = (await all(`${sql} ORDER BY v.data DESC, v.id DESC`, args))
    .map((r) => ({ ...r, notas: jl(truthy(r.notas) ? r.notas : "{}", {}) }));
  const ult = new Map();
  for (const x of out) if (!ult.has(x.func_id)) ult.set(x.func_id, x);
  const equipe = [];
  for (const f of await ativosRh()) {
    if (f.tipo === "TERCEIRIZADO") continue;
    const u = ult.get(f.id);
    const hist = out.filter((x) => x.func_id === f.id).map((x) => x.media).reverse();
    equipe.push({ func_id: f.id, nome: f.nome, area: f.area,
      ultima: u ? u.data : null, media: u ? u.media : null, historico: hist });
  }
  const crit = {};
  for (const [area, lista] of Object.entries(CRITERIOS)) {
    crit[area] = lista.map(([chave, texto]) => ({ chave, texto }));
  }
  return { avaliacoes: out, equipe, criterios: crit };
}
async function salvarAvaliacao(d0, aid) {
  const d = asMap(d0);
  const f = await funcRh(d.func_id);
  const crit = CRITERIOS[str(ou(f.area, "OBRA"))] || CRITERIOS.OBRA;
  const dn = asMap(ou(d.notas, {}));
  const notas = {};
  for (const [chave] of crit) {
    const v = dn[chave];
    if (v === null || v === undefined || v === "") throw new ApiError("Dê uma nota de 1 a 5 em todos os critérios.");
    const iv = Math.trunc(num(v));
    if (iv < 1 || iv > 5) throw new ApiError("As notas vão de 1 a 5.");
    notas[chave] = iv;
  }
  const data = parseDate(d.data) || hojeIso();
  const media = pyRound(Object.values(notas).reduce((t, x) => t + x, 0) / Object.keys(notas).length, 2);
  const vals = [f.id, data, txtOuNull(d.periodo), txtOuNull(d.avaliador), JSON.stringify(notas), media,
    txtOuNull(d.pontos_fortes), txtOuNull(d.melhorar), txtOuNull(d.plano)];
  let id = aid;
  if (aid !== null) {
    await query("UPDATE rh_avaliacoes SET func_id=$1, data=$2, periodo=$3, avaliador=$4, notas=$5, media=$6, " +
      "pontos_fortes=$7, melhorar=$8, plano=$9 WHERE id=$10", [...vals, aid]);
  } else {
    const ins = await one(
      "INSERT INTO rh_avaliacoes (func_id, data, periodo, avaliador, notas, media, pontos_fortes, melhorar, plano, criado_em) " +
      "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id", [...vals, agoraIso()]);
    id = ins.id;
  }
  return { id, media };
}

// ------------------------------------------------------------------ clima (NR-1)
const CLIMA = [
  ["carga", "Consigo fazer meu trabalho no tempo combinado, sem correria constante.", false],
  ["carga", "Com frequência preciso trabalhar além do horário para dar conta.", true],
  ["autonomia", "Tenho liberdade para decidir como fazer meu trabalho.", false],
  ["autonomia", "Sou ouvido quando dou sugestões.", false],
  ["lideranca", "Meu líder me orienta e ajuda quando tenho dificuldade.", false],
  ["lideranca", "Recebo retorno (feedback) sobre o meu trabalho.", false],
  ["respeito", "Sou tratado com respeito por colegas e líderes.", false],
  ["respeito", "Já presenciei ou sofri humilhação, gritos ou assédio no trabalho.", true],
  ["reconhecimento", "Meu esforço é reconhecido.", false],
  ["reconhecimento", "Vejo possibilidade de crescer na empresa.", false],
  ["clareza", "Sei exatamente o que se espera de mim.", false],
  ["clareza", "Recebo ordens contraditórias de pessoas diferentes.", true],
  ["seguranca", "Tenho EPI e ferramentas adequados para trabalhar com segurança.", false],
  ["seguranca", "Sinto medo de me acidentar no trabalho.", true],
  ["equilibrio", "Consigo equilibrar o trabalho com a vida pessoal e a família.", false],
  ["equilibrio", "Termino o dia esgotado física ou mentalmente.", true],
  ["comunicacao", "As informações importantes chegam até mim a tempo.", false],
  ["comunicacao", "Sei a quem recorrer quando tenho um problema.", false],
];
const DIMENSOES = { carga: "Carga e ritmo de trabalho", autonomia: "Autonomia e participação",
  lideranca: "Apoio da liderança", respeito: "Respeito e assédio",
  reconhecimento: "Reconhecimento e crescimento", clareza: "Clareza do papel",
  seguranca: "Segurança física", equilibrio: "Equilíbrio trabalho e vida", comunicacao: "Comunicação" };
const MIN_RESPOSTAS = 3;
function resultadoClima(resps) {
  const soma = {}, cont = {};
  for (const r of resps) {
    CLIMA.forEach(([dim, , invertida], i) => {
      const v = r[String(i)];
      if (v === null || v === undefined || v === "") return;
      let iv = toInt(v);
      if (invertida) iv = 6 - iv;
      soma[dim] = (soma[dim] || 0) + iv;
      cont[dim] = (cont[dim] || 0) + 1;
    });
  }
  const out = [];
  for (const [dim, nome] of Object.entries(DIMENSOES)) {
    if (!cont[dim]) continue;
    const m = pyRound(soma[dim] / cont[dim], 2);
    out.push({ dimensao: dim, nome, media: m, risco: m >= 4 ? "baixo" : m >= 3 ? "moderado" : "alto" });
  }
  return out;
}
async function climaRh() {
  const pesq = [];
  for (const p of await all("SELECT * FROM rh_clima ORDER BY inicio DESC, id DESC")) {
    const x = { ...p, acoes: jl(truthy(p.acoes) ? p.acoes : "{}", {}) };
    const resp = (await all("SELECT * FROM rh_clima_respostas WHERE pesquisa_id=$1", [x.id]))
      .map((r) => ({ ...asMap(jl(r.respostas, {})), _setor: r.setor, _comentario: r.comentario }));
    x.n = resp.length;
    const mostra = resp.length >= MIN_RESPOSTAS;
    x.resultado = mostra ? resultadoClima(resp) : null;
    x.comentarios = mostra ? resp.filter((r) => truthy(r._comentario)).map((r) => r._comentario) : [];
    pesq.push(x);
  }
  return {
    pesquisas: pesq,
    perguntas: CLIMA.map(([dimensao, texto], i) => ({ i, dimensao, texto })),
    dimensoes: DIMENSOES, minimo: MIN_RESPOSTAS,
  };
}
async function salvarPesquisa(d0, pid) {
  const d = asMap(d0);
  const h = hojeIso();
  const titulo = s(d.titulo).trim() || `Pesquisa de clima ${mm(Number(h.slice(5, 7)))}/${h.slice(0, 4)}`;
  if (pid !== null) {
    const sets = { titulo, status: ou(d.status, "aberta") };
    if ("acoes" in d) sets.acoes = JSON.stringify(ou(d.acoes, {}));
    const chaves = Object.keys(sets);
    await query(`UPDATE rh_clima SET ${chaves.map((k, i) => `${k}=$${i + 1}`).join(",")} WHERE id=$${chaves.length + 1}`,
      [...chaves.map((k) => sets[k]), pid]);
    return pid;
  }
  const ins = await one("INSERT INTO rh_clima (titulo, inicio, status, acoes) VALUES ($1,$2,'aberta','{}') RETURNING id",
    [titulo, h]);
  return ins.id;
}
async function responderClima(pid, d0) {
  const d = asMap(d0);
  const p = await one("SELECT status FROM rh_clima WHERE id=$1", [pid]);
  if (!p) throw new ApiError("Pesquisa não encontrada.");
  if (p.status !== "aberta") throw new ApiError("Esta pesquisa já foi encerrada.");
  const dr = asMap(ou(d.respostas, {}));
  const resp = {};
  for (let i = 0; i < CLIMA.length; i++) {
    const v = dr[String(i)];
    if (v === null || v === undefined || v === "") throw new ApiError("Responda todas as perguntas.");
    const iv = Math.trunc(num(v));
    if (iv < 1 || iv > 5) throw new ApiError("Respostas de 1 a 5.");
    resp[String(i)] = iv;
  }
  const setor = s(d.setor).trim().toUpperCase();
  const com = s(d.comentario).trim().slice(0, 1000);
  await query("INSERT INTO rh_clima_respostas (pesquisa_id, setor, respostas, comentario) VALUES ($1,$2,$3,$4)",
    [pid, setor || null, JSON.stringify(resp), com || null]);
}
async function alertasRh() {
  const v = await vencimentosRh();
  const fe = await feriasRh();
  const ep = await epiAlertas();
  const ck = (await checklistRh(null))
    .filter((c) => truthy(c.recente) && c.feitos < c.total)
    .map((c) => ({ func_id: c.func_id, nome: c.nome, feitos: c.feitos, total: c.total }));
  const bh = [];
  for (const p of (await bancoHorasRh()).pessoas) {
    if (truthy(p.a_vencer) || truthy(p.vencidas)) {
      bh.push({ func_id: p.func_id, nome: p.nome, vencidas: p.vencidas,
        a_vencer: p.a_vencer.filter((x) => x.dias >= 0).reduce((t, x) => t + num(x.horas), 0) });
    }
  }
  return { documentos: v.alertas, ferias: fe.alertas, epi: ep, admissao: ck, banco_horas: bh };
}

// ------------------------------------------------------------------ bônus operacional
// Inferido da tela (Java era 501). Obras = instalações com entrega técnica
// gerada no mês (entregas_tecnicas.gerado_em). Coordenador: todas as obras,
// módulos × valor_modulo vigente + valor_homologacao × homologações do mês.
// Ajudante: padrão nas obras em que aparece na presença (presenca_locais
// destino 'instalacao:<id>'). Terceiro: padrão fora; marcado à mão, valor =
// campo instalacao do projeto (ou módulos × valor_modulo se vazio/0).
// Marcação manual em bonus_obra; voltar ao padrão apaga a linha (incluido:'').
// Desconto: tela manda negativo, grava positivo; saldo_anterior = total
// negativo do mês anterior (recursivo). Início: param bonus_inicio
// (AAAA-MM) se existir; senão 2026-12 (tela datada de 4/12/2026).
const PAPEIS_BONUS = ["coordenador", "ajudante", "terceiro"];
async function bonusMes(ano, mes, profundidade = 0) {
  const ini = isoDia(ano, mes, 1);
  const fim = isoDia(ano, mes, diasNoMes(ano, mes));
  const p = await paramsGet();
  const inicioSistema = truthy(p.bonus_inicio) ? `${str(p.bonus_inicio).slice(0, 7)}-01` : "2026-12-01";
  const vale = ini >= inicioSistema;
  const participantesRows = await all("SELECT * FROM bonus_participantes ORDER BY ordem, lower(nome)");
  const valoresRows = await all("SELECT * FROM bonus_valores ORDER BY inicio, id");
  const funcs = new Map((await all("SELECT id, nome, ativo, desligamento FROM funcionarios")).map((f) => [f.id, f]));
  const valoresDe = (partId) => valoresRows.filter((v) => v.part_id === partId)
    .map((v) => ({ id: v.id, inicio: v.inicio, valor_modulo: num(v.valor_modulo), valor_homologacao: num(v.valor_homologacao) }));
  const vigente = (partId) => {
    const vs = valoresDe(partId).filter((v) => v.inicio <= fim);
    return vs.length ? vs[vs.length - 1] : { valor_modulo: 0, valor_homologacao: 0 };
  };
  const participantes = participantesRows.map((x) => {
    const f = x.func_id ? funcs.get(x.func_id) : null;
    const desligado = !!(f && (!truthy(f.ativo) || (parseDate(f.desligamento) && parseDate(f.desligamento) < ini)));
    return {
      id: x.id, nome: x.nome, papel: x.papel, func_id: x.func_id ?? null,
      ativo: truthy(x.ativo) ? 1 : 0, ordem: x.ordem, valores: valoresDe(x.id),
      no_mes: truthy(x.ativo) && !desligado, desligado,
    };
  });
  const obrasRows = vale ? await all(
    "SELECT i.*, e.gerado_em FROM instalacao i JOIN entregas_tecnicas e " +
    "ON e.vinc_tab='instalacao' AND e.vinc_ref=i.id AND e.gerado_em IS NOT NULL " +
    "WHERE substr(e.gerado_em,1,7)=$1 ORDER BY e.gerado_em, i.id", [`${ano}-${mm(mes)}`]) : [];
  const marcacoes = new Map((await all("SELECT ref, part_id, incluido FROM bonus_obra"))
    .map((r) => [`${r.ref}|${r.part_id}`, truthy(r.incluido)]));
  const presencaObra = new Set();
  if (obrasRows.length) {
    for (const r of await all(
      "SELECT DISTINCT func_id, destino FROM presenca_locais WHERE destino LIKE 'instalacao:%'")) {
      presencaObra.add(`${r.func_id}|${r.destino}`);
    }
  }
  const homologacoesRows = vale ? await all(
    "SELECT id, id_projeto, data_homologacao FROM instalacao WHERE homologado='Sim' AND substr(data_homologacao,1,7)=$1 ORDER BY data_homologacao, id",
    [`${ano}-${mm(mes)}`]) : [];
  const descontos = new Map((await all("SELECT part_id, valor, obs FROM bonus_descontos WHERE ano=$1 AND mes=$2", [ano, mes]))
    .map((r) => [r.part_id, r]));
  const obras = obrasRows.map((o) => {
    const celulas = {};
    for (const part of participantes) {
      if (!part.no_mes) continue;
      const vig = vigente(part.id);
      const naPresenca = !!(part.func_id && presencaObra.has(`${part.func_id}|instalacao:${o.id}`));
      const padrao = part.papel === "coordenador" ? true : part.papel === "ajudante" ? naPresenca : false;
      const manual = marcacoes.get(`${o.id}|${part.id}`);
      const incluido = manual === undefined ? padrao : manual;
      const modulos = num(o.modulos);
      const valor = part.papel === "terceiro"
        ? (num(o.instalacao) || modulos * vig.valor_modulo)
        : modulos * vig.valor_modulo;
      celulas[part.id] = { incluido, padrao, na_presenca: naPresenca, valor: r2(valor) };
    }
    return {
      id: o.id, id_projeto: o.id_projeto, cliente: o.cliente, empresa: o.empresa,
      data: s(o.gerado_em).slice(0, 10), equipe: o.equipe, modulos: o.modulos ?? null,
      homologado: o.homologado ?? null, data_homologacao: o.data_homologacao ?? null,
      instalacao: o.instalacao ?? null, celulas,
    };
  });
  // saldo anterior (recursivo, só o total negativo)
  let anterior = null;
  if (vale && profundidade < 24 && ini > inicioSistema) {
    const [aa, am] = mes === 1 ? [ano - 1, 12] : [ano, mes - 1];
    anterior = await bonusMes(aa, am, profundidade + 1);
  }
  const pessoas = [];
  for (const part of participantes) {
    if (!part.no_mes) continue;
    const vig = vigente(part.id);
    let modulos = 0, nObras = 0, valorObras = 0;
    for (const o of obras) {
      const c = o.celulas[part.id];
      if (c && c.incluido) {
        nObras++;
        modulos += num(o.modulos);
        valorObras += c.valor;
      }
    }
    const nHom = part.papel === "coordenador" ? homologacoesRows.length : 0;
    const valorHomTotal = nHom * vig.valor_homologacao;
    const ant = anterior ? anterior.pessoas.find((x) => x.id === part.id) : null;
    const saldoAnterior = ant && ant.total < 0 ? ant.total : 0;
    const desc = descontos.get(part.id);
    const desconto = desc ? num(desc.valor) : 0;
    pessoas.push({
      id: part.id, nome: part.nome, papel: part.papel,
      valor_modulo: vig.valor_modulo, modulos, obras: nObras, valor_obras: r2(valorObras),
      homologacoes: nHom, valor_homologacao: vig.valor_homologacao,
      valor_homologacao_total: r2(valorHomTotal), saldo_anterior: r2(saldoAnterior),
      desconto: r2(desconto), desconto_obs: desc ? desc.obs ?? "" : "",
      total: r2(valorObras + valorHomTotal + saldoAnterior - desconto),
    });
  }
  const [pa, pm] = mes === 12 ? [ano + 1, 1] : [ano, mes + 1];
  return {
    ano, mes, inicio: inicioSistema, vale, pagamento: isoDia(pa, pm, 1),
    obras, pessoas, participantes,
    funcionarios: [...funcs.values()].filter((f) => truthy(f.ativo))
      .sort((a, b) => str(a.nome).localeCompare(str(b.nome))).map((f) => ({ id: f.id, nome: f.nome })),
    homologacoes: homologacoesRows.map((h) => ({ id_projeto: h.id_projeto, data: h.data_homologacao })),
    sem_modulos: obras.filter((o) => !num(o.modulos)).map((o) => o.id_projeto),
    modulos_mes: obras.reduce((t, o) => t + num(o.modulos), 0),
    totais: {
      geral: r2(pessoas.reduce((t, x) => t + x.total, 0)),
      equipe: r2(pessoas.filter((x) => x.papel !== "terceiro").reduce((t, x) => t + x.total, 0)),
      terceiros: r2(pessoas.filter((x) => x.papel === "terceiro").reduce((t, x) => t + x.total, 0)),
    },
  };
}
async function rotaBonus(method, partes, body, qs) {
  const ano = toInt(ou(qs.ano, body.ano));
  const mes = toInt(ou(qs.mes, body.mes));
  const acao = partes[2] || "";
  if (method === "PUT" && acao === "projeto") {
    const ref = toInt(body.ref);
    const sets = {};
    if ("modulos" in body) sets.modulos = body.modulos === "" || body.modulos === null ? null : num(body.modulos);
    if ("homologado" in body) sets.homologado = txtOuNull(body.homologado);
    if ("data_homologacao" in body) sets.data_homologacao = parseDate(body.data_homologacao);
    if ("instalacao" in body) sets.instalacao = body.instalacao === "" || body.instalacao === null ? null : num(body.instalacao);
    const chaves = Object.keys(sets);
    if (chaves.length) {
      const r = await query(`UPDATE instalacao SET ${chaves.map((k, i) => `${k}=$${i + 1}`).join(",")} WHERE id=$${chaves.length + 1}`,
        [...chaves.map((k) => sets[k]), ref]);
      if (!r.rowCount) throw new ApiError("Projeto não encontrado.");
    }
  } else if (method === "PUT" && acao === "obra") {
    const ref = toInt(body.ref), partId = toInt(body.part_id);
    if (body.incluido === "" || body.incluido === null || body.incluido === undefined) {
      await query("DELETE FROM bonus_obra WHERE ref=$1 AND part_id=$2", [ref, partId]);
    } else {
      await query(
        "INSERT INTO bonus_obra (ref, part_id, incluido) VALUES ($1,$2,$3) " +
        "ON CONFLICT(ref, part_id) DO UPDATE SET incluido=excluded.incluido",
        [ref, partId, truthy(body.incluido) ? 1 : 0]);
    }
  } else if (method === "PUT" && acao === "desconto") {
    const partId = toInt(body.part_id);
    const valor = -num(body.valor); // tela manda negativo
    if (!valor && !txtOuNull(body.obs)) {
      await query("DELETE FROM bonus_descontos WHERE ano=$1 AND mes=$2 AND part_id=$3", [ano, mes, partId]);
    } else {
      await query(
        "INSERT INTO bonus_descontos (ano, mes, part_id, valor, obs) VALUES ($1,$2,$3,$4,$5) " +
        "ON CONFLICT(ano, mes, part_id) DO UPDATE SET valor=excluded.valor, obs=excluded.obs",
        [ano, mes, partId, valor, txtOuNull(body.obs)]);
    }
  } else if (method === "PUT" && acao === "participante") {
    const papel = s(body.papel).toLowerCase();
    if (!PAPEIS_BONUS.includes(papel)) throw new ApiError("Papel inválido.");
    const funcId = truthy(body.func_id) ? toInt(body.func_id) : null;
    let nome = s(body.nome).trim();
    if (!nome && funcId) {
      const f = await one("SELECT nome FROM funcionarios WHERE id=$1", [funcId]);
      nome = f ? s(f.nome) : "";
    }
    if (!nome) throw new ApiError("Informe o nome do participante.");
    const ativo = "ativo" in body ? (truthy(body.ativo) ? 1 : 0) : 1;
    if (truthy(body.id)) {
      await query("UPDATE bonus_participantes SET nome=$1, papel=$2, func_id=$3, ativo=$4 WHERE id=$5",
        [nome, papel, funcId, ativo, toInt(body.id)]);
    } else {
      const ins = await one(
        "INSERT INTO bonus_participantes (nome, papel, func_id, ativo, ordem, criado_em) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id",
        [nome, papel, funcId, ativo, num(body.ordem), agoraIso()]);
      if (truthy(body.valor_modulo) || truthy(body.valor_homologacao)) {
        await query(
          "INSERT INTO bonus_valores (part_id, inicio, valor_modulo, valor_homologacao) VALUES ($1,$2,$3,$4) " +
          "ON CONFLICT(part_id, inicio) DO UPDATE SET valor_modulo=excluded.valor_modulo, valor_homologacao=excluded.valor_homologacao",
          [ins.id, parseDate(body.inicio) || isoDia(ano, mes, 1), num(body.valor_modulo), num(body.valor_homologacao)]);
      }
    }
  } else if (method === "PUT" && acao === "valor") {
    const partId = toInt(body.part_id);
    const inicio = parseDate(body.inicio) || isoDia(ano, mes, 1);
    await query(
      "INSERT INTO bonus_valores (part_id, inicio, valor_modulo, valor_homologacao) VALUES ($1,$2,$3,$4) " +
      "ON CONFLICT(part_id, inicio) DO UPDATE SET valor_modulo=excluded.valor_modulo, valor_homologacao=excluded.valor_homologacao",
      [partId, inicio, num(body.valor_modulo), num(body.valor_homologacao)]);
  } else if (method === "DELETE" && acao === "valor" && partes[3]) {
    await query("DELETE FROM bonus_valores WHERE id=$1", [toInt(partes[3])]);
  } else if (method === "DELETE" && acao === "participante" && partes[3]) {
    const pid = toInt(partes[3]);
    await transacao(async (ctx) => {
      await ctx.query("DELETE FROM bonus_valores WHERE part_id=$1", [pid]);
      await ctx.query("DELETE FROM bonus_obra WHERE part_id=$1", [pid]);
      await ctx.query("DELETE FROM bonus_descontos WHERE part_id=$1", [pid]);
      await ctx.query("DELETE FROM bonus_participantes WHERE id=$1", [pid]);
    });
  } else if (acao) {
    throw new ApiError("Rota não encontrada.", 404);
  }
  return bonusMes(ano, mes);
}

// ------------------------------------------------------------------ terceiros
// Inferido da tela (Java era 501). Docs só avisam: vencido < hoje,
// vencendo ≤30 dias. Excluir prestadora com pessoas: desvincula (empresa_id
// NULL) em vez de apagar as pessoas — decisão documentada.
function docSituacao(validade) {
  const v = parseDate(validade);
  if (!v) return "ok";
  const d = diffDias(hojeIso(), v);
  return d < 0 ? "vencido" : d <= 30 ? "vencendo" : "ok";
}
async function terceirosLista() {
  const pessoas = (await all(
    "SELECT t.*, e.razao AS empresa FROM terceiros t LEFT JOIN terc_empresas e ON e.id=t.empresa_id ORDER BY lower(t.nome)"))
    .map((r) => {
      const docs = { ASO: docSituacao(r.aso_validade), "NR-35": docSituacao(r.nr35_validade), "NR-10": docSituacao(r.nr10_validade) };
      return { ...r, docs, alerta: truthy(r.ativo) && Object.values(docs).some((x) => x !== "ok") };
    });
  const empresas = await all(
    "SELECT e.*, (SELECT COUNT(*) FROM terceiros t WHERE t.empresa_id=e.id AND t.ativo=1) AS pessoas_ativas " +
    "FROM terc_empresas e ORDER BY lower(e.razao)");
  for (const e of empresas) e.pessoas_ativas = Number(e.pessoas_ativas);
  const funcoes = [...new Set(pessoas.map((p) => s(p.funcao).trim()).filter(Boolean))].sort();
  return { pessoas, empresas, funcoes };
}
const CAMPOS_TERCEIRO = ["nome", "cpf", "telefone", "funcao", "empresa_id", "obs", "ativo",
  "aso_validade", "nr35_validade", "nr10_validade"];
async function salvarTerceiro(d0, tid) {
  const d = asMap(d0);
  const vals = {};
  for (const k of CAMPOS_TERCEIRO) {
    if (!(k in d)) continue;
    if (k === "cpf") vals.cpf = s(d.cpf).replace(/\D/g, "") || null;
    else if (k === "empresa_id") vals.empresa_id = truthy(d.empresa_id) ? toInt(d.empresa_id) : null;
    else if (k === "ativo") vals.ativo = truthy(d.ativo) ? 1 : 0;
    else if (k.endsWith("_validade")) vals[k] = parseDate(d[k]);
    else vals[k] = txtOuNull(d[k]);
  }
  if (tid === null && !vals.nome) throw new ApiError("Informe o nome.");
  if ("nome" in vals && !vals.nome) throw new ApiError("Informe o nome.");
  if (tid !== null) {
    const chaves = Object.keys(vals);
    if (chaves.length) {
      const r = await query(`UPDATE terceiros SET ${chaves.map((k, i) => `${k}=$${i + 1}`).join(",")}, atualizado_em=$${chaves.length + 1} WHERE id=$${chaves.length + 2}`,
        [...chaves.map((k) => vals[k]), agoraIso(), tid]);
      if (!r.rowCount) throw new ApiError("Terceiro não encontrado.");
    }
    return tid;
  }
  const chaves = Object.keys(vals);
  const ins = await one(
    `INSERT INTO terceiros (${chaves.join(",")}, criado_em, atualizado_em) VALUES (${chaves.map((_, i) => `$${i + 1}`).join(",")},$${chaves.length + 1},$${chaves.length + 2}) RETURNING id`,
    [...chaves.map((k) => vals[k]), agoraIso(), agoraIso()]);
  return ins.id;
}
const CAMPOS_PRESTADORA = ["razao", "cnpj", "contato", "telefone", "email", "obs", "ativo"];
async function salvarPrestadora(d0, eid) {
  const d = asMap(d0);
  const vals = {};
  for (const k of CAMPOS_PRESTADORA) {
    if (!(k in d)) continue;
    if (k === "cnpj") vals.cnpj = s(d.cnpj).replace(/\D/g, "") || null;
    else if (k === "ativo") vals.ativo = truthy(d.ativo) ? 1 : 0;
    else vals[k] = txtOuNull(d[k]);
  }
  if (eid === null && !vals.razao) throw new ApiError("Informe a razão social.");
  if ("razao" in vals && !vals.razao) throw new ApiError("Informe a razão social.");
  if (eid !== null) {
    const chaves = Object.keys(vals);
    if (chaves.length) {
      const r = await query(`UPDATE terc_empresas SET ${chaves.map((k, i) => `${k}=$${i + 1}`).join(",")} WHERE id=$${chaves.length + 1}`,
        [...chaves.map((k) => vals[k]), eid]);
      if (!r.rowCount) throw new ApiError("Empresa não encontrada.");
    }
    return eid;
  }
  const chaves = Object.keys(vals);
  const ins = await one(
    `INSERT INTO terc_empresas (${chaves.join(",")}, criado_em) VALUES (${chaves.map((_, i) => `$${i + 1}`).join(",")},$${chaves.length + 1}) RETURNING id`,
    [...chaves.map((k) => vals[k]), agoraIso()]);
  return ins.id;
}

// ------------------------------------------------------------------ despacho rh/*
async function rotaRhInterna(method, partes, body, qs) {
  const sub = partes[1] || "alertas";
  const a2 = partes[2] || null, a3 = partes[3] || null;
  const rid = a2 && /^\d+$/.test(a2) ? idDaRota(a2, "Registro não encontrado.") : null;
  switch (sub) {
    case "alertas":
      return { tratado: true, valor: await alertasRh() };
    case "documentos": {
      if (rid !== null && a3 === "arquivo") return { tratado: true, arquivo: await arquivoDocumento(rid) };
      if (method === "POST") return { tratado: true, valor: { id: await salvarDocumento(body, null) } };
      if (method === "PUT" && rid !== null) await salvarDocumento(body, rid);
      else if (method === "DELETE" && rid !== null) await excluirDocumento(rid);
      return { tratado: true, valor: await documentosRh(qs.func_id) };
    }
    case "vencimentos":
      return { tratado: true, valor: await vencimentosRh() };
    case "ferias": {
      if (method === "POST") return { tratado: true, valor: await salvarFerias(body, null) };
      if (method === "PUT" && rid !== null) return { tratado: true, valor: await salvarFerias(body, rid) };
      if (method === "DELETE" && rid !== null) await excluirFerias(rid);
      return { tratado: true, valor: await feriasRh() };
    }
    case "epi": {
      if (a2 === "itens") {
        if (method === "PUT" && a3 && /^\d+$/.test(a3)) await salvarCaItem(Number(a3), body);
        return { tratado: true, valor: await epiItens() };
      }
      if (a2 === "alertas") return { tratado: true, valor: await epiAlertas() };
      if (method === "POST") return { tratado: true, valor: await salvarEpi(body, null) };
      if (method === "PUT" && rid !== null) return { tratado: true, valor: await salvarEpi(body, rid) };
      if (method === "DELETE" && rid !== null) {
        await query("DELETE FROM rh_epi WHERE id=$1", [rid]);
        return { tratado: true, valor: { ok: true } };
      }
      return { tratado: true, valor: await epiFicha(qs.func_id) };
    }
    case "indicadores": {
      const h = new Date();
      return { tratado: true, valor: await indicadoresRh(ou(qs.ano, h.getFullYear()), ou(qs.mes, h.getMonth() + 1)) };
    }
    case "checklist": {
      if (method === "PUT") await marcarChecklist(body);
      return { tratado: true, valor: await checklistRh(qs.func_id) };
    }
    case "ficha-admissao":
      return { tratado: true, valor: await fichaAdmissao(qs.func_id, qs.tipo, qs.empresa) };
    case "banco-horas": {
      if (method === "POST") return { tratado: true, valor: { id: await lancarBanco(body) } };
      if (method === "DELETE" && rid !== null) await query("DELETE FROM rh_banco_horas WHERE id=$1", [rid]);
      return { tratado: true, valor: await bancoHorasRh() };
    }
    case "avaliacoes": {
      if (method === "POST") return { tratado: true, valor: await salvarAvaliacao(body, null) };
      if (method === "PUT" && rid !== null) return { tratado: true, valor: await salvarAvaliacao(body, rid) };
      if (method === "DELETE" && rid !== null) await query("DELETE FROM rh_avaliacoes WHERE id=$1", [rid]);
      return { tratado: true, valor: await avaliacoesRh(qs.func_id) };
    }
    case "clima": {
      if (rid !== null && a3 === "responder" && method === "POST") {
        await responderClima(rid, body);
        return { tratado: true, valor: { ok: true } };
      }
      if (method === "POST") return { tratado: true, valor: { id: await salvarPesquisa(body, null) } };
      if (method === "PUT" && rid !== null) await salvarPesquisa(body, rid);
      else if (method === "DELETE" && rid !== null) {
        await transacao(async (ctx) => {
          await ctx.query("DELETE FROM rh_clima_respostas WHERE pesquisa_id=$1", [rid]);
          await ctx.query("DELETE FROM rh_clima WHERE id=$1", [rid]);
        });
      }
      return { tratado: true, valor: await climaRh() };
    }
    default:
      throw new ApiError("Rota do RH não encontrada.", 404);
  }
}

// ------------------------------------------------------------------ despacho pessoas/* (resto)
async function rotaPessoasResto(method, partes, body, qs) {
  const sub = partes[1] || "";
  const rid = partes[2] || null;
  const ano = ou(qs.ano, body.ano), mes = ou(qs.mes, body.mes);
  switch (sub) {
    case "folha": {
      if (rid === "ajuste" && method === "PUT") {
        await F.salvarAjusteFolha(ano, mes, body.func_id, body.campo, body.valor);
      } else if (rid === "ferias" && method === "PUT") {
        await F.salvarAjusteFerias(body.id, body.campo, body.valor);
        return { tratado: true, valor: { ok: true } };
      } else if (rid === "gerar" && method === "POST") {
        return { tratado: true, valor: await F.gerarContasFolha(ano, mes, body.refs, truthy(body.simular)) };
      }
      return { tratado: true, valor: await F.folhaPublica(ano, mes) };
    }
    case "rateio":
      return { tratado: true, valor: await F.rateio(ano, mes) };
    case "bonus":
      return { tratado: true, valor: await rotaBonus(method, partes, body, qs) };
    case "contabil":
    case "holerite": {
      if (sub === "holerite") {
        return { tratado: true, valor: await F.holerite(
          idDaRota(qs.func_id, "Funcionário não encontrado."), ano, mes,
          truthy(qs.calculo) ? qs.calculo : "mensal") };
      }
      if (rid === "importar" && method === "POST") {
        return { tratado: true, valor: await F.importarContabil(body.paginas, body.arquivo, body.vinculos) };
      }
      if (method === "DELETE") await F.excluirContabil(qs.empresa, qs.competencia, qs.calculo);
      return { tratado: true, valor: await F.importadosContabil() };
    }
    case "terceiros":
    case "prestadoras": {
      const id = rid && /^\d+$/.test(rid) ? Number(rid) : null;
      if (sub === "terceiros") {
        if (method === "POST" && id === null) await salvarTerceiro(body, null);
        else if (method === "PUT" && id !== null) await salvarTerceiro(body, id);
        else if (method === "DELETE" && id !== null) {
          await transacao(async (ctx) => {
            await ctx.query("UPDATE campo_pessoas SET terc_id=NULL WHERE terc_id=$1", [id]);
            await ctx.query("DELETE FROM terceiros WHERE id=$1", [id]);
          });
        }
      } else {
        if (method === "POST" && id === null) await salvarPrestadora(body, null);
        else if (method === "PUT" && id !== null) await salvarPrestadora(body, id);
        else if (method === "DELETE" && id !== null) {
          await transacao(async (ctx) => {
            await ctx.query("UPDATE terceiros SET empresa_id=NULL WHERE empresa_id=$1", [id]);
            await ctx.query("DELETE FROM terc_empresas WHERE id=$1", [id]);
          });
        }
      }
      return { tratado: true, valor: await terceirosLista() };
    }
    case "rescisoes": {
      const acao = partes[3] || null;
      if (partes.length > 4) throw new ApiError("Rota não encontrada.", 404);
      if (!rid) {
        if (method === "GET") return { tratado: true, valor: await F.listaRescisoes() };
        if (method === "POST") return { tratado: true, valor: await F.salvarRescisao(body, null) };
      } else if (rid === "calcular" && !acao && method === "POST") {
        return { tratado: true, valor: await F.calcularRescisao(body, null) };
      } else if (/^\d+$/.test(rid)) {
        const id = Number(rid);
        if (!acao && method === "GET") return { tratado: true, valor: await F.detalheRescisao(id) };
        if (!acao && method === "PUT") return { tratado: true, valor: await F.salvarRescisao(body, id) };
        if (!acao && method === "DELETE") {
          await F.excluirRescisao(id);
          return { tratado: true, valor: { ok: true } };
        }
        if (acao === "confirmar" && method === "POST") return { tratado: true, valor: await F.confirmarRescisao(id) };
        if (acao === "desfazer" && method === "POST") return { tratado: true, valor: await F.desfazerRescisao(id) };
      }
      throw new ApiError("Rota não encontrada.", 404);
    }
    default:
      return { tratado: false };
  }
}

async function rotaRh(method, sub, body, queryParams, quem, ip, usuario) {
  const partes = String(sub || "").replace(/^\/+|\/+$/g, "").split("/").filter(Boolean);
  const corpo = asMap(body);
  const qs = asMap(queryParams);
  if (partes[0] === "rh") {
    const r = await rotaRhInterna(method, partes, corpo, qs);
    if (method !== "GET") await trilha(quem, ip, `rh/${partes[1] || "alertas"}`, "rh", partes[2] || null, null, null);
    return r;
  }
  if (partes[0] === "pessoas") return rotaPessoasResto(method, partes, corpo, qs);
  return { tratado: false };
}

module.exports = { rotaRh, _internos: { checarEscala, bonusMes, docSituacao, situacaoValidade } };
