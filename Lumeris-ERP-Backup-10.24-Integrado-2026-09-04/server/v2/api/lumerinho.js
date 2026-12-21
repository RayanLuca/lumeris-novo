"use strict";
/* Lumerinho Agente (fases 1 e 2 do plano em
 * workspace/lumerinho-agente/PLANO-LUMERINHO-AGENTE.md).
 *
 * O Lumerinho deixa de ser só o chatbot de status do kit e vira agente
 * de ação dentro do ERP:
 *  - Fase 1: consultas rápidas por módulo + alertas do dia (só leitura).
 *  - Fase 2: lançamentos simples com CONFIRMAÇÃO antes de gravar
 *    (lead, conta a pagar/receber, entrada de estoque, compromisso de
 *    agenda, presença). Nada grava no primeiro comando: ele devolve um
 *    resumo + token; a gravação só acontece em POST lumerinho/confirmar.
 *
 * Travas (inegociáveis):
 *  - Permissão herdada: cada intenção exige a mesma aba/rota que a tela
 *    exige (auth-util.usuarioPode sobre a rota real da escrita).
 *  - Nunca emite nota, gera boleto, paga/baixa conta, mexe em folha,
 *    salário, dado bancário ou apaga registro: intenção bloqueada com
 *    explicação, mesmo para administrador.
 *  - Toda ação (consulta, proposta, confirmação, recusa, bloqueio) fica
 *    registrada em lumerinho_acoes (migração 007): quem pediu, comando
 *    original, intenção, resumo e resultado.
 *  - Escrita chama as MESMAS rotas que as telas usam (crm, financeiro,
 *    estoque, agenda, pessoas), sem duplicar regra de negócio.
 *  - Interpretação: modo local por regras (sem chave) sempre; se houver
 *    MODEL_API_KEY no servidor, comando não reconhecido pode ser
 *    classificado pela IA (chave só no servidor, nunca no navegador) e
 *    cai nas mesmas intenções/travas. Sem chave, responde com exemplos.
 */
const crypto = require("crypto");
const { query, one, all } = require("../core/database");
const { ApiError, usuarioPode } = require("../core/auth-util");
const crm = require("./crm");
const financeiro = require("./financeiro");
const estoque = require("./estoque");
const agenda = require("./agenda");
const pessoas = require("./pessoas");

// ------------------------------------------------------------------ util
const norm = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "")
  .toLowerCase().replace(/\s+/g, " ").trim();
const hoje = () => new Date().toISOString().slice(0, 10);
const somaDias = (iso, n) => {
  const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const brl = (v) => "R$ " + Number(v || 0).toLocaleString("pt-BR",
  { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBr = (iso) => (iso && /^\d{4}-\d{2}-\d{2}/.test(String(iso)))
  ? String(iso).slice(8, 10) + "/" + String(iso).slice(5, 7) + "/" + String(iso).slice(0, 4)
  : String(iso || "");
function valorDe(texto) {
  const m = String(texto).match(/r\$\s*([\d.,]+)|([\d]{1,3}(?:\.\d{3})*(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)\s*(?:reais)?/i);
  if (!m) return null;
  const bruto = (m[1] || m[2] || "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".");
  const v = Number(bruto);
  return Number.isFinite(v) && v > 0 ? v : null;
}
const DIAS_SEMANA = { domingo: 0, segunda: 1, terca: 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6 };
function dataDe(textoNorm) {
  const t = textoNorm;
  const iso = t.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const br = t.match(/(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?/);
  if (br) {
    const ano = br[3] ? (br[3].length === 2 ? "20" + br[3] : br[3]) : hoje().slice(0, 4);
    return `${ano}-${br[2].padStart(2, "0")}-${br[1].padStart(2, "0")}`;
  }
  if (/\bhoje\b/.test(t)) return hoje();
  if (/\bamanha\b/.test(t)) return somaDias(hoje(), 1);
  for (const [nome, dow] of Object.entries(DIAS_SEMANA)) {
    if (new RegExp(`\\b${nome}\\b`).test(t)) {
      let d = somaDias(hoje(), 1);
      while (new Date(d + "T12:00:00Z").getUTCDay() !== dow) d = somaDias(d, 1);
      return d;
    }
  }
  const dia = t.match(/\bdia\s+(\d{1,2})\b/);
  if (dia) {
    const base = hoje();
    let cand = `${base.slice(0, 8)}${dia[1].padStart(2, "0")}`;
    if (cand < base) {
      const d = new Date(base + "T12:00:00Z"); d.setUTCMonth(d.getUTCMonth() + 1);
      cand = d.toISOString().slice(0, 8) + dia[1].padStart(2, "0");
    }
    return cand;
  }
  return null;
}
function horaDe(textoNorm) {
  const m = textoNorm.match(/\b(?:as\s+)?(\d{1,2})(?::|h)(\d{2})?\b/);
  if (!m) return null;
  const h = Number(m[1]); if (h > 23) return null;
  return `${String(h).padStart(2, "0")}:${m[2] || "00"}`;
}

// ------------------------------------------------------- interpretação
/* Intenções bloqueadas vêm PRIMEIRO: nem administrador executa por comando. */
const BLOQUEIOS = [
  [/\b(emitir|emite|emissao)\b.*\b(nota|nf|nfe|nfse)\b|\bnota fiscal\b.*\bemit/, "Emitir nota fiscal"],
  [/\b(gerar|gera|emitir)\b.*\bboleto\b/, "Gerar boleto"],
  [/\b(pagar|paga|baixar|baixa|quitar)\b.*\b(conta|titulo|parcela|boleto)\b/, "Pagar/baixar conta"],
  [/\b(folha|salario|holerite|adiantamento)\b/, "Folha/salário"],
  [/\b(apagar|apaga|excluir|exclui|deletar|remover)\b/, "Apagar registro"],
  [/\b(pix|transferir|transferencia|dado bancario|conta bancaria)\b/, "Movimentação/dado bancário"],
];
const AJUDA = [
  "Posso consultar e lançar com confirmação. Exemplos:",
  "• \"alertas do dia\" / \"quais contas vencem essa semana?\"",
  "• \"quais leads estão sem retorno?\" / \"o que está abaixo do mínimo no estoque?\"",
  "• \"cadastra o lead João Silva, conta de R$ 800, Sorocaba\"",
  "• \"lança conta de energia de R$ 450 vencendo dia 25\"",
  "• \"entrada de 1000 m de cabo solar, NF 9537, fornecedor Reicon\"",
  "• \"marca instalação do cliente Y quinta às 9h\"",
  "• \"registra presença do Eduardo hoje\"",
].join("\n");

function interpretar(textoOriginal) {
  const original = String(textoOriginal || "").trim();
  const t = norm(original);
  if (!t) return { intencao: "ajuda" };
  for (const [re, rotulo] of BLOQUEIOS) {
    if (re.test(t)) return { intencao: "bloqueado", rotulo };
  }
  if (/^(ajuda|help|o que voce (faz|pode)|comandos)\b/.test(t)) return { intencao: "ajuda" };
  if (/\balertas?\b/.test(t) || /\bresumo do dia\b/.test(t)) return { intencao: "alertas" };

  // ---- escritas (fase 2) ----
  let m = original.match(/cadastra(?:r)?\s+(?:o\s+)?lead\s+(.+)/i);
  if (m) {
    const resto = m[1];
    const nome = resto.split(/,| conta de| whatsapp| telefone| cidade/i)[0].trim();
    const cidade = (resto.match(/,\s*([A-Za-zÀ-ÿ ]+?)\s*$/) || [])[1];
    const tel = (resto.match(/(\(?\d{2}\)?\s?9?\d{4}[- ]?\d{4})/) || [])[1];
    return { intencao: "criar_lead", params: {
      cliente_nome: nome, cidade: cidade ? cidade.trim() : null,
      telefone: tel || null, conta_luz: valorDe(resto) } };
  }
  m = t.match(/\b(?:lanca|lancar|cria|criar|registra|registrar)\b.*\bconta\b.*\b(pagar|receber)?\b/);
  if (m && /\bconta\b/.test(t)) {
    const tipo = /\breceber\b/.test(t) ? "Receber" : "Pagar";
    const desc = (original.match(/conta\s+(?:a\s+(?:pagar|receber)\s+)?(?:de\s+)?(.+?)(?:\s+de\s+r\$|\s+r\$|\s+vencendo|\s+para\s+dia|\s+dia\s+\d|$)/i) || [])[1];
    return { intencao: "criar_conta", params: {
      tipo, fornecedor_cliente: desc ? desc.trim() : null,
      valor: valorDe(original), vencimento: dataDe(t) } };
  }
  if (/\bentrada\b/.test(t) && /\b(estoque|nf|fornecedor)\b/.test(t) || /^entrada de\b/.test(t)) {
    const qtd = (t.match(/entrada de\s+([\d.,]+)\s*([a-z]{1,3})?\s*(?:de\s+)?(.+?)(?:,|\s+nf\b|\s+fornecedor\b|$)/) || []);
    const nf = (original.match(/\bNF\s*[:#]?\s*([\w./-]+)/i) || [])[1];
    const forn = (original.match(/fornecedor\s+(.+?)\s*$/i) || [])[1];
    return { intencao: "entrada_estoque", params: {
      qtd: qtd[1] ? Number(qtd[1].replace(/\./g, "").replace(",", ".")) : null,
      unidade: qtd[2] || null, item: qtd[3] ? qtd[3].trim() : null,
      nf: nf || null, fornecedor: forn ? forn.trim() : null,
      preco_unit: null } };
  }
  if (/\b(marca|marcar|agenda|agendar|cria|criar)\b/.test(t) &&
      /\b(instalacao|reuniao|visita|compromisso|entrega|manutencao|vistoria)\b/.test(t)) {
    const titulo = original.replace(/^(marca|marcar|agenda|agendar|cria|criar)\s+/i, "")
      .replace(/\s+(segunda|terca|terça|quarta|quinta|sexta|sabado|sábado|domingo|hoje|amanhã|amanha)\b.*$/i, "")
      .replace(/\s+às?\s+\d{1,2}(:|h)\d{0,2}.*$/i, "").trim();
    return { intencao: "criar_compromisso", params: {
      titulo: titulo || "Compromisso", data: dataDe(t), hora_ini: horaDe(t) } };
  }
  m = original.match(/registra(?:r)?\s+presen[çc]a\s+(?:do|da|de)\s+(.+?)(?:\s+hoje|\s+ontem|\s+dia\s+\d.*)?$/i);
  if (m) return { intencao: "marcar_presenca", params: {
    nome: m[1].trim(), data: dataDe(t) || hoje() } };

  // ---- consultas (fase 1) ----
  if (/\bcontas?\b/.test(t) && /\b(venc|semana|hoje|amanha)\b/.test(t))
    return { intencao: "contas_vencendo" };
  if (/\binadimplen/.test(t) || /\b(atrasad|vencid).*\b(conta|receber|cliente)/.test(t))
    return { intencao: "inadimplentes" };
  if (/\bleads?\b/.test(t) && /\b(parad|sem retorno|retorno|abert)/.test(t))
    return { intencao: "leads_parados" };
  if (/\b(vend|ranking)\b/.test(t)) return { intencao: "vendas_mes" };
  if (/\bestoque\b/.test(t) && /\b(minimo|abaixo|comprar|reposicao|faltando)\b/.test(t))
    return { intencao: "estoque_minimo" };
  m = t.match(/\b(?:quanto (?:tenho|tem)|saldo)\b.*?\bde\s+(.+?)\??$/);
  if (m) return { intencao: "estoque_item", params: { item: m[1].trim() } };
  if (/\b(agenda|compromissos?|hoje)\b/.test(t) && /\b(agenda|compromisso|tem hoje|o que tem)\b/.test(t))
    return { intencao: "agenda_hoje" };
  if (/\bobras?\b/.test(t)) return { intencao: "obras_andamento" };
  if (/\b(faltou|faltaram|faltas?)\b/.test(t)) return { intencao: "faltas_semana" };
  if (/\baso\b/.test(t)) return { intencao: "aso_vencendo" };
  if (/\b(notas?|fiscal)\b/.test(t) && /\b(falta|pendent|emitir|sem nota)\b/.test(t))
    return { intencao: "fiscal_pendente" };
  if (/\b(como fechou|resumo|fechamento)\b.*\bmes\b/.test(t) || /\bresumo do mes\b/.test(t))
    return { intencao: "resumo_mes" };
  return { intencao: "desconhecido" };
}

/* Modo IA (opcional): só classifica comando não reconhecido nas MESMAS
 * intenções; chave exclusivamente no servidor (MODEL_API_KEY). Qualquer
 * falha volta para a resposta local com exemplos. */
async function classificarComIA(texto) {
  const chave = process.env.MODEL_API_KEY;
  if (!chave) return null;
  try {
    const r = await fetch("https://api.meta.ai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${chave}` },
      body: JSON.stringify({
        model: process.env.MODEL_NAME || "muse-spark-1.3",
        messages: [
          { role: "system", content: "Classifique o comando do ERP numa intenção e responda SÓ JSON {\"intencao\":\"...\",\"params\":{}}. Intenções: alertas, contas_vencendo, inadimplentes, leads_parados, vendas_mes, estoque_minimo, estoque_item, agenda_hoje, obras_andamento, faltas_semana, aso_vencendo, fiscal_pendente, resumo_mes, criar_lead, criar_conta, entrada_estoque, criar_compromisso, marcar_presenca, desconhecido. Nunca sugira emitir nota, boleto, pagar, folha ou apagar: use desconhecido." },
          { role: "user", content: String(texto).slice(0, 500) },
        ],
        temperature: 0,
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) return null;
    const j = await r.json();
    const conteudo = j && j.choices && j.choices[0] && j.choices[0].message
      ? j.choices[0].message.content : "";
    const parsed = JSON.parse(String(conteudo).replace(/```json|```/g, "").trim());
    const validas = ["alertas","contas_vencendo","inadimplentes","leads_parados","vendas_mes",
      "estoque_minimo","estoque_item","agenda_hoje","obras_andamento","faltas_semana",
      "aso_vencendo","fiscal_pendente","resumo_mes","criar_lead","criar_conta",
      "entrada_estoque","criar_compromisso","marcar_presenca"];
    if (!validas.includes(parsed.intencao)) return null;
    return { intencao: parsed.intencao, params: parsed.params || {}, via_ia: true };
  } catch { return null; }
}

// ------------------------------------------------------------- auditoria
async function garantirTabela() {
  await query(`CREATE TABLE IF NOT EXISTS lumerinho_acoes (
    id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
    token text UNIQUE, usuario_id bigint, usuario text, comando text,
    intencao text, status text, resumo text, payload text, resultado text,
    criado_em text, confirmado_em text)`);
}
async function auditar(usuario, comando, intencao, status, resumo, payload, token) {
  await garantirTabela();
  const r = await one(
    `INSERT INTO lumerinho_acoes (token, usuario_id, usuario, comando, intencao, status, resumo, payload, criado_em)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
    [token || null, usuario && usuario.id ? Number(usuario.id) : null,
     usuario ? (usuario.usuario || usuario.nome || "") : "",
     String(comando || "").slice(0, 500), intencao, status,
     String(resumo || "").slice(0, 1000),
     payload ? JSON.stringify(payload) : null, new Date().toISOString()]);
  return r.id;
}

// ------------------------------------------------------------ permissões
const temAba = (usuario, abas) => usuario && (usuario.tipo === "admin" ||
  abas.some((a) => (usuario.abas || []).includes(a)));
function exigirAba(usuario, abas, rotulo) {
  if (!temAba(usuario, abas)) {
    throw new ApiError(`Você não tem acesso a ${rotulo} — o Lumerinho só enxerga o que o seu usuário enxerga nas telas.`, 403);
  }
}
async function exigirRota(usuario, method, sub, body) {
  if (usuario && usuario.tipo === "admin") return;
  if (!(await usuarioPode(usuario, method, sub, body || {}, {}))) {
    throw new ApiError("Seu usuário não tem permissão para essa ação nas telas, então o Lumerinho também não faz.", 403);
  }
}

// --------------------------------------------------------------- consultas
/* Contas abertas até +7 dias, separadas em VENCIDAS (< hoje) e
 * VENCENDO nos próximos 7 dias (hoje..+7): a consulta antiga juntava
 * as vencidas de meses atrás no grupo "vencem essa semana". */
function agruparContas(linhas, diaHoje) {
  const vencidas = linhas.filter((l) => String(l.data).slice(0, 10) < diaHoje);
  const proximos = linhas.filter((l) => String(l.data).slice(0, 10) >= diaHoje);
  const total = (g) => g.reduce((s, l) => s + Number(l.valor || 0), 0);
  return { vencidas, proximos, totalVencidas: total(vencidas), totalProximos: total(proximos) };
}
async function contasAbertas(ateDias) {
  const limite = somaDias(hoje(), ateDias);
  const parcelas = await all(
    `SELECT origem, ref, n, data_prevista, valor FROM contas_parcelas
     WHERE baixa_data IS NULL AND data_prevista <= $1 ORDER BY data_prevista`, [limite]);
  const lanc = await all(
    `SELECT id, tipo, vencimento, valor, fornecedor_cliente FROM lancamentos
     WHERE baixa_data IS NULL AND vencimento <= $1 ORDER BY vencimento`, [limite]);
  return [
    ...lanc.map((l) => ({ data: String(l.vencimento).slice(0, 10), valor: Number(l.valor || 0),
      rotulo: `${l.tipo} ${brl(l.valor)} — ${l.fornecedor_cliente || "sem nome"}` })),
    ...parcelas.map((p) => ({ data: String(p.data_prevista).slice(0, 10), valor: Number(p.valor || 0),
      rotulo: `Parcela ${p.n} de ${brl(p.valor)} (${p.origem} ${p.ref})` })),
  ].sort((a, b) => a.data.localeCompare(b.data));
}
function textoContasVencendo(linhas, diaHoje) {
  const { vencidas, proximos, totalVencidas, totalProximos } = agruparContas(linhas, diaHoje);
  if (!vencidas.length && !proximos.length)
    return "Nenhuma conta vencida nem vencendo nos próximos 7 dias. 🎉";
  const bloco = (titulo, grupo, total, verbo) => {
    if (!grupo.length) return `${titulo}: nenhuma.`;
    const lista = grupo.slice(0, 10)
      .map((l) => `• ${l.rotulo} ${verbo} ${dataBr(l.data)}`).join("\n");
    const resto = grupo.length > 10 ? `\n… e mais ${grupo.length - 10}.` : "";
    return `${titulo}: ${grupo.length} conta(s), total ${brl(total)}:\n${lista}${resto}`;
  };
  return [
    bloco("⚠️ Vencidas", vencidas, totalVencidas, "venceu"),
    bloco(`📅 Vencendo nos próximos 7 dias (até ${dataBr(somaDias(diaHoje, 7))})`,
      proximos, totalProximos, "vence"),
  ].join("\n\n");
}
/* Estoque: MESMA fonte e MESMO critério do Dashboard (stockDashboardSummary
 * em public/legacy/app.js): itens do estado da App 1 (stockItems em
 * lumeris_realtime_v2.app_state_fields), ativo = active !== false,
 * zerado = quantity <= 0, abaixo do mínimo = 0 < quantity < minQuantity.
 * A consulta antiga lia só a tabela v2 estoque_itens (dado ainda não
 * migrado em produção) e respondia "nenhum" contra 18/79 do Dashboard.
 * Sem itens no estado legado (ex.: base só v2), cai para os itens
 * calculados da tela de Estoque v2 (estoque-base.itensCalculados). */
function classificarEstoque(itens) {
  const ativos = (itens || []).filter((i) => i && i.ativo !== false);
  return {
    abaixo: ativos.filter((i) => Number(i.saldo) > 0 && Number(i.saldo) < Number(i.minimo || 0)),
    zerados: ativos.filter((i) => Number(i.saldo) <= 0),
  };
}
async function itensEstoque() {
  try {
    const { db: dbApp1 } = require("../../core/database");
    const r = await dbApp1().query(
      "SELECT data FROM lumeris_realtime_v2.app_state_fields WHERE field='stockItems'");
    const legado = r.rows[0] && Array.isArray(r.rows[0].data) ? r.rows[0].data : [];
    if (legado.length) {
      return legado.map((i) => ({ nome: i.name || i.nome || "", unidade: i.unit || i.unidade || "",
        saldo: Number(i.quantity || 0), minimo: Number(i.minQuantity || 0),
        ativo: i.active !== false }));
    }
  } catch { /* sem estado legado acessível: usa a v2 abaixo */ }
  const { itensCalculados, poolDb } = require("./estoque-base");
  const its = await itensCalculados(poolDb);
  return its.map((i) => ({ nome: i.nome, unidade: i.unidade || "", saldo: Number(i.saldo),
    minimo: Number(i.minimo || 0), ativo: Number(i.ativo) !== 0 }));
}
const CONSULTAS = {
  async contas_vencendo(usuario) {
    exigirAba(usuario, ["pagar", "receber", "financeiro", "fluxo"], "contas a pagar/receber");
    const linhas = await contasAbertas(7);
    return { texto: textoContasVencendo(linhas, hoje()),
      acoes: [{ rotulo: "Abrir Contas", tela: "contas" }] };
  },
  async inadimplentes(usuario) {
    exigirAba(usuario, ["receber", "financeiro"], "contas a receber");
    const vencidas = await all(
      `SELECT origem, ref, n, data_prevista, valor FROM contas_parcelas
       WHERE baixa_data IS NULL AND data_prevista < $1 ORDER BY data_prevista LIMIT 30`, [hoje()]);
    const total = vencidas.reduce((s, p) => s + Number(p.valor || 0), 0);
    return { texto: vencidas.length
      ? `${vencidas.length} parcela(s) vencida(s) em aberto, total ${brl(total)}:\n` +
        vencidas.slice(0, 15).map((p) => `• ${brl(p.valor)} (${p.origem} ${p.ref}, parcela ${p.n}) venceu ${dataBr(p.data_prevista)}`).join("\n")
      : "Nenhuma parcela vencida em aberto. 🎉",
      acoes: [{ rotulo: "Abrir Contas a receber", tela: "contas" }] };
  },
  async leads_parados(usuario) {
    exigirAba(usuario, ["crm", "vendas", "comercial"], "CRM");
    const limite = somaDias(hoje(), -3);
    const leads = await all(
      `SELECT cliente_nome, cidade, etapa, vendedor, atualizado_em FROM crm_oportunidades
       WHERE etapa NOT IN ('GANHO','PERDIDO') AND COALESCE(atualizado_em,'') < $1
       ORDER BY atualizado_em LIMIT 30`, [limite]);
    return { texto: leads.length
      ? `${leads.length} lead(s) sem atualização há mais de 3 dias:\n` +
        leads.slice(0, 15).map((l) => `• ${l.cliente_nome}${l.cidade ? " (" + l.cidade + ")" : ""} — ${l.etapa}${l.vendedor ? ", " + l.vendedor : ""}, desde ${dataBr(l.atualizado_em)}`).join("\n")
      : "Nenhum lead parado há mais de 3 dias. 🎉",
      acoes: [{ rotulo: "Abrir CRM", tela: "crm" }] };
  },
  async vendas_mes(usuario) {
    exigirAba(usuario, ["vendas", "crm", "comercial"], "vendas");
    const mes = hoje().slice(0, 7);
    const rows = await all(
      `SELECT vendedor, COUNT(*) AS n, COALESCE(SUM(valor_estimado),0) AS total
       FROM crm_oportunidades WHERE etapa='GANHO' AND substr(COALESCE(atualizado_em,''),1,7)=$1
       GROUP BY vendedor ORDER BY total DESC LIMIT 15`, [mes]);
    const total = rows.reduce((s, r) => s + Number(r.total || 0), 0);
    return { texto: rows.length
      ? `Vendas ganhas em ${mes.slice(5, 7)}/${mes.slice(0, 4)}: ${brl(total)}\n` +
        rows.map((r, i) => `${i + 1}. ${r.vendedor || "sem vendedor"} — ${r.n} venda(s), ${brl(r.total)}`).join("\n")
      : "Nenhuma venda ganha registrada neste mês ainda.",
      acoes: [{ rotulo: "Abrir Ranking", tela: "ranking" }] };
  },
  async estoque_minimo(usuario) {
    exigirAba(usuario, ["estoque"], "estoque");
    const { abaixo, zerados } = classificarEstoque(await itensEstoque());
    if (!abaixo.length && !zerados.length)
      return { texto: "📦 Nenhum item abaixo do mínimo nem zerado no estoque. 🎉",
        acoes: [{ rotulo: "Abrir Estoque", tela: "estoque" }] };
    const lista = (grupo) => grupo.slice(0, 15)
      .map((i) => `• ${i.nome}: saldo ${Number(i.saldo)} ${i.unidade || ""} (mínimo ${Number(i.minimo)})`)
      .join("\n") + (grupo.length > 15 ? `\n… e mais ${grupo.length - 15}.` : "");
    const partes = [];
    if (abaixo.length) partes.push(`📦 ${abaixo.length} item(ns) abaixo do mínimo:\n${lista(abaixo)}`);
    if (zerados.length) partes.push(`🚫 ${zerados.length} item(ns) zerado(s):\n${lista(zerados)}`);
    return { texto: partes.join("\n\n"),
      acoes: [{ rotulo: "Abrir Estoque", tela: "estoque" }] };
  },
  async estoque_item(usuario, params) {
    exigirAba(usuario, ["estoque"], "estoque");
    const termo = norm(params.item || "");
    const itens = (await itensEstoque())
      .filter((i) => i.ativo !== false && norm(i.nome).includes(termo)).slice(0, 10);
    return { texto: itens.length
      ? itens.map((i) => `• ${i.nome}: ${Number(i.saldo)} ${i.unidade || ""} em estoque`).join("\n")
      : `Não encontrei item com "${params.item}" no estoque.`,
      acoes: [{ rotulo: "Abrir Estoque", tela: "estoque" }] };
  },
  async agenda_hoje(usuario) {
    const itens = await all(
      `SELECT titulo, hora_ini, hora_fim, responsavel FROM agenda_itens
       WHERE data=$1 AND ativo=1 ORDER BY hora_ini NULLS LAST, titulo LIMIT 30`, [hoje()]);
    return { texto: itens.length
      ? `Agenda de hoje (${dataBr(hoje())}):\n` +
        itens.map((i) => `• ${i.hora_ini || "dia todo"}${i.hora_fim ? "–" + i.hora_fim : ""} ${i.titulo}${i.responsavel ? " (" + i.responsavel + ")" : ""}`).join("\n")
      : "Nada na agenda de hoje.",
      acoes: [{ rotulo: "Abrir Agenda", tela: "agenda" }] };
  },
  async obras_andamento(usuario) {
    exigirAba(usuario, ["obras", "instalacoes", "projetos", "engenharia"], "obras");
    const rows = await all(
      `SELECT status_projeto, COUNT(*) AS n FROM instalacao
       WHERE COALESCE(status_projeto,'') NOT IN ('CONCLUIDO','CANCELADO','')
       GROUP BY status_projeto ORDER BY n DESC LIMIT 15`);
    const total = rows.reduce((s, r) => s + Number(r.n), 0);
    return { texto: total
      ? `${total} projeto(s) de instalação em andamento:\n` +
        rows.map((r) => `• ${r.status_projeto}: ${r.n}`).join("\n")
      : "Nenhum projeto de instalação em andamento.",
      acoes: [{ rotulo: "Abrir Obras", tela: "obras" }] };
  },
  async faltas_semana(usuario) {
    exigirAba(usuario, ["presenca", "rh"], "presenças");
    const ini = somaDias(hoje(), -6);
    const rows = await all(
      `SELECT f.nome, COUNT(*) AS n FROM presenca p JOIN funcionarios f ON f.id=p.func_id
       WHERE p.situacao='F' AND p.data BETWEEN $1 AND $2 GROUP BY f.nome ORDER BY n DESC LIMIT 20`,
      [ini, hoje()]);
    return { texto: rows.length
      ? `Faltas nos últimos 7 dias:\n` + rows.map((r) => `• ${r.nome}: ${r.n} falta(s)`).join("\n")
      : "Nenhuma falta registrada nos últimos 7 dias. 🎉",
      acoes: [{ rotulo: "Abrir Presenças", tela: "presencas" }] };
  },
  async aso_vencendo(usuario) {
    exigirAba(usuario, ["presenca", "rh"], "RH/presenças");
    const limite = somaDias(hoje(), 30);
    const rows = await all(
      `SELECT nome, aso_validade FROM terceiros
       WHERE ativo=1 AND aso_validade IS NOT NULL AND aso_validade <= $1
       ORDER BY aso_validade LIMIT 30`, [limite]);
    return { texto: rows.length
      ? `ASO vencido ou vencendo em 30 dias:\n` +
        rows.map((r) => `• ${r.nome}: vence ${dataBr(r.aso_validade)}${r.aso_validade < hoje() ? " (VENCIDO)" : ""}`).join("\n")
      : "Nenhum ASO vencendo nos próximos 30 dias. 🎉",
      acoes: [{ rotulo: "Abrir RH", tela: "rh" }] };
  },
  async fiscal_pendente(usuario) {
    exigirAba(usuario, ["fiscal", "fiscal_emitidas", "financeiro"], "fiscal");
    const rows = await all(
      `SELECT id_projeto, cliente, status_nf FROM instalacao
       WHERE status_projeto='CONCLUIDO'
         AND COALESCE(status_nf,'') NOT IN ('EMITIDA','EMITIDO','')
       ORDER BY id LIMIT 30`);
    const semStatus = await one(
      `SELECT COUNT(*) AS n FROM instalacao
       WHERE status_projeto='CONCLUIDO' AND COALESCE(status_nf,'')=''`);
    return { texto: (rows.length || Number(semStatus.n))
      ? `Projetos concluídos com nota pendente: ${rows.length + Number(semStatus.n)}` +
        (rows.length ? "\n" + rows.slice(0, 15).map((r) => `• ${r.id_projeto || ""} ${r.cliente || ""} — ${r.status_nf}`).join("\n") : "") +
        "\n(Eu listo, mas não emito: a emissão continua no seu clique na tela Fiscal.)"
      : "Nenhum projeto concluído com nota pendente. 🎉",
      acoes: [{ rotulo: "Abrir Fiscal", tela: "fiscal" }] };
  },
  async resumo_mes(usuario) {
    exigirAba(usuario, ["financeiro", "fluxo", "pagar", "receber"], "financeiro");
    const mes = hoje().slice(0, 7);
    const receber = await one(
      `SELECT COALESCE(SUM(valor),0) AS total, COUNT(*) AS n FROM contas_parcelas
       WHERE baixa_data IS NULL AND substr(data_prevista,1,7)=$1`, [mes]);
    const recebido = await one(
      `SELECT COALESCE(SUM(baixa_valor),0) AS total FROM contas_parcelas
       WHERE substr(COALESCE(baixa_data,''),1,7)=$1`, [mes]);
    const lanc = await all(
      `SELECT tipo, COALESCE(SUM(valor),0) AS total FROM lancamentos
       WHERE baixa_data IS NULL AND substr(vencimento,1,7)=$1 GROUP BY tipo`, [mes]);
    const pagar = lanc.find((l) => l.tipo === "Pagar");
    return { texto: [
      `Resumo de ${mes.slice(5, 7)}/${mes.slice(0, 4)}:`,
      `• Recebido no mês: ${brl(recebido.total)}`,
      `• Parcelas a vencer no mês: ${receber.n} (${brl(receber.total)})`,
      `• Contas a pagar abertas no mês: ${brl(pagar ? pagar.total : 0)}`,
    ].join("\n"), acoes: [{ rotulo: "Abrir Relatórios", tela: "relatorios" }] };
  },
};
async function alertas(usuario) {
  const partes = [];
  const tentar = async (fn) => { try { const r = await fn(); if (r) partes.push(r.texto); } catch { /* sem aba: omite */ } };
  await tentar(() => CONSULTAS.contas_vencendo(usuario));
  await tentar(() => CONSULTAS.leads_parados(usuario));
  await tentar(() => CONSULTAS.estoque_minimo(usuario));
  await tentar(() => CONSULTAS.aso_vencendo(usuario));
  await tentar(() => CONSULTAS.agenda_hoje(usuario));
  await tentar(() => CONSULTAS.fiscal_pendente(usuario));
  return { texto: `☀️ Alertas do dia (${dataBr(hoje())})\n\n` +
    (partes.length ? partes.join("\n\n") : "Nada para alertar com o seu acesso."),
    acoes: [{ rotulo: "Abrir Agenda", tela: "agenda" }] };
}

// ---------------------------------------------------------------- escritas
/* Cada escrita: preparar() valida permissão e monta resumo+payload SEM
 * gravar; executar() chama a rota real das telas após a confirmação. */
const ESCRITAS = {
  criar_lead: {
    async preparar(usuario, p) {
      if (!p.cliente_nome) throw new ApiError("Me diz o nome do lead. Ex.: \"cadastra o lead João Silva, conta de R$ 800, Sorocaba\".");
      const body = { cliente_nome: p.cliente_nome, cidade: p.cidade || undefined,
        telefone: p.telefone || undefined, etapa: "LEAD",
        obs: p.conta_luz ? `Conta de luz informada: ${brl(p.conta_luz)} (via Lumerinho)` : "Lead via Lumerinho" };
      await exigirRota(usuario, "POST", "crm/oportunidades", body);
      return { body, resumo: `Criar lead "${p.cliente_nome}"${p.cidade ? " em " + p.cidade : ""}` +
        `${p.conta_luz ? ", conta de luz " + brl(p.conta_luz) : ""}` +
        `${p.telefone ? ", tel. " + p.telefone : ""} + tarefa de retorno para amanhã.` };
    },
    async executar(ctx, payload) {
      const r = await crm.rotaCrm("POST", "crm/oportunidades", payload.body, {}, ctx.quem, ctx.ip, ctx.usuario);
      const op = r.valor || {};
      let tarefa = "";
      try {
        await agenda.rotaAgenda("POST", "agenda/itens",
          { titulo: `Retornar lead ${payload.body.cliente_nome}`, data: somaDias(hoje(), 1) },
          {}, ctx.quem, ctx.ip, ctx.usuario);
        tarefa = " Tarefa de retorno criada na agenda para amanhã.";
      } catch { tarefa = " (Não consegui criar a tarefa de retorno na agenda.)"; }
      return `Lead criado${op.numero ? " (" + op.numero + ")" : ""}: ${payload.body.cliente_nome}.${tarefa}`;
    },
    acoes: [{ rotulo: "Abrir CRM", tela: "crm" }],
  },
  criar_conta: {
    async preparar(usuario, p) {
      if (!p.fornecedor_cliente || !p.valor || !p.vencimento) {
        throw new ApiError("Faltou dado. Ex.: \"lança conta de energia de R$ 450 vencendo dia 25\".");
      }
      const body = { tipo: p.tipo, fornecedor_cliente: p.fornecedor_cliente,
        valor: p.valor, vencimento: p.vencimento, observacao: "Via Lumerinho" };
      await exigirRota(usuario, "POST", "contas/nova", body);
      return { body, resumo: `Lançar conta a ${p.tipo.toLowerCase()}: ${p.fornecedor_cliente}, ` +
        `${brl(p.valor)}, vencimento ${dataBr(p.vencimento)}. (Sem baixa/pagamento — só o lançamento.)` };
    },
    async executar(ctx, payload) {
      await financeiro.rotaFinanceiro("POST", "contas/nova", payload.body, {}, ctx.quem, ctx.ip);
      return `Conta lançada: ${payload.body.fornecedor_cliente}, ${brl(payload.body.valor)}, ` +
        `vencimento ${dataBr(payload.body.vencimento)}.`;
    },
    acoes: [{ rotulo: "Abrir Contas", tela: "contas" }],
  },
  entrada_estoque: {
    async preparar(usuario, p) {
      if (!p.item || !p.qtd) {
        throw new ApiError("Faltou dado. Ex.: \"entrada de 1000 m de cabo solar, NF 9537, fornecedor Reicon\".");
      }
      exigirAba(usuario, ["estoque"], "estoque");
      const itens = await all(
        `SELECT id, nome, unidade FROM estoque_itens
         WHERE ativo=1 AND lower(nome) LIKE lower($1) ORDER BY nome LIMIT 6`,
        ["%" + p.item + "%"]);
      if (!itens.length) throw new ApiError(`Não encontrei item de estoque com "${p.item}". Confira o nome na tela de Estoque.`);
      if (itens.length > 1) {
        throw new ApiError("Achei mais de um item parecido — me diz o nome exato:\n" +
          itens.map((i) => `• ${i.nome}`).join("\n"));
      }
      const item = itens[0];
      let aviso = "";
      if (p.nf && p.fornecedor) {
        const dup = await one(
          `SELECT COUNT(*) AS n FROM estoque_entradas
           WHERE nf=$1 AND lower(COALESCE(fornecedor,''))=lower($2)`, [String(p.nf), p.fornecedor]);
        if (Number(dup.n) > 0) aviso = `\n⚠️ ATENÇÃO: já existe entrada com NF ${p.nf} do fornecedor ${p.fornecedor}. Confira se não é duplicidade antes de confirmar.`;
      }
      const body = { item_id: item.id, qtd: p.qtd, preco_unit: p.preco_unit || 0,
        fornecedor: p.fornecedor || undefined, nf: p.nf ? String(p.nf) : undefined,
        data: hoje(), origem: "lumerinho" };
      await exigirRota(usuario, "POST", "estoque/entradas", body);
      return { body, resumo: `Entrada de estoque: ${p.qtd} ${item.unidade || p.unidade || ""} de ` +
        `"${item.nome}"${p.nf ? ", NF " + p.nf : ""}${p.fornecedor ? ", fornecedor " + p.fornecedor : ""}.${aviso}` };
    },
    async executar(ctx, payload) {
      const r = await estoque.rotaEstoque("POST", "estoque/entradas", payload.body, {}, ctx.quem, ctx.ip, ctx.usuario);
      return `Entrada registrada no estoque (id ${(r.valor && r.valor.id) || "?"}).`;
    },
    acoes: [{ rotulo: "Abrir Estoque", tela: "estoque" }],
  },
  criar_compromisso: {
    async preparar(usuario, p) {
      if (!p.data) throw new ApiError("Me diz o dia. Ex.: \"marca instalação do cliente Y quinta às 9h\".");
      const conflito = p.hora_ini ? await one(
        `SELECT titulo FROM agenda_itens WHERE data=$1 AND ativo=1 AND hora_ini=$2 LIMIT 1`,
        [p.data, p.hora_ini]) : null;
      const body = { titulo: p.titulo, data: p.data, hora_ini: p.hora_ini || undefined };
      await exigirRota(usuario, "POST", "agenda/itens", body);
      return { body, resumo: `Criar compromisso "${p.titulo}" em ${dataBr(p.data)}` +
        `${p.hora_ini ? " às " + p.hora_ini : ""}.` +
        (conflito ? `\n⚠️ Já existe "${conflito.titulo}" nesse dia/horário — confirme só se for de propósito.` : "") };
    },
    async executar(ctx, payload) {
      await agenda.rotaAgenda("POST", "agenda/itens", payload.body, {}, ctx.quem, ctx.ip, ctx.usuario);
      return `Compromisso criado: "${payload.body.titulo}" em ${dataBr(payload.body.data)}` +
        `${payload.body.hora_ini ? " às " + payload.body.hora_ini : ""}. Aparece na Agenda e na TV Mês.`;
    },
    acoes: [{ rotulo: "Abrir Agenda", tela: "agenda" }],
  },
  marcar_presenca: {
    async preparar(usuario, p) {
      exigirAba(usuario, ["presenca", "rh"], "presenças");
      const funcs = await all(
        `SELECT id, nome FROM funcionarios WHERE ativo=1 AND lower(nome) LIKE lower($1) ORDER BY nome LIMIT 6`,
        ["%" + p.nome + "%"]);
      if (!funcs.length) throw new ApiError(`Não encontrei funcionário ativo com "${p.nome}".`);
      if (funcs.length > 1) {
        throw new ApiError("Achei mais de um funcionário parecido — me diz o nome completo:\n" +
          funcs.map((f) => `• ${f.nome}`).join("\n"));
      }
      const body = { marcacoes: [{ func_id: funcs[0].id, data: p.data, situacao: "P",
        obs: "Via Lumerinho" }] };
      await exigirRota(usuario, "PUT", "pessoas/presenca", body);
      return { body, resumo: `Registrar presença (P) de ${funcs[0].nome} em ${dataBr(p.data)}.` };
    },
    async executar(ctx, payload) {
      await pessoas.rotaPessoas("PUT", "pessoas/presenca", payload.body, {});
      return "Presença registrada.";
    },
    acoes: [{ rotulo: "Abrir Presenças", tela: "presencas" }],
  },
};

// ------------------------------------------------------------------ rotas
async function rotaLumerinho(method, sub, body, queryParams, quem, ip, usuario) {
  const partes = String(sub || "").split("/").filter(Boolean);
  if (partes[0] !== "lumerinho") return { tratado: false };
  const ok = (valor) => ({ tratado: true, valor });
  const ctx = { quem, ip, usuario };

  if (partes[1] === "alertas" && method === "GET") {
    const r = await alertas(usuario);
    await auditar(usuario, "(alertas do dia)", "alertas", "consulta", r.texto.slice(0, 200));
    return ok(r);
  }

  if (partes[1] === "comando" && method === "POST") {
    const texto = String((body && body.texto) || "").trim();
    if (!texto) throw new ApiError("Me manda um comando. " + AJUDA);
    let interp = interpretar(texto);
    if (interp.intencao === "desconhecido") {
      const viaIa = await classificarComIA(texto);
      if (viaIa) interp = viaIa;
    }
    const { intencao, params } = interp;

    if (intencao === "ajuda") return ok({ texto: AJUDA, intencao });
    if (intencao === "bloqueado") {
      const textoResp = `Isso eu não faço por comando: ${interp.rotulo.toLowerCase()} continua sendo feito ` +
        "na tela, com o seu clique. Posso consultar e preparar lançamentos simples com confirmação.";
      await auditar(usuario, texto, "bloqueado", "bloqueada", textoResp);
      return ok({ texto: textoResp, intencao, bloqueado: true });
    }
    if (intencao === "desconhecido") {
      await auditar(usuario, texto, intencao, "nao_entendido", "");
      return ok({ texto: "Não entendi esse comando ainda.\n" + AJUDA, intencao });
    }
    if (intencao === "alertas") {
      const r = await alertas(usuario);
      await auditar(usuario, texto, intencao, "consulta", r.texto.slice(0, 200));
      return ok({ ...r, intencao });
    }
    if (CONSULTAS[intencao]) {
      const r = await CONSULTAS[intencao](usuario, params || {});
      await auditar(usuario, texto, intencao, "consulta", r.texto.slice(0, 200));
      return ok({ ...r, intencao });
    }
    if (ESCRITAS[intencao]) {
      const prep = await ESCRITAS[intencao].preparar(usuario, params || {});
      const token = crypto.randomBytes(18).toString("hex");
      await auditar(usuario, texto, intencao, "aguardando_confirmacao",
        prep.resumo, prep, token);
      return ok({ texto: prep.resumo + "\n\nConfirmo o lançamento?",
        intencao, confirmacao: { token, resumo: prep.resumo },
        acoes: ESCRITAS[intencao].acoes });
    }
    return ok({ texto: AJUDA, intencao: "ajuda" });
  }

  if (partes[1] === "confirmar" && method === "POST") {
    const token = String((body && body.token) || "");
    await garantirTabela();
    const acao = await one("SELECT * FROM lumerinho_acoes WHERE token=$1", [token]);
    if (!acao) throw new ApiError("Confirmação não encontrada ou expirada. Repete o comando.");
    if (Number(acao.usuario_id) !== Number(usuario.id) && usuario.tipo !== "admin") {
      throw new ApiError("Essa confirmação é de outro usuário.", 403);
    }
    if (acao.status !== "aguardando_confirmacao") {
      throw new ApiError("Essa ação já foi " + acao.status + ". Repete o comando se quiser de novo.");
    }
    if (body && body.cancelar) {
      await query("UPDATE lumerinho_acoes SET status='cancelada', confirmado_em=$1 WHERE id=$2",
        [new Date().toISOString(), acao.id]);
      return ok({ texto: "Cancelado, nada foi gravado.", intencao: acao.intencao });
    }
    const payload = JSON.parse(acao.payload || "{}");
    const resultado = await ESCRITAS[acao.intencao].executar(ctx, payload);
    await query(
      "UPDATE lumerinho_acoes SET status='confirmada', resultado=$1, confirmado_em=$2 WHERE id=$3",
      [resultado, new Date().toISOString(), acao.id]);
    return ok({ texto: "✅ " + resultado, intencao: acao.intencao,
      acoes: ESCRITAS[acao.intencao].acoes });
  }

  if (partes[1] === "historico" && method === "GET") {
    await garantirTabela();
    const rows = usuario.tipo === "admin"
      ? await all("SELECT comando, intencao, status, resumo, criado_em FROM lumerinho_acoes ORDER BY id DESC LIMIT 50")
      : await all("SELECT comando, intencao, status, resumo, criado_em FROM lumerinho_acoes WHERE usuario_id=$1 ORDER BY id DESC LIMIT 50",
          [Number(usuario.id)]);
    return ok({ acoes: rows });
  }

  throw new ApiError("Rota do Lumerinho não encontrada.", 404);
}

module.exports = { rotaLumerinho, interpretar, AJUDA,
  agruparContas, textoContasVencendo, classificarEstoque };
