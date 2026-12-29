"use strict";
// Cadastros e parâmetros: porte de base/Params.java, fin/FinRotas.cadastros e
// fin/Categorias.java, com o mesmo contrato JSON do Java.
const { query, one, all, transacao } = require("../core/database");
const { ApiError } = require("../core/auth-util");
const { truthy, ou, s, str, num, toFloat, idDaRota, asList, asMap } = require("./_util");

const CHAVES = ["empresa", "ano", "mes_fechamento", "regime", "margem_minima",
  "custo_interno_modulo", "estoque_inicial", "valor_modulo_terceirizado", "wp_modulo", "empresa_conta_azul", "iss_aliquota",
  "colaboradores", "saldo_inicial_caixa", "tolerancia_dias", "empresa_padrao_abas", "pis_cofins_modo", "auto_kit", "auto_comissao",
  "auto_iss", "comissao_aliquota", "inadimplencia_dias", "pdd_dias", "folha_fgts_pct", "folha_jornada_horas",
  "folha_meio_periodo_horas", "folha_horas_mes", "folha_horas_mes_clt", "folha_tolerancia_atraso_min", "folha_adicional_extra_pct",
  "folha_adicional_domingo_pct", "folha_adicional_extra_clt_pct", "folha_inss_iluminar_pct", "folha_inss_lumeris_pct",
  "folha_provisoes", "folha_dia_adiantamento", "folha_dia_saldo", "folha_dia_util_salario", "folha_dia_fechamento_flash",
  "folha_dia_cooperados", "folha_dia_encargos", "saldo_inicial_iluminar", "saldo_inicial_lumeris", "auto_seguradora",
  "impostos_reais_desde", "vendedores", "fluxo_reserva_meses", "meta_vendas_mes", "bonus_decendio_valor", "bonus_mensal_pct",
  "bonus_trimestre_pct", "bonus_semestre_pct", "bonus_anual_pct", "bonus_parcial_minimo", "bonus_parcial_fator",
  "vendedores_sem_bonus", "lr_depreciacao_mensal", "lr_prejuizo_saldo", "lr_prejuizo_desde"];
const NUM = ["margem_minima", "custo_interno_modulo", "estoque_inicial", "valor_modulo_terceirizado",
  "wp_modulo", "iss_aliquota", "colaboradores", "saldo_inicial_caixa", "comissao_aliquota", "saldo_inicial_iluminar",
  "saldo_inicial_lumeris", "inadimplencia_dias", "pdd_dias"];

const INDICADORES_MENSAIS = [
  ["estoque_saldo", "Saldo de estoque (fim do mês)", "R$"],
  ["estoque_saidas", "Requisição do mês (material baixado para obras)", "R$"],
  ["estoque_entradas", "Entradas de estoque no mês (compras)", "R$"],
  ["caixa_saldo", "Saldo de caixa e aplicações (fim do mês)", "R$"],
  ["headcount", "Colaboradores (headcount)", "nº"],
];
const INDICADORES_GERAIS = ["estoque_saldo", "estoque_saidas", "estoque_entradas"];

// fin/ContasBase.CATEGORIA_CODIGO: lista fixa antiga; a tabela categorias vale sobre ela.
const CATEGORIA_CODIGO_FIXO = {
  "KIT Fotovoltaico": 14, "Materiais Aplicados na Prestação de Serviços": 15, "Fretes pagos": 19,
  "Honorários - Instaladores Terceirizados": 20, "CREA / ART / Taxas Técnicas": 21,
  "Comissões de Vendedores": 28, "Marketing e Publicidade": 29, "ISS sobre Faturamento": 9,
  "Aluguel": 36, "Energia Elétrica": 37, "Telefonia e Internet": 37, "Telefonia Móvel": 37,
  "Seguros de Veículos": 40, "Materiais de Escritório": 41, "Água e Saneamento": 48,
  "Tarifas Bancárias": 57,
};

const ehSimples = (regime) => s(regime).trim().toLowerCase().startsWith("simples");

// Params.get: valores crus + numéricos convertidos + _pis/_simples das empresas.
// _notas = impostos reais de cada projeto, das notas emitidas; _regras_com vem do módulo comercial
// (Fase 7), como o gancho Params.regrasComerciais do Java.
async function paramsGet() {
  const out = {};
  for (const r of await all("SELECT chave, valor FROM params")) out[r.chave] = r.valor;
  const raw = { ...out };
  for (const k of NUM) {
    try { out[k] = toFloat(ou(raw[k] === undefined ? 0 : raw[k], 0)); } catch { out[k] = 0; }
  }
  for (const k of ["ano", "mes_fechamento", "tolerancia_dias"]) {
    try { out[k] = Math.trunc(toFloat(ou(raw[k] === undefined ? 0 : raw[k], 0))); } catch { out[k] = 0; }
  }
  const planilha = (raw.pis_cofins_modo === undefined ? "planilha" : raw.pis_cofins_modo) === "planilha";
  const pis = {};
  const simples = [];
  try {
    for (const e of await all("SELECT * FROM empresas")) {
      if (ehSimples(e.regime)) {
        simples.push(e.nome);
        let efetiva = 0;
        try {
          const r = await one("SELECT dados FROM fiscal_empresas WHERE empresa=$1", [e.nome]);
          let d = {};
          try { d = r ? JSON.parse(r.dados || "{}") : {}; } catch { d = {}; }
          efetiva = toFloat(ou(d.nfse_p_tot_trib_sn, 0)) / 100;
        } catch { efetiva = 0; }
        pis[str(e.nome)] = efetiva !== 0 ? efetiva : toFloat(ou(e.aliq_simples, 0));
      } else {
        const a = toFloat(ou(e.aliq_pis_cofins, 0));
        pis[str(e.nome)] = planilha || truthy(e.estimar_pis_cofins) ? (a !== 0 ? a : 0.0925) : 0;
      }
    }
  } catch { /* tabela ainda não existe */ }
  out._pis = pis;
  out._simples = simples;
  out._regras_com = await require("./comercial").regrasParams();
  out._notas = await require("./fiscal").impostosPorProjeto();
  return out;
}
// Params.tela: sem os impostos internos por projeto (_notas nunca entra aqui).
async function paramsTela() {
  const { _notas, ...out } = await paramsGet();
  return out;
}

async function paramsSet(valores) {
  await transacao(async (ctx) => {
    for (const [k, v] of Object.entries(valores)) {
      if (k.startsWith("_")) continue;
      await ctx.query(
        "INSERT INTO params (chave, valor) VALUES ($1,$2) ON CONFLICT (chave) DO UPDATE SET valor=excluded.valor",
        [k, str(v)]
      );
    }
  });
}

async function dadosMensais(ano) {
  const out = {};
  for (const [chave] of INDICADORES_MENSAIS) {
    const m = {};
    for (const emp of INDICADORES_GERAIS.includes(chave) ? ["GERAL"] : ["ILUMINAR", "LUMERIS"]) {
      m[emp] = Array(12).fill(null);
    }
    out[chave] = m;
  }
  for (const r of await all("SELECT mes, indicador, empresa, valor FROM dados_mensais WHERE ano=$1", [ano])) {
    const ind = out[r.indicador];
    if (ind && Object.prototype.hasOwnProperty.call(ind, r.empresa) && r.mes >= 1 && r.mes <= 12) {
      ind[r.empresa][r.mes - 1] = r.valor;
    }
  }
  return out;
}

async function setDadosMensais(ano, dados) {
  await transacao(async (ctx) => {
    for (const [ind, porEmp0] of Object.entries(asMap(dados))) {
      if (!INDICADORES_MENSAIS.some(([c]) => c === ind)) continue;
      const validas = INDICADORES_GERAIS.includes(ind) ? ["GERAL"] : ["ILUMINAR", "LUMERIS"];
      for (const [emp, vals0] of Object.entries(asMap(porEmp0))) {
        if (!validas.includes(emp)) continue;
        const vals = asList(vals0);
        for (let m = 1; m <= Math.min(12, vals.length); m++) {
          const v0 = vals[m - 1];
          let v;
          try { v = v0 === null || v0 === undefined || v0 === "" ? null : toFloat(v0); } catch { v = null; }
          if (v !== null && !Number.isFinite(v)) v = null;
          if (v === null) {
            await ctx.query("DELETE FROM dados_mensais WHERE ano=$1 AND mes=$2 AND indicador=$3 AND empresa=$4",
              [ano, m, ind, emp]);
          } else {
            await ctx.query(
              "INSERT INTO dados_mensais (ano, mes, indicador, empresa, valor) VALUES ($1,$2,$3,$4,$5) " +
              "ON CONFLICT (ano,mes,indicador,empresa) DO UPDATE SET valor=excluded.valor",
              [ano, m, ind, emp, v]
            );
          }
        }
      }
    }
  });
}

async function categoriaCodigo() {
  const out = { ...CATEGORIA_CODIGO_FIXO };
  for (const r of await all("SELECT nome, codigo FROM categorias WHERE codigo IS NOT NULL")) {
    out[str(r.nome)] = r.codigo;
  }
  return out;
}

// Trilha dentro da mesma transação (base/Trilha.registrar), com antes/depois
// reduzidos ao que mudou; sem mudança, não grava.
async function registrarTrilha(ctx, quem, ip, acao, tabela, ref, antes, depois) {
  let a = antes, d = depois;
  if (a && d) {
    const chaves = new Set([...Object.keys(a), ...Object.keys(d)]);
    const na = {}, nd = {};
    for (const k of chaves) {
      const va = a[k] === undefined ? null : a[k];
      const vd = d[k] === undefined ? null : d[k];
      const iguais = typeof va === "number" && typeof vd === "number" ? va === vd : va === vd;
      if (!iguais) { na[k] = va; nd[k] = vd; }
    }
    if (Object.keys(na).length === 0) return;
    a = na; d = nd;
  }
  const agora = new Date();
  const p = (n) => String(n).padStart(2, "0");
  const quando = `${agora.getFullYear()}-${p(agora.getMonth() + 1)}-${p(agora.getDate())}T${p(agora.getHours())}:${p(agora.getMinutes())}:${p(agora.getSeconds())}`;
  await ctx.query(
    "INSERT INTO trilha (quando, papel, ip, acao, tabela, ref, antes, depois) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
    [quando, quem || null, ip || null, acao, tabela, ref === null || ref === undefined ? null : str(ref),
     a ? JSON.stringify(a) : null, d ? JSON.stringify(d) : null]
  );
}

// ------------------------------------------------------------------ categorias
const limpo = (nome) => s(nome).trim().split(/\s+/).filter(Boolean).join(" ");

async function codigoOk(ctx, codigo) {
  if (codigo === null || codigo === undefined || codigo === "") return null;
  let c;
  try {
    const t = String(codigo).trim();
    if (!/^[+-]?\d+$/.test(t) && typeof codigo !== "number") throw new Error("x");
    c = Math.trunc(Number(codigo));
    if (!Number.isFinite(c)) throw new Error("x");
  } catch { throw new ApiError("Linha da DRE inválida."); }
  if (!(await ctx.one("SELECT 1 AS ok FROM plano_contas WHERE codigo=$1", [c]))) {
    throw new ApiError("Linha da DRE inválida.");
  }
  return c;
}

async function listarSub() {
  const uso = {};
  for (const r of await all("SELECT categoria AS n, COUNT(*) AS q FROM custos WHERE categoria IS NOT NULL GROUP BY categoria")) {
    uso[r.n] = r.q;
  }
  const out = [];
  for (const r of await all("SELECT nome, codigo FROM categorias ORDER BY lower(nome)")) {
    out.push({ nome: r.nome, codigo: r.codigo, lancamentos: uso[r.nome] === undefined ? 0 : uso[r.nome] });
  }
  return out;
}

async function criarSub(quem, ip, nome0, codigo) {
  const nome = limpo(nome0);
  if (!nome) throw new ApiError("Informe o nome da subcategoria.");
  await transacao(async (ctx) => {
    const cod = await codigoOk(ctx, codigo);
    if (await ctx.one("SELECT 1 AS ok FROM categorias WHERE lower(nome)=lower($1)", [nome])) {
      throw new ApiError("Já existe uma subcategoria com esse nome.");
    }
    if (await ctx.one("SELECT 1 AS ok FROM plano_contas WHERE lower(nome)=lower($1)", [nome])) {
      throw new ApiError("Esse nome já é de uma linha da DRE. Use um nome diferente para a subcategoria.");
    }
    await ctx.query("INSERT INTO categorias (nome, codigo) VALUES ($1,$2)", [nome, cod]);
    await registrarTrilha(ctx, quem, ip, "criar subcategoria", "categorias", nome, null, { nome, codigo: cod });
  });
}

async function editarSub(quem, ip, nome0, dados) {
  const nome = limpo(nome0);
  const n1 = limpo(dados.nome);
  const novo = n1 || nome;
  await transacao(async (ctx) => {
    const r = await ctx.one("SELECT nome, codigo FROM categorias WHERE nome=$1", [nome]);
    if (!r) throw new ApiError("Subcategoria não encontrada.");
    const cod = "codigo" in dados ? await codigoOk(ctx, dados.codigo) : r.codigo;
    let n = 0;
    if (novo !== nome) {
      if (await ctx.one("SELECT 1 AS ok FROM categorias WHERE lower(nome)=lower($1) AND nome<>$2", [novo, nome])) {
        throw new ApiError("Já existe uma subcategoria com esse nome.");
      }
      if (await ctx.one("SELECT 1 AS ok FROM plano_contas WHERE lower(nome)=lower($1)", [novo])) {
        throw new ApiError("Esse nome já é de uma linha da DRE. Use um nome diferente para a subcategoria.");
      }
      for (const t of ["custos", "lancamentos", "depara_extrato"]) {
        n += (await ctx.query(`UPDATE ${t} SET categoria=$1 WHERE categoria=$2`, [novo, nome])).rowCount;
      }
    }
    await ctx.query("UPDATE categorias SET nome=$1, codigo=$2 WHERE nome=$3", [novo, cod, nome]);
    await registrarTrilha(ctx, quem, ip, "editar subcategoria", "categorias", nome,
      { nome, codigo: r.codigo }, { nome: novo, codigo: cod, lancamentos: n });
  });
}

async function excluirSub(quem, ip, nome) {
  await transacao(async (ctx) => {
    const r = await ctx.one("SELECT nome, codigo FROM categorias WHERE nome=$1", [nome]);
    if (!r) throw new ApiError("Subcategoria não encontrada.");
    await ctx.query("DELETE FROM categorias WHERE nome=$1", [nome]);
    await registrarTrilha(ctx, quem, ip, "excluir subcategoria", "categorias", nome,
      { nome, codigo: r.codigo }, null);
  });
}

// ------------------------------------------------------------------ despacho
// Retorna {tratado, valor}: tratado=false deixa o index seguir para o 501.
async function rotaCadastros(method, sub, body, queryParams, quem, ip) {
  const partes = sub.split("/");
  const head = partes[0];

  if (head === "params") {
    if (method === "PUT") {
      const v = {};
      for (const [k, val] of Object.entries(body)) if (CHAVES.includes(k)) v[k] = val;
      await paramsSet(v);
    }
    return { tratado: true, valor: await paramsTela() };
  }

  if (head === "dados-mensais") {
    const params = await paramsGet();
    let ano = Math.trunc(Number(ou(queryParams.ano, params.ano)) || 0);
    if (method === "PUT") {
      ano = Math.trunc(Number(ou(body.ano, ano)) || 0);
      await setDadosMensais(ano, asMap(ou(body.dados, {})));
    }
    return {
      tratado: true,
      valor: {
        ano,
        dados: await dadosMensais(ano),
        indicadores: INDICADORES_MENSAIS.map(([chave, nome, unidade]) => ({ chave, nome, unidade })),
      },
    };
  }

  // FinRotas.cadastros: plano/:codigo (PUT), empresas (PUT), categorias, depara.
  if (head === "plano" && method === "PUT" && partes.length === 2) {
    const codigo = idDaRota(partes[1]);
    await query("UPDATE plano_contas SET natureza=$1 WHERE codigo=$2",
      [body.natureza === undefined ? null : body.natureza, codigo]);
    return { tratado: true, valor: { ok: true } };
  }
  if (head === "empresas" && method === "PUT") {
    await transacao(async (ctx) => {
      for (const o of asList(body.empresas || [])) {
        const e = asMap(o);
        await ctx.query(
          "UPDATE empresas SET regime=$1, estimar_pis_cofins=$2, aliq_pis_cofins=$3, aliq_simples=$4 WHERE nome=$5",
          [e.regime === undefined ? null : e.regime, truthy(e.estimar_pis_cofins) ? 1 : 0,
           num(e.aliq_pis_cofins), num(e.aliq_simples), e.nome === undefined ? null : e.nome]
        );
      }
    });
    return { tratado: true, valor: { ok: true } };
  }
  if (head === "categorias") {
    if (method === "POST") await criarSub(quem, ip, body.nome, body.codigo);
    else if (method === "PUT" && partes.length > 1) await editarSub(quem, ip, partes.slice(1).join("/"), body);
    else if (method === "DELETE" && partes.length > 1) await excluirSub(quem, ip, partes.slice(1).join("/"));
    return { tratado: true, valor: await listarSub() };
  }
  if (head === "depara") {
    if (method === "POST") {
      await query("INSERT INTO depara_extrato (palavra, categoria) VALUES ($1,$2)",
        [s(body.palavra).trim(), body.categoria === undefined ? null : body.categoria]);
    } else if (method === "DELETE" && partes.length > 1) {
      await query("DELETE FROM depara_extrato WHERE id=$1", [idDaRota(partes[1])]);
    }
    return { tratado: true, valor: await all("SELECT * FROM depara_extrato ORDER BY id") };
  }

  return { tratado: false };
}

module.exports = { rotaCadastros, paramsGet, paramsTela, categoriaCodigo, CHAVES };
