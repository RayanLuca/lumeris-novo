"use strict";
// CRM/vendas — porte Java->Node de vendas/VendasCrm.java (oportunidades,
// atividades, anexos, vender, pedir-financeiro, vendas, ranking, avisos) e
// vendas/RankingTv.java (crm/rank/*), com o mesmo contrato JSON do Java.
// obras/* NÃO é tratado aqui (rotaCrm devolve {tratado:false}); painelObras/
// mudarStatus/checarOp/montarId ficam exportados para o módulo de obras,
// pois no Java vivem na mesma classe.
//
// Permissões finas (base/Trilha.java + AcessoUsuarios.equipeDe/contexto):
// chefe = admin/master (ou rotina interna sem usuario); gestor = operacional
// com gestor; equipe do gestor = áreas (funcionários da área) + equipe_mais
// - equipe_menos + ele mesmo; colaborador só ele mesmo. checarOp barra
// oportunidade de outro vendedor (403), listas/ranking/vendas filtram pela
// equipe, GESTAO (admin/master/financeiro — papelRotas nunca devolve
// "financeiro", como no Java) escolhe vendedor/responsável livremente.
// O valor do contrato não é mascarado no CRM do Java; a única filtragem de
// resposta do bloco é o cac do comercial/orcado (em comercial.js) e o
// painelObras, que não traz valor.
//
// Erros como no Java via Rotas.chamar(VALOR|PERM|BUSCA) + o catch da rota:
// IllegalArgumentException -> 400, SecurityException -> 403, registro não
// encontrado dentro da rota -> 400 ("Registro não encontrado."), rota
// desconhecida de crm/avisos -> 404. Segunda venda na mesma oportunidade:
// 400 "Esta oportunidade já tem venda registrada." (mensagem/status do Java),
// com SELECT ... FOR UPDATE na oportunidade dentro da transação e a UNIQUE
// vendas(oportunidade_id) do schema como trava final sob concorrência.
// Trilha dentro da mesma transação onde o Java registra (oportunidade,
// anexo, venda, ranking); atividades/avisos não têm trilha no Java.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { query, one, all, transacao } = require("../core/database");
const { ApiError, papelRotas } = require("../core/auth-util");
const { limparConta, lerConta } = require("../core/conta-energia");
const {
  truthy, ou, s, str, toInt, parseDate, diasNoMes, mm, isoDia, hojeIso,
  normEmpresa, asList, asMap, somarDias, diffDias,
} = require("./_util");
const { chaveNome, listaVendedores, vendasComercial } = require("./comercial");

const poolDb = { query, one, all };

// ------------------------------------------------------------------ Py.java
const FLOAT_PY = /^[+-]?((\d(_?\d)*)?\.?\d(_?\d)*([eE][+-]?\d(_?\d)*)?|\d(_?\d)*\.|inf|infinity|nan)$/i;
function pyFloat(txt) {
  if (txt === null || txt === undefined) return null;
  const t = String(txt).trim();
  if (t === "" || !FLOAT_PY.test(t)) return null;
  const low = t.toLowerCase();
  if (low.endsWith("inf") || low.endsWith("infinity")) return low.startsWith("-") ? -Infinity : Infinity;
  if (low.endsWith("nan")) return NaN;
  const v = Number(t.replace(/_/g, ""));
  return Number.isNaN(v) ? null : v;
}
function num(x) { // Py.num: vírgula vale como ponto; inválido vira 0
  if (x === null || x === undefined || x === "") return 0;
  let v;
  if (typeof x === "boolean") v = x ? 1 : 0;
  else if (typeof x === "number") v = x;
  else v = pyFloat(String(x).replace(",", "."));
  return v === null || Number.isNaN(v) || !Number.isFinite(v) ? 0 : v;
}
function numOrNone(x) { // Py.numOrNone: sem trocar vírgula
  if (x === null || x === undefined || x === "") return null;
  let v;
  if (typeof x === "boolean") v = x ? 1 : 0;
  else if (typeof x === "number") v = x;
  else v = pyFloat(String(x));
  return v === null || Number.isNaN(v) || !Number.isFinite(v) ? null : v;
}
function toFloatPy(x) {
  if (x === null || x === undefined) {
    throw new ApiError("float() argument must be a string or a real number, not 'NoneType'");
  }
  if (typeof x === "boolean") return x ? 1 : 0;
  if (typeof x === "number") return x;
  const v = pyFloat(String(x));
  if (v === null) throw new ApiError(`could not convert string to float: '${x}'`);
  return v;
}
// Py.round(x, n): HALF_EVEN sobre o valor binário exato (igual a comercial.js).
function roundN(x, n) {
  const v = typeof x === "number" ? x : toFloatPy(x);
  if (!Number.isFinite(v) || v === 0) return v;
  const buf = new DataView(new ArrayBuffer(8));
  buf.setFloat64(0, v);
  const bits = buf.getBigUint64(0);
  const sinal = (bits >> 63n) !== 0n ? -1n : 1n;
  const exp = Number((bits >> 52n) & 0x7ffn);
  const frac = bits & ((1n << 52n) - 1n);
  let mant, e;
  if (exp === 0) { mant = frac; e = -1074; } else { mant = frac | (1n << 52n); e = exp - 1075; }
  const numerador = mant * (10n ** BigInt(n));
  let esc;
  if (e >= 0) esc = numerador << BigInt(e);
  else {
    const den = 1n << BigInt(-e);
    const q = numerador / den, r = numerador % den, metade = den / 2n;
    esc = r > metade || (r === metade && (q & 1n) === 1n) ? q + 1n : q;
  }
  if (esc === 0n) return v < 0 ? -0 : 0;
  return Number(sinal * esc) / (10 ** n);
}
const round2 = (x) => roundN(x, 2);
function brl(x) {
  const v = num(x);
  const c = Math.round(Math.abs(round2(v)) * 100);
  const inteiro = String(Math.trunc(c / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${v < 0 || Object.is(v, -0) ? "-" : ""}${inteiro},${String(c % 100).padStart(2, "0")}`;
}
function agoraIso() { // VendasCrm.agora: ISO local com segundos
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function agoraTxt() { // "yyyy-MM-dd HH:mm:ss" (centros de custo)
  const d = new Date(), p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function agoraRank() { // RankingTv.agora: LocalDateTime.toString (omite :00)
  const t = agoraIso();
  return t.endsWith(":00") ? t.slice(0, 16) : t;
}

async function registrarTrilha(ctx, quem, ip, acao, tabela, ref, antes, depois) {
  let a = antes, d = depois;
  if (a && d) {
    const na = {}, nd = {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(d)])) {
      const va = a[k] === undefined ? null : a[k];
      const vd = d[k] === undefined ? null : d[k];
      if (va !== vd) { na[k] = va; nd[k] = vd; }
    }
    if (Object.keys(na).length === 0) return;
    a = na; d = nd;
  }
  await ctx.query(
    "INSERT INTO trilha (quando, papel, ip, acao, tabela, ref, antes, depois) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
    [agoraIso(), quem || null, ip || null, acao, tabela,
     ref === null || ref === undefined ? null : str(ref),
     a ? JSON.stringify(a) : null, d ? JSON.stringify(d) : null]
  );
}

// ------------------------------------------------------------------ constantes
// 30/12/2026 (pedido do usuário): nova ordem, sem "Contato feito"; Visita técnica exige o pedido para a Instalação (visitas.js)
const ETAPAS = ["LEAD", "PROPOSTA", "VISITA", "NEGOCIACAO", "NEGOCIACAO_FUTURA", "GANHO", "PERDIDO"];
const NOMES_ETAPA = {
  LEAD: "Lead", PROPOSTA: "Proposta enviada", VISITA: "Visita técnica",
  NEGOCIACAO: "Negociação", NEGOCIACAO_FUTURA: "Negociação futura", GANHO: "Ganho (venda)", PERDIDO: "Perdido",
};
const TIPOS = {
  instalacao: "Instalação", manutencao: "Manutenção", preventiva: "Manutenção preventiva",
  seguro: "Seguro", monitoramento: "Monitoramento", material: "Venda de material",
};
const SETORES = {
  vendas: ["PENDENTE ENVIO DE DOCUMENTOS", "DOCUMENTOS ENVIADOS", "AGUARDANDO STATUS DA HOMOLOGAÇÃO", "CONCLUÍDO"],
  kit: ["AGUARDANDO COMPRA", "COMPRADO", "EM TRÂNSITO", "ENTREGUE"],
  instalacao: ["A AGENDAR", "AGENDADA", "EM EXECUÇÃO", "CONCLUÍDA"],
  homologacao: ["A PROTOCOLAR", "PROTOCOLADA", "EM ANÁLISE", "APROVADA", "REPROVADA"],
};
const SETORES_AVISO = ["GERAL", "COMERCIAL", "FINANCEIRO", "OPERAÇÃO", "ESTOQUE"];
const CAMPOS_OPORT = ["titulo", "cliente_nome", "cliente_id", "cpf_cnpj", "telefone", "email", "cidade",
  "origem", "tipo", "empresa", "etapa", "valor_estimado", "modulos", "potencia_kwp", "vendedor",
  "precificacao_id", "motivo_perda", "obs", "cep", "logradouro", "endereco_numero", "bairro", "uf"];
const ETAPAS_COM_PROPOSTA = ["PROPOSTA", "NEGOCIACAO", "NEGOCIACAO_FUTURA", "GANHO"];
const GESTAO = ["admin", "master", "financeiro"];
const TIPOS_CONVERSA = ["Ligação", "WhatsApp", "E-mail", "Reunião", "Visita", "Nota"];
// 28/12/2026 (pedido do Rayan): IE vira LE, MN vira LMN, ISS vira LSS.
const SIGLA = { instalacao: "LE", manutencao: "LMN", preventiva: "MP", seguro: "LSS", monitoramento: "IMS", material: "MAT" };
const CATEGORIAS_ANEXO = { conta_energia: "Conta de energia", foto: "Foto do local", documento: "Documento" };
const EXTENSOES = {
  ".pdf": "application/pdf", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
  ".png": "image/png", ".webp": "image/webp",
};
const ASSINATURA = {
  ".pdf": Buffer.from("%PDF"), ".jpg": Buffer.from([0xff, 0xd8, 0xff]),
  ".jpeg": Buffer.from([0xff, 0xd8, 0xff]), ".png": Buffer.from([0x89, 0x50, 0x4e, 0x47]),
  ".webp": Buffer.from("RIFF"),
};
const LIMITE_ANEXO = 10 * 1024 * 1024;
const FORMAS = ["PIX", "Boleto", "Cartão de crédito", "Financiamento", "Transferência / TED", "Dinheiro", "Cheque", "Outra"];
const FP_ORIGENS = ["instalacao", "manutencao", "seguros"];

// ------------------------------------------------------------------ contexto do login (Trilha.USUARIO/AUTOR)
function contexto(usuario, quem) {
  const u = usuario || null;
  const chefe = !u || u.tipo === "admin" || u.tipo === "master";
  return {
    usuario: u,
    papel: u ? papelRotas(u) : "admin",
    autor: u ? s(u.nome) : null,
    lancador: (u && s(u.nome)) || quem || null,
    chefe,
    gestor: !!u && truthy(u.gestor) && !chefe,
    _equipe: undefined, _nomes: undefined,
  };
}
const chaveArea = (a) => s(a).normalize("NFKD").replace(/\p{M}/gu, "").trim().toLowerCase();

// AcessoUsuarios.equipeDe + Trilha.equipe: null = vê todos (chefe).
async function equipeIds(ctx, db = poolDb) {
  if (ctx._equipe !== undefined) return ctx._equipe;
  let out = null;
  if (!ctx.chefe) {
    const u = ctx.usuario;
    const uid = toInt(u.id);
    const ids = new Set([uid]);
    if (ctx.gestor) {
      const areas = new Set(asList(u.areas).map(chaveArea));
      if (areas.size > 0) {
        for (const r of await db.all(
          "SELECT a.id, f.area FROM acesso_usuarios a JOIN funcionarios f ON f.id=a.func_id WHERE a.tipo='operacional'")) {
          if (areas.has(chaveArea(r.area))) ids.add(r.id);
        }
      }
      const validos = new Set();
      for (const r of await db.all("SELECT id FROM acesso_usuarios WHERE tipo='operacional'")) validos.add(r.id);
      for (const x of asList(u.equipe_mais)) if (validos.has(toInt(x))) ids.add(toInt(x));
      for (const x of asList(u.equipe_menos)) ids.delete(toInt(x));
      ids.add(uid);
    }
    out = ids;
  }
  ctx._equipe = out;
  return out;
}
async function naEquipe(ctx, uid, db = poolDb) {
  const eq = await equipeIds(ctx, db);
  return eq === null || (uid !== null && uid !== undefined && eq.has(toInt(uid)));
}
const veEquipe = (ctx) => ctx.chefe || ctx.gestor;
function autorDe(ctx, digitado) {
  if (ctx.autor) return ctx.autor;
  if (digitado === null || digitado === undefined) return null;
  const t = str(digitado).trim();
  return t === "" ? null : t;
}

// VendasCrm.nomesEquipe: nomes (chave) dos logins da equipe + o próprio.
async function nomesEquipe(ctx, db = poolDb) {
  if (ctx._nomes !== undefined) return ctx._nomes;
  const eq = await equipeIds(ctx, db);
  let out = null;
  if (eq !== null) {
    const ids = [...eq].sort((a, b) => a - b);
    const nomes = new Set();
    if (ids.length > 0) {
      const marcas = ids.map((_, i) => `$${i + 1}`).join(",");
      for (const r of await db.all(`SELECT nome FROM acesso_usuarios WHERE id IN (${marcas})`, ids)) {
        nomes.add(chaveNome(r.nome));
      }
    }
    nomes.add(chaveNome(ctx.usuario.nome));
    out = nomes;
  }
  ctx._nomes = out;
  return out;
}

// ------------------------------------------------------------------ ajudantes
function txt(v, limite = 500) {
  const t = v !== null && v !== undefined ? str(v).trim() : "";
  const cortado = t.length > limite ? t.slice(0, limite) : t;
  return cortado === "" ? null : cortado;
}
function inteiro(v) {
  if (v === null || v === undefined || v === "") return null;
  try {
    const f = toFloatPy(v);
    return Number.isNaN(f) || !Number.isFinite(f) ? null : Math.trunc(f);
  } catch { return null; }
}
const numero = (v) => (v === null || v === undefined || v === "" ? null : round2(num(v)));
const soDigitos = (v) => s(v).replace(/\D/g, "");
function parseJsonLista(txtJson) {
  try {
    const v = JSON.parse(txtJson || "[]");
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}

// VendasCrm.linha: não achou -> NoSuchElementException, que a rota converte
// em IllegalArgumentException (400).
async function linha(db, tabela, rid) {
  const r = await db.one(`SELECT * FROM ${tabela} WHERE id=$1`, [toInt(rid)]);
  if (!r) throw new ApiError("Registro não encontrado.");
  return r;
}

// ================================================================== numeração OP / ID do projeto
const RE_ID = /^\s*([A-Za-z]+)[\s-]*(\d+)-(\d{1,2})-(\d{2,4})/;
const FONTES_ID = [["instalacao", "id_projeto"], ["manutencao", "id_projeto"], ["preventiva", "id_contrato"],
  ["continua", "id_contrato"], ["seguros", "numero"]];
const ano2 = (v) => { const t = str(v); return t.length > 2 ? t.slice(-2) : t; };

// 23/12/2026 (pedido do usuário): cada tipo de venda tem a sua sequência, sem zerar na virada do
// ano: "LE 1424-12-26", "LMN 0374-12-26", "MP 0105-12-26", "MAT 0103-12-26", "LSS 076-12-26",
// "IMS 003-12-26" (28/12/2026: IE->LE, MN->LMN, ISS->LSS; número novo já nasce na sigla nova e
// o contador guardado na sigla antiga continua valendo — ver numeracaoConfig). INICIO_SEQUENCIA
// é de onde o usuário mandou começar; depois disso vale o contador guardado (params) e o
// administrador pode mudar em Parâmetros. Número já usado (sigla antiga ou nova) é pulado.
const SIGLAS_PROJETO = ["LE", "LMN", "MP", "MAT", "LSS", "IMS"];
const SIGLA_ANTIGA = { LE: "IE", LMN: "MN", LSS: "ISS" };
const INICIO_SEQUENCIA = { LE: 1424, LMN: 374, MP: 105, MAT: 103, LSS: 76, IMS: 3 };
const CASAS_NUMERO = { LE: 4, LMN: 4, MP: 4, MAT: 4, LSS: 3, IMS: 3 };
const CHAVE_NUMERACAO = "numeracao_projetos";
const formatarId = (sigla, n, mes, ano) => `${sigla} ${String(n).padStart(CASAS_NUMERO[sigla] || 4, "0")}-${mm(mes)}-${ano2(ano)}`;
// exceto = oportunidade cujo próprio número (e o das propostas dela) não conta como repetido.
// proprio = venda dela: o número já gravado no projeto dessa venda também não conta.
async function numerosUsados(db, exceto = null, proprio = null) {
  const usados = Object.fromEntries(SIGLAS_PROJETO.map((x) => [x, new Set()]));
  // proposta e projeto dividem o número; código gravado na sigla antiga
  // (IE/MN/ISS) ocupa o mesmo número na sequência nova (LE/LMN/LSS)
  const marcar = (v) => {
    const m = RE_ID.exec(str(v));
    if (!m) return;
    const sigla = ({ IE: "LE", MN: "LMN", ISS: "LSS" })[m[1].toUpperCase()] || m[1].toUpperCase();
    if (usados[sigla]) usados[sigla].add(Number(m[2]));
  };
  for (const [tab, col] of FONTES_ID)
    for (const r of await db.all(`SELECT id, ${col} AS v FROM ${tab} WHERE ${col} IS NOT NULL`))
      if (!proprio || proprio.destino_tab !== tab || Number(proprio.destino_ref) !== Number(r.id)) marcar(r.v);
  for (const sql of ["SELECT numero AS v FROM crm_oportunidades WHERE numero IS NOT NULL AND id IS DISTINCT FROM $1::bigint",
    "SELECT numero_proposta AS v FROM precificacoes WHERE numero_proposta IS NOT NULL AND ($1::bigint IS NULL OR oportunidade_id IS DISTINCT FROM $1::bigint)",
    "SELECT id_projeto AS v FROM vendas WHERE id_projeto IS NOT NULL AND ($1::bigint IS NULL OR oportunidade_id IS DISTINCT FROM $1::bigint)"])
    for (const r of await db.all(sql, [exceto])) marcar(r.v);
  return usados;
}

// Número da proposta: "LE 0001-12-26". Desde 29/12/2026 nasce com a oportunidade (é o ID da
// pasta do cliente); a proposta e, na venda, o projeto ficam com o mesmo número. Proposta sem
// oportunidade, ou oportunidade antiga sem número, ainda recebe o número no primeiro PDF.
// Proposta/venda antiga gravada como IE é lida e devolvida como LE (mesmo número).
const RE_LE = /^\s*(?:LE|IE)\s+(\d+)-(\d{1,2})-(\d{2,4})\s*$/i;
const comoLe = (v) => { const m = RE_LE.exec(str(v)); return m ? `LE ${m[1]}-${m[2]}-${m[3]}` : str(v).trim(); };
async function numeroProposta(precId, oportId) {
  return transacao(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [727274]);
    if (oportId) {
      const v = await tx.one("SELECT id_projeto FROM vendas WHERE oportunidade_id=$1 AND id_projeto IS NOT NULL ORDER BY id DESC LIMIT 1", [oportId]);
      if (v && str(v.id_projeto)) return comoLe(v.id_projeto);
    }
    const p = await tx.one("SELECT numero_proposta FROM precificacoes WHERE id=$1", [precId]);
    const op = oportId ? await tx.one("SELECT numero FROM crm_oportunidades WHERE id=$1", [oportId]) : null;
    let n = op && RE_LE.test(str(op.numero)) ? comoLe(op.numero)
      : (p && RE_LE.test(str(p.numero_proposta)) ? comoLe(p.numero_proposta) : "");
    if (!n) {
      const hoje = hojeIso();
      const ano = Number(hoje.slice(0, 4)), mes = Number(hoje.slice(5, 7));
      const k = await reservarNumero(tx, "LE");
      n = `LE ${String(k).padStart(4, "0")}-${mm(mes)}-${ano2(ano)}`;
    }
    if (p && str(p.numero_proposta).trim() !== n) {
      await tx.query("UPDATE precificacoes SET numero_proposta=$1 WHERE id=$2", [n, precId]);
    }
    if (op && str(op.numero).trim() !== n) {
      await tx.query("UPDATE crm_oportunidades SET numero=$1 WHERE id=$2", [n, oportId]);
    }
    return n;
  });
}
// Número da proposta LMN/LSS (28/12/2026): mesma sequência do projeto que ela
// vira na venda. Usa o número da oportunidade (29/12/2026) ou, se ela não tem,
// reserva no 1º PDF; na oportunidade só entra se ela ainda não tem número (não sobrescreve o número de outro
// modelo já reservado). Número antigo gravado MN/ISS é devolvido LMN/LSS.
const SEQ_MODELO = { LMN: "LMN", LSS: "LSS" };
const ANTIGA_MODELO = { LMN: "MN", LSS: "ISS" };
async function numeroPropostaModelo(precId, oportId, modelo) {
  const seq = SEQ_MODELO[modelo];
  if (!seq) return numeroProposta(precId, oportId);
  return transacao(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [727274]);
    if (oportId) {
      const v = await tx.one("SELECT id_projeto FROM vendas WHERE oportunidade_id=$1 AND id_projeto IS NOT NULL ORDER BY id DESC LIMIT 1", [oportId]);
      if (v && str(v.id_projeto)) return str(v.id_projeto).trim().replace(new RegExp("^" + ANTIGA_MODELO[modelo] + "\\b", "i"), modelo);
    }
    const p = await tx.one("SELECT numero_proposta FROM precificacoes WHERE id=$1", [precId]);
    const re = new RegExp("^\\s*(?:" + modelo + "|" + ANTIGA_MODELO[modelo] + ")\\s+(\\d+-\\d{1,2}-\\d{2,4})\\s*$", "i");
    const mAnt = p ? re.exec(str(p.numero_proposta)) : null;
    let n = mAnt ? `${modelo} ${mAnt[1]}` : "";
    if (!n && oportId) {
      const op = await tx.one("SELECT numero FROM crm_oportunidades WHERE id=$1", [oportId]);
      const mOp = op ? re.exec(str(op.numero)) : null;
      if (mOp) {
        n = `${modelo} ${mOp[1]}`;
        if (p) await tx.query("UPDATE precificacoes SET numero_proposta=$1 WHERE id=$2", [n, precId]);
      }
    }
    if (!n) {
      const hoje = hojeIso();
      const k = await reservarNumero(tx, seq);
      n = `${modelo} ${String(k).padStart(CASAS_NUMERO[seq] || 4, "0")}-${mm(Number(hoje.slice(5, 7)))}-${ano2(Number(hoje.slice(0, 4)))}`;
      if (p) await tx.query("UPDATE precificacoes SET numero_proposta=$1 WHERE id=$2", [n, precId]);
      if (oportId) {
        const op = await tx.one("SELECT numero FROM crm_oportunidades WHERE id=$1", [oportId]);
        if (op && !str(op.numero).trim()) {
          await tx.query("UPDATE crm_oportunidades SET numero=$1 WHERE id=$2", [n, oportId]);
        }
      }
    }
    return n;
  });
}
async function numeracaoConfig(db) {
  const r = await db.one("SELECT valor FROM params WHERE chave=$1", [CHAVE_NUMERACAO]);
  let cfg = {};
  try { cfg = asMap(r && r.valor ? JSON.parse(r.valor) : {}); } catch { cfg = {}; }
  const lido = asMap(cfg.tipos);
  return Object.fromEntries(SIGLAS_PROJETO.map((x) => {
    // contador guardado antes da troca de sigla (IE/MN/ISS) continua valendo
    const n = Math.trunc(Number(lido[x]) || Number(lido[SIGLA_ANTIGA[x]]) || 0);
    return [x, n > 0 ? n : INICIO_SEQUENCIA[x]];
  }));
}
async function gravarNumeracao(tx, cfg) {
  await tx.query("INSERT INTO params (chave, valor) VALUES ($1,$2) ON CONFLICT (chave) DO UPDATE SET valor=excluded.valor",
    [CHAVE_NUMERACAO, JSON.stringify({ tipos: cfg })]);
}
const livreDesde = (n, usados) => { let k = n; while (usados.has(k)) k++; return k; };

// Próximo número do tipo, já avançando o contador. Chamar dentro da transação com a trava 727274.
async function reservarNumero(tx, sigla) {
  const cfg = await numeracaoConfig(tx);
  const n = livreDesde(cfg[sigla], (await numerosUsados(tx))[sigla]);
  await gravarNumeracao(tx, { ...cfg, [sigla]: n + 1 });
  return n;
}

async function verNumeracao(ctx) {
  const cfg = await numeracaoConfig(poolDb), usados = await numerosUsados(poolDb);
  const hoje = hojeIso(), ano = Number(hoje.slice(0, 4)), mes = Number(hoje.slice(5, 7));
  const tipos = Object.entries(SIGLA).map(([tipo, sigla]) => {
    const proximo = livreDesde(cfg[sigla], usados[sigla]);
    return { tipo, nome: TIPOS[tipo], sigla, proximo, exemplo: formatarId(sigla, proximo, mes, ano) };
  });
  return { tipos, pode_alterar: !!ctx.chefe };
}
async function salvarNumeracao(ctx, quem, ip, d0) {
  if (!ctx.chefe) throw new ApiError("Só o administrador altera a numeração dos projetos.", 403);
  const d = asMap(d0), sigla = ({ IE: "LE", MN: "LMN", ISS: "LSS" })[s(d.sigla).trim().toUpperCase()] || s(d.sigla).trim().toUpperCase(), proximo = Number(d.proximo);
  if (!SIGLAS_PROJETO.includes(sigla)) throw new ApiError("Informe o tipo de venda.");
  if (!Number.isInteger(proximo) || proximo < 1 || proximo > 999999) throw new ApiError("Informe um número inteiro maior que zero.");
  await transacao(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [727274]);
    if ((await numerosUsados(tx))[sigla].has(proximo)) {
      throw new ApiError(`O número ${sigla} ${proximo} já existe. Escolha outro, para não duplicar.`);
    }
    const antes = await numeracaoConfig(tx), depois = { ...antes, [sigla]: proximo };
    await gravarNumeracao(tx, depois);
    await registrarTrilha(tx, quem, ip, "alterar", "params", CHAVE_NUMERACAO, antes, depois);
  });
  return verNumeracao(ctx);
}

// Identificação da venda: sigla do tipo + número da sequência + mês + ano ("LE 1424-12-26").
async function montarId(tx, sigla, dataIso) {
  const d = parseDate(dataIso) || hojeIso();
  return formatarId(sigla, await reservarNumero(tx, sigla), Number(d.slice(5, 7)), Number(d.slice(0, 4)));
}

// ID do projeto da oportunidade (29/12/2026, pedido do usuário): é o mesmo ID da pasta do
// cliente ("LE 1426-12-26"). Número antigo (OP-...) não é ID de projeto.
function idDaOportunidade(numeroOp) {
  const m = RE_ID.exec(str(numeroOp));
  if (!m) return null;
  const sigla = ({ IE: "LE", MN: "LMN", ISS: "LSS" })[m[1].toUpperCase()] || m[1].toUpperCase();
  return SIGLAS_PROJETO.includes(sigla) ? { sigla, numero: Number(m[2]), mes: Number(m[3]), ano: m[4] } : null;
}

// Venda antiga, sem ligação com o projeto que já está no Financeiro: a oportunidade passa a
// mostrar o ID daquele projeto. Só vale ID que existe lá e que nenhuma outra oportunidade usa;
// nada é criado nem alterado no Financeiro.
const codigoComercial = (v) => require("./projeto-codigo").extrairCodigoProjeto(v, "").codigo;
const mesmoCodigo = (v) => { const m = RE_ID.exec(codigoComercial(v)); return m ? [m[1], Number(m[2]), Number(m[3]), ano2(m[4])].join("|") : ""; };
async function noFinanceiro(tx, digitado) {
  const chave = mesmoCodigo(digitado);
  let achado = null;
  for (const [tab, col] of FONTES_ID) {
    for (const r of await tx.all(`SELECT ${col} AS v FROM ${tab} WHERE ${col} IS NOT NULL`)) if (chave && mesmoCodigo(r.v) === chave) achado = codigoComercial(r.v);
  }
  return achado;
}
async function idDoFinanceiro(tx, rid, digitado) {
  const chave = mesmoCodigo(digitado);
  if (!chave) throw new ApiError("Escreva o ID completo do projeto, como está no Financeiro (LE 1426-12-26).");
  const achado = await noFinanceiro(tx, digitado);
  if (!achado) throw new ApiError("Não existe projeto com esse ID no Financeiro.");
  for (const r of await tx.all("SELECT numero AS v FROM crm_oportunidades WHERE id<>$1 AND numero IS NOT NULL UNION ALL SELECT id_projeto FROM vendas WHERE oportunidade_id IS NOT NULL AND oportunidade_id<>$1 AND id_projeto IS NOT NULL", [rid])) {
    if (mesmoCodigo(r.v) === chave) throw new ApiError(`O ID ${achado} já é de outra oportunidade.`);
  }
  return achado;
}

// Venda já registrada: troca o ID na venda e no registro do projeto que ela criou. Só mexe se o
// projeto ainda tem o ID da venda, está sem ID ou já tem o ID novo (venda antiga que ficou sem o
// código); valores, parcelas e notas não mudam.
async function trocarIdDaVenda(tx, quem, ip, venda, antigo, novo) {
  const col = Object.fromEntries(FONTES_ID)[s(venda.destino_tab)];
  const proj = col ? await tx.one(`SELECT id, ${col} AS codigo FROM ${venda.destino_tab} WHERE id=$1 FOR UPDATE`, [venda.destino_ref]) : null;
  const doProjeto = proj ? str(proj.codigo).trim() : "";
  const jaTem = doProjeto !== "" && mesmoCodigo(doProjeto) === mesmoCodigo(novo);
  if (!proj || (!jaTem && doProjeto !== "" && doProjeto !== antigo)) throw new ApiError("O projeto desta venda foi alterado no Financeiro: corrija o ID por lá.");
  if (!jaTem) {
    await tx.query(`UPDATE ${venda.destino_tab} SET ${col}=$1 WHERE id=$2`, [novo, proj.id]);
    await registrarTrilha(tx, quem, ip, "alterar", venda.destino_tab, proj.id, { [col]: doProjeto }, { [col]: novo });
  }
  await tx.query("UPDATE vendas SET id_projeto=$1 WHERE id=$2", [novo, venda.id]);
  await registrarTrilha(tx, quem, ip, "alterar", "vendas", venda.id, { id_projeto: antigo }, { id_projeto: novo });
  await tx.query("UPDATE homologacoes SET id_projeto=$1 WHERE oportunidade_id=$2 AND id_projeto=$3", [novo, venda.oportunidade_id, antigo]);
}

// Dá o ID à oportunidade: sem número digitado, o próximo da sequência; com número, o da pasta
// que já existe ("1426" ou "LE 1426-12-26"), desde que ninguém mais use.
async function definirIdProjeto(ctx, quem, ip, rid, d0) {
  const digitado = s(asMap(d0).numero).trim();
  await transacao(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [727274]);
    const o = await tx.one("SELECT * FROM crm_oportunidades WHERE id=$1 FOR UPDATE", [rid]);
    if (!o) throw new ApiError("Registro não encontrado.");
    // venda registrada: o ID também está na venda e no projeto do Financeiro; os três mudam juntos
    const venda = await tx.one("SELECT * FROM vendas WHERE oportunidade_id=$1 ORDER BY id DESC LIMIT 1 FOR UPDATE", [rid]);
    const semLigacao = !venda && (o.etapa === "GANHO" || truthy(o.venda_id));
    if ((venda || semLigacao) && !GESTAO.includes(ctx.papel)) throw new ApiError("Só o administrador ou o financeiro troca o ID depois da venda.", 403);
    if ((venda || semLigacao) && digitado === "") throw new ApiError("Escreva o ID correto da pasta.");
    // venda sem o código, mas com o projeto já identificado no Financeiro (inclusive LEV/IEV)
    const colProj = venda ? Object.fromEntries(FONTES_ID)[s(venda.destino_tab)] : null;
    const doProjeto = colProj ? codigoComercial((await tx.one(`SELECT ${colProj} AS v FROM ${venda.destino_tab} WHERE id=$1`, [venda.destino_ref]) || {}).v) : "";
    if (doProjeto && !codigoComercial(venda.id_projeto) && mesmoCodigo(doProjeto) === mesmoCodigo(digitado)) {
      await tx.query("UPDATE vendas SET id_projeto=$1 WHERE id=$2", [doProjeto, venda.id]);
      await registrarTrilha(tx, quem, ip, "alterar", "vendas", venda.id, { id_projeto: venda.id_projeto }, { id_projeto: doProjeto });
      await historico(tx, ctx, rid, "ID", `ID do projeto: ${doProjeto}`);
      return;
    }
    // ... ou com o projeto certo gravado à parte no Financeiro: a venda aponta para um registro sem
    // código (ou que não existe mais) e o ID digitado é o de outro projeto que já está lá
    const separado = venda && !doProjeto && !codigoComercial(venda.id_projeto) && (await noFinanceiro(tx, digitado));
    if (semLigacao || separado) {
      const id = await idDoFinanceiro(tx, rid, digitado);
      if (id === str(o.numero).trim()) return;
      await tx.query("UPDATE crm_oportunidades SET numero=$1, atualizado_em=$2 WHERE id=$3", [id, agoraIso(), rid]);
      await historico(tx, ctx, rid, "ID", `ID do projeto: ${id}`);
      await registrarTrilha(tx, quem, ip, "alterar", "crm_oportunidades", rid, o, { ...o, numero: id });
      return;
    }
    const sigla = SIGLA[s(venda ? venda.tipo : o.tipo)];
    if (!sigla) throw new ApiError("Escolha primeiro o tipo de negócio.");
    const antigo = str(venda ? venda.id_projeto : o.numero).trim();
    const atual = idDaOportunidade(antigo);
    if (atual && !GESTAO.includes(ctx.papel) && !ctx.gestor) throw new ApiError("Só o administrador ou o gestor troca um ID que já existe.", 403);
    let novo;
    if (digitado === "") {
      if (atual && atual.sigla === sigla) return;
      novo = await montarId(tx, sigla, hojeIso());
    } else {
      const so = /^\d{1,6}$/.test(digitado);
      const m = so ? null : idDaOportunidade(digitado);
      if (!so && (!m || !/^\s*[A-Za-z]+[\s-]*\d+-\d{1,2}-\d{2,4}\s*$/.test(digitado) || m.mes < 1 || m.mes > 12)) {
        throw new ApiError(`Escreva só o número (1426) ou o ID completo (${sigla} 1426-12-26).`);
      }
      // depois da venda vale a sigla da pasta (serviço vendido como instalação tem pasta MN)
      if (m && !venda && m.sigla !== sigla) throw new ApiError(`Esta oportunidade é ${sigla}; o ID digitado é ${m.sigla}.`);
      const n = so ? Number(digitado) : m.numero;
      if (n < 1) throw new ApiError("Informe um número maior que zero.");
      const sig = m ? m.sigla : sigla;
      if ((await numerosUsados(tx, rid, venda))[sig].has(n)) throw new ApiError(`O número ${sig} ${n} já é de outro cliente.`);
      const base = parseDate(o.criado_em) || hojeIso();
      // ID completo fica com o número escrito como na pasta ("MN 371-12-26" vira "LMN 371-12-26")
      novo = m ? `${sig} ${RE_ID.exec(digitado)[2]}-${mm(m.mes)}-${ano2(m.ano)}` : formatarId(sigla, n, Number(base.slice(5, 7)), Number(base.slice(0, 4)));
    }
    if (novo === antigo && novo === str(o.numero).trim()) return;
    if (venda) await trocarIdDaVenda(tx, quem, ip, venda, antigo, novo);
    await tx.query("UPDATE crm_oportunidades SET numero=$1, atualizado_em=$2 WHERE id=$3", [novo, agoraIso(), rid]);
    // a proposta já numerada acompanha, para o PDF e o contrato saírem com o ID da pasta
    if (atual) await tx.query("UPDATE precificacoes SET numero_proposta=$1 WHERE oportunidade_id=$2 AND numero_proposta IN ($3,$4)", [novo, rid, antigo, o.numero]);
    await historico(tx, ctx, rid, "ID", atual ? `ID do projeto: ${codigoComercial(antigo)} → ${novo}` : `ID do projeto: ${novo}`);
    await registrarTrilha(tx, quem, ip, "alterar", "crm_oportunidades", rid, o, { ...o, numero: novo });
  });
  require("./pasta-proposta").garantirEmSegundoPlano(rid);
  return obterOportunidade(ctx, rid);
}

// ================================================================== oportunidades
function limpaOport(d0, parcial) {
  const d = asMap(d0);
  const out = {};
  for (const k of CAMPOS_OPORT) {
    if (!(k in d)) continue;
    const v = d[k];
    if (k === "valor_estimado" || k === "modulos" || k === "potencia_kwp") out[k] = numero(v);
    else if (k === "cliente_id" || k === "precificacao_id") out[k] = inteiro(v);
    else if (k === "empresa") out[k] = truthy(v) ? normEmpresa(v) : null;
    else if (k === "obs") out[k] = txt(v, 4000);
    else out[k] = txt(v);
  }
  if ("tipo" in out && !Object.prototype.hasOwnProperty.call(TIPOS, s(out.tipo))) {
    throw new ApiError("Tipo de oportunidade inválido.");
  }
  if ("etapa" in out) {
    const et = s(out.etapa).toUpperCase();
    out.etapa = et;
    if (et === "GANHO") throw new ApiError("A oportunidade só vira GANHO ao registrar a venda.");
    if (!ETAPAS.includes(et)) throw new ApiError("Etapa inválida.");
  }
  if (!parcial && !truthy(out.cliente_nome)) throw new ApiError("Informe o nome do cliente.");
  return out;
}

async function ajudaVenda(db, rows) {
  const hoje = hojeIso();
  const prox = new Map();
  for (const r of await db.all(
    "SELECT oportunidade_id, descricao, data FROM crm_atividades WHERE feito_em IS NULL " +
    "ORDER BY CASE WHEN data IS NULL THEN 1 ELSE 0 END, data, id")) {
    const k = toInt(r.oportunidade_id);
    if (!prox.has(k)) prox.set(k, [r.descricao, r.data]);
  }
  const pend = new Map();
  for (const r of await db.all(
    "SELECT oportunidade_id, COUNT(*) AS n FROM crm_atividades WHERE feito_em IS NULL GROUP BY oportunidade_id")) {
    pend.set(toInt(r.oportunidade_id), r.n);
  }
  const contas = new Set();
  for (const r of await db.all(
    "SELECT DISTINCT oportunidade_id FROM crm_anexos WHERE categoria='conta_energia'")) {
    contas.add(toInt(r.oportunidade_id));
  }
  const sims = new Map();
  for (const r of await db.all(
    "SELECT oportunidade_id, COUNT(*) AS n FROM precificacoes WHERE oportunidade_id IS NOT NULL AND status<>'RASCUNHO' GROUP BY oportunidade_id")) {
    sims.set(toInt(r.oportunidade_id), toInt(r.n));
  }
  const projetoDaOp = new Map();
  for (const r of await db.all("SELECT oportunidade_id, id_projeto FROM vendas WHERE oportunidade_id IS NOT NULL")) {
    projetoDaOp.set(toInt(r.oportunidade_id), r.id_projeto);
  }
  const visitas = await require("./visitas").resumos(db);
  for (const r of rows) {
    const id = toInt(r.id);
    r.visita = visitas.get(id) || null;
    r.id_projeto = projetoDaOp.has(id) ? projetoDaOp.get(id) : null;
    // o que a tela mostra: o do projeto vendido ou o que já nasceu com a oportunidade
    // (código interno APP1-... só aparece quando não há ID de verdade)
    r.codigo_projeto = codigoComercial(r.id_projeto) || (idDaOportunidade(r.numero) ? str(r.numero).trim() : null)
      || (r.etapa === "GANHO" && codigoComercial(r.numero)) || r.id_projeto || null;
    r.tarefas_abertas = pend.has(id) ? pend.get(id) : 0;
    const p = prox.get(id);
    r.proxima_acao = p ? p[0] : null;
    r.proxima_data = p ? p[1] : null;
    r.atrasada = truthy(r.proxima_data) && str(r.proxima_data) < hoje;
    let desde = s(ou(r.etapa_desde, ou(r.criado_em, "")));
    if (desde.length > 10) desde = desde.slice(0, 10);
    r.dias_etapa = desde !== "" && parseDate(desde) !== null ? diffDias(desde, hoje) : null;
    const ns = sims.has(id) ? sims.get(id) : 0;
    r.simulacoes = ns;
    r.checklist = {
      conta_energia: contas.has(id), simulacao: ns > 0,
      proposta: ETAPAS_COM_PROPOSTA.includes(s(r.etapa === "VISITA" && r.visita ? r.visita.etapa_origem : r.etapa)),
    };
    r.coluna = r.etapa;
  }
}

async function minhasTarefasOp(db, ids0) {
  const ids = [...ids0].sort((a, b) => a - b);
  const out = new Set();
  if (ids.length === 0) return out;
  const marcas = ids.map((_, i) => `$${i + 1}`).join(",");
  for (const r of await db.all(
    `SELECT DISTINCT oportunidade_id FROM crm_atividades WHERE responsavel_id IN (${marcas})`, ids)) {
    out.add(toInt(r.oportunidade_id));
  }
  return out;
}

async function podeVerOp(ctx, db, o, tarefas, nomes) {
  const ns = nomes === undefined ? await nomesEquipe(ctx, db) : nomes;
  if (ns === null) return true;
  if (ns.has(chaveNome(ou(o.vendedor, "")))) return true;
  const t = tarefas || await minhasTarefasOp(db, await equipeIds(ctx, db));
  return t.has(toInt(o.id));
}

async function checarOpCtx(ctx, db, rid) {
  const o = await linha(db, "crm_oportunidades", rid);
  if (!(await podeVerOp(ctx, db, o))) throw new ApiError("Esta oportunidade é de outro vendedor.", 403);
  return o;
}
// Exportado para obras/agenda: checarOp(id, usuario).
async function checarOp(rid, usuario) {
  return checarOpCtx(contexto(usuario), poolDb, rid);
}

async function listarOportunidades(ctx, q) {
  const args = [];
  let sql = "SELECT * FROM crm_oportunidades";
  if (q && truthy(q.vendedor)) { sql += " WHERE vendedor=$1"; args.push(q.vendedor); }
  let rows = await all(`${sql} ORDER BY id DESC`, args);
  const nomes = await nomesEquipe(ctx);
  if (nomes !== null) {
    const minhas = await minhasTarefasOp(poolDb, await equipeIds(ctx));
    const filtradas = [];
    for (const r of rows) if (await podeVerOp(ctx, poolDb, r, minhas, nomes)) filtradas.push(r);
    rows = filtradas;
  }
  await ajudaVenda(poolDb, rows);
  await require("./cliente-codigo").enriquecerCodigos(all, rows); // busca por L001
  return rows;
}

// quem a pessoa logada pode ver, para a busca e o aviso de repetido
async function visao(ctx) {
  const nomes = await nomesEquipe(ctx), minhas = nomes === null ? null : await minhasTarefasOp(poolDb, await equipeIds(ctx));
  return (o) => podeVerOp(ctx, poolDb, o, minhas, nomes);
}
async function obterOportunidade(ctx, rid) {
  const r = await checarOpCtx(ctx, poolDb, rid);
  await ajudaVenda(poolDb, [r]);
  r.mensagem_whatsapp = require("./crm-dados").mensagemWhatsapp(r, ctx.autor || ctx.lancador);
  return r;
}

// VendasCrm.vendedores: logins com CRM (ou admin/master) + equipe comercial.
async function vendedoresCrm(db = poolDb) {
  const nomes = [], vistos = new Set();
  try {
    for (const r of await db.all(
      "SELECT nome, tipo, abas FROM acesso_usuarios WHERE bloqueado=0 ORDER BY lower(nome)")) {
      const abas = parseJsonLista(r.abas);
      if (r.tipo === "admin" || r.tipo === "master" || abas.includes("crm")) {
        nomes.push(str(r.nome));
        vistos.add(chaveNome(r.nome));
      }
    }
  } catch { /* nada */ }
  try {
    for (const v of await listaVendedores(null, null, db)) {
      if (!truthy(v.desligado) && !vistos.has(chaveNome(v.nome))) {
        nomes.push(str(v.nome));
        vistos.add(chaveNome(v.nome));
      }
    }
  } catch { /* cadastro vazio */ }
  return nomes;
}
async function listaVend(db) {
  const m = new Map();
  for (const n of await vendedoresCrm(db)) m.set(chaveNome(n), n);
  return m;
}

// VendasCrm.vendedor: quem pode pôr o nome de quem na oportunidade/venda.
async function vendedorValido(ctx, db, digitado) {
  if (!GESTAO.includes(ctx.papel) && ctx.gestor && truthy(digitado) && str(digitado).trim() !== "") {
    const nome = str(digitado).trim();
    const ne = await nomesEquipe(ctx, db);
    if (ne === null || !ne.has(chaveNome(nome))) throw new ApiError(`${nome} não é da sua equipe.`);
    const lista = await listaVend(db);
    return lista.has(chaveNome(nome)) ? lista.get(chaveNome(nome)) : nome;
  }
  if (GESTAO.includes(ctx.papel)) {
    let nome;
    if (truthy(digitado)) {
      const t = str(digitado).trim();
      nome = t === "" ? null : t;
    } else nome = ctx.autor;
    if (truthy(nome) && ctx.usuario) {
      const lista = await listaVend(db);
      if (lista.size > 0 && !lista.has(chaveNome(nome))) {
        throw new ApiError(`${nome} não está na lista de vendedores (logins com o CRM e equipe comercial).`);
      }
      nome = lista.has(chaveNome(nome)) ? lista.get(chaveNome(nome)) : nome;
    }
    return nome;
  }
  return autorDe(ctx, digitado);
}

async function pessoaLogin(db, pid) {
  const r = await db.one("SELECT id, nome FROM acesso_usuarios WHERE id=$1 AND bloqueado=0", [toInt(pid)]);
  if (!r) throw new ApiError("Responsável não encontrado entre os logins.");
  return [r.id, r.nome];
}

// VendasCrm.clienteDaOp: liga/cria o cliente em fiscal_tomadores.
async function clienteDaOp(db, o, quem, ip) {
  if (truthy(o.cliente_id)) {
    const r = await db.one("SELECT id, nome, cpf_cnpj FROM fiscal_tomadores WHERE id=$1", [o.cliente_id]);
    if (!r) throw new ApiError("Cliente não encontrado no cadastro.");
    o.cliente_nome = r.nome;
    o.cpf_cnpj = truthy(r.cpf_cnpj) ? r.cpf_cnpj : o.cpf_cnpj;
    return;
  }
  const nome = s(o.cliente_nome).trim();
  if (nome === "") throw new ApiError("Escolha o cliente do cadastro ou cadastre um novo.");
  const doc = soDigitos(o.cpf_cnpj);
  if (doc !== "") {
    const r = await db.one("SELECT id, nome FROM fiscal_tomadores WHERE cpf_cnpj=$1", [doc]);
    if (r) { o.cliente_id = r.id; o.cliente_nome = r.nome; return; }
  }
  const dados = {};
  for (const k of ["telefone", "email", "cidade"]) if (truthy(o[k])) dados[k] = o[k];
  Object.assign(dados, require("./crm-dados").enderecoDe(o));
  const r = await db.one(
    "INSERT INTO fiscal_tomadores (nome, cpf_cnpj, dados, atualizado_em) VALUES ($1,$2,$3,$4) RETURNING id",
    [nome, doc === "" ? null : doc, JSON.stringify(dados), agoraIso()]);
  o.cliente_id = r.id;
  await registrarTrilha(db, quem, ip, "criar", "fiscal_tomadores", r.id, null, { nome, origem: "CRM" });
}

const insertDinamico = async (db, tabela, obj) => {
  const cols = Object.keys(obj);
  const marcas = cols.map((_, i) => `$${i + 1}`).join(",");
  const r = await db.one(
    `INSERT INTO ${tabela} (${cols.join(",")}) VALUES (${marcas}) RETURNING id`,
    cols.map((c) => obj[c] === undefined ? null : obj[c]));
  return r.id;
};

async function criarOportunidade(ctx, quem, ip, d) {
  const o = limpaOport(d, false);
  if (!("tipo" in o)) o.tipo = "instalacao";
  if (!("etapa" in o)) o.etapa = "LEAD";
  if (o.etapa === "VISITA") throw new ApiError("Abra a oportunidade primeiro e depois peça a visita técnica.");
  o.vendedor = await vendedorValido(ctx, poolDb, o.vendedor);
  const ag = agoraIso();
  o.criado_por = ctx.lancador;
  o.criado_em = ag;
  o.atualizado_em = ag;
  o.etapa_desde = ag;
  const rid = await transacao(async (tx) => {
    // Numeração OP sem duplicar sob concorrência (Db.comTrava do Java).
    await tx.query("SELECT pg_advisory_xact_lock($1)", [727274]);
    await clienteDaOp(tx, o, quem, ip);
    // 29/12/2026 (pedido do usuário): o ID do projeto nasce aqui, na sequência do tipo; a proposta,
    // o contrato, a pasta do cliente e a venda usam este mesmo ID.
    o.numero = await montarId(tx, SIGLA[o.tipo], hojeIso());
    const id = await insertDinamico(tx, "crm_oportunidades", o);
    await require("./crm-dados").completarCadastro(tx, { quem, ip, registrarTrilha, agoraIso }, o);
    await registrarTrilha(tx, quem, ip, "criar", "crm_oportunidades", id, null, o);
    return id;
  });
  require("./pasta-proposta").garantirEmSegundoPlano(rid);
  return obterOportunidade(ctx, rid);
}

async function historico(db, ctx, oportId, tipo, texto) {
  await db.query(
    "INSERT INTO crm_atividades (oportunidade_id, tipo, descricao, data, responsavel, feito_em, agendada, criado_por, criado_em) " +
    "VALUES ($1,$2,$3,$4,$5,$6,0,$7,$8)",
    [oportId, tipo, texto.length > 2000 ? texto.slice(0, 2000) : texto, hojeIso(),
     ctx.lancador, agoraIso(), ctx.lancador, agoraIso()]);
}

async function alterarOportunidade(ctx, quem, ip, rid, d) {
  let idNovo = false, completou = [];
  await transacao(async (tx) => {
    // mesma ordem de trava da venda: numeração antes da linha
    if ("tipo" in asMap(d)) await tx.query("SELECT pg_advisory_xact_lock($1)", [727274]);
    const antes = await tx.one("SELECT * FROM crm_oportunidades WHERE id=$1 FOR UPDATE", [rid]);
    if (!antes) throw new ApiError("Registro não encontrado.");
    if (antes.etapa === "GANHO") {
      throw new ApiError("Oportunidade ganha não muda mais: a venda já está no Financeiro. Peça a alteração ao financeiro.");
    }
    const o = limpaOport(d, true);
    if (!GESTAO.includes(ctx.papel) && !ctx.gestor) delete o.vendedor;
    else if ("vendedor" in o) o.vendedor = await vendedorValido(ctx, tx, o.vendedor);
    if ("tipo" in o && o.tipo !== antes.tipo && truthy(antes.venda_id)) {
      throw new ApiError("O tipo de negócio não muda depois da venda registrada.");
    }
    if (truthy(o.cliente_id) && toInt(o.cliente_id) !== (antes.cliente_id === null ? null : toInt(antes.cliente_id))) {
      await clienteDaOp(tx, o, quem, ip);
    } else if (truthy(antes.cliente_id)) {
      delete o.cliente_id; delete o.cliente_nome; delete o.cpf_cnpj;
    }
    if (Object.keys(o).length === 0) return;
    if (o.etapa === "PERDIDO" && !(truthy(o.motivo_perda) || truthy(antes.motivo_perda))) {
      throw new ApiError("Informe o motivo da perda.");
    }
    o.atualizado_em = agoraIso();
    if (truthy(o.etapa) && o.etapa !== antes.etapa) {
      await require("./visitas").aoMudarEtapa(tx, ctx, quem, ip, antes, o.etapa, asMap(d), ou(o.motivo_perda, antes.motivo_perda));
      o.etapa_desde = o.atualizado_em;
      const a = str(antes.etapa), n = str(o.etapa);
      await historico(tx, ctx, rid, "Etapa",
        `${NOMES_ETAPA[a] || a} → ${NOMES_ETAPA[n] || n}` +
        (n === "PERDIDO" ? ` (motivo: ${ou(o.motivo_perda, antes.motivo_perda)})` : ""));
    }
    if (truthy(o.tipo) && o.tipo !== antes.tipo) {
      await historico(tx, ctx, rid, "Tipo", `Tipo de negócio: ${TIPOS[str(antes.tipo)]} → ${TIPOS[str(o.tipo)]}`);
      // outro tipo, outra sequência: o ID troca de sigla (LE → LMN)
      const idAtual = idDaOportunidade(antes.numero);
      if (idAtual && idAtual.sigla !== SIGLA[o.tipo]) {
        o.numero = await montarId(tx, SIGLA[o.tipo], hojeIso());
        idNovo = true;
        await historico(tx, ctx, rid, "ID", `ID do projeto: ${str(antes.numero).trim()} → ${o.numero}`);
      }
    }
    const cols = Object.keys(o);
    await tx.query(
      `UPDATE crm_oportunidades SET ${cols.map((c, i) => `${c}=$${i + 1}`).join(",")} WHERE id=$${cols.length + 1}`,
      [...cols.map((c) => o[c] === undefined ? null : o[c]), rid]);
    await registrarTrilha(tx, quem, ip, "alterar", "crm_oportunidades", rid, antes,
      await linha(tx, "crm_oportunidades", rid));
    if (["telefone", "email", "cep", "logradouro", "endereco_numero", "bairro"].some((k) => k in o)) {
      completou = await require("./crm-dados").completarCadastro(tx, { quem, ip, registrarTrilha, agoraIso }, { ...antes, ...o });
    }
  });
  if (idNovo) require("./pasta-proposta").garantirEmSegundoPlano(rid);
  return { ...await obterOportunidade(ctx, rid), completou };
}

async function excluirOportunidade(ctx, quem, ip, rid) {
  const arquivos = await transacao(async (tx) => {
    const antes = await tx.one("SELECT * FROM crm_oportunidades WHERE id=$1 FOR UPDATE", [rid]);
    if (!antes) throw new ApiError("Registro não encontrado.");
    if (antes.etapa === "GANHO" || truthy(antes.venda_id)) {
      throw new ApiError("Oportunidade com venda registrada não pode ser excluída.");
    }
    const arqs = (await tx.all("SELECT arquivo FROM crm_anexos WHERE oportunidade_id=$1", [rid]))
      .map((r) => str(r.arquivo));
    await tx.query("DELETE FROM crm_atividades WHERE oportunidade_id=$1", [rid]);
    await tx.query("DELETE FROM crm_anexos WHERE oportunidade_id=$1", [rid]);
    await tx.query("DELETE FROM crm_visitas WHERE oportunidade_id=$1", [rid]);
    await tx.query("UPDATE precificacoes SET oportunidade_id=NULL WHERE oportunidade_id=$1", [rid]);
    await tx.query("DELETE FROM crm_oportunidades WHERE id=$1", [rid]);
    await registrarTrilha(tx, quem, ip, "excluir", "crm_oportunidades", rid, antes, null);
    return arqs;
  });
  for (const a of arquivos) {
    try { fs.unlinkSync(path.join(pastaAnexos(rid), path.basename(a))); } catch { /* nada */ }
  }
  return { ok: true };
}

// ================================================================== anexos (disco: $LUMERIS_DADOS/crm/<oportunidade>/<hex>.<ext>)
function pastaAnexos(oportId) {
  const base = process.env.LUMERIS_DADOS || (process.env.VERCEL ? "/tmp/lumeris-dados" : path.join(process.cwd(), "dados"));
  const p = path.join(base, "crm", String(toInt(oportId)));
  fs.mkdirSync(p, { recursive: true });
  return p;
}
const nomeArquivo = (v) => path.basename(s(v).replace(/\\/g, "/"));
function sufixo(nome) {
  const i = nome.lastIndexOf(".");
  return i > 0 ? nome.slice(i).toLowerCase() : "";
}

async function listarAnexos(oportId) {
  const out = [];
  for (const r of await all(
    "SELECT id, oportunidade_id, categoria, nome, tamanho, criado_por, criado_em FROM crm_anexos " +
    "WHERE oportunidade_id=$1 ORDER BY id DESC", [oportId])) {
    out.push({ ...r, rotulo: CATEGORIAS_ANEXO[s(r.categoria)] || s(r.categoria) });
  }
  return out;
}

async function anexar(ctx, quem, ip, oportId, d0) {
  const d = asMap(d0);
  await linha(poolDb, "crm_oportunidades", oportId);
  const cat = s(d.categoria);
  if (!Object.prototype.hasOwnProperty.call(CATEGORIAS_ANEXO, cat)) {
    throw new ApiError("Escolha o que é o arquivo (conta de energia, foto ou documento).");
  }
  let nome = nomeArquivo(d.nome);
  if (nome.length > 150) nome = nome.slice(0, 150);
  const ext = sufixo(nome);
  if (!Object.prototype.hasOwnProperty.call(EXTENSOES, ext)) {
    throw new ApiError("Anexe PDF ou imagem (JPG, PNG, WEBP).");
  }
  const partes = s(d.base64).split(",");
  const b64 = partes[partes.length - 1];
  // Base64 estrito, como o decoder do Java (sem espaços, com padding).
  if (b64 !== "" && !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(b64)) {
    throw new ApiError("Arquivo inválido.");
  }
  const dados = Buffer.from(b64, "base64");
  if (dados.length === 0) throw new ApiError("Arquivo vazio.");
  if (dados.length > LIMITE_ANEXO) throw new ApiError("Arquivo grande demais (máx. 10 MB).");
  const ass = ASSINATURA[ext];
  if (dados.length < ass.length || !dados.subarray(0, ass.length).equals(ass)) {
    throw new ApiError(`O conteúdo do arquivo não confere com o tipo (${ext}).`);
  }
  const arquivo = `${crypto.randomBytes(8).toString("hex")}${ext}`;
  fs.writeFileSync(path.join(pastaAnexos(oportId), arquivo), dados);
  const aid = await transacao(async (tx) => {
    const r = await tx.one(
      "INSERT INTO crm_anexos (oportunidade_id, categoria, nome, arquivo, tamanho, criado_por, criado_em) " +
      "VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
      [oportId, cat, nome, arquivo, dados.length, ctx.lancador, agoraIso()]);
    await registrarTrilha(tx, quem, ip, "anexar", "crm_anexos", r.id, null,
      { oportunidade_id: oportId, categoria: cat, nome });
    return r.id;
  });
  // 29/12/2026: anexo do CRM também vai para a subpasta certa no Drive
  // (foto -> 04, documento/conta -> 03); falha não trava o anexo.
  let drive = null;
  try {
    drive = await require("./drive-pastas").sincronizarAnexoOportunidade(oportId, {
      nome, buffer: dados, mimeType: EXTENSOES[ext], categoria: cat,
    });
  } catch { drive = null; }
  return { id: aid, drive };
}

async function baixarAnexo(aid) {
  const r = await linha(poolDb, "crm_anexos", aid);
  const f = path.join(pastaAnexos(r.oportunidade_id), nomeArquivo(r.arquivo));
  if (!fs.existsSync(f) || !fs.statSync(f).isFile()) throw new ApiError("Arquivo não encontrado.");
  return {
    nome: str(r.nome),
    contentType: EXTENSOES[sufixo(path.basename(f))] || "application/octet-stream",
    buffer: fs.readFileSync(f),
  };
}

async function excluirAnexo(quem, ip, aid) {
  const r = await transacao(async (tx) => {
    const x = await linha(tx, "crm_anexos", aid);
    await tx.query("DELETE FROM crm_anexos WHERE id=$1", [aid]);
    await registrarTrilha(tx, quem, ip, "excluir", "crm_anexos", aid, x, null);
    return x;
  });
  try { fs.unlinkSync(path.join(pastaAnexos(r.oportunidade_id), nomeArquivo(r.arquivo))); } catch { /* nada */ }
  return { ok: true };
}

const simulacoes = async (oportId) => {
  const rows = await all(
    "SELECT id, cliente, empresa, opcao, preco, margem, status, atualizado_em, numero_proposta, entrada " +
    "FROM precificacoes WHERE oportunidade_id=$1 ORDER BY id DESC", [oportId]);
  return rows.map((r) => {
    let modelo = "LE";
    try { modelo = JSON.parse(r.entrada || "{}").modelo || "LE"; } catch { /* proposta antiga */ }
    const { entrada, ...resto } = r;
    return { ...resto, modelo };
  });
};

// 21/12/2026: liga à oportunidade um orçamento salvo antes na tela de Precificação (sem oportunidade).
// Só orçamento ainda livre; o que já é de outra oportunidade é recusado.
async function vincularOrcamento(quem, ip, oportId, corpo) {
  const oid = Math.trunc(Number(corpo && corpo.orcamento_id) || 0);
  if (oid <= 0) throw new ApiError("Escolha o orçamento.");
  return transacao(async (tx) => {
    const r = await tx.one("SELECT id, cliente, oportunidade_id FROM precificacoes WHERE id=$1 FOR UPDATE", [oid]);
    if (!r) throw new ApiError("Orçamento não encontrado.", 404);
    const atual = r.oportunidade_id === null || r.oportunidade_id === undefined ? null : Number(r.oportunidade_id);
    if (atual === oportId) return { ok: true };
    if (atual !== null) {
      throw new ApiError("Este orçamento já está ligado a outra oportunidade.");
    }
    await tx.query("UPDATE precificacoes SET oportunidade_id=$1 WHERE id=$2 AND oportunidade_id IS NULL", [oportId, oid]);
    await registrarTrilha(tx, quem, ip, "vincular orçamento", "precificacoes", oid, { oportunidade_id: null }, { oportunidade_id: oportId });
    return { ok: true };
  });
}

// ================================================================== atividades
const atividades = (oportId) => all(
  "SELECT * FROM crm_atividades WHERE oportunidade_id=$1 ORDER BY COALESCE(data, criado_em) DESC, id DESC",
  [oportId]);

// rotina/Agenda.hora + checarTrava (agenda ainda não portada; réplica fiel).
function horaAgenda(v, nome) {
  const t = s(v).trim();
  const p = t.split(":");
  const h = p.length === 2 && /^[+-]?\d+$/.test(p[0].trim()) ? Number(p[0].trim()) : NaN;
  const m = p.length === 2 && /^[+-]?\d+$/.test(p[1].trim()) ? Number(p[1].trim()) : NaN;
  if (!(h >= 0 && h <= 23 && m >= 0 && m <= 59)) throw new ApiError(`${nome} inválido (use HH:MM).`);
  return `${mm(h)}:${mm(m)}`;
}
async function checarTravaAgenda(db, data, hora) {
  const d = parseDate(data);
  if (d === null) return;
  for (const r of await db.all(
    "SELECT * FROM agenda_itens WHERE bloqueio=1 AND ativo=1 AND data<=$1 AND COALESCE(ate_data, data)>=$2",
    [d, d])) {
    const hi = s(r.hora_ini);
    if (hi === "" || (hora && hi <= hora && hora < (truthy(r.hora_fim) ? str(r.hora_fim) : "24:00"))) {
      const faixa = truthy(r.hora_ini) ? `${r.hora_ini} às ${r.hora_fim}` : "o dia todo";
      throw new ApiError(
        `Agenda travada em ${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)} (${faixa}): ${r.titulo}. Escolha outro dia ou horário.`);
    }
  }
}
// rotina/Agenda.pessoas
async function pessoasAgenda(ctx, soEquipe, db = poolDb) {
  let rows;
  try {
    rows = await db.all("SELECT id, nome FROM acesso_usuarios WHERE bloqueado=0 ORDER BY lower(nome)");
  } catch { return []; }
  if (!soEquipe) return rows;
  const out = [];
  for (const r of rows) if (await naEquipe(ctx, r.id, db)) out.push(r);
  return out;
}

async function responsavelAtividade(ctx, db, d) {
  const pid = inteiro(d.responsavel_id);
  if (pid !== null && pid !== 0 && (GESTAO.includes(ctx.papel) || !ctx.usuario)) {
    return pessoaLogin(db, pid);
  }
  if (pid !== null && pid !== 0 && ctx.gestor) {
    if (!(await naEquipe(ctx, pid, db))) throw new ApiError("Esta pessoa não é da sua equipe.");
    return pessoaLogin(db, pid);
  }
  if (ctx.usuario) return [ctx.usuario.id, ctx.usuario.nome];
  return [null, autorDe(ctx, d.responsavel)];
}

async function criarAtividade(ctx, oportId, d0) {
  const d = asMap(d0);
  await linha(poolDb, "crm_oportunidades", oportId);
  const desc = txt(d.descricao, 2000);
  if (desc === null) throw new ApiError("Descreva a atividade.");
  const tipo = txt(d.tipo) !== null ? txt(d.tipo) : "Tarefa";
  const data = parseDate(d.data);
  const hora = s(d.hora).trim() === "" ? null : horaAgenda(d.hora, "Horário");
  const t = d.tarefa;
  const tarefa = t === true || t === 1 || t === "1" || tipo === "Tarefa" ||
    (data !== null && data > hojeIso());
  if (tarefa && data === null) throw new ApiError("Informe a data da próxima ação.");
  const resp = tarefa ? await responsavelAtividade(ctx, poolDb, d) : [null, autorDe(ctx, d.responsavel)];
  if (tarefa) await checarTravaAgenda(poolDb, data, hora);
  const id = await transacao(async (tx) => {
    const r = await tx.one(
      "INSERT INTO crm_atividades (oportunidade_id, tipo, descricao, data, hora, responsavel, responsavel_id, " +
      "feito_em, agendada, criado_por, criado_em) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id",
      [oportId, tipo, desc, data, hora, resp[1], resp[0],
       tarefa ? null : agoraIso(), tarefa ? 1 : 0, ctx.lancador, agoraIso()]);
    return r.id;
  });
  return linha(poolDb, "crm_atividades", id);
}

// VendasCrm.concluirAtividade (gancho Agenda.concluirCrm): com
// descricao/data/hora e tarefa aberta, remarca; senão conclui/reabre.
// Sem checarOp aqui, como no Java (a rota e a agenda checam antes).
async function concluirAtividadeCtx(aid, d0) {
  const d = asMap(d0);
  await transacao(async (tx) => {
    const a = await tx.one("SELECT * FROM crm_atividades WHERE id=$1 FOR UPDATE", [aid]);
    if (!a) throw new ApiError("Registro não encontrado.");
    if (("descricao" in d || "data" in d || "hora" in d) && !truthy(a.feito_em)) {
      const desc = "descricao" in d ? txt(d.descricao, 2000) : a.descricao;
      const data = "data" in d ? parseDate(d.data) : a.data;
      let hora = a.hora;
      if ("hora" in d) hora = s(d.hora).trim() === "" ? null : horaAgenda(d.hora, "Horário");
      if (!truthy(desc) || !truthy(data)) throw new ApiError("Informe o que fazer e a data.");
      await checarTravaAgenda(tx, data, hora);
      await tx.query("UPDATE crm_atividades SET descricao=$1, data=$2, hora=$3 WHERE id=$4",
        [desc, data, hora, aid]);
    } else {
      await tx.query("UPDATE crm_atividades SET feito_em=$1 WHERE id=$2",
        [truthy(d.reabrir) ? null : agoraIso(), aid]);
    }
  });
  return linha(poolDb, "crm_atividades", aid);
}
// Exportado para a agenda: concluirAtividade(id, body, quem, ip, usuario).
async function concluirAtividade(id, body, quem, ip, usuario) {
  return concluirAtividadeCtx(toInt(id), body || {});
}

async function linhaDoTempo(oportId) {
  const o = await linha(poolDb, "crm_oportunidades", oportId);
  const ev = [], abertas = [];
  for (const a of await all("SELECT * FROM crm_atividades WHERE oportunidade_id=$1", [oportId])) {
    if (!truthy(a.feito_em)) { abertas.push(a); continue; }
    const criado = s(a.criado_em);
    let quando;
    if (truthy(a.agendada)) quando = a.feito_em;
    else if (truthy(a.data) && truthy(a.criado_em) &&
        str(a.data) !== (criado.length >= 10 ? criado.slice(0, 10) : criado)) {
      quando = `${a.data}T${criado.length >= 19 ? criado.slice(11, 19) : criado.length > 11 ? criado.slice(11) : ""}`;
    } else quando = a.criado_em;
    const tipoA = s(a.tipo);
    ev.push({
      quando, tipo: truthy(a.tipo) ? a.tipo : "Nota", texto: a.descricao,
      por: ou(a.responsavel, a.criado_por),
      grupo: truthy(a.agendada) ? "tarefa" : (tipoA === "Etapa" || tipoA === "Tipo" ? "sistema" : "conversa"),
      atividade_id: a.id,
    });
  }
  for (const r of await all(
    "SELECT nome, categoria, criado_por, criado_em FROM crm_anexos WHERE oportunidade_id=$1", [oportId])) {
    const cat = s(r.categoria);
    ev.push({
      quando: r.criado_em, tipo: "Arquivo",
      texto: `${CATEGORIAS_ANEXO[cat] || cat}: ${r.nome}`, por: r.criado_por, grupo: "sistema",
    });
  }
  for (const r of await all(
    "SELECT id, opcao, preco, status, atualizado_em FROM precificacoes WHERE oportunidade_id=$1", [oportId])) {
    const texto = `Simulação de preço nº ${r.id}` +
      (truthy(r.opcao) ? ` (${r.opcao})` : "") +
      (truthy(r.preco) ? `: ${brl(num(r.preco))}` : "") +
      (truthy(r.status) ? ` · ${r.status}` : "");
    ev.push({ quando: r.atualizado_em, tipo: "Simulação", grupo: "sistema", por: null, texto });
  }
  for (const r of await all(
    "SELECT texto, status, criado_por, criado_em, resolvido_por FROM avisos " +
    "WHERE ref_tipo='crm_oportunidades' AND ref_id=$1", [oportId])) {
    ev.push({
      quando: r.criado_em, tipo: "Pedido ao financeiro", texto: s(r.texto), por: r.criado_por,
      grupo: "sistema", situacao: r.status === "RESOLVIDO" ? "respondido" : "aguardando o financeiro",
    });
  }
  if (truthy(o.venda_id)) {
    const v = await one("SELECT id, id_projeto, valor, criado_por, criado_em FROM vendas WHERE id=$1", [o.venda_id]);
    if (v) {
      ev.push({
        quando: v.criado_em, tipo: "Venda", grupo: "venda", por: v.criado_por,
        texto: `Venda nº ${v.id} registrada: projeto ${s(v.id_projeto)} no Financeiro`,
      });
    }
  }
  ev.push({
    quando: o.criado_em, tipo: "Abertura",
    texto: "Oportunidade aberta", por: o.criado_por, grupo: "sistema",
  });
  const eventos = ev.filter((e) => truthy(e.quando));
  eventos.sort((a, b) => (str(a.quando) < str(b.quando) ? 1 : str(a.quando) > str(b.quando) ? -1 : 0));
  abertas.sort((a, b) => {
    const da = truthy(a.data) ? str(a.data) : "9999", db2 = truthy(b.data) ? str(b.data) : "9999";
    return da < db2 ? -1 : da > db2 ? 1 : (s(a.hora) < s(b.hora) ? -1 : s(a.hora) > s(b.hora) ? 1 : 0);
  });
  return { eventos, abertas };
}

async function pedirFinanceiro(ctx, oportId, d0) {
  const o = await linha(poolDb, "crm_oportunidades", oportId);
  const texto = txt(asMap(d0).texto, 2000);
  if (texto === null) throw new ApiError("Escreva o que precisa do financeiro.");
  return criarAviso(ctx, {
    titulo: `Pedido do comercial: ${o.cliente_nome}`, texto, setor: "FINANCEIRO",
    ref_tipo: "crm_oportunidades", ref_id: o.id,
  });
}

// ================================================================== VENDA -> Financeiro
// fin/Tabelas.clean/insert + Centros.sincronizarLinha + Preventiva.gerarBoletos
// (réplica só do caminho da venda; tabelasInsert de financeiro.js não é
// exportado e não aceita a conexão da transação).
const TABELAS_DEF = {
  instalacao: {
    text: ["id_projeto", "cliente", "mod_pagto", "status_projeto", "status_nf", "nf_repasse", "equipe", "empresa", "observacao", "vendedor", "homologado"],
    num: ["venda_valor", "valor_nf", "entrada", "final", "repasse_valor", "compra_kit", "instalacao", "material", "material_externo", "art", "comissao", "modulos", "total_recebido_planilha"],
    date: ["inicio", "data_conclusao", "data_entrada", "data_final", "repasse_data", "data_homologacao"],
    ints: ["estoque_manual", "simular_impostos", "cliente_id"],
  },
  manutencao: {
    text: ["id_projeto", "cliente", "mod_pagto", "status_fin", "status_nf", "equipe", "empresa", "observacao", "vendedor"],
    num: ["venda_valor", "valor_nf", "entrada", "final", "instalacao", "material", "material_externo", "art"],
    date: ["data", "data_conclusao", "data_entrada", "data_final"],
    ints: ["estoque_manual", "simular_impostos", "cliente_id"],
  },
  continua: {
    text: ["id_contrato", "cliente", "mod_pagto", "nf", "status_nf", "status", "equipe", "empresa", "observacao"],
    num: ["venda_valor", "instalacao", "material", "material_externo", "art"],
    date: ["vencimento", "data_recebimento"],
    ints: ["contrato_id", "cliente_id"],
  },
  preventiva: {
    text: ["id_contrato", "cliente", "mod_pagto", "status_fin", "equipe", "empresa", "observacao", "vendedor"],
    num: ["venda_valor", "instalacao", "material", "material_externo", "art"],
    date: ["primeiro_vencimento", "vig_inicio", "vig_fim"],
    ints: ["parcelas", "renovado_de", "cliente_id"],
  },
  seguros: {
    text: ["numero", "cliente", "mod_pagto", "status_fin", "status_nf", "empresa", "observacao", "vendedor"],
    num: ["valor", "recebido", "seguradora"],
    date: ["data", "data_recebimento", "vig_inicio", "vig_fim"],
    ints: ["renovado_de", "cliente_id"],
  },
};
const FONTES_CENTRO = {
  instalacao: ["id_projeto", "Instalação"], manutencao: ["id_projeto", "Manutenção"],
  continua: ["id_contrato", "Contínua"], seguros: ["numero", "ISS/IMS"],
};

function maisMeses(iso, n) { // fin/Vigencia.maisMeses
  const m0 = Number(iso.slice(5, 7)) - 1 + n;
  const ano = Number(iso.slice(0, 4)) + Math.floor(m0 / 12);
  const mes = ((m0 % 12) + 12) % 12 + 1;
  return isoDia(ano, mes, Math.min(Number(iso.slice(8, 10)), diasNoMes(ano, mes)));
}
const fimPadraoVigencia = (inicio) => {
  const d = parseDate(inicio);
  return d === null ? null : somarDias(maisMeses(d, 12), -1);
};

function cleanProjeto(nome, payload) {
  const def = TABELAS_DEF[nome];
  const out = {};
  for (const k of def.text) {
    if (k in payload) {
      const t = payload[k] === null || payload[k] === undefined ? null : str(payload[k]).trim();
      out[k] = t === null || t === "" ? null : t;
    }
  }
  for (const k of def.num) if (k in payload) out[k] = numOrNone(payload[k]);
  for (const k of def.date) if (k in payload) out[k] = parseDate(payload[k]);
  for (const k of def.ints) {
    if (k in payload) {
      const v = payload[k];
      let x = null;
      if (v !== null && v !== undefined && v !== "") {
        try {
          const f = toFloatPy(v);
          if (!Number.isNaN(f) && Number.isFinite(f)) x = Math.trunc(f);
        } catch { x = null; }
      }
      out[k] = x;
    }
  }
  if (truthy(out.empresa)) out.empresa = normEmpresa(out.empresa, str(out.empresa).toUpperCase());
  if ("venda_valor" in out && out.venda_valor !== null && out.venda_valor < 0) {
    throw new ApiError("Valor da venda não pode ser negativo.");
  }
  if (nome === "preventiva" && "parcelas" in out && out.parcelas !== null
      && (!Number.isInteger(out.parcelas) || out.parcelas < 1 || out.parcelas > 120)) {
    throw new ApiError("Nº de parcelas deve ficar entre 1 e 120.");
  }
  if (nome === "continua" && truthy(out.status)) out.status = str(out.status).toUpperCase();
  if (nome === "continua" && truthy(out.nf)) out.status_nf = "EMITIDA";
  if (nome === "seguros" || nome === "preventiva") {
    if (truthy(out.status_fin)) out.status_fin = str(out.status_fin).toUpperCase();
    if (truthy(out.vig_inicio) && "vig_fim" in out && !truthy(out.vig_fim)) {
      out.vig_fim = fimPadraoVigencia(out.vig_inicio);
    }
  }
  return out;
}

async function centroProjeto(db, tab, rid) {
  if (!FONTES_CENTRO[tab]) return;
  const r = await db.one(`SELECT * FROM ${tab} WHERE id=$1`, [rid]);
  if (!r) return;
  const idv = s(r[FONTES_CENTRO[tab][0]]).trim();
  const cli = s(r.cliente).trim();
  const nome = idv !== "" && cli !== "" ? `${idv} - ${cli}` : idv !== "" ? idv : cli === "" ? null : cli;
  if (nome === null) return;
  await db.query(
    "INSERT INTO centros_custo (nome, origem, criado_em) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
    [nome, FONTES_CENTRO[tab][1], agoraTxt()]);
}

const dividirValor = (total, n) => { // Preventiva.dividir: centavos na última
  const out = [];
  if (n <= 0) return out;
  const cada = round2(total / n);
  for (let i = 0; i < n - 1; i++) out.push(cada);
  out.push(round2(total - cada * (n - 1)));
  return out;
};

// Preventiva.gerarBoletos: boletos em continua dividindo o total do contrato
// (não os valores/datas das parcelas do CRM — só n e o primeiro vencimento).
async function gerarBoletosPreventiva(db, cid) {
  const c = await db.one("SELECT * FROM preventiva WHERE id=$1", [cid]);
  if (!c) return 0;
  const existentes = await db.all("SELECT id FROM continua WHERE contrato_id=$1", [cid]);
  if (existentes.length > 0) return 0;
  const n = Math.trunc(num(c.parcelas));
  const total = num(c.venda_valor);
  const primeiro = parseDate(c.primeiro_vencimento);
  if (n <= 0 || total <= 0 || primeiro === null) return 0;
  if (n > 120) throw new ApiError("Nº de parcelas deve ficar entre 1 e 120.");
  const CUSTOS = ["instalacao", "material", "material_externo", "art"];
  const custos = {};
  for (const k of CUSTOS) custos[k] = dividirValor(num(c[k]), n);
  const valores = dividirValor(total, n);
  for (let i = 0; i < n; i++) {
    const b = {};
    for (const k of ["id_contrato", "cliente", "empresa", "equipe", "mod_pagto"]) b[k] = c[k];
    b.contrato_id = cid;
    b.venda_valor = valores[i];
    b.vencimento = maisMeses(primeiro, i);
    b.observacao = `Parcela ${i + 1}/${n}`;
    for (const k of CUSTOS) b[k] = custos[k][i] === 0 ? null : custos[k][i];
    await insertProjeto(db, "continua", b);
  }
  return n;
}

// Tabelas.insert no caminho da venda: clean + insert + centro + boletos.
async function insertProjeto(db, nome, payload) {
  const d = cleanProjeto(nome, payload);
  const rid = await insertDinamico(db, nome, d);
  await centroProjeto(db, nome, rid);
  if (nome === "preventiva") await gerarBoletosPreventiva(db, rid);
  return rid;
}

// VendasCrm.cliente (venda): reusa cadastro pelo id/documento ou cria (sem
// trilha, como no Java — diferente do clienteDaOp da oportunidade).
async function clienteVenda(db, o, d) {
  const cid = ou(inteiro(d.cliente_id), o.cliente_id);
  if (truthy(cid) && await db.one("SELECT 1 AS ok FROM fiscal_tomadores WHERE id=$1", [cid])) return cid;
  const doc = soDigitos(ou(d.cpf_cnpj, o.cpf_cnpj));
  const nome = s(ou(d.cliente_nome, o.cliente_nome)).trim();
  if (doc !== "") {
    const r = await db.one("SELECT id FROM fiscal_tomadores WHERE cpf_cnpj=$1", [doc]);
    if (r) return r.id;
  }
  // 21/12/2026: toda venda fica ligada a um cliente do cadastro (ID fixo).
  if (nome === "") throw new ApiError("Escolha o cliente do cadastro antes de registrar a venda.");
  const dados = {};
  for (const k of ["telefone", "email", "cidade"]) if (truthy(o[k])) dados[k] = o[k];
  const r = await db.one(
    "INSERT INTO fiscal_tomadores (nome, cpf_cnpj, dados, atualizado_em) VALUES ($1,$2,$3,$4) RETURNING id",
    [nome, doc === "" ? null : doc, JSON.stringify(dados), agoraIso()]);
  return r.id;
}

// VendasCrm.parcelas: entrada+parcelas fecham com a venda (tolerância 0,009
// sobre a soma arredondada). Lista vazia = a combinar com o financeiro.
function parcelasVenda(d, valor) {
  const lista = [];
  let total = 0;
  const itens = asList(ou(d.parcelas, []));
  for (let i = 1; i <= itens.length; i++) {
    const x0 = itens[i - 1];
    if (!x0 || typeof x0 !== "object" || Array.isArray(x0)) throw new ApiError("Parcelas inválidas.");
    const x = asMap(x0);
    const ent = x.tipo === "entrada";
    const nome = ent ? "Entrada" : `Parcela ${i}`;
    const v = round2(num(x.valor));
    if (v <= 0) throw new ApiError(`${nome}: informe o valor.`);
    const venc = parseDate(x.data_prevista);
    if (venc === null) throw new ApiError(`${nome}: informe o vencimento.`);
    const forma = txt(x.forma);
    if (forma !== null && !FORMAS.includes(forma)) {
      throw new ApiError(`${nome}: forma de pagamento inválida.`);
    }
    lista.push({
      tipo: ent ? "entrada" : "parcela", valor: v, data_prevista: venc, forma,
      conta_id: inteiro(x.conta_id), obs: txt(x.obs),
    });
    total += v;
  }
  if (lista.length > 0 && Math.abs(round2(total) - valor) > 0.009) {
    throw new ApiError(
      `A entrada e as parcelas somam ${brl(total)}; a venda é de ${brl(valor)}. Os valores precisam fechar.`);
  }
  return lista;
}

// VendasCrm.projeto: linha do Financeiro conforme o tipo da venda.
function projetoDestino(o, venda, clienteId, parcelas) {
  const tipo = str(venda.tipo);
  const base = {
    cliente: venda.cliente_nome, cliente_id: clienteId, empresa: venda.empresa,
    vendedor: venda.vendedor, mod_pagto: venda.mod_pagto,
    observacao: `Venda nº ${venda.id} registrada no CRM.`,
  };
  if (tipo === "instalacao") {
    return { tab: "instalacao", campos: { ...base, id_projeto: venda.id_projeto, inicio: venda.data,
      venda_valor: venda.valor, modulos: venda.modulos, status_projeto: "A INICIAR", status_nf: "NÃO EMITIDA" } };
  }
  // venda de material (MAT) fica com as manutenções no Financeiro; a DRE separa pela sigla (linha 64)
  if (tipo === "manutencao" || tipo === "material") {
    return { tab: "manutencao", campos: { ...base, id_projeto: venda.id_projeto, data: venda.data,
      venda_valor: venda.valor, status_fin: "A INICIAR", status_nf: "NÃO EMITIDA" } };
  }
  if (tipo === "preventiva") {
    const n = parcelas.length === 0 ? 12 : Math.max(1, parcelas.length);
    const primeiro = parcelas.length === 0 ? venda.data : parcelas[0].data_prevista;
    return { tab: "preventiva", campos: { ...base, id_contrato: venda.id_projeto, venda_valor: venda.valor,
      parcelas: n, primeiro_vencimento: primeiro, vig_inicio: venda.data, vig_fim: "", status_fin: "VIGENTE" } };
  }
  return { tab: "seguros", campos: { ...base, numero: venda.id_projeto, data: venda.data,
    valor: venda.valor, vig_inicio: venda.data, vig_fim: "", status_fin: "VIGENTE", status_nf: "NÃO EMITIDA" } };
}

// FormaPagamento.salvar no projeto recém-criado: contas_parcelas n=1..N
// (sem atuais/conciliadas; a soma já fechou em parcelasVenda).
async function salvarParcelasProjeto(db, tab, ref, parcelas) {
  for (let i = 0; i < parcelas.length; i++) {
    const x = parcelas[i];
    await db.query(
      "INSERT INTO contas_parcelas (data_prevista, valor, forma, conta_id, tipo, antecipado, vezes, " +
      "baixa_data, baixa_valor, obs, origem, ref, n) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)",
      [x.data_prevista, x.valor, x.forma, x.conta_id, x.tipo, null, null, null, null, x.obs,
       tab, str(ref), i + 1]);
  }
}

// VendasCrm.registrarVenda: uma transação só (o Java gravava em etapas com
// compensação manual; aqui erro desfaz tudo, inclusive cliente/projeto/
// parcelas/boletos). FOR UPDATE na oportunidade + UNIQUE(oportunidade_id)
// barram a segunda venda sob concorrência; advisory lock serializa a
// numeração do projeto (Db.comTrava do Java).
async function registrarVenda(ctx, quem, ip, oportId, d0) {
  const d = asMap(d0);
  const vid = await transacao(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [727274]);
    const o = await tx.one("SELECT * FROM crm_oportunidades WHERE id=$1 FOR UPDATE", [oportId]);
    if (!o) throw new ApiError("Registro não encontrado.");
    if (o.etapa === "GANHO" ||
        await tx.one("SELECT 1 AS ok FROM vendas WHERE oportunidade_id=$1", [oportId])) {
      throw new ApiError("Esta oportunidade já tem venda registrada.");
    }
    if (o.etapa === "PERDIDO") {
      throw new ApiError("Oportunidade perdida: reabra antes de registrar a venda.");
    }
    await require("./visitas").impedirVenda(tx, oportId);
    const valor = round2(num(d.valor));
    if (valor <= 0) throw new ApiError("Informe o valor da venda.");
    const tipo = s(ou(d.tipo, o.tipo));
    if (!Object.prototype.hasOwnProperty.call(TIPOS, tipo)) throw new ApiError("Tipo de venda inválido.");
    const data = parseDate(d.data) || hojeIso();
    const parcelas = parcelasVenda(d, valor);
    const formas = [...new Set(parcelas.filter((p) => truthy(p.forma)).map((p) => str(p.forma)))].sort();
    const venda = {
      oportunidade_id: o.id, data, tipo,
      empresa: normEmpresa(ou(d.empresa, o.empresa)),
      cliente_nome: txt(d.cliente_nome) !== null ? txt(d.cliente_nome) : o.cliente_nome,
      valor,
      vendedor: await vendedorValido(ctx, tx, ou(d.vendedor, o.vendedor)),
      modulos: d.modulos !== null && d.modulos !== undefined && d.modulos !== "" ? numero(d.modulos) : o.modulos,
      potencia_kwp: d.potencia_kwp !== null && d.potencia_kwp !== undefined && d.potencia_kwp !== ""
        ? numero(d.potencia_kwp) : o.potencia_kwp,
      kit: txt(d.kit, 2000),
      forma: JSON.stringify(parcelas),
      obs: txt(d.obs, 2000) !== null ? txt(d.obs, 2000)
        : (parcelas.length === 0 ? "Forma de pagamento a combinar com o financeiro." : null),
      criado_por: ctx.lancador, criado_em: agoraIso(),
    };
    if (!truthy(venda.vendedor)) throw new ApiError("Informe o vendedor.");
    const clienteId = await clienteVenda(tx, o, d);
    venda.cliente_id = clienteId;
    venda.id = await insertDinamico(tx, "vendas", venda);
    venda.mod_pagto = formas.length === 0 ? null : formas.join(", ");
    // oportunidade já numerada (ou proposta antiga IE/MN/ISS): o projeto nasce
    // com o mesmo número, na sigla nova
    const reProp = new RegExp("^\\s*(?:" + SIGLA[tipo] + "|" + (SIGLA_ANTIGA[SIGLA[tipo]] || SIGLA[tipo]) + ")\\s+(\\d+)-(\\d{1,2})-(\\d{2,4})\\s*$", "i");
    const mLe = reProp.exec(str(o.numero));
    const idLe = mLe ? `${SIGLA[tipo]} ${mLe[1]}-${mLe[2]}-${mLe[3]}` : "";
    let jaUsado = null;
    if (idLe) for (const [tab, col] of FONTES_ID) {
      jaUsado = await tx.one(`SELECT 1 AS x FROM ${tab} WHERE ${col}=$1 LIMIT 1`, [idLe]);
      if (jaUsado) break;
    }
    venda.id_projeto = idLe && !jaUsado ? idLe : await montarId(tx, SIGLA[tipo], ou(o.criado_em, data));
    // Proposta que fechou a venda (29/12/2026, simulação LE+LMN): a mais
    // recente da oportunidade no modelo do tipo, fora rascunho/perdida.
    // Dela vêm a comissão digitada (zero explícito vale zero, sem padrão
    // escondido) e o fechamento do status com vínculo ao projeto.
    const modeloTipo = { instalacao: "LE", manutencao: "LMN", preventiva: "LMN", seguro: "LSS" }[tipo] || null;
    const propostas = await tx.all(
      "SELECT * FROM precificacoes " +
      "WHERE oportunidade_id=$1 AND status NOT IN ('RASCUNHO','PERDIDO') ORDER BY id DESC", [o.id])
      .catch(() => []);
    const modeloDe = (r) => {
      try { return JSON.parse(r.entrada || "{}").modelo || "LE"; } catch { return "LE"; }
    };
    const proposta = propostas.find((r) => modeloTipo && modeloDe(r) === modeloTipo &&
        str(r.numero_proposta).toUpperCase() === str(venda.id_projeto).toUpperCase())
      || propostas.find((r) => modeloTipo && modeloDe(r) === modeloTipo)
      || null;
    const dest = projetoDestino(o, venda, clienteId, parcelas);
    if (dest.tab === "instalacao" && proposta) {
      let pct = null;
      try {
        const ent = JSON.parse(proposta.entrada || "{}");
        const res = JSON.parse(proposta.resultado || "{}");
        const bruto = ent.comissao_pct !== null && ent.comissao_pct !== undefined && ent.comissao_pct !== ""
          ? ent.comissao_pct : res.comissao_pct;
        if (bruto !== null && bruto !== undefined && bruto !== "" && Number.isFinite(Number(bruto)))
          pct = Number(bruto);
      } catch { /* proposta antiga sem entrada legível: segue a regra padrão */ }
      if (pct !== null) dest.campos.comissao = round2(pct * valor);
    }
    const ref = await insertProjeto(tx, dest.tab, dest.campos);
    if (parcelas.length > 0 && FP_ORIGENS.includes(dest.tab)) {
      await salvarParcelasProjeto(tx, dest.tab, ref, parcelas);
    }
    await tx.query("UPDATE vendas SET destino_tab=$1, destino_ref=$2, id_projeto=$3 WHERE id=$4",
      [dest.tab, ref, venda.id_projeto, venda.id]);
    // vendida por outro valor: a proposta (e o contrato que sai dela) fica com o valor da venda
    if (proposta && Math.abs(num(proposta.preco) - valor) > 0.009) {
      const r = await require("./crm-valor").valorNaProposta(tx, proposta, valor, agoraTxt(), "");
      if (modeloTipo === "LE") await require("./contrato").valorNoContrato(tx, proposta, valor, r);
    }
    if (proposta) {
      // Venda registrada fecha a proposta e liga ao projeto criado: a
      // tabela de simulações não fica "Em negociação" com ID "—".
      if (dest.tab === "instalacao")
        await tx.query("UPDATE precificacoes SET status='FECHADO', projeto_id=$1 WHERE id=$2",
          [ref, proposta.id]);
      else
        await tx.query("UPDATE precificacoes SET status='FECHADO' WHERE id=$1", [proposta.id]);
    }
    await tx.query(
      "UPDATE crm_oportunidades SET etapa='GANHO', venda_id=$1, cliente_id=$2, atualizado_em=$3, valor_estimado=$5 WHERE id=$4",
      [venda.id, clienteId, agoraIso(), o.id, valor]);
    const reg = {};
    for (const k of ["oportunidade_id", "id_projeto", "tipo", "empresa", "cliente_nome", "valor", "vendedor"]) {
      reg[k] = venda[k];
    }
    reg.destino = `${dest.tab}#${ref}`;
    reg.parcelas = parcelas.length;
    await registrarTrilha(tx, quem, ip, "venda", "vendas", venda.id, null, reg);
    return venda.id;
  });
  return obterVenda(ctx, vid);
}

async function obterVenda(ctx, vid) {
  const v = await linha(poolDb, "vendas", vid);
  const nomes = await nomesEquipe(ctx);
  if (nomes !== null && !nomes.has(chaveNome(ou(v.vendedor, "")))) {
    throw new ApiError("Esta venda é de outro vendedor.", 403);
  }
  v.parcelas = parseJsonLista(v.forma);
  return v;
}

async function listarVendas(ctx, q) {
  const ano = truthy(q.ano) ? toInt(q.ano) : Number(hojeIso().slice(0, 4));
  const origem = new Map();
  for (const r of await all(
    "SELECT v.id, v.destino_tab, v.destino_ref, v.oportunidade_id, v.forma, v.id_projeto FROM vendas v " +
    "WHERE v.destino_ref IS NOT NULL")) {
    const tab = r.destino_tab === "preventiva" ? "continua" : str(r.destino_tab);
    origem.set(`${tab}:${toInt(r.destino_ref)}`, {
      venda_id: r.id, oportunidade_id: r.oportunidade_id, op_numero: r.id_projeto,
      parcelas: parseJsonLista(r.forma).length,
    });
  }
  const nomes = await nomesEquipe(ctx);
  const out = [];
  for (const v of await vendasComercial(ano, null)) {
    if (nomes !== null && !nomes.has(chaveNome(v.vendedor))) continue;
    if (truthy(q.vendedor) && chaveNome(v.vendedor) !== chaveNome(q.vendedor)) continue;
    out.push({
      ...v,
      ...(origem.get(`${v.tab}:${toInt(v.id)}`) ||
        { venda_id: null, oportunidade_id: null, op_numero: null, parcelas: null }),
    });
  }
  out.sort((a, b) => (a.data > b.data ? -1 : a.data < b.data ? 1
    : a.codigo > b.codigo ? -1 : a.codigo < b.codigo ? 1 : 0));
  return out;
}

const novoRank = (vendedor) => ({
  vendedor, vendas: 0, valor: 0, modulos: 0, comissao: 0, abertas: 0, ganhas: 0, perdidas: 0,
});

// VendasCrm.ranking: posição/total calculados ANTES do filtro de equipe.
async function ranking(ctx, ano, mes) {
  const por = new Map();
  const pega = (nome) => {
    const k = chaveNome(nome);
    if (!por.has(k)) por.set(k, novoRank(nome));
    return por.get(k);
  };
  for (const v of await vendasComercial(ano, null)) {
    if (mes !== 0 && v.mes !== mes) continue;
    const x = pega(v.vendedor);
    x.vendas += 1;
    x.valor += num(v.valor);
    x.modulos += num(v.modulos);
    x.comissao += num(v.comissao);
  }
  const pref = `${String(ano).padStart(4, "0")}${mes !== 0 ? `-${mm(mes)}` : ""}`;
  for (const r of await all(
    "SELECT vendedor, etapa FROM crm_oportunidades WHERE substr(criado_em,1,$1)=$2", [pref.length, pref])) {
    if (!truthy(r.vendedor)) continue;
    const x = pega(r.vendedor);
    x[r.etapa === "GANHO" ? "ganhas" : r.etapa === "PERDIDO" ? "perdidas" : "abertas"] += 1;
  }
  const rows = [...por.values()];
  rows.sort((a, b) => (b.valor - a.valor) ||
    (str(a.vendedor) < str(b.vendedor) ? -1 : str(a.vendedor) > str(b.vendedor) ? 1 : 0));
  rows.forEach((r, i) => {
    r.posicao = i + 1;
    r.valor = round2(r.valor);
    r.comissao = round2(r.comissao);
    r.modulos = round2(r.modulos);
    const fech = r.ganhas + r.perdidas;
    r.conversao = fech !== 0 ? roundN(r.ganhas / fech, 4) : null;
    r.ticket = r.vendas !== 0 ? round2(r.valor / r.vendas) : null;
    r.de = rows.length;
  });
  const nomes = await nomesEquipe(ctx);
  return nomes === null ? rows : rows.filter((r) => nomes.has(chaveNome(r.vendedor)));
}

// ================================================================== OBRAS (só exportado; rota obras/* é de outro módulo)
async function painelObras(setor) {
  if (!Object.prototype.hasOwnProperty.call(SETORES, setor)) throw new ApiError("Setor inválido.");
  const st = new Map();
  for (const r of await all("SELECT * FROM obra_status WHERE setor=$1", [setor])) {
    st.set(`${r.vinc_tab}:${toInt(r.vinc_ref)}`, r);
  }
  const out = [];
  for (const [tab, colData] of [["instalacao", "inicio"], ["manutencao", "data"]]) {
    if (setor === "kit" && tab !== "instalacao") continue;
    for (const r of await all(
      `SELECT id, id_projeto, cliente, empresa, vendedor, ${colData} AS data FROM ${tab} ORDER BY id DESC`)) {
      const srow = st.get(`${tab}:${toInt(r.id)}`);
      out.push({
        vinc_tab: tab, vinc_ref: r.id, id_projeto: r.id_projeto, cliente: r.cliente,
        empresa: r.empresa, vendedor: r.vendedor, data: r.data,
        coluna: srow ? srow.etapa : SETORES[setor][0],
        obs: srow ? srow.obs : null, por: srow ? srow.por : null,
        atualizado_em: srow ? srow.atualizado_em : null,
      });
    }
  }
  return out;
}

async function mudarStatusObra(ctx, quem, ip, d0) {
  const d = asMap(d0);
  const ref = inteiro(d.vinc_ref);
  const setor = s(d.setor);
  if (!["instalacao", "manutencao"].includes(d.vinc_tab) || ref === null || ref === 0 ||
      !Object.prototype.hasOwnProperty.call(SETORES, setor)) {
    throw new ApiError("Projeto ou setor inválido.");
  }
  const tab = d.vinc_tab;
  const etapa = s(d.etapa).toUpperCase();
  if (!SETORES[setor].includes(etapa)) throw new ApiError("Etapa inválida para este setor.");
  if (!await one(`SELECT 1 AS ok FROM ${tab} WHERE id=$1`, [ref])) {
    throw new ApiError("Projeto não encontrado.");
  }
  await transacao(async (tx) => {
    const antes = await tx.one(
      "SELECT etapa FROM obra_status WHERE vinc_tab=$1 AND vinc_ref=$2 AND setor=$3", [tab, ref, setor]);
    await tx.query(
      "INSERT INTO obra_status (vinc_tab, vinc_ref, setor, etapa, obs, por, atualizado_em) VALUES ($1,$2,$3,$4,$5,$6,$7) " +
      "ON CONFLICT (vinc_tab, vinc_ref, setor) DO UPDATE SET etapa=excluded.etapa, obs=excluded.obs, " +
      "por=excluded.por, atualizado_em=excluded.atualizado_em",
      [tab, ref, setor, etapa, txt(d.obs), ctx.lancador, agoraIso()]);
    await registrarTrilha(tx, quem, ip, "status", "obra_status", `${tab}#${ref}#${setor}`,
      { etapa: antes ? antes.etapa : null }, { etapa });
  });
  return { ok: true };
}

// ================================================================== COMUNICAÇÃO (avisos)
async function listarAvisos(q) {
  const args = [];
  let sql = "SELECT * FROM avisos";
  if (q && truthy(q.status)) { sql += " WHERE status=$1"; args.push(str(q.status).toUpperCase()); }
  return all(`${sql} ORDER BY id DESC LIMIT 300`, args);
}

async function criarAviso(ctx, d0) {
  const d = asMap(d0);
  const titulo = txt(d.titulo, 200);
  if (titulo === null) throw new ApiError("Informe o título do aviso.");
  const setor = (txt(d.setor) !== null ? txt(d.setor) : "GERAL").toUpperCase();
  if (!SETORES_AVISO.includes(setor)) throw new ApiError("Setor inválido.");
  const id = await transacao(async (tx) => {
    const r = await tx.one(
      "INSERT INTO avisos (titulo, texto, setor, ref_tipo, ref_id, criado_por, criado_em) " +
      "VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
      [titulo, txt(d.texto, 4000), setor, txt(d.ref_tipo), inteiro(d.ref_id), ctx.lancador, agoraIso()]);
    return r.id;
  });
  return linha(poolDb, "avisos", id);
}

async function resolverAviso(ctx, aid, d0) {
  const d = asMap(d0);
  await transacao(async (tx) => {
    await linha(tx, "avisos", aid);
    if (truthy(d.reabrir)) {
      await tx.query("UPDATE avisos SET status='ABERTO', resolvido_por=NULL, resolvido_em=NULL WHERE id=$1", [aid]);
    } else {
      await tx.query("UPDATE avisos SET status='RESOLVIDO', resolvido_por=$1, resolvido_em=$2 WHERE id=$3",
        [ctx.lancador, agoraIso(), aid]);
    }
  });
  return linha(poolDb, "avisos", aid);
}

// ================================================================== opções da tela
async function opcoesCrm(ctx) {
  const contas = await all(
    "SELECT id, nome FROM contas_fin WHERE ativa=1 AND tipo='Conta corrente' ORDER BY ordem, id");
  const u = ctx.usuario;
  const abas = u ? asList(u.abas) : [];
  const ver = u ? asList(u.abas_ver) : [];
  const todos = !u || u.tipo === "admin" || u.tipo === "master" ||
    (abas.includes("pagar") && !ver.includes("pagar"));
  const gestao = todos || ctx.gestor;
  let vend = await vendedoresCrm();
  if (!todos && gestao) {
    const nomes = await nomesEquipe(ctx);
    const nn = nomes === null ? new Set() : nomes;
    vend = vend.filter((n) => nn.has(chaveNome(n)));
  }
  return {
    etapas: ETAPAS, nomes_etapa: NOMES_ETAPA, tipos: TIPOS, setores: { ...SETORES },
    setores_aviso: SETORES_AVISO, formas: FORMAS, contas, vendedores: vend,
    empresas: ["ILUMINAR", "LUMERIS"], conversas: TIPOS_CONVERSA,
    eu: u ? { id: u.id, nome: u.nome } : null, gestao, equipe: veEquipe(ctx),
    pessoas: todos ? await pessoasAgenda(ctx, false) : gestao ? await pessoasAgenda(ctx, true) : [],
  };
}

// ================================================================== RankingTv (crm/rank/*)
const FAIXAS_TV = ["1-10", "11-20", "21-31", "all"];
const chaveRank = (nome) => s(nome).trim().split(/\s+/).filter(Boolean).join(" ").toLowerCase();
const espacos = (v) => s(v).trim().split(/\s+/).filter(Boolean).join(" ");

function podeGravarRank(ctx) {
  if (!(ctx.chefe || ctx.gestor)) {
    throw new ApiError("Só acesso total ou gestor de área mudam a meta e os dados da TV.", 403);
  }
}
const intJava = (t) => (/^[+-]?\d+$/.test(t) ? Number(t) : NaN);
function periodoMes(p0) {
  let p = s(p0).trim();
  if (p.length > 7) p = p.slice(0, 7);
  const ano = intJava(p.slice(0, 4)), mes = intJava(p.slice(5, 7));
  if (Number.isNaN(ano) || Number.isNaN(mes) || mes < 1 || mes > 12) {
    throw new ApiError("Período inválido (use ano-mês).");
  }
  return p;
}
function periodoAno(p0) {
  let p = s(p0).trim();
  if (p.length > 4) p = p.slice(0, 4);
  if (!(p.length > 0 && /^\d+$/.test(p) && Number(p) >= 2000 && Number(p) <= 2100)) {
    throw new ApiError("Ano inválido.");
  }
  return p;
}

async function metaRank(db, periodo) {
  const r = await db.one("SELECT meta FROM ranking_metas WHERE periodo=$1", [periodo]);
  return r ? num(r.meta) : 0;
}
async function salvarMetaRank(ctx, quem, ip, d0) {
  podeGravarRank(ctx);
  const d = asMap(d0);
  const periodo = periodoMes(d.periodo);
  const valor = round2(num(d.meta));
  if (valor < 0) throw new ApiError("A meta não pode ser negativa.");
  await transacao(async (tx) => {
    const antes = await metaRank(tx, periodo);
    await tx.query(
      "INSERT INTO ranking_metas (periodo, meta, atualizado_por, atualizado_em) VALUES ($1,$2,$3,$4) " +
      "ON CONFLICT (periodo) DO UPDATE SET meta=excluded.meta, atualizado_por=excluded.atualizado_por, " +
      "atualizado_em=excluded.atualizado_em",
      [periodo, valor, ctx.lancador, agoraRank()]);
    await registrarTrilha(tx, quem, ip, "alterar", "ranking_metas", periodo, { meta: antes }, { meta: valor });
  });
  return { periodo, meta: valor };
}
async function metasVendedorRank(db, periodo) {
  const out = new Map();
  for (const r of await db.all("SELECT vendedor, meta FROM ranking_metas_vendedor WHERE periodo=$1", [periodo])) {
    out.set(chaveRank(r.vendedor), num(r.meta));
  }
  return out;
}
async function salvarMetaVendedorRank(ctx, quem, ip, d0) {
  podeGravarRank(ctx);
  const d = asMap(d0);
  const periodo = periodoMes(d.periodo);
  const valor = round2(num(d.meta));
  let vendedor = espacos(d.vendedor);
  if (vendedor.length > 120) vendedor = vendedor.slice(0, 120);
  if (vendedor === "") throw new ApiError("Informe o vendedor.");
  if (valor < 0) throw new ApiError("A meta não pode ser negativa.");
  await transacao(async (tx) => {
    const antesMap = await metasVendedorRank(tx, periodo);
    const antes = antesMap.has(chaveRank(vendedor)) ? antesMap.get(chaveRank(vendedor)) : null;
    if (valor === 0) {
      await tx.query("DELETE FROM ranking_metas_vendedor WHERE periodo=$1 AND vendedor=$2", [periodo, vendedor]);
    } else {
      await tx.query(
        "INSERT INTO ranking_metas_vendedor (periodo, vendedor, meta, atualizado_por, atualizado_em) " +
        "VALUES ($1,$2,$3,$4,$5) ON CONFLICT (periodo, vendedor) DO UPDATE SET meta=excluded.meta, " +
        "atualizado_por=excluded.atualizado_por, atualizado_em=excluded.atualizado_em",
        [periodo, vendedor, valor, ctx.lancador, agoraRank()]);
    }
    await registrarTrilha(tx, quem, ip, "alterar", "ranking_metas_vendedor",
      `${periodo}:${vendedor}`, { meta: antes }, { meta: valor });
  });
  return { periodo, vendedor, meta: valor };
}
function comMetaRank(rows, metas, fracao) {
  for (const r of rows) {
    const m = (metas.get(chaveRank(r.vendedor)) || 0) * fracao;
    r.meta = m !== 0 ? round2(m) : null;
    r.pct_meta = m !== 0 ? roundN(num(r.valor) / m * 100, 1) : null;
  }
  return rows;
}

const listarTv = (modo, periodo) => all(
  "SELECT * FROM ranking_tv WHERE modo=$1 AND periodo=$2 ORDER BY faixa, vendedor", [modo, periodo]);

async function salvarTv(ctx, quem, ip, d0, rid0) {
  podeGravarRank(ctx);
  const d = asMap(d0);
  const modo = d.modo === "ano" || d.modo === "year" ? "ano" : "mes";
  const periodo = modo === "ano" ? periodoAno(d.periodo) : periodoMes(d.periodo);
  const faixa = modo === "ano" ? "" : (truthy(d.faixa) ? str(d.faixa) : "1-10");
  if (modo === "mes" && !FAIXAS_TV.includes(faixa)) throw new ApiError("Faixa de dias inválida.");
  let vendedor = espacos(d.vendedor);
  if (vendedor.length > 120) vendedor = vendedor.slice(0, 120);
  if (vendedor === "") throw new ApiError("Selecione o vendedor.");
  const prop = Math.trunc(num(d.propostas)), vend = Math.trunc(num(d.vendas));
  const fat = round2(num(d.faturamento));
  if (prop < 0 || vend < 0 || fat < 0) throw new ApiError("Os números não podem ser negativos.");
  const linhaTv = { modo, periodo, faixa, vendedor, propostas: prop, vendas: vend, faturamento: fat };
  const rid = await transacao(async (tx) => {
    if (rid0 !== null && rid0 !== undefined) {
      const antes = await tx.one("SELECT * FROM ranking_tv WHERE id=$1", [rid0]);
      if (!antes) throw new ApiError("Lançamento não encontrado.");
      await tx.query(
        "UPDATE ranking_tv SET modo=$1, periodo=$2, faixa=$3, vendedor=$4, propostas=$5, vendas=$6, " +
        "faturamento=$7 WHERE id=$8",
        [modo, periodo, faixa, vendedor, prop, vend, fat, rid0]);
      await registrarTrilha(tx, quem, ip, "alterar", "ranking_tv", rid0, antes, linhaTv);
      return rid0;
    }
    const r = await tx.one(
      "INSERT INTO ranking_tv (modo, periodo, faixa, vendedor, propostas, vendas, faturamento, criado_por, criado_em) " +
      "VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (modo, periodo, faixa, vendedor) DO UPDATE SET " +
      "propostas=excluded.propostas, vendas=excluded.vendas, faturamento=excluded.faturamento RETURNING id",
      [modo, periodo, faixa, vendedor, prop, vend, fat, ctx.lancador, agoraRank()]);
    await registrarTrilha(tx, quem, ip, "criar", "ranking_tv", r.id, null, linhaTv);
    return r.id;
  });
  return { ...linhaTv, id: rid };
}
async function excluirTv(ctx, quem, ip, rid) {
  podeGravarRank(ctx);
  await transacao(async (tx) => {
    const antes = await tx.one("SELECT * FROM ranking_tv WHERE id=$1", [rid]);
    if (!antes) throw new ApiError("Lançamento não encontrado.");
    await tx.query("DELETE FROM ranking_tv WHERE id=$1", [rid]);
    await registrarTrilha(tx, quem, ip, "excluir", "ranking_tv", rid, antes, null);
  });
  return { ok: true };
}

const propostasRank = (prefixo) => all(
  "SELECT vendedor, substr(criado_em,1,10) AS data FROM crm_oportunidades " +
  "WHERE substr(criado_em,1,$1)=$2 AND vendedor<>''", [prefixo.length, prefixo]);
const diaDe = (data) => Number(str(data).slice(8, 10));

// RankingTv.dezenas: meta mensal por dezena, sobra passa para a seguinte.
function dezenasRank(periodo, vendas, m) {
  const ano = Number(periodo.slice(0, 4)), mes = Number(periodo.slice(5, 7));
  const fim = diasNoMes(ano, mes);
  const hoje = hojeIso();
  const alvo = m !== 0 ? m / 3 : 0;
  let sobra = 0;
  const out = [];
  const faixas = [[1, 10], [11, 20], [21, fim]];
  for (let n = 1; n <= 3; n++) {
    const [ini, ult] = faixas[n - 1];
    let vendido = 0;
    for (const v of vendas) {
      const d = diaDe(v.data);
      if (ini <= d && d <= ult) vendido += num(v.valor);
    }
    vendido = round2(vendido);
    const efetivo = vendido + sobra;
    const pct = alvo !== 0 ? efetivo / alvo * 100 : 0;
    const entrou = sobra;
    sobra = alvo !== 0 ? Math.max(0, efetivo - alvo) : 0;
    const acabou = isoDia(ano, mes, ult) < hoje;
    out.push({
      numero: n, inicio: ini, fim: ult, nome: `${n}ª dezena`, meta: round2(alvo),
      vendido, efetivo: round2(efetivo), veio_da_anterior: round2(entrou), pct: roundN(pct, 1),
      situacao: alvo !== 0 && pct >= 100 ? "atingida" : acabou ? "perdida" : "em andamento",
    });
  }
  return out;
}

function juntarRank(vendas, propostas, manuais) {
  const por = new Map();
  const pega = (nome) => {
    const k = chaveRank(nome);
    if (!por.has(k)) {
      por.set(k, { vendedor: espacos(nome), propostas: 0, vendas: 0, valor: 0, manual: false });
    }
    return por.get(k);
  };
  for (const v of vendas) {
    const x = pega(v.vendedor);
    x.vendas += 1;
    x.valor += num(v.valor);
  }
  for (const p of propostas) pega(p.vendedor).propostas += 1;
  for (const mt of manuais) {
    const x = pega(mt.vendedor);
    x.propostas = truthy(mt.propostas) ? toInt(mt.propostas) : 0;
    x.vendas = truthy(mt.vendas) ? toInt(mt.vendas) : 0;
    x.manual = true;
    if (num(mt.faturamento) > 0) x.valor = num(mt.faturamento);
  }
  const rows = [...por.values()];
  rows.sort((a, b) => (b.valor - a.valor) || (b.vendas - a.vendas) ||
    (str(a.vendedor) < str(b.vendedor) ? -1 : str(a.vendedor) > str(b.vendedor) ? 1 : 0));
  rows.forEach((r, i) => {
    r.posicao = i + 1;
    r.valor = round2(r.valor);
    r.conversao = r.propostas !== 0
      ? roundN(Math.min(100, r.vendas / r.propostas * 100), 1) : 0;
  });
  return rows;
}
function kpisRank(rows) {
  let prop = 0, vend = 0, comValor = 0, fat = 0;
  for (const r of rows) {
    prop += r.propostas;
    vend += r.vendas;
    fat += r.valor;
    if (r.valor > 0) comValor++;
  }
  return {
    faturamento: round2(fat), vendas: vend, propostas: prop,
    conversao: prop !== 0 ? roundN(Math.min(100, vend / prop * 100), 1) : 0,
    vendedores: comValor,
  };
}

// TV Mês — calendário de serviços (30/12/2026, igual à aplicação antiga): serviços
// abertos + projetos de instalação sem serviço; verde=data confirmada (data_certa),
// amarelo=data a confirmar, vermelho=sem data. Vai junto do ranking para o usuário
// da TV (só Rank) não precisar de acesso a Instalações.
const TV_TIPOS = { instalacao_projeto: "Instalação de projeto", ampliacao: "Ampliação",
  manutencao_preventiva: "Manutenção preventiva", manutencao_corretiva: "Manutenção corretiva",
  retrabalho: "Retrabalho", pos_venda: "Pós venda", modificacao_sistema: "Modificação de sistema", projeto: "Projeto" };
const TV_STATUS = { sem_programacao: "Sem programação", aguardando_projeto: "Aguardando projeto",
  aguardando_material: "Aguardando material", aguardando_cliente: "Aguardando cliente",
  aguardando_concessionaria: "Aguardando concessionária", aguardando_fabricante: "Aguardando fabricante",
  aguardando_instalacao: "Aguardando instalação", aguardando_entrega_tecnica: "Aguardando entrega técnica",
  programada: "Programada", em_andamento: "Em andamento", concluida: "Concluída", pendente: "Pendente" };
async function calendarioTvMes(periodo) {
  const rows = await all("SELECT * FROM servicos WHERE status<>'cancelada' ORDER BY COALESCE(data_prevista,'9999-12-31'), id");
  const vinc = new Map();
  for (const tab of ["instalacao", "manutencao"]) {
    const refs = [...new Set(rows.filter((r) => r.vinc_tab === tab && truthy(r.vinc_ref)).map((r) => toInt(r.vinc_ref)))];
    if (!refs.length) continue;
    const marcas = refs.map((_, i) => `$${i + 1}`).join(",");
    for (const r of await all(`SELECT id, id_projeto, cliente FROM ${tab} WHERE id IN (${marcas})`, refs))
      vinc.set(`${tab}:${toInt(r.id)}`, r);
  }
  const itens = [];
  const { datasDoServico } = require("./obras");
  for (const x of rows) {
    const proj = vinc.get(`${x.vinc_tab}:${toInt(x.vinc_ref)}`) || null;
    // Agendamento de vários dias (30/12/2026): o mesmo serviço aparece em
    // cada dia da lista; data é o primeiro dia (lista lateral/contadores
    // contam o serviço uma vez, como na aplicação antiga).
    const datas = datasDoServico(x);
    const data = datas[0] || "";
    const aberto = x.status !== "concluida";
    if (!aberto && !datas.some((d) => d.startsWith(periodo))) continue; // concluído só aparece no mês dele
    itens.push({
      id: x.id, projeto: proj ? proj.id_projeto : null,
      cliente: truthy(x.cliente) ? x.cliente : (proj ? proj.cliente : null),
      tipo: TV_TIPOS[x.tipo] || x.tipo || "Serviço", status: TV_STATUS[x.status] || x.status || "Sem status",
      data, datas, certeza: !data ? "sem_data" : (x.data_certa ? "confirmada" : "incerta"),
      responsavel: x.responsavel || null, obs: x.obs_agendamento || x.obs || x.conclusao || null, aberto,
    });
  }
  const comServico = new Set(rows.filter((r) => r.vinc_tab === "instalacao" && truthy(r.vinc_ref)).map((r) => toInt(r.vinc_ref)));
  for (const r of await all("SELECT id, id_projeto, cliente, status_projeto FROM instalacao ORDER BY id DESC")) {
    const sp = str(r.status_projeto).toUpperCase();
    if (comServico.has(toInt(r.id)) || sp === "EXECUTADO" || sp === "FINALIZADO") continue;
    itens.push({ id: `sem-${r.id}`, projeto: r.id_projeto, cliente: r.cliente, tipo: "Sem serviço cadastrado",
      status: "Sem serviço cadastrado", data: "", certeza: "sem_data", responsavel: null, obs: null, aberto: true });
  }
  // Agenda inteira do mês: compromissos, rotinas, travas e tarefas do CRM.
  for (const o of await require("./agenda").ocorrenciasTvMes(periodo)) {
    itens.push({ id: `agenda-${o.tipo}-${o.ref}-${o.data}`, projeto: null,
      cliente: o.responsavel || null, titulo: o.titulo,
      tipo: o.bloqueio ? "Agenda travada" : (o.categoria || (o.tipo === "rot" ? "Rotina" : o.tipo === "crm" ? "CRM" : "Compromisso")),
      status: o.feito ? "Feito" : "Agendado", data: str(o.data).slice(0, 10), certeza: "confirmada",
      responsavel: o.responsavel || null, hora: o.hora_ini || null, obs: o.descricao || o.obs || null, aberto: !o.feito });
  }
  itens.sort((a, b) => (a.data || "9999-99-99").localeCompare(b.data || "9999-99-99") ||
    str(a.projeto || a.cliente).localeCompare(str(b.projeto || b.cliente), "pt-BR"));
  return itens;
}

async function tvRank(modo0, periodo0) {
  const modo = modo0 === "ano" || modo0 === "year" ? "ano" : "mes";
  const periodo = modo === "ano" ? periodoAno(periodo0) : periodoMes(periodo0);
  const ano = Number(periodo.slice(0, 4));
  const vendas = (await vendasComercial(ano, null))
    .filter((v) => modo === "ano" || str(v.data).startsWith(periodo));
  const props = await propostasRank(periodo);
  const manuais = await listarTv(modo, periodo);
  const gerais = manuais.filter((m) => modo === "ano" || m.faixa === "all");
  const rows = juntarRank(vendas, props, gerais);
  const k = kpisRank(rows);
  const out = { modo, periodo, ranking: rows, kpis: k, atualizado_em: agoraRank() };
  const fat = k.faturamento;
  if (modo === "mes") {
    const mv = await metasVendedorRank(poolDb, periodo);
    comMetaRank(rows, mv, 1);
    const m = await metaRank(poolDb, periodo);
    out.meta = { meta: m, vendido: fat, pct: m !== 0 ? roundN(fat / m * 100, 1) : null };
    const dz = dezenasRank(periodo, vendas, m);
    for (const z of dz) {
      const ch = z.inicio === 21 ? "21-31" : `${z.inicio}-${z.fim}`;
      const dentro = (d) => str(d).startsWith(periodo) && z.inicio <= diaDe(d) && diaDe(d) <= z.fim;
      z.vendedores = comMetaRank(
        juntarRank(vendas.filter((v) => dentro(v.data)), props.filter((p) => dentro(p.data)),
          manuais.filter((x) => ch === x.faixa)),
        mv, 1 / 3);
    }
    out.dezenas = dz;
    out.calendario = await calendarioTvMes(periodo);
  } else {
    const metas = new Array(12).fill(0);
    const mv = new Map();
    for (let mes = 1; mes <= 12; mes++) {
      const per = `${periodo}-${mm(mes)}`;
      metas[mes - 1] = await metaRank(poolDb, per);
      for (const [k2, v] of await metasVendedorRank(poolDb, per)) {
        mv.set(k2, (mv.get(k2) || 0) + v);
      }
    }
    comMetaRank(rows, mv, 1);
    const total = metas.reduce((a, b) => a + b, 0);
    out.meta = { meta: total, vendido: fat, pct: total !== 0 ? roundN(fat / total * 100, 1) : null };
    out.meses = metas.map((metaMesValor, i) => {
      let vend = 0;
      for (const v of vendas) if (v.mes === i + 1) vend += num(v.valor);
      return { mes: i + 1, meta: metaMesValor, vendido: round2(vend) };
    });
  }
  return out;
}

async function painelRank(ctx, periodo0) {
  const periodo = periodoMes(truthy(periodo0) ? periodo0 : hojeIso());
  const ano = Number(periodo.slice(0, 4)), mes = Number(periodo.slice(5, 7));
  const rk = await ranking(ctx, ano, mes);
  const nomes = await nomesEquipe(ctx);
  const vendas = (await vendasComercial(ano, null)).filter((v) =>
    str(v.data).startsWith(periodo) && (nomes === null || nomes.has(chaveNome(v.vendedor))));
  const m = await metaRank(poolDb, periodo);
  const mv = await metasVendedorRank(poolDb, periodo);
  for (const r of rk) {
    const mmv = mv.get(chaveRank(r.vendedor)) || 0;
    r.meta = mmv !== 0 ? mmv : null;
    r.pct_meta = mmv !== 0 ? roundN(num(r.valor) / mmv * 100, 1) : null;
  }
  let vendido = 0;
  for (const v of vendas) vendido += num(v.valor);
  vendido = round2(vendido);
  const mvOrd = {};
  for (const r of await all(
    "SELECT vendedor, meta FROM ranking_metas_vendedor WHERE periodo=$1 ORDER BY vendedor", [periodo])) {
    mvOrd[str(r.vendedor)] = num(r.meta);
  }
  return {
    periodo, meta: m, vendido, pct: m !== 0 ? roundN(vendido / m * 100, 1) : null,
    dezenas: dezenasRank(periodo, vendas, m), ranking: rk, equipe: veEquipe(ctx),
    pode_editar: ctx.chefe || ctx.gestor,
    tv_mes: await listarTv("mes", periodo), tv_ano: await listarTv("ano", periodo.slice(0, 4)),
    metas_vendedor: mvOrd,
  };
}

// RankingTv.rota (crm/rank/*; sem sub-rota cai no painel, como no Java).
async function rotaRank(ctx, quem, ip, method, partes, body, q) {
  const sub = partes.length > 2 ? partes[2] : "painel";
  const p3 = partes[3] || "";
  const rid = p3 !== "" && /^\d+$/.test(p3) ? Number(p3) : null;
  if (sub === "painel" && method === "GET") return painelRank(ctx, q.periodo);
  if (sub === "meta" && method === "PUT") return salvarMetaRank(ctx, quem, ip, body);
  if (sub === "meta-vendedor" && method === "PUT") return salvarMetaVendedorRank(ctx, quem, ip, body);
  if (sub === "tv-dados") {
    if (method === "GET") {
      return listarTv(q.modo === "ano" ? "ano" : "mes", truthy(q.periodo) ? q.periodo : "");
    }
    if (method === "POST" && rid === null) return salvarTv(ctx, quem, ip, body, null);
    if (method === "PUT" && rid !== null) return salvarTv(ctx, quem, ip, body, rid);
    if (method === "DELETE" && rid !== null) return excluirTv(ctx, quem, ip, rid);
  }
  if (sub === "tv" && method === "GET") {
    return tvRank(truthy(q.modo) ? q.modo : "mes", truthy(q.periodo) ? q.periodo : hojeIso());
  }
  throw new ApiError("Rota não encontrada.");
}

// ================================================================== rotas
// VendasCrm.rota sem obras/*: crm/* e avisos/*. Retorna {tratado, valor} ou
// {tratado, arquivo:{nome, contentType, buffer}} no download de anexo.
// Conta de energia lida do PDF (28/12/2026): guarda na oportunidade e completa só o que está vazio: cidade da oportunidade,
// cadastro do cliente (cria se não houver) e UC das homologações. O nome só muda quando a pessoa confirma e o do cadastro é
// um pedaço do nome do titular ("Fulano" -> "Fulano de Tal da Silva"); proposta e contrato usam esses dados.
function nomeIncompleto(atual, completo) {
  const a = chaveNome(atual).split(" ").filter(Boolean), c = chaveNome(completo).split(" ").filter(Boolean);
  return a.length > 0 && a.length < c.length && a[0] === c[0] && a.every((p) => c.includes(p));
}
async function salvarContaEnergia(ctx, quem, ip, oportId, d0) {
  const d = asMap(d0);
  let conta;
  try { conta = limparConta(d.conta); } catch (e) { throw new ApiError(e.message); }
  const completou = [];
  await transacao(async (tx) => {
    const o = await tx.one("SELECT id, cidade, cliente_id, cliente_nome, cpf_cnpj, telefone, email, conta_energia FROM crm_oportunidades WHERE id=$1 FOR UPDATE", [oportId]);
    if (!o) throw new ApiError("Oportunidade não encontrada.");
    const cidade = !truthy(s(o.cidade).trim()) && conta.municipio ? conta.municipio : null;
    await tx.query("UPDATE crm_oportunidades SET conta_energia=$1, cidade=COALESCE($2, cidade), atualizado_em=$3 WHERE id=$4",
      [JSON.stringify(conta), cidade, agoraIso(), oportId]);
    if (cidade) completou.push("cidade da oportunidade");
    await registrarTrilha(tx, quem, ip, "conta de energia", "crm_oportunidades", oportId, lerConta(o.conta_energia), conta);
    if (d.completar_nome === true && nomeIncompleto(o.cliente_nome, conta.titular)) {
      // com cadastro ligado, o que manda é o nome do cadastro
      const c = truthy(o.cliente_id) ? await tx.one("SELECT nome FROM fiscal_tomadores WHERE id=$1 FOR UPDATE", [o.cliente_id]) : null;
      if (!c || nomeIncompleto(c.nome, conta.titular)) {
        if (c) await tx.query("UPDATE fiscal_tomadores SET nome=$1, atualizado_em=$2 WHERE id=$3", [conta.titular, agoraIso(), o.cliente_id]);
        await tx.query("UPDATE crm_oportunidades SET cliente_nome=$1 WHERE id=$2", [conta.titular, oportId]);
        await tx.query("UPDATE precificacoes SET cliente=$1 WHERE oportunidade_id=$2 AND cliente=$3", [conta.titular, oportId, o.cliente_nome]);
        await registrarTrilha(tx, quem, ip, "editar", c ? "fiscal_tomadores" : "crm_oportunidades", c ? o.cliente_id : oportId, { nome: o.cliente_nome }, { nome: conta.titular });
        o.cliente_nome = conta.titular;
        completou.push("nome completo do cliente");
      }
    }
    if (d.completar_cadastro === true && !truthy(o.cliente_id)) {
      // oportunidade sem cadastro: liga ao de mesmo nome, se houver um só; senão cria
      const iguais = (await tx.all("SELECT id, nome FROM fiscal_tomadores")).filter((c) => chaveNome(c.nome) === chaveNome(o.cliente_nome));
      if (iguais.length <= 1) {
        const n = { cliente_id: iguais.length ? iguais[0].id : null, cliente_nome: o.cliente_nome, cpf_cnpj: o.cpf_cnpj, telefone: o.telefone, email: o.email, cidade: o.cidade || cidade };
        await clienteDaOp(tx, n, quem, ip);
        await tx.query("UPDATE crm_oportunidades SET cliente_id=$1, cliente_nome=$2 WHERE id=$3", [n.cliente_id, n.cliente_nome, oportId]);
        o.cliente_id = n.cliente_id;
        completou.push(iguais.length ? "ligação com o cadastro do cliente" : "cadastro do cliente");
      }
    }
    if (d.completar_cadastro === true && truthy(o.cliente_id) && conta.logradouro) {
      const c = await tx.one("SELECT dados FROM fiscal_tomadores WHERE id=$1 FOR UPDATE", [o.cliente_id]);
      let dados = null;
      try { dados = c ? asMap(JSON.parse(s(c.dados) || "{}")) : null; } catch { /* cadastro ilegível: não mexe */ }
      const cep = soDigitos(conta.cep);
      // o endereço entra inteiro, nunca rua da conta com CEP de outro lugar
      if (dados && !s(dados.logradouro).trim() && (!soDigitos(dados.cep) || soDigitos(dados.cep) === cep)) {
        const novo = { ...dados, logradouro: conta.logradouro, numero: conta.numero, complemento: conta.complemento,
          bairro: conta.bairro, cep, municipio: conta.municipio, uf: conta.uf };
        if (s(dados.municipio).trim().toUpperCase() !== conta.municipio.toUpperCase()) delete novo.cod_municipio;
        await tx.query("UPDATE fiscal_tomadores SET dados=$1, atualizado_em=$2 WHERE id=$3", [JSON.stringify(novo), agoraIso(), o.cliente_id]);
        await registrarTrilha(tx, quem, ip, "editar", "fiscal_tomadores", o.cliente_id, dados, novo);
        completou.push("endereço do cliente");
      }
    }
    if (conta.uc) {
      const hs = await tx.all("SELECT id FROM homologacoes WHERE oportunidade_id=$1 AND COALESCE(uc,'')='' FOR UPDATE", [oportId]);
      for (const h of hs) {
        await tx.query("UPDATE homologacoes SET uc=$1, atualizado_em=now() WHERE id=$2", [conta.uc, h.id]);
        await registrarTrilha(tx, quem, ip, "alterar", "homologacoes", h.id, { uc: "" }, { uc: conta.uc });
      }
      if (hs.length) completou.push("UC da homologação");
    }
  });
  return { ok: true, completou };
}
async function rotaCrm(method, sub, body, queryParams, quem, ip, usuario) {
  const partes = String(sub || "").split("/").filter(Boolean);
  const head = partes[0] || "";
  if (head !== "crm" && head !== "avisos" && head !== "visitas") return { tratado: false };
  const ctx = contexto(usuario, quem);
  const q = queryParams || {};
  const corpo = asMap(body);
  const p1 = partes[1] || "";
  const p2 = partes[2] || "";
  const rid = p2 !== "" && /^\d+$/.test(p2) ? Number(p2) : null;
  const n = partes.length;
  const ok = (valor) => ({ tratado: true, valor });

  if (head === "crm") {
    if (p1 === "opcoes" && method === "GET") return ok(await opcoesCrm(ctx));
    if (p1 === "numeracao" && n === 2 && method === "GET") return ok(await verNumeracao(ctx));
    if (p1 === "numeracao" && n === 2 && method === "PUT") return ok(await salvarNumeracao(ctx, quem, ip, corpo));
    if (p1 === "oportunidades") {
      if (n === 2) {
        if (method === "GET") return ok(await listarOportunidades(ctx, q));
        if (method === "POST") return ok(await criarOportunidade(ctx, quem, ip, corpo));
      } else if (n === 3 && method === "GET" && p2 === "procurar") {
        return ok(await require("./crm-dados").procurar(q.q, await visao(ctx), NOMES_ETAPA));
      } else if (n === 3 && method === "GET" && p2 === "repetidos") {
        return ok(await require("./crm-dados").repetidos(q, await visao(ctx), NOMES_ETAPA));
      } else if (rid !== null && n === 3) {
        await checarOpCtx(ctx, poolDb, rid);
        if (method === "PUT") return ok(await alterarOportunidade(ctx, quem, ip, rid, corpo));
        if (method === "DELETE") return ok(await excluirOportunidade(ctx, quem, ip, rid));
        if (method === "GET") return ok(await obterOportunidade(ctx, rid));
      } else if (rid !== null && n === 4) {
        await checarOpCtx(ctx, poolDb, rid);
        const acao = partes[3];
        if (acao === "pasta" && method === "POST") return ok(await require("./pasta-proposta").garantirPasta(rid));
        if (acao === "valor" && method === "PUT") return ok(await require("./crm-valor").alterarValor({ historico, registrarTrilha, agoraIso, agoraTxt, GESTAO }, ctx, quem, ip, rid, corpo));
        if (acao === "documento" && method === "PUT") {
          await transacao((tx) => require("./crm-dados").salvarDocumento(tx, { quem, ip, registrarTrilha, agoraIso }, rid, corpo.cpf_cnpj));
          return ok(await obterOportunidade(ctx, rid));
        }
        if (acao === "id-projeto" && method === "PUT") return ok(await definirIdProjeto(ctx, quem, ip, rid, corpo));
        if (acao === "anexos" && method === "GET") return ok(await listarAnexos(rid));
        if (acao === "anexos" && method === "POST") return ok(await anexar(ctx, quem, ip, rid, corpo));
        if (acao === "conta-energia" && method === "PUT") return ok(await salvarContaEnergia(ctx, quem, ip, rid, corpo));
        if (acao === "falta-contrato" && method === "GET") return ok(await require("./contrato").faltasDoContrato(rid));
        if (acao === "simulacoes" && method === "GET") return ok(await simulacoes(rid));
        if (acao === "vincular-orcamento" && method === "POST") return ok(await vincularOrcamento(quem, ip, rid, corpo));
        if (acao === "atividades" && method === "GET") return ok(await atividades(rid));
        if (acao === "atividades" && method === "POST") return ok(await criarAtividade(ctx, rid, corpo));
        if (acao === "linha" && method === "GET") return ok(await linhaDoTempo(rid));
        if (acao === "vender" && method === "POST") return ok(await registrarVenda(ctx, quem, ip, rid, corpo));
        if (acao === "pedir-financeiro" && method === "POST") return ok(await pedirFinanceiro(ctx, rid, corpo));
      }
    }
    if (p1 === "atividades" && rid !== null && method === "PUT") {
      const a = await linha(poolDb, "crm_atividades", rid);
      if (!(truthy(a.responsavel_id) && await naEquipe(ctx, a.responsavel_id))) {
        await checarOpCtx(ctx, poolDb, a.oportunidade_id);
      }
      return ok(await concluirAtividadeCtx(rid, corpo));
    }
    if (p1 === "anexos" && rid !== null && n === 3) {
      const anexo = await linha(poolDb, "crm_anexos", rid);
      await checarOpCtx(ctx, poolDb, anexo.oportunidade_id);
      if (method === "GET") return { tratado: true, arquivo: await baixarAnexo(rid) };
      if (method === "DELETE") return ok(await excluirAnexo(quem, ip, rid));
    }
    if (p1 === "vendas" && method === "GET") {
      return ok(rid !== null ? await obterVenda(ctx, rid) : await listarVendas(ctx, q));
    }
    if (p1 === "rank") return ok(await rotaRank(ctx, quem, ip, method, partes, corpo, q));
    if (p1 === "ranking" && method === "GET") {
      return ok(await ranking(ctx,
        truthy(q.ano) ? toInt(q.ano) : Number(hojeIso().slice(0, 4)),
        truthy(q.mes) ? toInt(q.mes) : 0));
    }
  }
  if (head === "visitas") {
    const r = await require("./visitas").rotaVisitas(method, partes, corpo, ctx, quem, ip);
    if (r) return { tratado: true, ...r };
  }
  if (head === "avisos") {
    const aid = p1 !== "" && /^\d+$/.test(p1) ? Number(p1) : null;
    if (method === "GET" && aid === null) return ok(await listarAvisos(q));
    if (method === "POST" && aid === null) return ok(await criarAviso(ctx, corpo));
    if (method === "PUT" && aid !== null) return ok(await resolverAviso(ctx, aid, corpo));
  }
  throw new ApiError("Rota não encontrada.", 404);
}

module.exports = {
  rotaCrm, concluirAtividade,
  interno: { agoraIso, historico, registrarTrilha, horaAgenda, linha, anexar, baixarAnexo }, // usado por visitas.js
  // compartilhado com obras/agenda (no Java, mesma classe VendasCrm/Agenda):
  checarOp, painelObras,
  mudarStatusObra: (body, quem, ip, usuario) => mudarStatusObra(contexto(usuario, quem), quem, ip, body),
  montarId: (sigla, dataIso) => montarId(poolDb, sigla, dataIso),
  numeroProposta, numeroPropostaModelo, idDaOportunidade,
  opcoesCrm: (usuario, quem) => opcoesCrm(contexto(usuario, quem)),
  vendedoresCrm, horaAgenda, checarTravaAgenda: (data, hora) => checarTravaAgenda(poolDb, data, hora),
  pessoasAgenda: (usuario, soEquipe) => pessoasAgenda(contexto(usuario), soEquipe),
  ETAPAS, NOMES_ETAPA, TIPOS_CRM: TIPOS, SETORES, SETORES_AVISO, GESTAO,
};
