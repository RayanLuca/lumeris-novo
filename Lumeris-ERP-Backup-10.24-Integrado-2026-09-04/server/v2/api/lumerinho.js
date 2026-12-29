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
const { rotuloProjeto, identificacaoProjeto } = require("./projeto-codigo");
// Rótulo visível do projeto: código comercial (MN/LE/LSS...), nunca APP1.
const rotuloProj = (r) => rotuloProjeto(r && r.id_projeto, r && r.cliente) || String((r && r.id) || "");
const identProj = (r) => identificacaoProjeto(r && r.id_projeto, r && r.cliente);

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
/* Número digitado do jeito brasileiro, EXATO, sem arredondar nem trocar
 * pelo botão mais próximo: "847,35" -> 847.35, "R$ 1.234,56" -> 1234.56,
 * "17.499,90" -> 17499.90, "12000" -> 12000, "847.35" -> 847.35. */
function numeroBR(bruto) {
  let t = String(bruto || "").trim().replace(/\.$/, "");
  if (!t) return null;
  if (t.includes(",")) t = t.replace(/\./g, "").replace(",", ".");
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, "");
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}
function valorDe(texto) {
  const limpo = String(texto).replace(/\b[A-Za-z]{1,4}-\d+\b/g, " ")
    .replace(/\bnf\s*[:#]?\s*[\w./-]+/gi, " ");
  const m = limpo.match(/r\$\s*([\d.,]+)|(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+\.\d{1,2}|\d+(?:,\d{1,2})?)\s*(?:reais)?/i);
  if (!m) return null;
  const v = numeroBR(m[1] || m[2] || "");
  return v !== null && v > 0 ? v : null;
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
  const meses = { janeiro: 1, fevereiro: 2, marco: 3, abril: 4, maio: 5, junho: 6,
    julho: 7, agosto: 8, setembro: 9, outubro: 10, novembro: 11, dezembro: 12 };
  const ext = t.match(/\b(\d{1,2})\s+de\s+(janeiro|fevereiro|marco|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b/);
  if (ext) return `${hoje().slice(0, 4)}-${String(meses[ext[2]]).padStart(2, "0")}-${ext[1].padStart(2, "0")}`;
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
  [/\b(pix|transferir|transferencia|dado bancario|conta bancaria)\b/, "Movimentação/dado bancário"],
];
/* Apagar só bloqueia em comando claro de exclusão (29/12/2026, simulação
 * LE+LMN): a palavra dentro do nome do cliente ("TESTE ... - apagar")
 * numa consulta não é pedido de exclusão. Comando claro: verbo no início
 * ("apaga o lead João", "excluir projeto LE...") ou verbo + tipo de
 * registro. Consulta (ver/busca/ficha/projetos...) nunca bloqueia. */
function comandoApagar(t) {
  if (/^(ver|ve|mostra|mostrar|lista|listar|quais|busca|buscar|acha|achar|procura|procurar|ficha|como|quanto|status)\b/.test(t))
    return false;
  return /^(apagar|apaga|excluir|exclui|deletar|deleta|remover|remove)\b/.test(t) ||
    /\b(apagar|apaga|excluir|exclui|deletar|deleta|remover|remove)\s+(o|a|os|as|esse|essa|este|esta|aquele|aquela)?\s*(cliente|projeto|lead|oportunidade|proposta|contrato|conta|registro|item|compromisso|fornecedor|funcionario|venda|orcamento)\b/.test(t);
}
/* Tipos de negócio REAIS do CRM (crm.js TIPOS / tela Crm.jsx
 * TIPOS_NEGOCIO): são os únicos valores que a oportunidade aceita. */
const TIPOS_NEGOCIO = {
  instalacao: "Instalação", manutencao: "Manutenção",
  preventiva: "Manutenção preventiva", seguro: "Seguro",
  monitoramento: "Monitoramento", material: "Venda de material",
};
function negocioDe(textoNorm) {
  const t = String(textoNorm || "");
  if (/\bvenda de materia(l|is)\b/.test(t)) return "material";
  if (/\bpreventiva\b/.test(t)) return "preventiva";
  if (/\bmanutencao\b/.test(t)) return "manutencao";
  if (/\bmonitoramento\b/.test(t)) return "monitoramento";
  if (/\bseguro\b/.test(t)) return "seguro";
  if (/\binstalacao\b/.test(t)) return "instalacao";
  return null;
}
const AJUDA = [
  "Posso fazer por você, sempre pedindo confirmação antes de gravar. O básico:",
  "• Lead: \"novo lead Maria Silva, Sorocaba, conta de R$ 800\" (eu pergunto qual é o negócio: instalação, manutenção, preventiva, seguro ou monitoramento)",
  "• Proposta: \"proposta para Maria Silva, 10 módulos, kit de R$ 12000\" (ao confirmar, eu devolvo o botão do arquivo para impressão em PDF)",
  "• Imprimir proposta: \"arquivo para impressão da proposta da Maria\" / \"imprime a proposta LMN da Maria\" / \"PDF da proposta LSS do João\"",
  "• Contrato: \"gerar contrato para Maria Silva\" (preenche o contrato de instalação da proposta LE dela e pergunta só o que faltar; ao confirmar, devolvo o botão do PDF e do DOCX)",
  "• Proposta LMN/LSS: \"proposta LMN para Maria, manutenção preventiva de R$ 1500\" / \"proposta LSS para João, 1 ano R$ 900, 2 anos R$ 1600, 3 anos R$ 2100\" (ou só \"gerar proposta\" que eu pergunto tudo: serviços, materiais, deslocamento, desconto e plano)",
  "• Agendar: \"agenda instalação da Maria sexta às 9h\"",
  "• Custo no projeto: \"lança custo de R$ 500 de frete no projeto da Maria\"",
  "• Material: \"entrada de 10 módulos para o projeto da Maria\" / \"saiu 10 de cabo para a obra da Maria\"",
  "• Projetos: \"ver projetos\" / \"como está o projeto da Maria?\"",
  "Se faltar algum dado eu pergunto só o que falta, uma coisa de cada vez, com botões de resposta rápida. Toque num exemplo do painel ou diga só \"novo lead\", \"gerar proposta\", \"agendar serviço\" que eu conduzo as perguntas. Durante as perguntas: \"volta\" corrige a anterior, \"pula\" pula o opcional, \"cancela\" desiste.",
  "Mais exemplos:",
  "• \"alertas do dia\" / \"quais contas vencem essa semana?\"",
  "• \"quais leads estão sem retorno?\" / \"o que está abaixo do mínimo no estoque?\"",
  "• \"cadastra o lead João Silva, conta de R$ 800, Sorocaba\"",
  "• \"lança conta de energia de R$ 450 vencendo dia 25\"",
  "• \"entrada de 1000 m de cabo solar, NF 9537, fornecedor Reicon\"",
  "• \"marca instalação do cliente Y quinta às 9h\"",
  "• \"registra presença do Eduardo hoje\"",
  "• \"busca João Silva\" / \"ficha do cliente Maria\" (busca universal)",
  "• \"ranking de vendas\" / \"DRE do mês\" / \"fluxo de caixa\" / \"dashboard\"",
  "• \"notas emitidas\" / \"extrato\" / \"contas fixas\" / \"protocolos\"",
  "• \"move a oportunidade do João para proposta\"",
  "• \"fecha a venda do João por R$ 30000 em 3x\" (com confirmação)",
  "• \"gera proposta para o João com 10 módulos e kit de R$ 12000\"",
  "• \"concilia o extrato\" (mostra os pares e pede confirmação)",
].join("\n");

/* Modelo da proposta citado no comando (28/12/2026): LMN/MN manutenção,
 * LSS seguro, LE instalação. Sem sigla, vale o modelo salvo/negócio. */
function modeloDe(textoNorm) {
  const t = String(textoNorm || "");
  if (/\b(lmn|mn)\b/.test(t)) return "LMN";
  if (/\b(lss|iss)\b/.test(t)) return "LSS";
  if (/\ble\b/.test(t)) return "LE";
  if (/\bmanutencao( preventiva)?\b|\bpreventiva\b/.test(t)) return "LMN";
  if (/\bseguro\b/.test(t)) return "LSS";
  return null;
}

/* Item de serviço/material da LMN dito numa resposta só (28/12/2026):
 * "Troca de módulos, 2, 750" (descrição, quantidade, valor unitário),
 * "Cabo solar 4mm; 100; 6,50" ou "Manutenção preventiva R$ 1500"
 * (quantidade 1). Valor exato digitado, sem arredondar. */
function itemPropostaDe(texto) {
  if (texto && typeof texto === "object") {
    const d = String(texto.description || texto.descricao || "").trim();
    const q = Number(texto.quantity != null ? texto.quantity : texto.quantidade);
    const v = Number(texto.value != null ? texto.value : texto.valor);
    return d && q > 0 && v >= 0 ? { description: d, quantity: q, value: v } : null;
  }
  const bruto = String(texto || "").trim();
  if (!bruto) return null;
  const partes = bruto.split(/[;|]/).map((x) => x.trim()).filter(Boolean);
  const nums = (txt) => (String(txt).match(/[\d.,]+/g) || [])
    .map((n) => numeroBR(n)).filter((n) => n !== null);
  if (partes.length >= 3) {
    const valor = numeroBR((partes[partes.length - 1].match(/[\d.,]+/) || [])[0]);
    const qtd = numeroBR((partes[partes.length - 2].match(/[\d.,]+/) || [])[0]);
    const desc = partes.slice(0, -2).join("; ").trim();
    if (desc && qtd > 0 && valor !== null && valor >= 0)
      return { description: desc, quantity: qtd, value: valor };
    return null;
  }
  if (partes.length === 2) {
    const valor = valorDe(partes[1]);
    if (partes[0] && valor !== null)
      return { description: partes[0], quantity: 1, value: valor };
    return null;
  }
  const comVirgula = bruto.match(/^(.+?),\s*([\d.,]+)\s*(?:x|un|und|pc)?\s*,\s*(?:r\$\s*)?([\d.,]+)$/i);
  if (comVirgula) {
    const qtd = numeroBR(comVirgula[2]), valor = numeroBR(comVirgula[3]);
    if (qtd > 0 && valor !== null && valor >= 0)
      return { description: comVirgula[1].trim(), quantity: qtd, value: valor };
  }
  const valor = valorDe(bruto);
  if (valor === null) return null;
  const desc = bruto.replace(/,?\s*(?:de\s+)?r\$\s*[\d.,]+.*$/i, "")
    .replace(/\s+[\d.,]+\s*(?:reais)?$/i, "").trim();
  return desc ? { description: desc, quantity: 1, value: valor } : null;
}
const simNaoDe = (t) => /^(sim|s|isso|quero|pode|mais)\b/.test(t) ? "sim"
  : /^(nao|não|n|chega|so isso|só isso|nenhum|nenhuma)\b/.test(t) ? "nao" : null;

function interpretar(textoOriginal) {
  const original = String(textoOriginal || "").trim();
  const t = norm(original);
  if (!t) return { intencao: "ajuda" };
  // Pacote 7 (base documento): XML de NF-e colado/anexado como texto é
  // lido localmente, sem serviço externo; foto/OCR e voz dependem do
  // aparelho/serviço e ficam como limite declarado.
  if (/<(nfeProc|infNFe|NFe)[\s>]/.test(original)) {
    const pegar = (tag) => (original.match(new RegExp("<" + tag + ">([^<]+)</" + tag + ">")) || [])[1] || null;
    return { intencao: "documento_nf", params: {
      numero: pegar("nNF"), emitente: pegar("xNome"),
      valor: pegar("vNF") ? Number(pegar("vNF")) : null,
      chave: (original.match(/Id="NFe(\d{44})"/) || [])[1] || null } };
  }
  if (comandoApagar(t)) return { intencao: "bloqueado", rotulo: "Apagar registro" };
  for (const [re, rotulo] of BLOQUEIOS) {
    if (re.test(t)) return { intencao: "bloqueado", rotulo };
  }
  if (/^(ajuda|help|o que voce (faz|pode)|comandos)\b/.test(t)) return { intencao: "ajuda" };
  if (/\balertas?\b/.test(t) || /\bresumo do dia\b/.test(t)) return { intencao: "alertas" };

  /* Comandos "pelados" (botões do painel): iniciam a conversa guiada,
   * que pergunta uma coisa de cada vez com respostas rápidas. */
  const pelado = {
    "nova proposta": ["gerar_proposta", { cliente: null, modulos: null, kit: null }],
    "cria proposta": ["gerar_proposta", { cliente: null, modulos: null, kit: null }],
    "criar proposta": ["gerar_proposta", { cliente: null, modulos: null, kit: null }],
    "gera proposta": ["gerar_proposta", { cliente: null, modulos: null, kit: null }],
    "gerar proposta": ["gerar_proposta", { cliente: null, modulos: null, kit: null }],
    "gerar contrato": ["gerar_contrato", { cliente: null }],
    "gera contrato": ["gerar_contrato", { cliente: null }],
    "novo contrato": ["gerar_contrato", { cliente: null }],
    "criar contrato": ["gerar_contrato", { cliente: null }],
    "agendar servico": ["criar_compromisso", { titulo: "", data: null, hora_ini: null, tipo_servico: null, cliente_termo: null }],
    "agenda servico": ["criar_compromisso", { titulo: "", data: null, hora_ini: null, tipo_servico: null, cliente_termo: null }],
    "novo servico": ["criar_compromisso", { titulo: "", data: null, hora_ini: null, tipo_servico: null, cliente_termo: null }],
    "agendar": ["criar_compromisso", { titulo: "", data: null, hora_ini: null, tipo_servico: null, cliente_termo: null }],
    "lanca custo": ["custo_projeto", { descricao: null, valor: null, projeto: null, vencimento: null }],
    "lancar custo": ["custo_projeto", { descricao: null, valor: null, projeto: null, vencimento: null }],
    "custo no projeto": ["custo_projeto", { descricao: null, valor: null, projeto: null, vencimento: null }],
    "novo custo": ["custo_projeto", { descricao: null, valor: null, projeto: null, vencimento: null }],
    "entrada de material": ["entrada_estoque", { qtd: null, unidade: null, item: null, nf: null, fornecedor: null, projeto: null, preco_unit: null }],
    "chegou material": ["entrada_estoque", { qtd: null, unidade: null, item: null, nf: null, fornecedor: null, projeto: null, preco_unit: null }],
    "saida de material": ["saida_estoque", { qtd: null, item: null, projeto: null }],
    "saiu material": ["saida_estoque", { qtd: null, item: null, projeto: null }],
    "registra presenca": ["marcar_presenca", { nome: null, data: null }],
    "marcar presenca": ["marcar_presenca", { nome: null, data: null }],
    "presenca": ["marcar_presenca", { nome: null, data: null }],
    "ver um projeto": ["projeto_resumo", { termo: null }],
    "mostrar um projeto": ["projeto_resumo", { termo: null }],
  }[t];
  if (pelado) return { intencao: pelado[0], params: { ...pelado[1], _guiado: true } };

  /* Contrato de instalação (28/12/2026): "gerar contrato para Maria"
   * preenche o modelo LE a partir da proposta salva dela. Vem antes de
   * gerar_proposta para não virar proposta nova. */
  if (/\bcontrato\b/.test(t)) {
    const m = original.match(/(?:gera|gerar|monta|montar|cria|criar|faz|fazer|preenche|preencher|novo)?\s*(?:o\s+)?contrato\s+(?:para\s+|do\s+|da\s+|de\s+)?(?:o\s+|a\s+)?(.+)$/i);
    return { intencao: "gerar_contrato", params: {
      cliente: m && m[1].trim() ? m[1].trim().replace(/\?$/, "") : null } };
  }
  /* Arquivo para impressão da proposta salva (22/12/2026, pedido do
   * Rayan): o mesmo PDF oficial das telas de Proposta/CRM, pelo
   * Lumerinho. Vem ANTES de gerar_proposta/precificacoes para
   * "gera o arquivo para impressão da proposta da Maria" não virar
   * proposta nova. Só leitura: devolve o botão do PDF; gerar o
   * arquivo em si é o clique do usuário (como na tela). */
  if (/\bproposta\b/.test(t) &&
      /\b(impressao|imprimir|imprime|imprima|pdf|arquivo)\b/.test(t)) {
    const idM = t.match(/\bproposta\s*#\s*(\d+)\b/) || t.match(/\bproposta\s+(\d+)\b/);
    const codM = original.match(/\b(LMN|MN|LSS|ISS|LE)\s*(\d{1,4})\s*-\s*(\d{1,2})\s*-\s*(\d{2,4})\b/i);
    const termoM = original.match(
      /proposta\s+(?:(?:lmn|mn|lss|iss|le)\s+)?(?:do|da|de|para)\s+(?:o\s+|a\s+)?(.+?)\s*\??$/i);
    let termo = termoM
      ? termoM[1].replace(/\s+(para\s+)?(impress[aã]o|imprimir|em\s+pdf|pdf)\s*$/i, "").trim()
      : null;
    if (termo) termo = termo.replace(/\s+(lmn|mn|lss|iss|le)$/i, "").trim();
    return { intencao: "proposta_impressao", params: {
      proposta_id: idM ? Number(idM[1]) : null,
      modelo: modeloDe(t),
      codigo: codM ? `${codM[1].toUpperCase()} ${codM[2]}-${codM[3]}-${codM[4]}` : null,
      termo: termo && !/^\d+$/.test(termo) ? termo : null } };
  }

  // ---- escritas (fase 2) ----
  let m = original.match(/(?:cadastra(?:r)?|cria(?:r)?|adiciona(?:r)?|registra(?:r)?|novo|nova)?\s*(?:o\s+|um\s+)?lead\s*(?:novo\s*)?[:\-]?\s*(.*)$/i);
  if (m && /\blead\b/.test(t) && !/\b(parad|sem retorno|retorno|abert|move|mover|muda|mudar|passa|passar|busca|ficha)\b/.test(t)) {
    const resto = (m[1] || "").trim();
    const negocio = negocioDe(t);
    const nome = resto.split(/,| conta de| whatsapp| telefone| cidade|\s+em\s+[A-ZÀ-Þ]/i)[0]
      .replace(/^(para|do|da|de)\s+/i, "")
      .replace(/\s+(manutenção preventiva|manutencao preventiva|instalação|instalacao|manutenção|manutencao|preventiva|seguro|monitoramento)\s*$/i, "")
      .trim();
    const cidade = resto.split(",").map((x) => x.trim())
      .find((x, i) => i > 0 && /^[A-Za-zÀ-ÿ ]+$/.test(x) &&
        !/conta|whatsapp|telefone/i.test(x) && !negocioDe(norm(x))) || null;
    const tel = (resto.match(/(\(?\d{2}\)?\s?9?\d{4}[- ]?\d{4})/) || [])[1];
    return { intencao: "criar_lead", params: {
      cliente_nome: nome, negocio, cidade: cidade || null,
      telefone: tel || null, conta_luz: valorDe(resto) } };
  }
  // Custo/despesa vinculado a projeto: "lança custo de R$ 500 de frete
  // no projeto da Maria", "custo de frete 500 projeto Maria".
  if (/\b(custo|despesa|gasto)\b/.test(t) && /\bprojeto\b/.test(t) &&
      !/\b(quanto|qual|ver|mostra|consulta)\b/.test(t)) {
    const projM = original.match(/projeto\s+(?:do|da|de)?\s*(.+?)(?:,|\s+vencendo|\s+dia\s+\d|$)/i);
    const descM = original.match(/(?:custo|despesa|gasto)\s+(?:de\s+)?(?:r\$\s*[\d.,]+\s+)?(?:de\s+)?(.+?)\s+(?:no|para o|pro|ao)\s+projeto/i)
      || original.match(/(?:custo|despesa|gasto)\s+(?:de\s+)?(.+?)\s+(?:r\$|[\d.,]+\s*(?:reais)?\s+)?(?:no\s+)?projeto/i);
    return { intencao: "custo_projeto", params: {
      descricao: descM ? descM[1].trim() : null,
      valor: valorDe(original),
      projeto: projM ? projM[1].trim() : null,
      vencimento: dataDe(t) } };
  }
  m = t.match(/\b(?:lanca|lancar|cria|criar|registra|registrar)\b.*\bconta\b.*\b(pagar|receber)?\b/);
  if (m && /\bconta\b/.test(t)) {
    const tipo = /\breceber\b/.test(t) ? "Receber" : "Pagar";
    const desc = (original.match(/conta\s+(?:a\s+(?:pagar|receber)\s+)?(?:de\s+)?(.+?)(?:\s+de\s+r\$|\s+r\$|\s+vencendo|\s+para\s+dia|\s+dia\s+\d|$)/i) || [])[1];
    return { intencao: "criar_conta", params: {
      tipo, _tipo_informado: /\b(pagar|receber)\b/.test(t),
      fornecedor_cliente: desc ? desc.trim() : null,
      valor: valorDe(original), vencimento: dataDe(t) } };
  }
  if ((/\bentrada\b/.test(t) && /\b(estoque|nf|fornecedor|projeto|obra)\b/.test(t)) ||
      /^entrada de\b/.test(t) || /^(chegou|chegaram|recebi|recebemos)\b/.test(t)) {
    const qtd = (t.match(/(?:entrada de|chegou|chegaram|recebi|recebemos)\s+([\d.,]+)\s*(m|un|und|pc|kg|cx|kit)?(?=\s|$)\s*(?:de\s+)?(.+?)(?:,|\s+nf\b|\s+fornecedor\b|\s+para\s+(?:o\s+|a\s+)?(?:projeto|obra)\b|\s+pro\s+(?:projeto|obra)\b|$)/) || []);
    const nf = (original.match(/\bNF\s*[:#]?\s*([\w./-]+)/i) || [])[1];
    const forn = (original.match(/fornecedor\s+(.+?)(?:,|\s+para\s+|$)/i) || [])[1];
    const projM = original.match(/(?:projeto|obra)\s+(?:do|da|de)?\s*(.+?)(?:,|\s+nf\b|\s+fornecedor\b|$)/i);
    return { intencao: "entrada_estoque", params: {
      qtd: qtd[1] ? Number(qtd[1].replace(/\./g, "").replace(",", ".")) : null,
      unidade: qtd[2] || null, item: qtd[3] ? qtd[3].trim() : null,
      nf: nf || null, fornecedor: forn ? forn.trim() : null,
      projeto: projM ? projM[1].trim() : null,
      preco_unit: null } };
  }
  if (/\b(marca|marcar|agenda|agendar|cria|criar)\b/.test(t) &&
      /\b(instalacao|reuniao|visita|compromisso|entrega|manutencao|vistoria|servico)\b/.test(t)) {
    const titulo = original.replace(/^(marca|marcar|agenda|agendar|cria|criar)\s+/i, "")
      .replace(/\s+(segunda|terca|terça|quarta|quinta|sexta|sabado|sábado|domingo|hoje|amanhã|amanha)\b.*$/i, "")
      .replace(/\s+às?\s+\d{1,2}(:|h)\d{0,2}.*$/i, "").trim();
    const tipoM = t.match(/\b(instalacao|visita|manutencao|vistoria|entrega|reuniao|servico)\b/);
    const quemM = original.match(/(?:projeto|obra|cliente)\s+(?:do|da|de)?\s*(.+?)(?:,|(?=\s+(?:segunda|terça|terca|quarta|quinta|sexta|sábado|sabado|domingo|hoje|amanhã|amanha)(?:\s|$))|\s+dia\s+\d|\s+às?\s+\d|$)/i)
      || original.match(/\b(?:instalação|instalacao|visita|manutenção|manutencao|vistoria|entrega|reunião|reuniao|serviço|servico)\s+(?:do|da|de|para|pro|pra)\s+(?:o\s+|a\s+)?(.+?)(?:,|(?=\s+(?:segunda|terça|terca|quarta|quinta|sexta|sábado|sabado|domingo|hoje|amanhã|amanha)(?:\s|$))|\s+dia\s+\d|\s+às?\s+\d|$)/i);
    return { intencao: "criar_compromisso", params: {
      titulo: titulo || "Compromisso", data: dataDe(t), hora_ini: horaDe(t),
      tipo_servico: tipoM ? tipoM[1] : null,
      cliente_termo: quemM ? quemM[1].trim() : null } };
  }
  m = original.match(/registra(?:r)?\s+presen[çc]a\s+(?:do|da|de)\s+(.+?)(?:\s+hoje|\s+ontem|\s+dia\s+\d.*)?$/i);
  if (m) return { intencao: "marcar_presenca", params: {
    nome: m[1].trim(), data: dataDe(t) || hoje() } };


  // ---- cobertura total: edições e fluxos (antes das consultas genéricas) ----
  m = original.match(/(?:move|mover|muda|mudar|passa|passar)\s+(?:a\s+)?(?:oportunidade|lead)\s+(?:do|da|de)?\s*(.+?)\s+para\s+(?:a\s+etapa\s+)?([A-Za-zÀ-ÿ_]+(?:\s+futura)?)/i);
  if (m) return { intencao: "mover_etapa", params: { termo: m[1].trim(), etapa: norm(m[2]).replace(/ /g,"_") } };
  m = original.match(/(?:follow-?up|retorno|tarefa)\s+(?:para|do|da|de)\s+(.+?)(?:\s+dia\s+\d.*|\s+amanh.*)?$/i);
  if (m && /\b(follow|retorno|tarefa)\b/.test(t)) return { intencao: "followup_crm",
    params: { termo: m[1].trim(), data: dataDe(t) || undefined } };
  m = original.match(/(?:remarca|remarcar|reagenda|reagendar)\s+(?:o\s+)?(?:compromisso\s+)?(.+?)(?:\s+para\s+|\s+dia\s+)(.+)$/i);
  if (m) return { intencao: "remarcar_compromisso",
    params: { termo: m[1].trim(), data: dataDe(norm(m[2])) || dataDe(t), hora_ini: horaDe(norm(m[2])) } };
  m = original.match(/(?:cancela|cancelar|desativa|desativar)\s+(?:o\s+)?compromisso\s+(.+)$/i);
  if (m) return { intencao: "remarcar_compromisso", params: { termo: m[1].trim(), cancelar: true } };
  m = original.match(/(?:edita|editar|corrige|corrigir|altera|alterar)\s+(?:a\s+)?conta\s+(?:de\s+)?(.+?)(?:\s+para\s+|\s+vencendo\s+)(.+)$/i);
  if (m) return { intencao: "editar_conta", params: { termo: m[1].trim(),
    valor: /r\$|reais/.test(norm(m[2])) ? valorDe(m[2]) : null,
    vencimento: dataDe(norm(m[2])) } };
  m = t.match(/saida de\s+([\d.,]+)\s*(?:[a-z]{1,3}\s+)?de\s+(.+?)\s+para\s+(?:o\s+|a\s+)?(?:projeto\s+|obra\s+)?(?:do\s+|da\s+|de\s+)?(.+)$/)
    || t.match(/(?:saiu|sairam|manda|mandar|envia|enviar|retirada de|retira|retirar)\s+([\d.,]+)\s*(?:[a-z]{1,3}\s+)?(?:de\s+)?(.+?)\s+(?:para|pro|pra)\s+(?:o\s+|a\s+)?(?:projeto\s+|obra\s+)?(?:do\s+|da\s+|de\s+)?(.+)$/);
  if (m) return { intencao: "saida_estoque", params: {
    qtd: Number(m[1].replace(/\./g,"").replace(",",".")), item: m[2].trim(), projeto: m[3].trim() } };
  m = t.match(/devol(?:ve|ver|ucao de)\s+([\d.,]+)?\s*(?:de\s+)?(.+?)(?:\s+ao estoque|\s+para o estoque)?$/);
  if (m && /devol/.test(t)) return { intencao: "devolucao_estoque", params: {
    qtd: m[1] ? Number(m[1].replace(/\./g,"").replace(",",".")) : null, item: m[2].trim() } };
  m = original.match(/(?:atualiza|atualizar|edita|editar)\s+(?:o\s+)?fornecedor\s+(.+?)(?:,|\s+telefone\s+|\s+email\s+|\s+cidade\s+)(.+)$/i);
  if (m) return { intencao: "atualizar_fornecedor", params: { termo: m[1].trim(),
    telefone: (m[2].match(/(\(?\d{2}\)?\s?9?\d{4}[- ]?\d{4})/)||[])[1] || null,
    email: (m[2].match(/[\w.+-]+@[\w-]+\.[\w.]+/)||[])[0] || null,
    cidade: (m[2].match(/cidade\s+([A-Za-zÀ-ÿ ]+)$/i)||[])[1] || null } };
  m = original.match(/(?:atualiza|atualizar|edita|editar)\s+(?:o\s+)?cliente\s+(.+?)(?:,|\s+telefone\s+|\s+email\s+|\s+cidade\s+)(.+)$/i);
  if (m) return { intencao: "atualizar_cliente", params: { termo: m[1].trim(),
    telefone: (m[2].match(/(\(?\d{2}\)?\s?9?\d{4}[- ]?\d{4})/)||[])[1] || null,
    email: (m[2].match(/[\w.+-]+@[\w-]+\.[\w.]+/)||[])[0] || null,
    cidade: (m[2].match(/cidade\s+([A-Za-zÀ-ÿ ]+)$/i)||[])[1] || null } };
  m = original.match(/(?:fecha|fechar|registra|registrar)\s+(?:a\s+)?venda\s+(?:do|da|de)\s+(.+?)(?:\s+por\s+|\s+em\s+|\s+r\$|$)/i);
  if (m) return { intencao: "fechar_venda", params: { termo: m[1].trim(),
    valor: valorDe(original),
    parcelas: Number((t.match(/\bem\s+(\d+)\s*x\b/)||[])[1] || 1) } };
  m = original.match(/(?:gera|gerar|monta|montar|cria|criar|faz|fazer|nova)?\s*(?:a\s+)?proposta\s+(?:para\s+)?(?:o\s+|a\s+)?(.+?)(?:\s+com\s+|\s*,\s*|\s+)(\d+)\s*m[óo]dulos/i)
    || original.match(/(?:gera|gerar|monta|montar|cria|criar|faz|fazer|nova)\s+(?:a\s+)?proposta\s+(?:(?:lmn|mn|lss|iss|le)\s+)?(?:para\s+)?(?:o\s+|a\s+)?(.+)$/i)
    || original.match(/^proposta\s+(?:(?:lmn|mn|lss|iss|le)\s+)?(?:para\s+)(?:o\s+|a\s+)?(.+)$/i)
    || original.match(/^(?:gera|gerar|monta|montar|cria|criar|faz|fazer|nova)?\s*(?:a\s+)?proposta\s+de\s+(?:manutenção preventiva|manutencao preventiva|manutenção|manutencao|preventiva|seguro)\s+(?:para\s+)?(?:o\s+|a\s+)?(.+)$/i);
  if (m) {
    const kitM = original.match(/kit\s+(?:de\s+)?(?:r\$\s*)?([\d.,]+)/i);
    const modelo = modeloDe(t);
    const precoAno = (anos) => {
      const mm = original.match(new RegExp(anos + "\\s*anos?\\s*(?:de\\s*)?(?:r\\$\\s*)?([\\d.,]+)", "i"));
      return mm ? valorDe("R$ " + mm[1]) : null;
    };
    let cliente = m[1].replace(/,.*$/, "").replace(/\s+kit\b.*$/i, "")
      .replace(/\s+(?:de\s+)?r\$\s*[\d.,]+.*$/i, "").trim()
      .replace(/^(?:lmn|mn|lss|iss|le)\s+/i, "").replace(/\s+(?:lmn|mn|lss|iss|le)$/i, "")
      .replace(/^(?:de\s+)?(?:manutenção preventiva|manutencao preventiva|manutenção|manutencao|preventiva|seguro)\s+(?:para\s+)?/i, "")
      .replace(/^para\s+/i, "").trim();
    const descM = original.match(/,\s*(.+?)\s+(?:de\s+)?r\$\s*[\d.,]+/i);
    return { intencao: "gerar_proposta", params: {
      cliente: cliente || null, modelo,
      modulos: m[2] ? Number(m[2]) : null,
      kit: kitM ? valorDe("R$ " + kitM[1]) : null,
      valor: modelo === "LMN" ? valorDe(original) : null,
      descricao: modelo === "LMN" && descM ? descM[1].trim() : null,
      preco_1_ano: modelo === "LSS" ? precoAno(1) : null,
      preco_2_anos: modelo === "LSS" ? precoAno(2) : null,
      preco_3_anos: modelo === "LSS" ? precoAno(3) : null } };
  }
  if (/\bconcili/.test(t)) return { intencao: "conciliacao_assistida" };
  m = original.match(/(?:prepara|preparar|monta|montar)\s+(?:a\s+)?entrega(?:\s+t[ée]cnica)?\s+(?:do|da|de)\s+(.+)$/i);
  if (m) return { intencao: "preparar_entrega", params: { termo: m[1].trim() } };

  // ---- consultas (fase 1) ----

  // ---- cobertura total: consultas ----
  // Visualizar projetos em linguagem simples.
  m = original.match(/^(?:ver|ve|mostra|mostrar|lista|listar|quais(?:\s+são|\s+sao)?)\s+(?:os\s+)?projetos?(?:\s+(?:do|da|de)\s+(.+?))?\??$/i)
    || original.match(/^projetos?(?:\s+(?:em andamento|abertos|ativos))?\??$/i);
  if (m) return { intencao: "projetos_lista", params: { termo: m[1] ? m[1].trim() : null } };
  m = original.match(/(?:como\s+est[aá]|ver|ve|mostra|mostrar|status|situa[cç][aã]o)\s+(?:o\s+|a\s+)?projeto\s+(?:do|da|de)?\s*(.+?)\??$/i)
    || original.match(/^projeto\s+(?:do|da|de)\s+(.+?)\??$/i);
  if (m) return { intencao: "projeto_resumo", params: { termo: m[1].trim() } };
  m = original.match(/(?:busca|buscar|acha|achar|procura|procurar|ficha(?:\s+completa)?\s+(?:do|da|de)|tudo\s+(?:do|da|de|sobre)|como\s+esta\s+(?:o|a)?\s*(?:cliente|projeto|lead)?)\s+(.+?)\??$/i);
  if (m && /^(busca|buscar|acha|achar|procura|procurar|ficha|tudo|como)/.test(t))
    return { intencao: "busca_universal", params: { termo: m[1].replace(/\?$/,"").replace(/^(cliente|projeto|lead|fornecedor)\s+/i,"").trim() } };
  if (/\b(ranking|rank|tv mes)\b/.test(t)) return { intencao: "ranking_vendas" };
  if (/\bdre\b/.test(t)) return { intencao: "dre_mes" };
  if (/\bfluxo de caixa\b/.test(t)) return { intencao: "fluxo_caixa" };
  if (/\bdashboard\b/.test(t)) return { intencao: "dashboard_resumo" };
  if (/\b(precificacao|precificacoes|propostas?)\b/.test(t)) {
    const mm = original.match(/(?:do|da|de|para)\s+(.+?)\??$/i);
    return { intencao: "precificacoes", params: { termo: mm ? mm[1].trim() : null } };
  }
  if (/\bentrega/.test(t)) {
    const mm = original.match(/(?:do|da|de)\s+(.+?)\??$/i);
    return { intencao: "entrega_tecnica", params: { termo: mm ? mm[1].trim() : null } };
  }
  if (/\bprotocolos?\b/.test(t)) {
    const mm = original.match(/(?:do|da|de)\s+(.+?)\??$/i);
    return { intencao: "protocolos", params: { termo: mm ? mm[1].trim() : null } };
  }
  if (/\b(campo|equipe em campo)\b/.test(t)) return { intencao: "campo_resumo" };
  if (/\b(seguro|monitoramento)\b/.test(t)) {
    const mm = original.match(/(?:do|da|de)\s+(.+?)\??$/i);
    return { intencao: "seguros_resumo", params: { termo: mm ? mm[1].trim() : null } };
  }
  if (/\bpreventiva\b/.test(t)) {
    const mm = original.match(/(?:do|da|de)\s+(.+?)\??$/i);
    return { intencao: "preventiva_resumo", params: { termo: mm ? mm[1].trim() : null } };
  }
  m = original.match(/(?:projeto\s*360|custo|margem)\s+(?:do|da|de)\s+(?:projeto\s+)?(.+?)\??$/i);
  if (m) return { intencao: "projeto360", params: { termo: m[1].trim() } };
  if (/\b(extrato|conciliacao|saldo das contas|saldo em conta)\b/.test(t))
    return { intencao: "extrato_resumo" };
  if (/\bcontas fixas\b/.test(t)) return { intencao: "contas_fixas" };
  if (/\b(notas emitidas|notas recebidas|notas fiscais)\b/.test(t) || (/\bquais notas\b/.test(t) && !/\b(falta|pendent|emitir)\b/.test(t))) {
    const mm = original.match(/(?:do|da|de)\s+(.+?)\??$/i);
    return { intencao: "notas_fiscais", params: { termo: mm ? mm[1].trim() : null } };
  }
  if (/\b(avisos|comunicacao)\b/.test(t)) return { intencao: "avisos_resumo" };
  if (/\b(escala|documentos de rh|nr35|nr10)\b/.test(t)) return { intencao: "escala_rh" };
  if (/\bfechamento do mes\b/.test(t)) return { intencao: "fechamento_mes" };
  if (/\b(entregues|concluidos)\b/.test(t) && /\b(conta|nota|penden)/.test(t))
    return { intencao: "cruzada_pendencias" };
  if (/\bagenda\b/.test(t) && /\b(semana|amanha|dia)\b/.test(t))
    return { intencao: "agenda_periodo", params: { data: dataDe(t) || hoje(), dias: /semana/.test(t) ? 6 : 0 } };
  if (/\bcontas?\b/.test(t) && /\b(venc|semana|hoje|amanha)\b/.test(t))
    return { intencao: "contas_vencendo" };
  if (/\binadimplen/.test(t) || /\b(atrasad|vencid).*\b(conta|receber|cliente)/.test(t))
    return { intencao: "inadimplentes" };
  if (/\bleads?\b/.test(t) && /\b(parad|sem retorno|retorno|abert)/.test(t))
    return { intencao: "leads_parados" };
  if (/\b(vendas?|vendemos|vendeu|ranking)\b/.test(t)) return { intencao: "vendas_mes" };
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
    [token || null,
     usuario && Number.isFinite(Number(usuario.id)) ? Number(usuario.id) : null,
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

/* ---- simplicidade (22/12/2026): perguntar só o que falta ----
 * preparar()/consulta lança falta(campo, pergunta, opcoes?): a rota guarda
 * a pendência em lumerinho_acoes (status aguardando_dado) e a próxima
 * mensagem do mesmo usuário é a resposta. Com opcoes, a pergunta é
 * numerada e a resposta é o número (ou parte do rótulo). */
function falta(campo, pergunta, opcoes) {
  const e = new ApiError(pergunta);
  e.falta = { campo, pergunta, opcoes: opcoes || null };
  return e;
}
const PERGUNTAS = {
  cliente_nome: "Qual é o nome do lead? Ex.: Maria Silva",
  cliente: "Proposta para quem? Me diz o nome do cliente ou lead.",
  modulos: "Quantos módulos? Ex.: 10",
  kit: "Qual é o custo do kit? Ex.: R$ 12000",
  data: "Para qual dia? Ex.: sexta, amanhã ou 25/12",
  cliente_termo: "Serviço de quem? Me diz o cliente ou o projeto.",
  descricao: "Custo de quê? Ex.: frete, material, equipe",
  valor: "Qual é o valor? Ex.: R$ 500",
  projeto: "De qual projeto? Me diz o nome do cliente ou o código (ex.: LE 1424-12-26).",
  item: "Qual material? Me diz o nome do item como está no estoque.",
  qtd: "Qual a quantidade? Ex.: 10",
  termo: "De qual projeto? Me diz o nome do cliente ou o código (ex.: LE 1424-12-26).",
};
/* Resolve projeto pelo nome do cliente/código; vários parecidos viram
 * pergunta numerada em vez de chutar. patch: campo que recebe o id. */
async function resolverProjeto(termo, patch) {
  const campo = patch || "projeto_id";
  const termoNorm = norm(termo);
  const todos = await all(
    `SELECT id,id_projeto,cliente,cliente_id,status_projeto,status_nf,venda_valor,empresa
     FROM instalacao ORDER BY COALESCE(id_projeto,''), id LIMIT 2000`);
  await require("./cliente-codigo").enriquecerCodigos(all, todos);
  const { casaCodigo } = require("./cliente-codigo");
  const rows = todos.filter((r) =>
    casaCodigo(termo, r.cliente_codigo, r.cliente_codigo_legado) ||
    norm(r.cliente).includes(termoNorm) || norm(identProj(r)).includes(termoNorm) ||
    termoNorm.split(" ").every((tok) => norm(r.cliente).includes(tok))).slice(0, 6);
  if (!rows.length) return null;
  const exato = rows.find((r) => norm(identProj(r)) === norm(termo) ||
    norm(r.cliente) === norm(termo));
  if (exato) return exato;
  if (rows.length > 1) {
    throw falta(campo, "Achei mais de um projeto parecido. Qual deles? Responde o número:\n" +
      rows.map((r, i) => `${i + 1}. ${rotuloProj(r)} (${r.status_projeto || ""})`).join("\n"),
      rows.map((r) => ({ rotulo: `${rotuloProj(r)}`,
        patch: { [campo]: r.id } })));
  }
  return rows[0];
}
async function projetoPorId(id) {
  return one(`SELECT id,id_projeto,cliente,status_projeto,status_nf,venda_valor,empresa
    FROM instalacao WHERE id=$1`, [Number(id)]);
}
async function resolverItem(termo) {
  const termoNorm = norm(termo);
  const todos = await all(
    `SELECT id,nome,unidade,saldo_inicial FROM estoque_itens
     WHERE ativo=1 ORDER BY nome LIMIT 2000`);
  const rows = todos.filter((r) => norm(r.nome).includes(termoNorm) ||
    termoNorm.split(" ").every((tok) => norm(r.nome).includes(tok))).slice(0, 6);
  if (!rows.length) return null;
  const exato = rows.find((r) => norm(r.nome) === norm(termo));
  if (exato) return exato;
  if (rows.length > 1) {
    throw falta("item_id", "Achei mais de um material parecido. Qual deles? Responde o número:\n" +
      rows.map((r, i) => `${i + 1}. ${r.nome}`).join("\n"),
      rows.map((r) => ({ rotulo: r.nome, patch: { item_id: r.id } })));
  }
  return rows[0];
}
async function itemPorId(id) {
  return one("SELECT id,nome,unidade,saldo_inicial FROM estoque_itens WHERE id=$1", [Number(id)]);
}
async function saldoItem(itemId) {
  const r = await one(
    `SELECT COALESCE((SELECT saldo_inicial FROM estoque_itens WHERE id=$1),0)
       + COALESCE((SELECT SUM(qtd) FROM estoque_entradas WHERE item_id=$1),0)
       - COALESCE((SELECT SUM(qtd) FROM estoque_saidas WHERE item_id=$1),0)
       + COALESCE((SELECT SUM(d.qtd) FROM estoque_devolucoes d
                    JOIN estoque_saidas s ON s.id=d.saida_id WHERE s.item_id=$1),0) AS saldo`,
    [Number(itemId)]).catch(() => null);
  return r ? Number(r.saldo) : null;
}
const centroDoProjeto = (proj) => proj.id_projeto && proj.cliente
  ? `${proj.id_projeto} - ${proj.cliente}` : (proj.id_projeto || proj.cliente || "");
function categoriaCusto(descricao) {
  const d = norm(descricao);
  if (/frete|transporte|entrega|carreto/.test(d)) return "Transporte";
  if (/combustivel|gasolina|diesel|pedagio/.test(d)) return "Combustível";
  if (/material|cabo|modulo|inversor|estrutura|parafuso|conector/.test(d)) return "Material";
  if (/equipe|mao de obra|instalador|diaria|terceiriz/.test(d)) return "Mão de obra";
  if (/alimenta|almoco|lanche|marmita/.test(d)) return "Alimentação";
  if (/hospedagem|hotel|pousada/.test(d)) return "Hospedagem";
  if (/ferramenta|equipamento|aluguel/.test(d)) return "Equipamentos";
  return "Custo do projeto";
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
    // Mesma fonte do rank/TV: vendas registradas (tabela vendas, ponte
    // da App 1 + fechar venda v2), não oportunidades ganhas estimadas.
    const rows = await all(
      `SELECT vendedor, COUNT(*) AS n, COALESCE(SUM(valor),0) AS total
       FROM vendas WHERE substr(data,1,7)=$1
       GROUP BY vendedor ORDER BY total DESC LIMIT 15`, [mes]);
    const total = rows.reduce((s, r) => s + Number(r.total || 0), 0);
    return { texto: rows.length
      ? `Vendas registradas em ${mes.slice(5, 7)}/${mes.slice(0, 4)}: ${brl(total)}\n` +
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
        (rows.length ? "\n" + rows.slice(0, 15).map((r) => `• ${rotuloProj(r)} — ${r.status_nf}`).join("\n") : "") +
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
      if (!p.cliente_nome) throw falta("cliente_nome", PERGUNTAS.cliente_nome);
      const negocio = TIPOS_NEGOCIO[p.negocio] ? p.negocio : "instalacao";
      const body = { cliente_nome: p.cliente_nome, cidade: p.cidade || undefined,
        telefone: p.telefone || undefined, etapa: "LEAD", tipo: negocio,
        obs: p.conta_luz ? `Conta de luz informada: ${brl(p.conta_luz)} (via Lumerinho)` : "Lead via Lumerinho" };
      await exigirRota(usuario, "POST", "crm/oportunidades", body);
      return { body, resumo: `Criar lead "${p.cliente_nome}" (negócio: ${TIPOS_NEGOCIO[negocio]})${p.cidade ? " em " + p.cidade : ""}` +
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
      return `Lead criado${op.numero ? " (" + op.numero + ")" : ""}: ${payload.body.cliente_nome} ` +
        `(negócio: ${TIPOS_NEGOCIO[payload.body.tipo] || payload.body.tipo || "Instalação"}).${tarefa}`;
    },
    acoes: [{ rotulo: "Abrir CRM", tela: "crm" }],
  },
  criar_conta: {
    async preparar(usuario, p) {
      if (!p.fornecedor_cliente || !p.valor || !p.vencimento) {
        throw new ApiError("Faltou dado. Ex.: \"lança conta de energia de R$ 450 vencendo dia 25\".");
      }
      const body = { tipo: p.tipo, fornecedor_cliente: p.fornecedor_cliente,
        valor: p.valor, vencimento: p.vencimento,
        categoria: p.categoria || undefined, observacao: "Via Lumerinho" };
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
      if (!p.item && !p.item_id) throw falta("item", PERGUNTAS.item);
      if (!p.qtd) throw falta("qtd", PERGUNTAS.qtd);
      exigirAba(usuario, ["estoque"], "estoque");
      const item = p.item_id ? await itemPorId(p.item_id) : await resolverItem(p.item);
      if (!item) throw new ApiError(`Não encontrei item de estoque com "${p.item}". Confira o nome na tela de Estoque ou me diz de outro jeito.`);
      const proj = p.projeto_id ? await projetoPorId(p.projeto_id)
        : (p.projeto ? await resolverProjeto(p.projeto) : null);
      if (p.projeto && !proj) throw new ApiError(
        `Não encontrei o projeto "${p.projeto}" para vincular a entrada. Me diz o código (ex.: LE 1424-12-26) ou o nome exato do cliente.`);
      let aviso = "";
      if (p.nf && p.fornecedor) {
        const dup = await one(
          `SELECT COUNT(*) AS n FROM estoque_entradas
           WHERE nf=$1 AND lower(COALESCE(fornecedor,''))=lower($2)`, [String(p.nf), p.fornecedor]);
        if (Number(dup.n) > 0) aviso = `\n⚠️ ATENÇÃO: já existe entrada com NF ${p.nf} do fornecedor ${p.fornecedor}. Confira se não é duplicidade antes de confirmar.`;
      }
      const body = { item_id: item.id, qtd: p.qtd, preco_unit: p.preco_unit || 0,
        fornecedor: p.fornecedor || undefined, nf: p.nf ? String(p.nf) : undefined,
        data: hoje(),
        origem: proj ? `lumerinho:projeto:${proj.id_projeto || proj.id}` : "lumerinho" };
      await exigirRota(usuario, "POST", "estoque/entradas", body);
      return { body, projeto_rotulo: proj ? `${rotuloProj(proj)}` : null,
        resumo: `Entrada de material: ${p.qtd} ${item.unidade || p.unidade || ""} de ` +
        `"${item.nome}"${proj ? ` vinculada ao projeto ${rotuloProj(proj)}` : ""}` +
        `${p.nf ? ", NF " + p.nf : ""}${p.fornecedor ? ", fornecedor " + p.fornecedor : ""}.${aviso}` };
    },
    async executar(ctx, payload) {
      const r = await estoque.rotaEstoque("POST", "estoque/entradas", payload.body, {}, ctx.quem, ctx.ip, ctx.usuario);
      return `Entrada registrada no estoque (id ${(r.valor && r.valor.id) || "?"})` +
        (payload.projeto_rotulo ? `, vinculada ao projeto ${payload.projeto_rotulo}.` : ".");
    },
    acoes: [{ rotulo: "Abrir Estoque", tela: "estoque" }],
  },
  criar_compromisso: {
    async preparar(usuario, p) {
      if (!p.data) throw falta("data", PERGUNTAS.data);
      if (!p.cliente_termo && !p.projeto_id &&
          /^(instalação|instalacao|visita|manutenção|manutencao|vistoria|serviço|servico|entrega)\s*$/i.test(p.titulo || ""))
        throw falta("cliente_termo", PERGUNTAS.cliente_termo);
      const proj = p.projeto_id ? await projetoPorId(p.projeto_id)
        : (p.cliente_termo ? await resolverProjeto(p.cliente_termo) : null);
      const tipos = { instalacao: "Instalação", visita: "Visita", manutencao: "Manutenção",
        vistoria: "Vistoria", entrega: "Entrega", reuniao: "Reunião", servico: "Serviço" };
      const tipoRotulo = tipos[p.tipo_servico] || null;
      const titulo = proj && tipoRotulo
        ? `${tipoRotulo} ${rotuloProj(proj)}`.trim()
        : p.titulo;
      const conflito = p.hora_ini ? await one(
        `SELECT titulo FROM agenda_itens WHERE data=$1 AND ativo=1 AND hora_ini=$2 LIMIT 1`,
        [p.data, p.hora_ini]) : null;
      const body = { titulo, data: p.data, hora_ini: p.hora_ini || undefined,
        categoria: tipoRotulo || undefined,
        descricao: proj ? `Projeto ${rotuloProj(proj)} (via Lumerinho)`
          : (p.cliente_termo ? `Cliente ${p.cliente_termo} (via Lumerinho)` : undefined) };
      await exigirRota(usuario, "POST", "agenda/itens", body);
      return { body, resumo: `Agendar "${titulo}" em ${dataBr(p.data)}` +
        `${p.hora_ini ? " às " + p.hora_ini : ""}` +
        (proj ? `, ligado ao projeto ${identProj(proj)}.` : ".") +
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
      const body = { marcacoes: [{ func_id: funcs[0].id, data: p.data || hoje(), situacao: "P",
        obs: "Via Lumerinho" }] };
      await exigirRota(usuario, "PUT", "pessoas/presenca", body);
      return { body, resumo: `Registrar presença (P) de ${funcs[0].nome} em ${dataBr(body.marcacoes[0].data)}.` };
    },
    async executar(ctx, payload) {
      await pessoas.rotaPessoas("PUT", "pessoas/presenca", payload.body, {});
      return "Presença registrada.";
    },
    acoes: [{ rotulo: "Abrir Presenças", tela: "presencas" }],
  },
};


/* ===== Cobertura total (pacotes 1 a 7) =====
 * Busca universal/ficha cruzada, mesma fonte das telas, consultas que
 * faltavam, edições e fluxos com confirmação, contexto de tela e base
 * de documento (XML de NF-e colado/anexado como texto). Mesmas travas:
 * permissão por aba, confirmação, auditoria, bloqueios intactos. */
const precificacao = require("./precificacao");
const entrega = require("./entrega");
const fiscal = require("./fiscal");
const banco = require("./banco");
const obras = require("./obras");
const rh = require("./rh");
const relatorios = require("./relatorios");
const indicadores = require("./indicadores");
const comercial = require("./comercial");

const like = (termo) => "%" + String(termo || "").trim() + "%";
/* Botão do arquivo para impressão da proposta: o MESMO PDF oficial de
 * 8 páginas do botão "Baixar PDF da proposta" das telas (Precificação
 * e CRM novo). O painel abre/baixa em aba nova; a rota exige login e
 * a mesma permissão da tela. */
const acaoImpressaoProposta = (id, modelo) => ({
  rotulo: `🖨️ Gerar arquivo para impressão (PDF${modelo ? " " + modelo : ""})`,
  url: `/api/v2/precificacao/orcamentos/${Number(id)}/pdf${modelo ? "?modelo=" + modelo : ""}`,
});
const acoesContrato = (precId) => ([
  { rotulo: "📄 Baixar contrato (PDF)",
    url: `/api/v2/precificacao/orcamentos/${Number(precId)}/contrato/pdf` },
  { rotulo: "📝 Baixar contrato editável (DOCX)",
    url: `/api/v2/precificacao/orcamentos/${Number(precId)}/contrato/docx` },
]);
const modeloDaProposta = (r) => {
  try { return JSON.parse(r.entrada || "{}").modelo || "LE"; } catch { return "LE"; }
};
async function sincronizarPonte() {
  try { await require("../pontes").sincronizarSeNecessario("lumerinho-busca"); } catch { /* leitura segue */ }
}
const lista = (rows, fmt, max = 10) => rows.length
  ? rows.slice(0, max).map(fmt).join("\n") + (rows.length > max ? `\n… e mais ${rows.length - max}.` : "")
  : "—";
async function buscarEntidades(usuario, termo) {
  await sincronizarPonte();
  // "busca L001" / "ficha do L001": resolve o ID para o cliente e a
  // busca segue pelo nome + cliente_id, achando os registros dele.
  const cliCod = await require("./cliente-codigo").clientePorCodigo(all, termo).catch(() => null);
  const q = like(cliCod ? cliCod.nome : termo); const achados = [];
  const tentar = async (abas, fn) => { if (temAba(usuario, abas)) { try { await fn(); } catch { /* módulo sem dado */ } } };
  await tentar(["clientes", "fiscal", "crm"], async () => {
    for (const r of await all(`SELECT id,nome,cpf_cnpj,codigo_lumeris FROM fiscal_tomadores
      WHERE nome ILIKE $1 OR COALESCE(cpf_cnpj,'') ILIKE $1 OR id=$2 ORDER BY nome LIMIT 6`,
      [q, cliCod ? cliCod.id : -1]))
      achados.push({ tipo: "Cliente", id: r.id, nome: r.nome,
        detalhe: [r.codigo_lumeris, r.cpf_cnpj].filter(Boolean).join(" · ") });
  });
  await tentar(["crm"], async () => {
    for (const r of await all(`SELECT id,numero,cliente_nome,etapa,vendedor,valor_estimado FROM crm_oportunidades
      WHERE cliente_nome ILIKE $1 OR COALESCE(numero,'') ILIKE $1 OR COALESCE(titulo,'') ILIKE $1
         OR cliente_id=$2
      ORDER BY atualizado_em DESC LIMIT 6`, [q, cliCod ? cliCod.id : -1]))
      achados.push({ tipo: "Oportunidade", id: r.id, nome: r.cliente_nome,
        detalhe: `${r.numero || ""} ${r.etapa} ${r.vendedor || ""} ${r.valor_estimado ? brl(r.valor_estimado) : ""}`.trim() });
  });
  await tentar(["obras", "instalacoes", "instalacao", "projeto360"], async () => {
    for (const r of await all(`SELECT id,id_projeto,cliente,status_projeto,status_nf,venda_valor FROM instalacao
      WHERE cliente ILIKE $1 OR COALESCE(id_projeto,'') ILIKE $1 OR cliente_id=$2
      ORDER BY id DESC LIMIT 6`, [q, cliCod ? cliCod.id : -1]))
      achados.push({ tipo: "Projeto", id: r.id, nome: `${rotuloProj(r)}`,
        detalhe: `${r.status_projeto || ""}${r.status_nf ? " · NF " + r.status_nf : ""}${r.venda_valor ? " · " + brl(r.venda_valor) : ""}` });
  });
  await tentar(["estoque"], async () => {
    for (const r of await all(`SELECT id,nome,fantasia,cnpj,cidade FROM estoque_fornecedores
      WHERE nome ILIKE $1 OR COALESCE(fantasia,'') ILIKE $1 OR COALESCE(cnpj,'') ILIKE $1 ORDER BY nome LIMIT 6`, [q]))
      achados.push({ tipo: "Fornecedor", id: r.id, nome: r.nome, detalhe: [r.fantasia, r.cidade].filter(Boolean).join(" · ") });
    for (const r of await all(`SELECT id,codigo,nome,categoria,unidade FROM estoque_itens
      WHERE ativo=1 AND (nome ILIKE $1 OR COALESCE(codigo,'') ILIKE $1) ORDER BY nome LIMIT 6`, [q]))
      achados.push({ tipo: "Item de estoque", id: r.id, nome: r.nome, detalhe: [r.codigo, r.categoria, r.unidade].filter(Boolean).join(" · ") });
  });
  await tentar(["rh", "presenca"], async () => {
    for (const r of await all(`SELECT id,nome,funcao,area,empresa FROM funcionarios
      WHERE ativo=1 AND nome ILIKE $1 ORDER BY nome LIMIT 6`, [q]))
      achados.push({ tipo: "Funcionário", id: r.id, nome: r.nome, detalhe: [r.funcao, r.area, r.empresa].filter(Boolean).join(" · ") });
  });
  await tentar(["fiscal", "fiscal_emitidas", "fiscal_recebidas"], async () => {
    for (const r of await all(`SELECT id,numero,tipo,status,data_emissao FROM fiscal_notas
      WHERE COALESCE(numero,'') ILIKE $1 OR COALESCE(chave,'') ILIKE $1 OR COALESCE(tomador,'') ILIKE $1
      ORDER BY id DESC LIMIT 6`, [q]))
      achados.push({ tipo: "Nota emitida", id: r.id, nome: `NF ${r.numero || r.id} (${r.tipo || ""})`,
        detalhe: `${r.status || ""} ${dataBr(r.data_emissao)}` });
    for (const r of await all(`SELECT id,numero,emitente,valor,emissao FROM fiscal_recebidas
      WHERE emitente ILIKE $1 OR COALESCE(numero,'') ILIKE $1 OR COALESCE(chave,'') ILIKE $1
      ORDER BY id DESC LIMIT 6`, [q]))
      achados.push({ tipo: "Nota recebida", id: r.id, nome: `NF ${r.numero || r.id} — ${r.emitente || ""}`,
        detalhe: `${brl(r.valor)} ${dataBr(r.emissao)}` });
  });
  return achados;
}
async function fichaCruzada(usuario, termo) {
  const achados = await buscarEntidades(usuario, termo);
  if (!achados.length) return `Não encontrei nada com "${termo}" no que o seu usuário pode ver.`;
  const partes = [`🔎 Busca por "${termo}" — ${achados.length} resultado(s):`,
    lista(achados, (a) => `• [${a.tipo}] ${a.nome}${a.detalhe ? " — " + a.detalhe : ""}`, 20)];
  // Ficha cruzada do cliente/projeto mais provável (nome casa).
  const cliente = achados.find((a) => a.tipo === "Cliente");
  const projeto = achados.find((a) => a.tipo === "Projeto");
  if (cliente && temAba(usuario, ["clientes", "fiscal", "crm"])) {
    const ops = await all(`SELECT numero,etapa,valor_estimado FROM crm_oportunidades
      WHERE cliente_id=$1 OR cliente_nome ILIKE $2 ORDER BY atualizado_em DESC LIMIT 6`,
      [cliente.id, like(cliente.nome)]);
    if (ops.length) partes.push("Oportunidades:\n" + lista(ops, (o) =>
      `• ${o.numero || ""} ${o.etapa}${o.valor_estimado ? " " + brl(o.valor_estimado) : ""}`));
    const projs = await all(`SELECT id_projeto,cliente,status_projeto,status_nf,venda_valor FROM instalacao
      WHERE cliente_id=$1 OR cliente ILIKE $2 ORDER BY id DESC LIMIT 6`, [cliente.id, like(cliente.nome)]);
    if (projs.length) partes.push("Projetos:\n" + lista(projs, (p) =>
      `• ${identProj(p)} ${p.status_projeto || ""}${p.status_nf ? " · NF " + p.status_nf : ""}${p.venda_valor ? " · " + brl(p.venda_valor) : ""}`));
  }
  if (projeto && temAba(usuario, ["receber", "financeiro"])) {
    const parc = await all(`SELECT n,data_prevista,valor,baixa_data FROM contas_parcelas
      WHERE origem='instalacao' AND ref=$1 ORDER BY n LIMIT 20`, [String(projeto.id)]);
    if (parc.length) {
      const abertas = parc.filter((p) => !p.baixa_data);
      partes.push(`Parcelas do projeto: ${parc.length} (${abertas.length} em aberto, ` +
        `${brl(abertas.reduce((s, p) => s + Number(p.valor || 0), 0))} a receber).`);
    }
  }
  if (projeto && temAba(usuario, ["agenda", "obras", "instalacoes"])) {
    const ag = await all(`SELECT titulo,data,hora_ini FROM agenda_itens
      WHERE ativo=1 AND titulo ILIKE $1 AND data>=$2 ORDER BY data LIMIT 6`, [like(termo), hoje()]);
    if (ag.length) partes.push("Agenda futura:\n" + lista(ag, (a) =>
      `• ${dataBr(a.data)} ${a.hora_ini || ""} ${a.titulo}`));
  }
  return partes.join("\n\n");
}

const CONSULTAS_NOVAS = {
  async projetos_lista(usuario, p) {
    exigirAba(usuario, ["obras", "instalacoes", "instalacao", "projeto360", "visaogeral", "clientes", "crm"], "projetos");
    await sincronizarPonte();
    // "ver projetos do cliente L1094" (29/12/2026): o termo chega como
    // "cliente L1094"; resolve o ID para o cliente e lista os projetos
    // dele em todas as tabelas (LE, LMN, preventiva e LSS), não só
    // instalação por nome.
    const termo = String(p.termo || "").replace(/^cliente\s+/i, "").trim() || null;
    const cliCod = termo
      ? await require("./cliente-codigo").clientePorCodigo(all, termo).catch(() => null)
      : null;
    const busca = cliCod ? cliCod.nome : termo;
    const tabs = [
      ["instalacao", "id_projeto", "status_projeto", "venda_valor", "Instalação"],
      ["manutencao", "id_projeto", "status_fin", "venda_valor", "Manutenção"],
      ["preventiva", "id_contrato", "status_fin", "venda_valor", "Preventiva"],
      ["seguros", "numero", "status_fin", "valor", "Seguro"],
    ];
    const rows = [];
    for (const [tab, colCod, colStatus, colValor, tipo] of tabs) {
      const cond = termo
        ? `WHERE cliente_id=$2 OR cliente ILIKE $1 OR COALESCE(${colCod},'') ILIKE $1`
        : "";
      const rs = await all(
        `SELECT id, ${colCod} AS id_projeto, cliente, ${colStatus} AS status, ${colValor} AS valor
         FROM ${tab} ${cond} ORDER BY id DESC LIMIT 12`,
        termo ? [like(busca), cliCod ? cliCod.id : -1] : []).catch(() => []);
      for (const r of rs) rows.push({ ...r, tipo });
    }
    rows.sort((a, b) => Number(b.id) - Number(a.id));
    const lista = rows.slice(0, 12);
    if (!lista.length) return { texto: termo
      ? `Não encontrei projeto com "${termo}". Tenta o código (ex.: LE 1424-12-26), o ID do cliente (ex.: L001) ou "ver projetos".`
      : "Nenhum projeto cadastrado ainda.",
      acoes: [{ rotulo: "Abrir Status dos Projetos", tela: "obras" }] };
    const titulo = cliCod
      ? `🏗️ Projetos de ${cliCod.nome} (${cliCod.codigo_lumeris || termo}) (${lista.length}):`
      : `🏗️ Projetos (${lista.length}${rows.length > 12 ? "+" : ""}):`;
    return { texto: titulo + "\n" +
      lista.map((r) => `• ${rotuloProj(r)} · ${r.tipo}${r.status ? " · " + r.status : ""}` +
        `${r.valor ? " · " + brl(r.valor) : ""}`).join("\n") +
      "\n\n" + 'Para ver um: "como está o projeto da Maria?"',
      acoes: [{ rotulo: "Abrir Status dos Projetos", tela: "obras" }] };
  },
  async projeto_resumo(usuario, p) {
    exigirAba(usuario, ["obras", "instalacoes", "instalacao", "projeto360", "visaogeral"], "projetos");
    if (!p.termo && !p.projeto_id) throw falta("termo", PERGUNTAS.termo);
    await sincronizarPonte();
    const proj = p.projeto_id ? await projetoPorId(p.projeto_id)
      : await resolverProjeto(p.termo, "projeto_id");
    if (!proj) return { texto: `Não encontrei projeto com "${p.termo}". ` +
      'Tenta o código (ex.: LE 1424-12-26), o nome completo ou "ver projetos".',
      acoes: [{ rotulo: "Abrir Status dos Projetos", tela: "obras" }] };
    const centro = centroDoProjeto(proj);
    const parc = await one(
      `SELECT COALESCE(SUM(CASE WHEN baixa_data IS NOT NULL THEN COALESCE(baixa_valor,valor) ELSE 0 END),0) AS recebido,
              COALESCE(SUM(CASE WHEN baixa_data IS NULL THEN valor ELSE 0 END),0) AS aberto,
              SUM(CASE WHEN baixa_data IS NULL AND data_prevista<$2 THEN 1 ELSE 0 END) AS vencidas
       FROM contas_parcelas WHERE origem='instalacao' AND ref=$1`,
      [String(proj.id), hoje()]).catch(() => ({}));
    const custos = await one(
      `SELECT COALESCE(SUM(valor),0) AS total, COUNT(*) AS n FROM custos WHERE centro_custos=$1`,
      [centro]).catch(() => ({}));
    const material = await one(
      `SELECT COALESCE(SUM(valor),0) AS total, COUNT(*) AS n FROM estoque_saidas
       WHERE vinc_tab='instalacao' AND vinc_ref=$1`, [proj.id]).catch(() => ({}));
    const entradas = await one(
      `SELECT COUNT(*) AS n FROM estoque_entradas WHERE origem=$1`,
      [`lumerinho:projeto:${proj.id_projeto || proj.id}`]).catch(() => ({}));
    const prox = await one(
      `SELECT titulo,data,hora_ini FROM agenda_itens WHERE ativo=1 AND data>=$1
         AND (titulo ILIKE $2 OR descricao ILIKE $2) ORDER BY data,hora_ini NULLS LAST LIMIT 1`,
      [hoje(), like(proj.id_projeto || proj.cliente || "")]).catch(() => null);
    let proxima = "Acompanhar o andamento na tela Status dos Projetos.";
    if (prox) proxima = `${prox.titulo} em ${dataBr(prox.data)}${prox.hora_ini ? " às " + prox.hora_ini : ""}.`;
    else if (String(proj.status_projeto || "").toUpperCase() === "CONCLUIDO" &&
             !["EMITIDA", "EMITIDO"].includes(String(proj.status_nf || "").toUpperCase()))
      proxima = "Projeto concluído: preparar a nota na tela Fiscal (eu não emito por comando).";
    else if (Number(parc.vencidas || 0) > 0)
      proxima = `Cobrar ${parc.vencidas} parcela(s) vencida(s) do cliente.`;
    const linhas = [
      `🏗️ ${rotuloProj(proj)}`,
      `• Status: ${proj.status_projeto || "sem status"}${proj.status_nf ? " · NF " + proj.status_nf : ""}`,
      `• Venda: ${brl(proj.venda_valor)} · Recebido: ${brl(parc.recebido)} · Em aberto: ${brl(parc.aberto)}`,
      `• Custos vinculados: ${brl(custos.total)} (${custos.n || 0} lançamento(s)) · Material da obra: ${brl(material.total)} (${material.n || 0} saída(s)${Number(entradas.n) ? ", " + entradas.n + " entrada(s) vinculada(s)" : ""})`,
      `• Próxima ação: ${proxima}`,
    ];
    return { texto: linhas.join("\n"),
      acoes: [{ rotulo: "Abrir Projeto 360°", tela: "projeto360" }] };
  },
  async busca_universal(usuario, p) {
    if (!p.termo) throw new ApiError("Me diz o nome ou código. Ex.: \"busca João Silva\" ou \"ficha do cliente Maria\".");
    return { texto: await fichaCruzada(usuario, p.termo),
      acoes: [{ rotulo: "Abrir CRM", tela: "crm" }] };
  },
  async ranking_vendas(usuario) {
    exigirAba(usuario, ["vendas", "comercial", "crm"], "ranking de vendas");
    const ano = Number(hoje().slice(0, 4));
    const v = await comercial.vendasComercial(ano, null).catch(() => null);
    const rows = v && Array.isArray(v.vendedores) ? v.vendedores
      : await all(`SELECT vendedor, COUNT(*) AS n, COALESCE(SUM(valor),0) AS total FROM vendas
          WHERE substr(data,1,4)=$1 GROUP BY vendedor ORDER BY total DESC LIMIT 15`, [String(ano)]);
    const normRows = rows.map((r) => ({ nome: r.vendedor || r.nome || "sem vendedor",
      n: r.vendas ?? r.n ?? "", total: r.faturamento ?? r.total ?? 0 }));
    return { texto: normRows.length
      ? `🏆 Ranking de vendas ${ano} (mesma fonte do rank/TV):\n` +
        normRows.map((r, i) => `${i + 1}. ${r.nome} — ${r.n} venda(s), ${brl(r.total)}`).join("\n")
      : "Sem vendas registradas neste ano ainda.",
      acoes: [{ rotulo: "Abrir Ranking", tela: "ranking" }] };
  },
  async dre_mes(usuario) {
    exigirAba(usuario, ["financeiro", "dre_contabil"], "DRE");
    const r = await relatorios.rotaRelatorios("GET", "relatorios/dre", {},
      { ano: hoje().slice(0, 4) }, "", "", usuario).catch(() => null);
    const v = r && r.valor ? r.valor : {};
    const linhas = v.linhas || v.itens || [];
    const pegar = (re) => { const l = linhas.find((x) => re.test(norm(x.nome || x.descricao || x.rotulo || "")));
      return l ? (l.mes ?? l.valor ?? l.total ?? (Array.isArray(l.valores) ? l.valores[Number(hoje().slice(5, 7)) - 1] : null)) : null; };
    const rb = pegar(/receita bruta/), ll = pegar(/lucro liquido|resultado/);
    return { texto: `📊 DRE ${hoje().slice(5, 7)}/${hoje().slice(0, 4)} (mesma fonte da tela de Relatórios):` +
      (rb !== null && rb !== undefined ? `\n• Receita bruta do mês: ${brl(rb)}` : "") +
      (ll !== null && ll !== undefined ? `\n• Resultado do mês: ${brl(ll)}` : "") +
      (rb == null && ll == null ? "\nAbra Relatórios > DRE para o detalhamento linha a linha." : ""),
      acoes: [{ rotulo: "Abrir Relatórios", tela: "relatorios" }] };
  },
  async fluxo_caixa(usuario) {
    exigirAba(usuario, ["fluxo", "financeiro"], "fluxo de caixa");
    const r = await indicadores.rotaIndicadores("GET", "fluxo", {}, { dias: 90 },
      { usuario }).catch(() => null);
    const v = r && r.valor ? r.valor : {};
    const saldo = v.saldo_atual ?? v.saldo ?? null;
    const proj = v.saldo_projetado ?? v.projetado ?? null;
    return { texto: "💧 Fluxo de caixa (mesma fonte da tela):" +
      (saldo !== null ? `\n• Saldo atual: ${brl(saldo)}` : "") +
      (proj !== null ? `\n• Saldo projetado (90 dias): ${brl(proj)}` : "") +
      (saldo === null && proj === null ? "\nAbra Banco > Fluxo para a projeção detalhada." : ""),
      acoes: [{ rotulo: "Abrir Fluxo", tela: "fluxo" }] };
  },
  async dashboard_resumo(usuario) {
    const partes = [];
    const tentar = async (fn) => { try { partes.push((await fn()).texto); } catch { /* sem aba */ } };
    await tentar(() => CONSULTAS.contas_vencendo(usuario));
    await tentar(() => CONSULTAS.vendas_mes(usuario));
    await tentar(() => CONSULTAS.estoque_minimo(usuario));
    await tentar(() => CONSULTAS.obras_andamento(usuario));
    await tentar(() => CONSULTAS.agenda_hoje(usuario));
    return { texto: "📌 Dashboard (pelas fontes das telas):\n\n" +
      (partes.length ? partes.join("\n\n") : "Nada para mostrar com o seu acesso."),
      acoes: [{ rotulo: "Abrir Dashboard", tela: "dashboard" }] };
  },
  async precificacoes(usuario, p) {
    exigirAba(usuario, ["precificacao"], "precificação");
    const rows = await all(`SELECT id,cliente,preco,margem,status,criado_em FROM precificacoes
      ${p.termo ? "WHERE cliente ILIKE $1" : ""} ORDER BY id DESC LIMIT 12`,
      p.termo ? [like(p.termo)] : []);
    return { texto: rows.length ? "🧮 Precificações/propostas:\n" + lista(rows, (r) =>
      `• #${r.id} ${r.cliente} — ${brl(r.preco)} (${r.status}) ${dataBr(r.criado_em)}`)
      : "Nenhuma precificação encontrada.",
      acoes: [{ rotulo: "Abrir Precificação", tela: "precificacao" }] };
  },
  /* Arquivo para impressão da proposta salva: acha a proposta do
   * cliente e devolve o botão do PDF oficial. Mais de uma parecida
   * vira pergunta numerada (não chuta); sem cliente, lista as mais
   * recentes para escolher. Mesma aba da tela de Proposta. */
  async proposta_impressao(usuario, p) {
    exigirAba(usuario, ["precificacao"], "precificação/proposta");
    const rotuloProposta = (r) =>
      `#${r.id} ${modeloDaProposta(r)} ${r.cliente} — ${brl(r.preco)} (${r.status || "ABERTO"}) ${dataBr(r.criado_em)}`;
    const devolver = (r) => ({ texto:
      `🖨️ Proposta ${rotuloProposta(r)}.\n` +
      "Toca no botão abaixo para gerar o arquivo para impressão (PDF oficial, igual ao da tela de Proposta).",
      acoes: [acaoImpressaoProposta(r.id, p.modelo || modeloDaProposta(r)),
        { rotulo: "Abrir Precificação", tela: "precificacao" }] });
    if (p.proposta_id || p.codigo) {
      const r = p.proposta_id
        ? await one(`SELECT id,cliente,preco,status,criado_em,entrada
            FROM precificacoes WHERE id=$1`, [Number(p.proposta_id)])
        : await one(`SELECT id,cliente,preco,status,criado_em,entrada
            FROM precificacoes WHERE UPPER(COALESCE(numero_proposta,'')) LIKE $1 ORDER BY id DESC LIMIT 1`,
            [like(String(p.codigo).replace(/^(MN|ISS)\b/i, (s) => s.toUpperCase() === "MN" ? "LMN" : "LSS"))]);
      if (!r) return { texto: `Não encontrei a proposta ${p.proposta_id ? "#" + p.proposta_id : p.codigo}.`,
        acoes: [{ rotulo: "Abrir Precificação", tela: "precificacao" }] };
      return devolver(r);
    }
    let rows = p.termo
      ? await all(`SELECT id,cliente,preco,status,criado_em,entrada FROM precificacoes
          WHERE cliente ILIKE $1 ORDER BY id DESC LIMIT 8`, [like(p.termo)])
      : await all(`SELECT id,cliente,preco,status,criado_em,entrada FROM precificacoes
          ORDER BY id DESC LIMIT 8`);
    if (p.modelo) rows = rows.filter((r) => modeloDaProposta(r) === p.modelo);
    if (!rows.length) return { texto: p.termo
      ? `Não encontrei proposta salva para "${p.termo}". Gera uma com "proposta para ${p.termo}, 10 módulos, kit de R$ 12000" que eu já devolvo o botão de imprimir.`
      : "Ainda não tem proposta salva para imprimir.",
      acoes: [{ rotulo: "Abrir Precificação", tela: "precificacao" }] };
    /* Uma só (ou a mais recente de um cliente com nome exato): direto. */
    const exatas = p.termo
      ? rows.filter((r) => norm(r.cliente) === norm(p.termo)) : [];
    if (rows.length === 1) return devolver(rows[0]);
    if (exatas.length === 1 && rows.every((r) => norm(r.cliente) === norm(p.termo)))
      return devolver(rows[0]);
    throw falta("proposta_id",
      (p.termo ? `Achei ${rows.length} propostas para "${p.termo}". Qual delas você quer imprimir?`
        : "Qual proposta você quer imprimir?") +
      " Responde o número:\n" +
      rows.map((r, i) => `${i + 1}. ${rotuloProposta(r)}`).join("\n"),
      rows.map((r) => ({ rotulo: rotuloProposta(r),
        patch: { proposta_id: r.id } })));
  },
  async entrega_tecnica(usuario, p) {
    exigirAba(usuario, ["entregas", "campo"], "entrega técnica");
    const rows = await all(`SELECT e.vinc_tab,e.vinc_ref,e.gerado_em,i.id_projeto,i.cliente
      FROM entregas_tecnicas e LEFT JOIN instalacao i ON e.vinc_tab='instalacao' AND i.id=e.vinc_ref
      ${p.termo ? "WHERE i.cliente ILIKE $1 OR i.id_projeto ILIKE $1" : ""}
      ORDER BY e.atualizado_em DESC LIMIT 12`, p.termo ? [like(p.termo)] : []);
    const pend = await one(`SELECT COUNT(*) AS n FROM instalacao i
      WHERE i.status_projeto='CONCLUIDO' AND NOT EXISTS
        (SELECT 1 FROM entregas_tecnicas e WHERE e.vinc_tab='instalacao' AND e.vinc_ref=i.id)`);
    return { texto: (rows.length ? "🔧 Entregas técnicas:\n" + lista(rows, (r) =>
      `• ${r.id_projeto || r.vinc_ref} ${r.cliente || ""} — gerada ${dataBr(r.gerado_em)}`)
      : "Nenhuma entrega técnica registrada.") +
      `\nProjetos concluídos sem entrega: ${pend.n}.`,
      acoes: [{ rotulo: "Abrir Entrega técnica", tela: "entregas" }] };
  },
  async protocolos(usuario, p) {
    exigirAba(usuario, ["protocolos", "obras"], "protocolos");
    const rows = await all(`SELECT numero_interno,numero,cliente_nome,status,prazo,responsavel FROM protocolos
      ${p.termo ? "WHERE cliente_nome ILIKE $1 OR numero_interno ILIKE $1 OR COALESCE(numero,'') ILIKE $1"
        : "WHERE status NOT IN ('CONCLUIDO','CANCELADO')"}
      ORDER BY prazo NULLS LAST LIMIT 12`, p.termo ? [like(p.termo)] : []);
    return { texto: rows.length ? "📄 Protocolos:\n" + lista(rows, (r) =>
      `• ${r.numero_interno || r.numero || ""} ${r.cliente_nome || ""} — ${r.status}` +
      `${r.prazo ? ", prazo " + dataBr(r.prazo) : ""}${r.responsavel ? ", " + r.responsavel : ""}`)
      : "Nenhum protocolo encontrado.",
      acoes: [{ rotulo: "Abrir Protocolos", tela: "protocolos" }] };
  },
  async campo_resumo(usuario) {
    exigirAba(usuario, ["campo", "entregas"], "app de campo");
    const pessoas = await one("SELECT COUNT(*) AS n FROM campo_pessoas");
    const recebidos = await all(`SELECT tipo, COUNT(*) AS n FROM campo_recebidos
      WHERE substr(COALESCE(recebido_em,''),1,10)>=$1 GROUP BY tipo`, [somaDias(hoje(), -7)]);
    return { texto: `📱 App de campo: ${pessoas.n} pessoa(s) cadastrada(s).` +
      (recebidos.length ? "\nRecebido nos últimos 7 dias:\n" +
        recebidos.map((r) => `• ${r.tipo}: ${r.n}`).join("\n") : "\nNada recebido nos últimos 7 dias."),
      acoes: [{ rotulo: "Abrir Campo", tela: "campo" }] };
  },
  async seguros_resumo(usuario, p) {
    exigirAba(usuario, ["seguro", "monitoramento"], "seguro/monitoramento");
    const rows = await all(`SELECT numero,cliente,vig_fim,status_fin FROM seguros
      ${p.termo ? "WHERE cliente ILIKE $1 OR numero ILIKE $1" : "WHERE vig_fim>=$1"}
      ORDER BY vig_fim LIMIT 12`, p.termo ? [like(p.termo)] : [hoje()]);
    return { texto: rows.length ? "🛡️ Seguro/monitoramento:\n" + lista(rows, (r) =>
      `• ${r.numero || ""} ${r.cliente || ""} — vigência até ${dataBr(r.vig_fim)} (${r.status_fin || ""})`)
      : "Nenhum seguro/monitoramento encontrado.",
      acoes: [{ rotulo: "Abrir Seguro", tela: "seguro" }] };
  },
  async preventiva_resumo(usuario, p) {
    exigirAba(usuario, ["continua"], "manutenção preventiva");
    const rows = await all(`SELECT id_contrato,cliente,vig_fim,status_fin,equipe FROM preventiva
      ${p.termo ? "WHERE cliente ILIKE $1 OR id_contrato ILIKE $1" : "WHERE vig_fim>=$1"}
      ORDER BY vig_fim LIMIT 12`, p.termo ? [like(p.termo)] : [hoje()]);
    return { texto: rows.length ? "🧰 Preventiva:\n" + lista(rows, (r) =>
      `• ${r.id_contrato || ""} ${r.cliente || ""} — até ${dataBr(r.vig_fim)} (${r.status_fin || ""})`)
      : "Nenhum contrato de preventiva encontrado.",
      acoes: [{ rotulo: "Abrir Preventiva", tela: "continua" }] };
  },
  async projeto360(usuario, p) {
    exigirAba(usuario, ["projeto360", "financeiro", "instalacao"], "Projeto 360°");
    if (!p.termo) throw new ApiError("Me diz o projeto. Ex.: \"projeto 360 do João\" ou \"custo do projeto LE 1424-12-26\".");
    const proj = await one(`SELECT id,id_projeto,cliente,status_projeto,venda_valor FROM instalacao
      WHERE cliente ILIKE $1 OR id_projeto ILIKE $1 ORDER BY id DESC LIMIT 1`, [like(p.termo)]);
    if (!proj) return { texto: `Não encontrei projeto com "${p.termo}".` };
    const r = await relatorios.rotaRelatorios("GET", "relatorios/projeto360", {},
      { tab: "instalacao", id: proj.id }, "", "", usuario).catch(() => null);
    const v = r && r.valor ? r.valor : {};
    const custo = v.custo_total ?? v.custo ?? v.custos_total ?? null;
    const margem = v.margem ?? v.margem_pct ?? null;
    const recebido = await one(`SELECT COALESCE(SUM(baixa_valor),0) AS t FROM contas_parcelas
      WHERE origem='instalacao' AND ref=$1 AND baixa_data IS NOT NULL`, [String(proj.id)]);
    const aberto = await one(`SELECT COALESCE(SUM(valor),0) AS t, COUNT(*) AS n FROM contas_parcelas
      WHERE origem='instalacao' AND ref=$1 AND baixa_data IS NULL`, [String(proj.id)]);
    return { texto: `🎯 Projeto 360° — ${rotuloProj(proj)} (${proj.status_projeto || ""}):` +
      `\n• Venda: ${brl(proj.venda_valor)}` +
      (custo !== null ? `\n• Custo total: ${brl(custo)}` : "") +
      (margem !== null ? `\n• Margem: ${Number(margem).toLocaleString("pt-BR")}` : "") +
      `\n• Recebido: ${brl(recebido.t)} · Em aberto: ${brl(aberto.t)} (${aberto.n} parcela(s))`,
      acoes: [{ rotulo: "Abrir Projeto 360°", tela: "projeto360" }] };
  },
  async extrato_resumo(usuario) {
    exigirAba(usuario, ["extrato", "conciliacao"], "extrato/conciliação");
    const contas = await all(`SELECT id,nome FROM contas_fin ORDER BY id LIMIT 10`).catch(() => []);
    const movs = await all(`SELECT data,descricao,valor FROM extrato_mov
      ORDER BY data DESC, id DESC LIMIT 10`);
    const semConc = await one(`SELECT COUNT(*) AS n FROM extrato_mov m
      WHERE NOT EXISTS (SELECT 1 FROM conc_link c WHERE c.mov_id=m.id)`);
    return { texto: `🏦 Extrato: ${semConc.n} movimentação(ões) sem conciliação.` +
      (contas.length ? "\nContas: " + contas.map((c) => c.nome).join(", ") : "") +
      (movs.length ? "\nÚltimas movimentações:\n" + lista(movs, (m) =>
        `• ${dataBr(m.data)} ${m.descricao || ""} ${brl(m.valor)}`) : "\nSem movimentações importadas."),
      acoes: [{ rotulo: "Abrir Conciliação", tela: "conciliacao" }] };
  },
  async contas_fixas(usuario) {
    exigirAba(usuario, ["custos", "pagar"], "contas fixas");
    const mes = hoje().slice(0, 7);
    const rows = await all(`SELECT descricao,fornecedor,valor,vencimento,status FROM custos
      WHERE substr(COALESCE(vencimento,''),1,7)=$1 ORDER BY vencimento LIMIT 15`, [mes]);
    const total = rows.reduce((s, r) => s + Number(r.valor || 0), 0);
    return { texto: rows.length
      ? `🧾 Contas fixas de ${mes.slice(5, 7)}/${mes.slice(0, 4)}: ${rows.length}, total ${brl(total)}:\n` +
        lista(rows, (r) => `• ${r.descricao} ${brl(r.valor)} vence ${dataBr(r.vencimento)} (${r.status || ""})`, 15)
      : "Nenhuma conta fixa neste mês.",
      acoes: [{ rotulo: "Abrir Contas fixas", tela: "custos" }] };
  },
  async notas_fiscais(usuario, p) {
    exigirAba(usuario, ["fiscal", "fiscal_emitidas", "fiscal_recebidas"], "notas fiscais");
    const emitidas = await all(`SELECT numero,tipo,status,data_emissao FROM fiscal_notas
      ${p.termo ? "WHERE numero ILIKE $1 OR tomador ILIKE $1" : ""}
      ORDER BY id DESC LIMIT 10`, p.termo ? [like(p.termo)] : []);
    const recebidas = await all(`SELECT numero,emitente,valor,emissao,manifestacao FROM fiscal_recebidas
      ${p.termo ? "WHERE emitente ILIKE $1 OR numero ILIKE $1" : ""}
      ORDER BY id DESC LIMIT 10`, p.termo ? [like(p.termo)] : []);
    return { texto: "🧾 Notas emitidas:\n" + lista(emitidas, (r) =>
        `• NF ${r.numero || ""} (${r.tipo || ""}) ${r.status || ""} ${dataBr(r.data_emissao)}`) +
      "\n\nNotas recebidas:\n" + lista(recebidas, (r) =>
        `• NF ${r.numero || ""} ${r.emitente || ""} ${brl(r.valor)} ${dataBr(r.emissao)} (${r.manifestacao || ""})`) +
      "\n(Leitura apenas — emitir continua no seu clique.)",
      acoes: [{ rotulo: "Abrir Fiscal", tela: "fiscal" }] };
  },
  async avisos_resumo(usuario) {
    const rows = await all(`SELECT titulo,texto,setor,status,criado_em FROM avisos
      WHERE status='ABERTO' ORDER BY id DESC LIMIT 12`).catch(() => []);
    return { texto: rows.length ? "📣 Comunicação — avisos abertos:\n" + lista(rows, (r) =>
      `• ${r.titulo}${r.setor ? " (" + r.setor + ")" : ""} — ${dataBr(r.criado_em)}`)
      : "Nenhum aviso aberto na comunicação.",
      acoes: [{ rotulo: "Abrir Comunicação", tela: "avisos" }] };
  },
  async agenda_periodo(usuario, p) {
    const ini = p.data || hoje(); const fim = somaDias(ini, p.dias || 6);
    const rows = await all(`SELECT titulo,data,hora_ini,responsavel FROM agenda_itens
      WHERE ativo=1 AND data BETWEEN $1 AND $2 ORDER BY data,hora_ini NULLS LAST LIMIT 30`, [ini, fim]);
    return { texto: rows.length
      ? `📅 Agenda de ${dataBr(ini)} a ${dataBr(fim)}:\n` + lista(rows, (r) =>
        `• ${dataBr(r.data)} ${r.hora_ini || ""} ${r.titulo}${r.responsavel ? " (" + r.responsavel + ")" : ""}`, 30)
      : `Nada na agenda de ${dataBr(ini)} a ${dataBr(fim)}.`,
      acoes: [{ rotulo: "Abrir Agenda", tela: "agenda" }] };
  },
  async escala_rh(usuario) {
    exigirAba(usuario, ["presenca", "rh"], "escala/RH");
    const rows = await all(`SELECT f.nome, e.data, e.turno FROM escala e
      JOIN funcionarios f ON f.id=e.func_id WHERE e.data BETWEEN $1 AND $2
      ORDER BY e.data, f.nome LIMIT 30`, [hoje(), somaDias(hoje(), 6)]).catch(() => []);
    const docs = await all(`SELECT nome, aso_validade, nr35_validade, nr10_validade FROM terceiros
      WHERE ativo=1 AND (aso_validade<=$1 OR nr35_validade<=$1 OR nr10_validade<=$1)
      ORDER BY aso_validade LIMIT 15`, [somaDias(hoje(), 30)]).catch(() => []);
    return { texto: (rows.length ? "🗓️ Escala da semana:\n" + lista(rows, (r) =>
        `• ${dataBr(r.data)} ${r.nome}${r.turno ? " (" + r.turno + ")" : ""}`, 30)
        : "Sem escala registrada para esta semana.") +
      (docs.length ? "\n\nDocumentos vencendo em 30 dias:\n" + lista(docs, (r) =>
        `• ${r.nome} ASO ${dataBr(r.aso_validade)} NR35 ${dataBr(r.nr35_validade)} NR10 ${dataBr(r.nr10_validade)}`) : ""),
      acoes: [{ rotulo: "Abrir RH", tela: "rh" }] };
  },
  async fechamento_mes(usuario) {
    exigirAba(usuario, ["financeiro"], "fechamento do mês");
    const mes = hoje().slice(0, 7); const pend = [];
    const semCat = await one(`SELECT COUNT(*) AS n FROM lancamentos
      WHERE substr(vencimento,1,7)=$1 AND COALESCE(categoria,'')=''`, [mes]);
    if (Number(semCat.n)) pend.push(`${semCat.n} lançamento(s) sem categoria`);
    const semConc = await one(`SELECT COUNT(*) AS n FROM extrato_mov m
      WHERE substr(m.data,1,7)=$1 AND NOT EXISTS (SELECT 1 FROM conc_link c WHERE c.mov_id=m.id)`, [mes]);
    if (Number(semConc.n)) pend.push(`${semConc.n} movimentação(ões) do extrato sem conciliação`);
    const notaPend = await one(`SELECT COUNT(*) AS n FROM instalacao
      WHERE status_projeto='CONCLUIDO' AND COALESCE(status_nf,'') NOT IN ('EMITIDA','EMITIDO')`);
    if (Number(notaPend.n)) pend.push(`${notaPend.n} projeto(s) concluído(s) com nota pendente`);
    const vencidas = await one(`SELECT COUNT(*) AS n FROM contas_parcelas
      WHERE baixa_data IS NULL AND data_prevista<$1`, [hoje()]);
    if (Number(vencidas.n)) pend.push(`${vencidas.n} parcela(s) vencida(s) em aberto`);
    return { texto: pend.length
      ? `🧮 Fechamento de ${mes.slice(5, 7)}/${mes.slice(0, 4)} — pendências:\n` +
        pend.map((x) => "• " + x).join("\n")
      : `🧮 Fechamento de ${mes.slice(5, 7)}/${mes.slice(0, 4)}: nenhuma pendência encontrada. 🎉`,
      acoes: [{ rotulo: "Abrir Relatórios", tela: "relatorios" }] };
  },
  async cruzada_pendencias(usuario) {
    exigirAba(usuario, ["obras", "instalacao", "financeiro"], "projetos/financeiro");
    const rows = await all(`SELECT i.id_projeto,i.cliente,i.status_nf,
        (SELECT COUNT(*) FROM contas_parcelas p WHERE p.origem='instalacao'
          AND p.ref=CAST(i.id AS text) AND p.baixa_data IS NULL) AS abertas
      FROM instalacao i WHERE i.status_projeto='CONCLUIDO'
        AND (COALESCE(i.status_nf,'') NOT IN ('EMITIDA','EMITIDO')
             OR EXISTS (SELECT 1 FROM contas_parcelas p WHERE p.origem='instalacao'
               AND p.ref=CAST(i.id AS text) AND p.baixa_data IS NULL))
      ORDER BY i.id DESC LIMIT 15`);
    return { texto: rows.length
      ? "🔀 Projetos concluídos com pendência (conta aberta e/ou nota):\n" + lista(rows, (r) =>
        `• ${rotuloProj(r)} — ${r.abertas} parcela(s) aberta(s), NF ${r.status_nf || "pendente"}`)
      : "Nenhum projeto concluído com conta aberta ou nota pendente. 🎉",
      acoes: [{ rotulo: "Abrir Obras", tela: "obras" }] };
  },
};
CONSULTAS_NOVAS.documento_nf = async (usuario, p) => {
  exigirAba(usuario, ["fiscal", "fiscal_recebidas", "estoque"], "notas fiscais");
  return { texto: `🧾 Li o XML da NF-e: número ${p.numero || "?"}, emitente ${p.emitente || "?"}, ` +
    `valor ${p.valor ? brl(p.valor) : "?"}${p.chave ? ", chave " + p.chave : ""}.\n` +
    `Para lançar a entrada, me diz o item e a quantidade: "entrada de 100 un de <item>, NF ${p.numero || "X"}, fornecedor ${p.emitente || "Y"}".`,
    acoes: [{ rotulo: "Abrir Fiscal", tela: "fiscal" }] };
};
Object.assign(CONSULTAS, CONSULTAS_NOVAS);

/* ---- edições e fluxos (pacotes 4 e 5): resumo + Confirmar, rotas reais ---- */
async function acharOportunidade(termo) {
  const rows = await all(`SELECT id,numero,cliente_nome,etapa,valor_estimado,vendedor
    FROM crm_oportunidades WHERE cliente_nome ILIKE $1 OR COALESCE(numero,'') ILIKE $1
    ORDER BY atualizado_em DESC LIMIT 6`, [like(termo)]);
  if (!rows.length) throw new ApiError(`Não encontrei oportunidade com "${termo}".`);
  if (rows.length > 1) throw new ApiError("Achei mais de uma oportunidade — me diz o número ou nome completo:\n" +
    rows.map((r) => `• ${r.numero || r.id} ${r.cliente_nome} (${r.etapa})`).join("\n"));
  return rows[0];
}
const ESCRITAS_NOVAS = {
  mover_etapa: {
    async preparar(usuario, p) {
      const op = await acharOportunidade(p.termo);
      const etapa = String(p.etapa || "").toUpperCase();
      if (etapa === "GANHO") throw new ApiError("GANHO é pelo fechamento de venda: \"fecha a venda do " + op.cliente_nome + " em 3x\".");
      const body = { etapa, ...(etapa === "PERDIDO" ? { motivo_perda: p.motivo || "Informado via Lumerinho" } : {}) };
      await exigirRota(usuario, "PUT", `crm/oportunidades/${op.id}`, body);
      return { op_id: op.id, body,
        resumo: `Mover oportunidade ${op.numero || op.id} (${op.cliente_nome}) de ${op.etapa} para ${etapa}.` };
    },
    async executar(ctx, payload) {
      await crm.rotaCrm("PUT", `crm/oportunidades/${payload.op_id}`, payload.body, {}, ctx.quem, ctx.ip, ctx.usuario);
      return `Etapa atualizada para ${payload.body.etapa}.`;
    },
    acoes: [{ rotulo: "Abrir CRM", tela: "crm" }],
  },
  followup_crm: {
    async preparar(usuario, p) {
      const op = await acharOportunidade(p.termo);
      const body = { descricao: p.descricao || "Retorno via Lumerinho", tipo: "Tarefa",
        tarefa: true, data: p.data || somaDias(hoje(), 1) };
      await exigirRota(usuario, "POST", `crm/oportunidades/${op.id}/atividades`, body);
      return { op_id: op.id, body,
        resumo: `Criar follow-up na oportunidade ${op.numero || op.id} (${op.cliente_nome}): ` +
          `"${body.descricao}" para ${dataBr(body.data)}.` };
    },
    async executar(ctx, payload) {
      await crm.rotaCrm("POST", `crm/oportunidades/${payload.op_id}/atividades`,
        payload.body, {}, ctx.quem, ctx.ip, ctx.usuario);
      return "Follow-up criado no CRM.";
    },
    acoes: [{ rotulo: "Abrir CRM", tela: "crm" }],
  },
  remarcar_compromisso: {
    async preparar(usuario, p) {
      const rows = await all(`SELECT * FROM agenda_itens WHERE ativo=1 AND titulo ILIKE $1
        ORDER BY data DESC LIMIT 6`, [like(p.termo)]);
      if (!rows.length) throw new ApiError(`Não encontrei compromisso com "${p.termo}".`);
      if (rows.length > 1) throw new ApiError("Achei mais de um compromisso — detalha o título:\n" +
        rows.map((r) => `• ${r.titulo} em ${dataBr(r.data)}`).join("\n"));
      const item = rows[0];
      const body = { ...item, data: p.data || item.data,
        hora_ini: p.hora_ini || item.hora_ini, rec: item.rec || "unica",
        ativo: p.cancelar ? 0 : 1 };
      await exigirRota(usuario, "PUT", `agenda/itens/${item.id}`, body);
      return { item_id: item.id, body, resumo: p.cancelar
        ? `Cancelar (desativar, sem apagar) o compromisso "${item.titulo}" de ${dataBr(item.data)}.`
        : `Remarcar "${item.titulo}" de ${dataBr(item.data)} para ${dataBr(body.data)}` +
          `${body.hora_ini ? " às " + body.hora_ini : ""}.` };
    },
    async executar(ctx, payload) {
      await agenda.rotaAgenda("PUT", `agenda/itens/${payload.item_id}`, payload.body, {}, ctx.quem, ctx.ip, ctx.usuario);
      return payload.body.ativo === 0 ? "Compromisso desativado." : "Compromisso remarcado.";
    },
    acoes: [{ rotulo: "Abrir Agenda", tela: "agenda" }],
  },
  editar_conta: {
    async preparar(usuario, p) {
      const rows = await all(`SELECT id,tipo,fornecedor_cliente,valor,vencimento FROM lancamentos
        WHERE baixa_data IS NULL AND fornecedor_cliente ILIKE $1 ORDER BY vencimento LIMIT 6`, [like(p.termo)]);
      if (!rows.length) throw new ApiError(`Não encontrei conta em aberto com "${p.termo}".`);
      if (rows.length > 1) throw new ApiError("Achei mais de uma conta — detalha:\n" +
        rows.map((r) => `• ${r.fornecedor_cliente} ${brl(r.valor)} vence ${dataBr(r.vencimento)}`).join("\n"));
      const c = rows[0];
      const body = { origem: "lancamento", ref: c.id,
        ...(p.valor ? { valor: p.valor } : {}),
        ...(p.vencimento ? { vencimento: p.vencimento } : {}) };
      if (!p.valor && !p.vencimento) throw new ApiError("Me diz o novo valor ou o novo vencimento.");
      await exigirRota(usuario, "POST", "contas/editar", body);
      return { body, resumo: `Editar conta ${c.tipo} "${c.fornecedor_cliente}" (${brl(c.valor)}, ` +
        `vence ${dataBr(c.vencimento)})` +
        (p.valor ? ` → novo valor ${brl(p.valor)}` : "") +
        (p.vencimento ? ` → novo vencimento ${dataBr(p.vencimento)}` : "") + "." };
    },
    async executar(ctx, payload) {
      await financeiro.rotaFinanceiro("POST", "contas/editar", payload.body, {}, ctx.quem, ctx.ip);
      return "Conta atualizada.";
    },
    acoes: [{ rotulo: "Abrir Contas", tela: "contas" }],
  },
  saida_estoque: {
    async preparar(usuario, p) {
      if (!p.item && !p.item_id) throw falta("item", PERGUNTAS.item);
      if (!p.qtd) throw falta("qtd", PERGUNTAS.qtd);
      if (!p.projeto && !p.projeto_id) throw falta("projeto", PERGUNTAS.projeto);
      exigirAba(usuario, ["estoque"], "estoque");
      const item = p.item_id ? await itemPorId(p.item_id) : await resolverItem(p.item);
      if (!item) throw new ApiError(`Não encontrei item com "${p.item}". Confira o nome na tela de Estoque ou me diz de outro jeito.`);
      const proj = p.projeto_id ? await projetoPorId(p.projeto_id)
        : await resolverProjeto(p.projeto);
      if (!proj) throw new ApiError(`Não encontrei o projeto "${p.projeto}" para a saída (precisa ser projeto vendido). Me diz o código (ex.: LE 1424-12-26) ou o nome exato do cliente.`);
      const saldo = await saldoItem(item.id);
      const aviso = saldo !== null && Number(p.qtd) > saldo
        ? `\n⚠️ Saldo atual de "${item.nome}" é ${saldo} ${item.unidade || ""} — a saída de ${p.qtd} deixa o estoque negativo. Confirme só se a entrada ainda vai ser lançada.`
        : "";
      const body = { item_id: item.id, qtd: p.qtd, data: hoje(),
        destino: `instalacao:${proj.id}`, quem: usuario.nome || usuario.usuario || "",
        obs: "Via Lumerinho" };
      await exigirRota(usuario, "POST", "estoque/saidas", body);
      return { body, resumo: `Saída de estoque (material): ${p.qtd} ${item.unidade || ""} de "${item.nome}" ` +
        `para o projeto ${rotuloProj(proj)}, vinculada ao custo da obra.${aviso}` };
    },
    async executar(ctx, payload) {
      await estoque.rotaEstoque("POST", "estoque/saidas", payload.body, {}, ctx.quem, ctx.ip, ctx.usuario);
      return "Saída de estoque registrada e custo do projeto sincronizado.";
    },
    acoes: [{ rotulo: "Abrir Estoque", tela: "estoque" }],
  },
  devolucao_estoque: {
    async preparar(usuario, p) {
      exigirAba(usuario, ["estoque"], "estoque");
      const rows = await all(`SELECT s.id,s.qtd,i.nome FROM estoque_saidas s
        JOIN estoque_itens i ON i.id=s.item_id WHERE i.nome ILIKE $1
        ORDER BY s.id DESC LIMIT 6`, [like(p.item)]);
      if (!rows.length) throw new ApiError(`Não encontrei saída de "${p.item}" para devolver.`);
      const s = rows[0];
      const body = { saida_id: s.id, qtd: p.qtd || s.qtd, data: hoje(),
        quem: usuario.nome || usuario.usuario || "", obs: "Via Lumerinho" };
      await exigirRota(usuario, "POST", "estoque/devolucoes", body);
      return { body, resumo: `Devolver ${body.qtd} de "${s.nome}" (saída #${s.id} de ${s.qtd}) ao estoque.` };
    },
    async executar(ctx, payload) {
      await estoque.rotaEstoque("POST", "estoque/devolucoes", payload.body, {}, ctx.quem, ctx.ip, ctx.usuario);
      return "Devolução registrada.";
    },
    acoes: [{ rotulo: "Abrir Estoque", tela: "estoque" }],
  },
  atualizar_fornecedor: {
    async preparar(usuario, p) {
      exigirAba(usuario, ["estoque"], "fornecedores");
      const rows = await all(`SELECT * FROM estoque_fornecedores WHERE nome ILIKE $1 ORDER BY nome LIMIT 6`,
        [like(p.termo)]);
      if (!rows.length) throw new ApiError(`Não encontrei fornecedor com "${p.termo}".`);
      if (rows.length > 1) throw new ApiError("Mais de um fornecedor — nome exato:\n" +
        rows.map((r) => `• ${r.nome}`).join("\n"));
      const f = rows[0];
      const body = { nome: f.nome, fantasia: f.fantasia, telefone: p.telefone || f.telefone,
        email: p.email || f.email, contato: f.contato, cidade: p.cidade || f.cidade,
        obs: f.obs, ativo: f.ativo, cnpj: f.cnpj };
      await exigirRota(usuario, "PUT", `estoque/fornecedores/${f.id}`, body);
      return { forn_id: f.id, body, resumo: `Atualizar fornecedor "${f.nome}"` +
        (p.telefone ? ` telefone → ${p.telefone}` : "") +
        (p.email ? ` email → ${p.email}` : "") +
        (p.cidade ? ` cidade → ${p.cidade}` : "") + "." };
    },
    async executar(ctx, payload) {
      await estoque.rotaEstoque("PUT", `estoque/fornecedores/${payload.forn_id}`,
        payload.body, {}, ctx.quem, ctx.ip, ctx.usuario);
      return "Fornecedor atualizado.";
    },
    acoes: [{ rotulo: "Abrir Estoque", tela: "estoque" }],
  },
  atualizar_cliente: {
    async preparar(usuario, p) {
      exigirAba(usuario, ["clientes", "fiscal"], "clientes");
      const rows = await all(`SELECT id,nome,cpf_cnpj,dados FROM fiscal_tomadores
        WHERE nome ILIKE $1 ORDER BY nome LIMIT 6`, [like(p.termo)]);
      if (!rows.length) throw new ApiError(`Não encontrei cliente com "${p.termo}".`);
      if (rows.length > 1) throw new ApiError("Mais de um cliente — nome completo:\n" +
        rows.map((r) => `• ${r.nome}`).join("\n"));
      const c = rows[0];
      let dados = {}; try { dados = JSON.parse(c.dados || "{}"); } catch { dados = {}; }
      const body = { id: c.id, nome: c.nome, cpf_cnpj: c.cpf_cnpj,
        telefone: p.telefone || dados.telefone || "", email: p.email || dados.email || "",
        cep: dados.cep || "", logradouro: dados.endereco || dados.logradouro || "",
        municipio: p.cidade || dados.cidade || dados.municipio || "" };
      await exigirRota(usuario, "POST", "fiscal/tomadores", body);
      return { body, resumo: `Atualizar cliente "${c.nome}"` +
        (p.telefone ? ` telefone → ${p.telefone}` : "") +
        (p.email ? ` email → ${p.email}` : "") +
        (p.cidade ? ` cidade → ${p.cidade}` : "") + "." };
    },
    async executar(ctx, payload) {
      await fiscal.rotaFiscal("POST", "fiscal/tomadores", payload.body, {}, ctx.quem, ctx.ip, ctx.usuario);
      return "Cliente atualizado.";
    },
    acoes: [{ rotulo: "Abrir Clientes", tela: "clientes" }],
  },
  custo_projeto: {
    async preparar(usuario, p) {
      if (!p.descricao) throw falta("descricao", PERGUNTAS.descricao);
      if (!p.valor) throw falta("valor", PERGUNTAS.valor);
      if (!p.projeto && !p.projeto_id) throw falta("projeto", PERGUNTAS.projeto);
      const proj = p.projeto_id ? await projetoPorId(p.projeto_id)
        : await resolverProjeto(p.projeto);
      if (!proj) throw new ApiError(
        `Não encontrei o projeto "${p.projeto}". Me diz o código (ex.: LE 1424-12-26) ou o nome exato do cliente.`);
      const categoria = p.categoria || categoriaCusto(p.descricao);
      const vencimento = p.vencimento || hoje();
      const body = { tipo: "Pagar", fornecedor_cliente: p.descricao,
        descricao: `${p.descricao} — projeto ${identProj(proj)}`,
        valor: p.valor, vencimento, categoria,
        centro_custos: centroDoProjeto(proj),
        observacao: "Custo vinculado ao projeto via Lumerinho" };
      await exigirRota(usuario, "POST", "contas/nova", body);
      return { body, projeto_rotulo: `${rotuloProj(proj)}`,
        resumo: `Lançar custo de ${brl(p.valor)} (${p.descricao}, categoria ${categoria}) ` +
          `vinculado ao projeto ${rotuloProj(proj)}, ` +
          `conta a pagar vencendo ${dataBr(vencimento)}. (Sem baixa/pagamento — só o lançamento.)` };
    },
    async executar(ctx, payload) {
      await financeiro.rotaFinanceiro("POST", "contas/nova", payload.body, {}, ctx.quem, ctx.ip);
      return `Custo lançado e vinculado ao projeto ${payload.projeto_rotulo}: ` +
        `${payload.body.fornecedor_cliente}, ${brl(payload.body.valor)}. ` +
        `Aparece nas Contas a pagar e nos custos do projeto.`;
    },
    acoes: [{ rotulo: "Abrir Contas a pagar", tela: "contas" }],
  },
  fechar_venda: {
    async preparar(usuario, p) {
      const op = await acharOportunidade(p.termo);
      const valor = p.valor || Number(op.valor_estimado || 0);
      if (!valor) throw new ApiError("Me diz o valor da venda. Ex.: \"fecha a venda do João por R$ 30000 em 3x\".");
      const n = Math.max(1, Math.min(60, p.parcelas || 1));
      const base = Math.floor((valor / n) * 100) / 100;
      const parcelas = Array.from({ length: n }, (_, i) => ({
        tipo: i === 0 ? "entrada" : "parcela",
        valor: i === n - 1 ? Math.round((valor - base * (n - 1)) * 100) / 100 : base,
        data_prevista: somaDias(hoje(), 30 * i), forma: p.forma || "Boleto" }));
      const body = { valor, data: hoje(), vendedor: op.vendedor || undefined,
        empresa: "ILUMINAR", parcelas };
      await exigirRota(usuario, "POST", `crm/oportunidades/${op.id}/vender`, body);
      return { op_id: op.id, body, resumo: `Fechar venda de ${op.cliente_nome} por ${brl(valor)} em ${n}x ` +
        `de ${brl(base)}: cria projeto, parcelas e contas a receber e marca a oportunidade como GANHO. ` +
        `(Boleto não é gerado por comando.)` };
    },
    async executar(ctx, payload) {
      const r = await crm.rotaCrm("POST", `crm/oportunidades/${payload.op_id}/vender`,
        payload.body, {}, ctx.quem, ctx.ip, ctx.usuario);
      const v = r.valor || {};
      return `Venda fechada${v.id_projeto ? " — projeto " + v.id_projeto : ""}, ` +
        `${payload.body.parcelas.length} parcela(s) e contas a receber geradas.`;
    },
    acoes: [{ rotulo: "Abrir CRM", tela: "crm" }],
  },
  gerar_proposta: {
    async preparar(usuario, p) {
      exigirAba(usuario, ["precificacao"], "precificação");
      if (!p.cliente) throw falta("cliente", PERGUNTAS.cliente);
      /* Cliente pelo ID L001 resolve para o nome do cadastro; documento,
       * telefone e cidade o PDF busca do cadastro, sem reperguntar. */
      let cliente = String(p.cliente).trim();
      try {
        const cliCod = await require("./cliente-codigo").clientePorCodigo(all, cliente);
        if (cliCod && cliCod.nome) cliente = cliCod.nome;
      } catch { /* sem cadastro, vale o nome dito */ }
      const validade = p.validade_dias ? Math.trunc(Number(p.validade_dias)) : 5;
      // 28/12/2026: LMN/LSS pelo Lumerinho, mesma confirmação da LE;
      // guiado completo pergunta serviços/materiais/deslocamento (LMN)
      // e preços/plano (LSS), resumo com total pelas fórmulas.
      if (p.modelo === "LMN" || p.modelo === "LSS") {
        const modelos = require("./proposta-modelos");
        let dados, resumo;
        if (p.modelo === "LMN") {
          const servicos = (p.servicos_itens && p.servicos_itens.length)
            ? p.servicos_itens
            : p.servico_item ? [p.servico_item]
            : p.valor ? [{ description: p.descricao || "Manutenção preventiva sistema fotovoltaico",
                quantity: 1, value: p.valor }] : [];
          if (!servicos.length) throw falta("servico_item",
            "Qual é o serviço? Diz descrição, quantidade e valor. Ex.: Manutenção preventiva, 1, 1500");
          const materiais = (p.materiais_itens && p.materiais_itens.length)
            ? p.materiais_itens : p.material_item ? [p.material_item] : [];
          const calc = modelos.prepararLmn({ services: servicos, materials: materiais,
            distanceKm: p.km || 0, tollQuantity: p.pedagio_qtd || 0,
            tollValue: p.pedagio_valor || 0, discount: p.desconto || 0,
            notes: p.obs_proposta || "" });
          dados = calc.dados;
          const linha = (r) => `• ${r.description} — ${r.quantity} × ${brl(r.value)} = ${brl(r.quantity * r.value)}`;
          resumo = `Gerar proposta LMN para ${cliente}:
` +
            dados.services.map(linha).join("\n") +
            (dados.materials.length ? "\nMateriais:\n" + dados.materials.map(linha).join("\n") : "") +
            (calc.resultado.deslocamento ? `
Deslocamento: ${brl(calc.resultado.deslocamento)}` +
              (dados.distanceKm ? ` (${dados.distanceKm} km × R$ 0,98` +
                (dados.tollQuantity ? ` + ${dados.tollQuantity} pedágio(s) de ${brl(dados.tollValue)}` : "") + ")" : "") : "") +
            (dados.discount ? `
Desconto: − ${brl(dados.discount)}` : "") +
            `
Total: ${brl(calc.resultado.total)} — metade no aceite (${brl(dados.payment1)}) ` +
            `e metade após finalizar (${brl(dados.payment2)}). Validade ${validade} dias. ` +
            "Salva como ABERTO para sua revisão.";
        } else {
          if (!p.preco_1_ano) throw falta("preco_1_ano", "Qual é o preço do seguro LSS de 1 ano? Ex.: R$ 900");
          if (!p.preco_2_anos) throw falta("preco_2_anos", "E o preço de 2 anos? Ex.: R$ 1600");
          if (!p.preco_3_anos) throw falta("preco_3_anos", "E o preço de 3 anos? Ex.: R$ 2100");
          const calc = modelos.prepararLss({ price1Year: p.preco_1_ano,
            price2Years: p.preco_2_anos, price3Years: p.preco_3_anos,
            anos: p.anos || 1, notes: p.obs_proposta || "" });
          dados = calc.dados;
          resumo = `Gerar proposta LSS para ${cliente}: 1 ano ${brl(p.preco_1_ano)}, ` +
            `2 anos ${brl(p.preco_2_anos)}, 3 anos ${brl(p.preco_3_anos)}. ` +
            `Plano escolhido: ${dados.anos} ano(s), total ${brl(calc.resultado.total)}. ` +
            `Validade ${validade} dias. Salva como ABERTO para sua revisão.`;
        }
        const body = { entrada: { cliente, empresa: "LUMERIS", modelo: p.modelo,
            validade_dias: validade, dados },
          status: "ABERTO", obs: "Gerada via Lumerinho para revisão" };
        await exigirRota(usuario, "POST", "precificacao/orcamentos", body);
        return { body, cliente, modelo: p.modelo, preco_txt: "", resumo };
      }
      if (!p.modulos) throw falta("modulos", PERGUNTAS.modulos);
      if (!p.kit) throw falta("kit", PERGUNTAS.kit);
      const entrada = { cliente, empresa: "ILUMINAR", modulos: p.modulos,
        kit: p.kit };
      if (p.wp) entrada.wp = p.wp;
      if (p.inversor_kw) entrada.inversor_kw = p.inversor_kw;
      if (p.km) entrada.km = p.km;
      if (p.forma) entrada.forma = p.forma;
      if (p.validade_dias) entrada.validade_dias = validade;
      if (p.kit_snap) entrada.kit_snap = p.kit_snap;
      const body = { entrada, opcao: "completa", status: "ABERTO",
        obs: "Gerada via Lumerinho para revisão" };
      await exigirRota(usuario, "POST", "precificacao/orcamentos", body);
      let precoTxt = "";
      try {
        const calc = await precificacao.rotaPrecificacao("POST", "precificacao/calcular",
          entrada, {}, "", "", usuario);
        const v = calc.valor || {};
        const preco = v.preco ?? v.preco_final ?? (v.completa && v.completa.preco) ??
          (v.sugerido && v.sugerido.preco_cliente);
        if (preco) precoTxt = ` Preço calculado: ${brl(preco)}.`;
        if (v.deslocamento && v.deslocamento.sem_cidade)
          precoTxt += " Atenção: o cliente está sem cidade no cadastro, então o deslocamento ficou em zero.";
      } catch { /* cálculo é prévia; salvar recalcula no servidor */ }
      return { body, cliente, modelo: "LE", preco_txt: precoTxt,
        resumo: `Gerar proposta LE para ${cliente}: ${p.modulos} módulo(s)` +
        `${p.wp ? " de " + p.wp + " Wp" : ""}, kit de ${brl(p.kit)}` +
        `${p.kit_pronto && p.kit_pronto !== "manual" ? " (" + p.kit_pronto + ")" : ""}` +
        `${p.km ? ", deslocamento " + p.km + " km" : ""}.` +
        `${precoTxt} Salva como ABERTO para sua revisão — nada é enviado ao cliente por comando.` };
    },
    async executar(ctx, payload) {
      const r = await precificacao.rotaPrecificacao("POST", "precificacao/orcamentos",
        payload.body, {}, ctx.quem, ctx.ip, ctx.usuario);
      const v = r.valor || {};
      const texto = `Proposta gerada${v.id ? " (#" + v.id + ")" : ""} para ${payload.cliente || "o cliente"}` +
        `${payload.preco_txt || ""} ` +
        (v.id
          ? "Toca no botão abaixo para gerar o arquivo para impressão (PDF), ou revisa na tela de Proposta (Precificação) antes de enviar ao cliente."
          : "Próximo passo: revisar na tela de Proposta (Precificação) e enviar ao cliente.");
      /* Arquivo para impressão direto na resposta (pedido do Rayan):
       * o mesmo PDF oficial do botão das telas. */
      return { texto, acoes: v.id
        ? [acaoImpressaoProposta(v.id, payload.modelo),
           { rotulo: "Abrir Precificação", tela: "precificacao" }]
        : [{ rotulo: "Abrir Precificação", tela: "precificacao" }] };
    },
    acoes: [{ rotulo: "Abrir Precificação", tela: "precificacao" }],
  },

  /* Contrato de instalação (28/12/2026): preenche o modelo LE da
   * proposta salva do cliente, pergunta só o que falta no cadastro e,
   * ao confirmar, grava o contrato ligado à proposta e devolve os
   * botões do PDF e do DOCX. Não emite nota/boleto nem baixa nada. */
  gerar_contrato: {
    async preparar(usuario, p) {
      exigirAba(usuario, ["precificacao"], "precificação/proposta");
      if (!p.cliente) throw falta("cliente", "Contrato para quem? Nome do cliente ou ID L001.");
      const contrato = require("./contrato");
      let precId = p.proposta_id ? Number(p.proposta_id) : null;
      if (!precId) {
        const { nome, propostas } = await contrato.propostaLeDoCliente(p.cliente);
        if (!propostas.length) throw new ApiError(
          `Não encontrei proposta LE salva para "${nome}". Gera a proposta primeiro ` +
          `("proposta para ${nome}, 10 módulos, kit de R$ 12000") que eu monto o contrato dela.`);
        if (propostas.length > 1 && !p._proposta_escolhida) {
          throw falta("proposta_id",
            `Achei ${propostas.length} propostas LE para "${nome}". Qual delas vira contrato? Responde o número:\n` +
            propostas.slice(0, 6).map((r, i) =>
              `${i + 1}. ${r.numero_proposta || "#" + r.id} — ${brl(r.preco)} ${dataBr(r.criado_em)}`).join("\n"),
            propostas.slice(0, 6).map((r) => ({
              rotulo: `${r.numero_proposta || "#" + r.id} — ${brl(r.preco)}`,
              patch: { proposta_id: r.id, _proposta_escolhida: true } })));
        }
        precId = propostas[0].id;
      }
      const extra = {};
      for (const [campo] of contrato.CAMPOS) {
        if (p["contrato_" + campo] !== undefined) extra[campo] = p["contrato_" + campo];
      }
      const previa = await contrato.previaContrato(precId, extra);
      if (previa.faltantes.length) {
        const f = previa.faltantes[0];
        throw falta("contrato_" + f.campo, f.pergunta);
      }
      const d = previa.dados;
      await exigirRota(usuario, "POST", `precificacao/orcamentos/${precId}/contrato`, d);
      return { prec_id: precId, dados: d,
        resumo: `Gerar contrato de instalação para ${d.contratante_nome}` +
          `${previa.proposta.numero_proposta ? " da proposta " + previa.proposta.numero_proposta : ""}: ` +
          `valor ${brl(d.valor_total)}, pagamento: ${(d.pagamento || []).join(" ")} ` +
          `Instalação em ${d.instalacao_endereco}, ${d.instalacao_cidade}/${d.instalacao_uf}. ` +
          `O contrato fica guardado ligado à proposta` +
          `${previa.contrato ? " (regerando o " + previa.contrato.numero + ", mesmo número)" : ""}. ` +
          `Confira antes de assinar: o texto é o do modelo enviado.` };
    },
    async executar(ctx, payload) {
      const contrato = require("./contrato");
      const r = await contrato.salvarContrato(payload.prec_id, payload.dados, ctx.quem);
      return { texto: `Contrato ${r.numero} gerado para ${r.dados.contratante_nome}, ` +
          `valor ${brl(r.dados.valor_total)}. Toca nos botões abaixo para baixar o PDF ` +
          `para impressão/assinatura ou o DOCX editável.`,
        acoes: [...acoesContrato(payload.prec_id),
          { rotulo: "Abrir CRM", tela: "crm" }] };
    },
    acoes: [{ rotulo: "Abrir CRM", tela: "crm" }],
  },
  conciliacao_assistida: {
    async preparar(usuario) {
      exigirAba(usuario, ["conciliacao"], "conciliação");
      const movs = await all(`SELECT m.id,m.data,m.descricao,m.valor FROM extrato_mov m
        WHERE NOT EXISTS (SELECT 1 FROM conc_link c WHERE c.mov_id=m.id)
        ORDER BY m.data LIMIT 50`);
      const pares = [];
      for (const m of movs) {
        const alvo = Math.abs(Number(m.valor));
        const tit = await all(`SELECT origem,ref,n,valor,data_prevista FROM contas_parcelas
          WHERE baixa_data IS NULL AND ABS(valor-$1)<0.01
            AND ABS(data_prevista::date - $2::date)<=5 LIMIT 2`, [alvo, m.data]).catch(() => []);
        if (tit.length === 1) pares.push({ mov_id: m.id, data: m.data,
          descricao: m.descricao, valor: m.valor,
          itens: [{ origem: tit[0].origem, ref: tit[0].ref, n: tit[0].n }] });
        if (pares.length >= 10) break;
      }
      if (!pares.length) throw new ApiError(
        "Não achei casamento inequívoco (mesmo valor, data próxima) para conciliar. " +
        "Os casos ambíguos ficam para a tela de Conciliação.");
      const body = { pares };
      await exigirRota(usuario, "POST", "banco/conciliar", { mov_id: pares[0].mov_id, itens: pares[0].itens });
      return { body, resumo: `Conciliar ${pares.length} movimentação(ões) do extrato com título de mesmo valor:\n` +
        pares.map((x) => `• ${dataBr(x.data)} ${x.descricao || ""} ${brl(x.valor)}`).join("\n") +
        `\n⚠️ Conciliar DÁ BAIXA nos títulos com data/valor do extrato. Confirme só se conferiu.` };
    },
    async executar(ctx, payload) {
      let ok = 0; const erros = [];
      for (const par of payload.body.pares) {
        try {
          await banco.rotaBanco("POST", "banco/conciliar",
            { mov_id: par.mov_id, itens: par.itens }, {}, ctx.quem, ctx.ip);
          ok++;
        } catch (e) { erros.push(e.message); }
      }
      return `${ok} conciliação(ões) feita(s)` + (erros.length ? `; ${erros.length} falhou(aram): ${erros[0]}` : ".");
    },
    acoes: [{ rotulo: "Abrir Conciliação", tela: "conciliacao" }],
  },
  preparar_entrega: {
    async preparar(usuario, p) {
      exigirAba(usuario, ["entregas", "campo"], "entrega técnica");
      const proj = await one(`SELECT id,id_projeto,cliente,status_projeto FROM instalacao
        WHERE cliente ILIKE $1 OR id_projeto ILIKE $1 ORDER BY id DESC LIMIT 1`, [like(p.termo)]);
      if (!proj) throw new ApiError(`Não encontrei projeto com "${p.termo}".`);
      const atual = await entrega.rotaEntrega("GET", `entrega/instalacao/${proj.id}`,
        {}, {}, "", "", usuario).catch(() => null);
      const dadosAtuais = (atual && atual.valor && (atual.valor.dados || atual.valor)) || {};
      const dados = { ...dadosAtuais,
        resumo: dadosAtuais.resumo || `Entrega técnica do projeto ${rotuloProj(proj)}, preparada via Lumerinho para revisão.`,
        data: dadosAtuais.data || hoje() };
      const body = { dados, carregado_em: atual && atual.valor ? atual.valor.carregado_em : undefined };
      await exigirRota(usuario, "PUT", `entrega/instalacao/${proj.id}`, body);
      return { proj_id: proj.id, body,
        resumo: `Preparar entrega técnica do projeto ${rotuloProj(proj)}: ` +
          `monta o rascunho com materiais e notas do projeto para sua revisão. PDF não é gerado por comando.` };
    },
    async executar(ctx, payload) {
      await entrega.rotaEntrega("PUT", `entrega/instalacao/${payload.proj_id}`,
        payload.body, {}, ctx.quem, ctx.ip, ctx.usuario);
      return "Rascunho da entrega técnica preparado para revisão na tela.";
    },
    acoes: [{ rotulo: "Abrir Entrega técnica", tela: "entregas" }],
  },
};
Object.assign(ESCRITAS, ESCRITAS_NOVAS);

/* ===== Conversa guiada (22/12/2026) =====
 * Pedido do Rayan: o Lumerinho pega as informações necessárias para
 * criar cada coisa fazendo perguntas rápidas, uma de cada vez.
 * - Só pergunta o que falta (o que veio no comando não é perguntado).
 * - Resposta rápida: botões no painel (opções de dados reais quando
 *   existem, respeitando a permissão) + texto livre sempre aceito.
 * - Progresso (passo X de Y), "volta", "corrige <campo> para <valor>",
 *   "pula" no opcional e "cancela" a qualquer momento.
 * - Comando completo continua direto para o resumo, sem perguntas.
 * - No fim, o resumo de sempre com Confirmar/Cancelar; nada grava sem
 *   confirmar. O que foi assumido (padrão) aparece no resumo. */
const opcoesFixas = (valores) => async () =>
  valores.map((v) => ({ rotulo: String(v), valor: String(v) }));
const opcoesDinheiro = (valores) => async () =>
  valores.map((v) => ({ rotulo: brl(v).replace(",00", ""), valor: String(v) }));
async function opcoesProjetos(usuario, patch) {
  if (!temAba(usuario, ["obras", "instalacoes", "instalacao", "projeto360",
    "financeiro", "estoque", "agenda", "visaogeral"])) return [];
  const rows = await all(`SELECT id,id_projeto,cliente FROM instalacao
    ORDER BY id DESC LIMIT 6`).catch(() => []);
  return rows.map((r) => ({
    rotulo: `${rotuloProj(r)}`,
    valor: `${rotuloProj(r)}`,
    patch: patch(r),
  }));
}
const opcoesDatas = async () => {
  const nomes = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
  const proxSexta = dataDe("sexta");
  return [
    { rotulo: `Hoje (${dataBr(hoje())})`, valor: "hoje" },
    { rotulo: `Amanhã (${dataBr(somaDias(hoje(), 1))})`, valor: "amanhã" },
    { rotulo: `Sexta (${dataBr(proxSexta)})`, valor: "sexta" },
  ];
};
const FLUXOS_GUIADOS = {
  criar_lead: [
    { campo: "cliente_nome", pergunta: "Qual é o nome do lead? Ex.: Maria Silva" },
    { campo: "negocio", opcional: true, perguntar: true,
      pergunta: "Qual é o negócio? (pode pular, fica instalação)",
      opcoes: async () => Object.entries(TIPOS_NEGOCIO)
        .map(([valor, rotulo]) => ({ rotulo, valor })) },
    { campo: "cidade", opcional: true, pergunta: "De qual cidade? (pode pular)",
      opcoes: async (usuario) => {
        if (!temAba(usuario, ["crm"])) return [];
        const rows = await all(`SELECT cidade, COUNT(*) AS n FROM crm_oportunidades
          WHERE COALESCE(cidade,'')<>'' GROUP BY cidade ORDER BY n DESC LIMIT 5`).catch(() => []);
        return rows.map((r) => ({ rotulo: r.cidade, valor: r.cidade }));
      } },
    { campo: "conta_luz", opcional: true, tipo: "dinheiro",
      pergunta: "Quanto vem na conta de luz dele? Toca num valor ou digita o exato, ex.: 847,35. (pode pular)",
      opcoes: opcoesDinheiro([300, 500, 800, 1000, 1500]) },
    { campo: "telefone", opcional: true,
      pergunta: "Qual é o WhatsApp/telefone? (pode pular)" },
  ],
  gerar_proposta: [
    { campo: "modelo", opcional: true, perguntar: true,
      pergunta: "Qual modelo de proposta? LE instalação, LMN manutenção ou LSS seguro.",
      preenchido: (p) => !!p.modelo || (!!p.modulos && !!p.kit) || !!p.valor || !!p.preco_1_ano,
      opcoes: () => [
        { rotulo: "LE · Instalação", valor: "LE" },
        { rotulo: "LMN · Manutenção", valor: "LMN" },
        { rotulo: "LSS · Seguro", valor: "LSS" }] },
    { campo: "cliente", pergunta: "Proposta para quem? Nome do cliente/lead ou ID L001.",
      opcoes: async (usuario) => {
        if (!temAba(usuario, ["precificacao", "crm"])) return [];
        const ops = await all(`SELECT cliente_nome FROM crm_oportunidades
          ORDER BY atualizado_em DESC LIMIT 4`).catch(() => []);
        const clis = await all(`SELECT nome, codigo_lumeris FROM fiscal_tomadores
          WHERE COALESCE(codigo_lumeris,'')<>'' ORDER BY id DESC LIMIT 4`).catch(() => []);
        const vistos = new Set(); const out = [];
        for (const r of ops) if (r.cliente_nome && !vistos.has(r.cliente_nome)) {
          vistos.add(r.cliente_nome); out.push({ rotulo: r.cliente_nome, valor: r.cliente_nome }); }
        for (const r of clis) if (r.nome && !vistos.has(r.nome)) {
          vistos.add(r.nome);
          out.push({ rotulo: `${r.codigo_lumeris} · ${r.nome}`, valor: r.nome }); }
        return out.slice(0, 6);
      } },
    /* ---- LE: kit pronto cadastrado ou módulos/custo na mão ---- */
    { campo: "kit_pronto", opcional: true, perguntar: true,
      pergunta: "Usa um kit pronto cadastrado ou informa módulos e custo na mão? (pode pular = na mão)",
      preenchido: (p) => p.modelo === "LMN" || p.modelo === "LSS" || !!p.kit_pronto ||
        (!!p.modulos && !!p.kit),
      opcoes: async (usuario) => {
        if (!temAba(usuario, ["precificacao"])) return [{ rotulo: "Informar na mão", valor: "manual" }];
        const rows = await all(`SELECT * FROM kits_proposta WHERE ativo
          ORDER BY modulo_qtd, nome LIMIT 6`).catch(() => []);
        const kits = rows.map((r) => {
          const final = Math.round((Number(r.custo) + Number(r.frete || 0) +
            Number(r.seguro || 0)) * 100) / 100;
          const invKw = (Array.isArray(r.inversores) ? r.inversores : [])
            .reduce((a, i) => a + Number(i.kw || 0) * Number(i.qtd || 0), 0);
          return { rotulo: `${r.nome} — ${r.modulo_qtd} módulos · ${brl(final)}`,
            valor: r.nome,
            patch: { kit_pronto: r.nome, modulos: Number(r.modulo_qtd), kit: final,
              wp: Number(r.modulo_wp) || undefined,
              inversor_kw: invKw || undefined,
              kit_snap: { id: Number(r.id), nome: r.nome, modulo_marca: r.modulo_marca,
                modulo_wp: Number(r.modulo_wp), modulo_qtd: Number(r.modulo_qtd),
                inversores: r.inversores, estrutura: r.estrutura, cabos: r.cabos,
                inclusos: r.inclusos, padrao_entrada: r.padrao_entrada, modulo_bifacial: r.modulo_bifacial,
                garantia_modulo: r.garantia_modulo, garantia_inversor: r.garantia_inversor,
                garantia_servico: r.garantia_servico, custo: Number(r.custo),
                frete: Number(r.frete || 0), seguro: Number(r.seguro || 0),
                custo_final: final } } };
        });
        return [...kits, { rotulo: "Informar na mão", valor: "manual" }];
      } },
    { campo: "modulos", tipo: "numero", pergunta: "Quantos módulos? Toca num número ou digita a quantidade exata.",
      preenchido: (p) => p.modelo === "LMN" || p.modelo === "LSS" || !!p.modulos,
      opcoes: opcoesFixas([6, 8, 10, 12, 14, 16, 20]) },
    { campo: "kit", tipo: "dinheiro", pergunta: "Qual é o custo do kit (com frete e seguro)? Toca num valor ou digita o exato, ex.: 17.499,90.",
      preenchido: (p) => p.modelo === "LMN" || p.modelo === "LSS" || !!p.kit,
      opcoes: opcoesDinheiro([8000, 10000, 12000, 15000, 20000]) },
    { campo: "wp", opcional: true, tipo: "numero",
      pergunta: "Potência de cada módulo em Wp? Ex.: 620. (pode pular, usa o padrão)",
      preenchido: (p) => p.modelo === "LMN" || p.modelo === "LSS" || !!p.wp,
      opcoes: opcoesFixas([550, 585, 605, 620]) },
    { campo: "inversor_kw", opcional: true, tipo: "numero",
      pergunta: "Potência do inversor em kW? Ex.: 5 ou 2,5. (pode pular)",
      preenchido: (p) => p.modelo === "LMN" || p.modelo === "LSS" || !!p.inversor_kw,
      opcoes: opcoesFixas([3, 5, 6, 8, 10]) },
    { campo: "forma", opcional: true,
      pergunta: "Forma de pagamento? (pode pular, fica à vista)",
      preenchido: (p) => p.modelo === "LMN" || p.modelo === "LSS" || !!p.forma,
      opcoes: () => [
        { rotulo: "À vista / PIX / boleto", valor: "avista" },
        { rotulo: "Financiamento", valor: "financiamento" },
        { rotulo: "Cartão", valor: "cartao" }] },
    /* ---- LMN: serviços e materiais um a um, deslocamento, desconto ---- */
    { campo: "servico_item",
      pergunta: "Qual é o serviço? Diz descrição, quantidade e valor. Ex.: Manutenção preventiva, 1, 1500",
      preenchido: (p) => p.modelo !== "LMN" || !!p.valor || !!p.servico_item ||
        !!p._servicos_fechados,
      opcoes: () => [
        { rotulo: "Manutenção preventiva", valor: "Manutenção preventiva sistema fotovoltaico" },
        { rotulo: "Substituição de módulos", valor: "Substituição de módulos" },
        { rotulo: "Limpeza dos módulos", valor: "Limpeza dos módulos" }] },
    { campo: "mais_servicos",
      pergunta: "Mais algum serviço? Toca Sim para adicionar outro, ou Não para seguir.",
      preenchido: (p) => p.modelo !== "LMN" || !!p._servicos_fechados || !!p.valor,
      opcoes: () => [{ rotulo: "Sim, mais um serviço", valor: "sim" },
        { rotulo: "Não, só esses", valor: "nao" }] },
    { campo: "material_item", opcional: true,
      pergunta: "Algum material? Diz descrição, quantidade e valor. Ex.: Cabo solar 4mm, 100, 6,50. (pode pular)",
      preenchido: (p) => p.modelo !== "LMN" || !!p.material_item ||
        !!p._materiais_fechados || !!p.valor },
    { campo: "mais_materiais",
      pergunta: "Mais algum material? Toca Sim para adicionar outro, ou Não para seguir.",
      preenchido: (p) => p.modelo !== "LMN" || !!p._materiais_fechados || !!p.valor ||
        ((p._respondidos || []).includes("material_item") && !p.material_item &&
          !(p.materiais_itens && p.materiais_itens.length)),
      opcoes: () => [{ rotulo: "Sim, mais um material", valor: "sim" },
        { rotulo: "Não, só esses", valor: "nao" }] },
    { campo: "km", opcional: true, tipo: "numero",
      pergunta: "Deslocamento de quantos km? Cobro R$ 0,98/km na conta. (pode pular)",
      preenchido: (p) => p.modelo === "LSS" || p.km !== null && p.km !== undefined,
      opcoes: opcoesFixas([10, 25, 50, 100]) },
    { campo: "pedagio_qtd", opcional: true, tipo: "numero",
      pergunta: "Quantos pedágios no caminho? (pode pular)",
      preenchido: (p) => p.modelo !== "LMN" || !p.km || p.pedagio_qtd != null,
      opcoes: opcoesFixas([1, 2, 4]) },
    { campo: "pedagio_valor", opcional: true, tipo: "dinheiro",
      pergunta: "Valor de cada pedágio? Ex.: 12,40. (pode pular)",
      preenchido: (p) => p.modelo !== "LMN" || !p.pedagio_qtd || p.pedagio_valor != null,
      opcoes: opcoesDinheiro([10, 15, 20]) },
    { campo: "desconto", opcional: true, tipo: "dinheiro",
      pergunta: "Algum desconto? Digita o valor exato. (pode pular)",
      preenchido: (p) => p.modelo !== "LMN" || p.desconto != null,
      opcoes: opcoesDinheiro([100, 250, 500]) },
    /* ---- LSS: preços e plano escolhido ---- */
    { campo: "preco_1_ano", tipo: "dinheiro", pergunta: "Qual é o preço do seguro LSS de 1 ano? Ex.: 900,00.",
      preenchido: (p) => p.modelo !== "LSS" || !!p.preco_1_ano,
      opcoes: opcoesDinheiro([600, 900, 1200, 1500]) },
    { campo: "preco_2_anos", tipo: "dinheiro", pergunta: "E o preço de 2 anos? Ex.: 1.600,00.",
      preenchido: (p) => p.modelo !== "LSS" || !!p.preco_2_anos,
      opcoes: opcoesDinheiro([1000, 1600, 2200]) },
    { campo: "preco_3_anos", tipo: "dinheiro", pergunta: "E o preço de 3 anos? Ex.: 2.100,00.",
      preenchido: (p) => p.modelo !== "LSS" || !!p.preco_3_anos,
      opcoes: opcoesDinheiro([1400, 2100, 3000]) },
    { campo: "anos", opcional: true, perguntar: true,
      pergunta: "Qual plano fica como escolhido na proposta?",
      preenchido: (p) => p.modelo !== "LSS" || !!p.anos,
      opcoes: (usuario, p) => [1, 2, 3].map((a) => ({
        rotulo: `${a} ano(s)` + (p["preco_" + a + (a === 1 ? "_ano" : "_anos")]
          ? ` — ${brl(p["preco_" + a + (a === 1 ? "_ano" : "_anos")])}` : ""),
        valor: String(a) })) },
    { campo: "obs_proposta", opcional: true,
      pergunta: "Alguma observação para a proposta? (pode pular)",
      preenchido: (p) => p.modelo === "LE" || !p.modelo || !!p.obs_proposta },
    { campo: "validade_dias", opcional: true, tipo: "numero",
      pergunta: "Validade da proposta em dias? (pode pular, fica 5)",
      opcoes: opcoesFixas([5, 7, 10, 15]) },
  ],
  gerar_contrato: [
    { campo: "cliente", pergunta: "Contrato para quem? Nome do cliente ou ID L001." },
  ],
  criar_compromisso: [
    { campo: "tipo_servico", pergunta: "Que tipo de serviço?",
      opcoes: opcoesFixas(["Instalação", "Visita", "Manutenção", "Vistoria", "Entrega"]) },
    { campo: "cliente_termo", alt: ["projeto_id"],
      pergunta: "Serviço de quem? Escolhe o projeto ou me diz o cliente.",
      opcoes: (usuario) => opcoesProjetos(usuario,
        (r) => ({ projeto_id: r.id, cliente_termo: r.cliente || "" })) },
    { campo: "data", tipo: "data", pergunta: "Para qual dia? Toca num dia ou digita a data, ex.: 25/12.", opcoes: opcoesDatas },
    { campo: "hora_ini", opcional: true, tipo: "hora",
      pergunta: "Que horas? Toca numa hora ou digita a exata, ex.: 9:30. (pode pular)",
      opcoes: opcoesFixas(["8h", "9h", "10h", "13h", "14h", "15h"]) },
  ],
  custo_projeto: [
    { campo: "descricao", pergunta: "Custo de quê?",
      opcoes: opcoesFixas(["frete", "material", "equipe", "combustível", "alimentação", "hospedagem"]) },
    { campo: "valor", tipo: "dinheiro", pergunta: "Qual é o valor? Toca num valor ou digita o exato, ex.: 1.234,56.",
      opcoes: opcoesDinheiro([100, 250, 500, 1000, 2000]) },
    { campo: "projeto", alt: ["projeto_id"], pergunta: "De qual projeto?",
      opcoes: (usuario) => opcoesProjetos(usuario, (r) => ({ projeto_id: r.id })) },
    { campo: "categoria", opcional: true,
      pergunta: "Qual categoria? Se pular, eu deduzo pela descrição.",
      opcoes: async (usuario, p) => {
        const base = ["Transporte", "Material", "Mão de obra", "Combustível",
          "Alimentação", "Hospedagem", "Equipamentos"];
        let reais = [];
        if (temAba(usuario, ["financeiro", "pagar", "receber"])) {
          const rows = await all(`SELECT categoria, COUNT(*) AS n FROM lancamentos
            WHERE COALESCE(categoria,'')<>'' GROUP BY categoria ORDER BY n DESC LIMIT 6`)
            .catch(() => []);
          reais = rows.map((r) => r.categoria);
        }
        return [...new Set([...reais, ...base])].slice(0, 7)
          .map((c) => ({ rotulo: c, valor: c }));
      } },
    { campo: "vencimento", opcional: true, tipo: "data",
      pergunta: "Vence quando? Toca num dia ou digita a data, ex.: 25/12. Se pular, fica para hoje.", opcoes: opcoesDatas },
  ],
  entrada_estoque: [
    { campo: "item", alt: ["item_id"], pergunta: "Qual material chegou?",
      opcoes: async (usuario) => {
        if (!temAba(usuario, ["estoque"])) return [];
        const rows = await all(`SELECT id,nome FROM estoque_itens
          WHERE ativo=1 ORDER BY nome LIMIT 8`).catch(() => []);
        return rows.map((r) => ({ rotulo: r.nome, valor: r.nome, patch: { item_id: r.id } }));
      } },
    { campo: "qtd", tipo: "numero", pergunta: "Qual a quantidade? Toca num número ou digita a exata, ex.: 37 ou 2,5.",
      opcoes: opcoesFixas([1, 2, 5, 10, 20, 50, 100]) },
    { campo: "projeto", alt: ["projeto_id"], opcional: true,
      pergunta: "É para algum projeto? (pode pular)",
      opcoes: (usuario) => opcoesProjetos(usuario, (r) => ({ projeto_id: r.id })) },
    { campo: "nf", opcional: true, pergunta: "Qual é o número da NF? (pode pular)" },
    { campo: "fornecedor", opcional: true, pergunta: "De qual fornecedor? (pode pular)",
      opcoes: async (usuario) => {
        if (!temAba(usuario, ["estoque"])) return [];
        const rows = await all(`SELECT nome FROM estoque_fornecedores
          ORDER BY nome LIMIT 6`).catch(() => []);
        return rows.map((r) => ({ rotulo: r.nome, valor: r.nome }));
      } },
  ],
  saida_estoque: [
    { campo: "item", alt: ["item_id"], pergunta: "Qual material vai sair?",
      opcoes: async (usuario) => {
        if (!temAba(usuario, ["estoque"])) return [];
        const rows = await all(`SELECT id,nome FROM estoque_itens
          WHERE ativo=1 ORDER BY nome LIMIT 8`).catch(() => []);
        return rows.map((r) => ({ rotulo: r.nome, valor: r.nome, patch: { item_id: r.id } }));
      } },
    { campo: "qtd", tipo: "numero", pergunta: "Qual a quantidade? Toca num número ou digita a exata, ex.: 37 ou 2,5.",
      opcoes: opcoesFixas([1, 2, 5, 10, 20, 50, 100]) },
    { campo: "projeto", alt: ["projeto_id"], pergunta: "Para qual projeto/obra?",
      opcoes: (usuario) => opcoesProjetos(usuario, (r) => ({ projeto_id: r.id })) },
  ],
  criar_conta: [
    { campo: "tipo", pergunta: "Conta a pagar ou a receber?",
      opcoes: opcoesFixas(["Pagar", "Receber"]),
      preenchido: (p) => !!p._tipo_informado },
    { campo: "fornecedor_cliente", pergunta: "Conta de quem? Ex.: energia, aluguel, cliente João" },
    { campo: "valor", tipo: "dinheiro", pergunta: "Qual é o valor? Toca num valor ou digita o exato, ex.: 1.234,56.",
      opcoes: opcoesDinheiro([100, 250, 500, 1000, 2000]) },
    { campo: "vencimento", tipo: "data", pergunta: "Vence quando? Toca num dia ou digita a data, ex.: 25/12.", opcoes: opcoesDatas },
    { campo: "categoria", opcional: true, pergunta: "Qual categoria? (pode pular)",
      opcoes: async (usuario) => {
        if (!temAba(usuario, ["financeiro", "pagar", "receber"])) return [];
        const rows = await all(`SELECT categoria, COUNT(*) AS n FROM lancamentos
          WHERE COALESCE(categoria,'')<>'' GROUP BY categoria ORDER BY n DESC LIMIT 6`)
          .catch(() => []);
        return rows.map((r) => ({ rotulo: r.categoria, valor: r.categoria }));
      } },
  ],
  marcar_presenca: [
    { campo: "nome", pergunta: "Presença de quem?",
      opcoes: async (usuario) => {
        if (!temAba(usuario, ["presenca", "rh"])) return [];
        const rows = await all(`SELECT nome FROM funcionarios
          WHERE ativo=1 ORDER BY nome LIMIT 8`).catch(() => []);
        return rows.map((r) => ({ rotulo: r.nome, valor: r.nome }));
      } },
    { campo: "data", opcional: true, tipo: "data",
      pergunta: "De qual dia? Se pular, fica hoje.", opcoes: opcoesDatas },
  ],
  projeto_resumo: [
    { campo: "termo", pergunta: "Qual projeto você quer ver?",
      opcoes: (usuario) => opcoesProjetos(usuario,
        (r) => ({ termo: r.id_projeto || String(r.id) })) },
  ],
};
const passoPreenchido = (passo, p) => passo.preenchido
  ? passo.preenchido(p)
  : [passo.campo, ...(passo.alt || [])].some((c) =>
      p[c] !== null && p[c] !== undefined && p[c] !== "");
function passosAplicaveis(intencao, p) {
  let passos = FLUXOS_GUIADOS[intencao] || [];
  /* Proposta: progresso e perguntas só do modelo escolhido (LE não
   * conta serviço/material da LMN nem preço da LSS). */
  if (intencao === "gerar_proposta" && !p.modelo && !(p.modulos && p.kit))
    passos = passos.filter((s) => ["modelo", "cliente"].includes(s.campo));
  else if (intencao === "gerar_proposta" && (p.modelo || (p.modulos && p.kit))) {
    if (!p.modelo) p = { ...p, modelo: "LE" };
    const comuns = ["modelo", "cliente", "validade_dias"];
    const porModelo = {
      LE: ["kit_pronto", "modulos", "kit", "wp", "inversor_kw", "forma"], // km sai da cidade do cliente
      LMN: ["servico_item", "mais_servicos", "material_item", "mais_materiais",
        "km", "pedagio_qtd", "pedagio_valor", "desconto", "obs_proposta"],
      LSS: ["preco_1_ano", "preco_2_anos", "preco_3_anos", "anos", "obs_proposta"],
    };
    const aceitos = new Set([...comuns, ...(porModelo[p.modelo] || [])]);
    passos = passos.filter((s) => aceitos.has(s.campo));
  }
  return p._guiado ? passos : passos.filter((s) => !s.opcional || s.perguntar);
}
async function proximaPergunta(intencao, p, usuario) {
  const passos = passosAplicaveis(intencao, p);
  const respondidos = new Set(p._respondidos || []);
  const pendentes = passos.filter((s) =>
    !passoPreenchido(s, p) && !respondidos.has(s.campo));
  const forcado = p._forcar_campo
    ? passos.find((s) => s.campo === p._forcar_campo) : null;
  const passo = forcado || pendentes[0];
  if (!passo) return null;
  const feitos = passos.filter((s) =>
    passoPreenchido(s, p) || respondidos.has(s.campo)).length;
  const numero = forcado
    ? Math.min(passos.indexOf(passo) + 1, passos.length)
    : Math.min(feitos + 1, passos.length);
  let opcoes = [];
  if (passo.opcoes) {
    // Botões são atalho: se a consulta de opções demorar, a pergunta
    // vai sem botões em vez de travar a conversa (selecionar LMN e
    // nada acontecer, 28/12/2026).
    try {
      opcoes = await Promise.race([
        Promise.resolve().then(() => passo.opcoes(usuario, p)),
        new Promise((resolve) => setTimeout(() => resolve([]), 4000)),
      ]);
    } catch { opcoes = []; }
  }
  const pergunta = `(passo ${numero} de ${passos.length}) ${passo.pergunta}` +
    (opcoes.length ? "\n" + opcoes.map((o, i) => `${i + 1}. ${o.rotulo}`).join("\n") : "") +
    `\nResponde tocando num botão ou escrevendo do seu jeito` +
    `${passo.tipo === "dinheiro" || passo.tipo === "numero" ? " (valor exato digitado vale, sem arredondar)" : ""}` +
    `${passo.opcional ? "; \"pula\" para pular" : ""}` +
    `${(p._historico || []).length ? "; \"volta\" para corrigir a anterior" : ""}; "cancela" desiste.`;
  return { campo: passo.campo, pergunta, opcoes, opcional: !!passo.opcional,
    progresso: { passo: numero, total: passos.length },
    pode_voltar: !!(p._historico || []).length, tipo: passo.tipo || "texto" };
}
function interpretarResposta(passo, texto) {
  const t = norm(texto);
  if (!passo) return texto.trim();
  if (passo.campo === "negocio") return negocioDe(t) || (TIPOS_NEGOCIO[t] ? t : null);
  if (passo.campo === "modelo") return modeloDe(t) || (/instalacao/.test(t) ? "LE" : null);
  if (passo.campo === "servico_item" || passo.campo === "material_item") {
    const item = itemPropostaDe(texto);
    if (item) return item;
    /* Botão de descrição pronta: ainda falta o valor — pergunta de novo
     * pedindo o item completo, sem perder a descrição escolhida. */
    if (/^[A-Za-zÀ-ÿ ]+$/.test(texto.trim()) && texto.trim().length >= 4)
      return { description: texto.trim(), quantity: 1, value: null, _sem_valor: true };
    return null;
  }
  if (passo.campo === "mais_servicos" || passo.campo === "mais_materiais")
    return simNaoDe(t);
  if (passo.campo === "anos") {
    const a = Number((t.match(/[123]/) || [])[0]);
    return [1, 2, 3].includes(a) ? a : null;
  }
  if (passo.campo === "forma") {
    if (/financ/.test(t)) return "financiamento";
    if (/cartao/.test(t)) return "cartao";
    if (/vista|pix|boleto/.test(t)) return "avista";
    return null;
  }
  if (passo.campo === "kit_pronto")
    return /manual|na mao|digitar/.test(t) ? "manual" : texto.trim() || null;
  if (passo.tipo === "numero") {
    const v = numeroBR((texto.match(/[\d.,]+/) || [])[0]);
    return v !== null && v > 0 ? v : null;
  }
  if (passo.tipo === "dinheiro") return valorDe(texto);
  if (passo.tipo === "data") return dataDe(t);
  if (passo.tipo === "hora") return horaDe(t) || (/^\d{1,2}$/.test(t) ? horaDe(t + "h") : null);
  if (passo.campo === "tipo_servico") {
    const mapa = { instalacao: "instalacao", visita: "visita", manutencao: "manutencao",
      vistoria: "vistoria", entrega: "entrega", reuniao: "reuniao", servico: "servico" };
    return mapa[t.split(" ")[0]] || null;
  }
  if (passo.campo === "tipo") {
    if (/receber/.test(t)) return "Receber";
    if (/pagar/.test(t)) return "Pagar";
    return null;
  }
  return texto.replace(/^(o|a|do|da|de|para)\s+/i, "").trim() || null;
}
const ALIASES_CAMPO = {
  nome: ["cliente_nome", "nome", "cliente"], cliente: ["cliente", "cliente_nome", "cliente_termo"],
  cidade: ["cidade"], conta: ["conta_luz"], telefone: ["telefone"], whatsapp: ["telefone"],
  modulos: ["modulos"], kit: ["kit"], negocio: ["negocio"],
  tipo: ["tipo_servico", "tipo", "negocio"],
  servico: ["tipo_servico"], projeto: ["projeto", "cliente_termo", "termo"],
  data: ["data", "vencimento"], dia: ["data", "vencimento"], vencimento: ["vencimento", "data"],
  hora: ["hora_ini"], horario: ["hora_ini"], descricao: ["descricao"], custo: ["descricao"],
  valor: ["valor", "kit", "conta_luz"], categoria: ["categoria"],
  material: ["item"], item: ["item"], quantidade: ["qtd"], qtd: ["qtd"],
  nf: ["nf"], fornecedor: ["fornecedor"],
  desconto: ["desconto"], km: ["km"], distancia: ["km"], pedagio: ["pedagio_valor"],
  validade: ["validade_dias"], plano: ["anos"], anos: ["anos"],
  observacao: ["obs_proposta"], obs: ["obs_proposta"], forma: ["forma"],
  pagamento: ["forma"], wp: ["wp"], inversor: ["inversor_kw"],
};
function textoAssumidos(intencao, p) {
  const respondidos = new Set(p._respondidos || []);
  const assumidos = [...(p._assumidos || [])];
  if (intencao === "custo_projeto") {
    if (!p.categoria) assumidos.push(`categoria ${categoriaCusto(p.descricao || "")} (deduzida)`);
    if (!p.vencimento) assumidos.push(`vencimento hoje (${dataBr(hoje())})`);
  }
  if (intencao === "criar_compromisso" && !p.hora_ini && respondidos.has("hora_ini"))
    assumidos.push("sem horário definido");
  if (intencao === "criar_lead" && !p.negocio)
    assumidos.push("negócio instalação (padrão, não foi informado)");
  if (intencao === "criar_conta" && !p._tipo_informado && !respondidos.has("tipo"))
    assumidos.push("conta a pagar");
  if (intencao === "marcar_presenca" && !p.data)
    assumidos.push(`data de hoje (${dataBr(hoje())})`);
  return assumidos.length ? `\nAssumi: ${assumidos.join("; ")}.` : "";
}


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
    let texto = String((body && body.texto) || "").trim();
    const contexto = body && body.contexto ? body.contexto : null;
    if (contexto && (contexto.nome || contexto.registro) &&
        /\b(esse|essa|este|esta|aqui)\b/i.test(texto) &&
        !new RegExp(String(contexto.nome || contexto.registro).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i").test(texto)) {
      texto = texto.replace(/\b(esse|essa|este|esta)(\s+\w+)?(\s+aqui)?\b/i,
        String(contexto.nome || contexto.registro));
    }
    if (!texto) throw new ApiError("Me manda um comando. " + AJUDA);

    /* Pergunta pendente: se eu perguntei o que faltava, esta mensagem é a
     * resposta (botão, número da opção, nome, valor, data...). "volta"
     * corrige a anterior, "pula" pula o opcional, "corrige <campo> para
     * <valor>" ajusta um dado, "cancela" desiste. Comando novo
     * reconhecido substitui a pendência. */
    await garantirTabela();
    const pendente = await one(
      `SELECT * FROM lumerinho_acoes WHERE usuario_id=$1 AND status='aguardando_dado'
       ORDER BY id DESC LIMIT 1`,
      [Number.isFinite(Number(usuario.id)) ? Number(usuario.id) : null]).catch(() => null);
    let interp = interpretar(texto);
    const responderPergunta = async (intencaoQ, paramsQ, prefixo) => {
      const pergunta = await proximaPergunta(intencaoQ, paramsQ, usuario);
      if (!pergunta) return null;
      const textoPergunta = (prefixo ? prefixo + "\n" : "") + pergunta.pergunta;
      await auditar(usuario, texto, intencaoQ, "aguardando_dado",
        textoPergunta, { params: paramsQ, falta: pergunta });
      return ok({ texto: textoPergunta, intencao: intencaoQ,
        aguardando_dado: true, pergunta });
    };
    if (pendente && Date.now() - Date.parse(pendente.criado_em || 0) < 30 * 60 * 1000) {
      const salvo = JSON.parse(pendente.payload || "{}");
      const params = { ...(salvo.params || {}) };
      const faltaAtual = salvo.falta || {};
      const tNorm = norm(texto);
      if (/^(cancela|cancelar|deixa|esquece|para)\b/.test(tNorm)) {
        await query("UPDATE lumerinho_acoes SET status='cancelada' WHERE id=$1", [pendente.id]);
        return ok({ texto: "Beleza, deixei pra lá. Nada foi gravado.", intencao: pendente.intencao });
      }
      const ehResposta = pendente.intencao === "gerar_contrato" || interp.intencao === "desconhecido" || /^\d+$/.test(texto) ||
        ((faltaAtual.campo === "servico_item" || faltaAtual.campo === "material_item") &&
          !!itemPropostaDe(texto)) ||
        ((faltaAtual.campo === "mais_servicos" || faltaAtual.campo === "mais_materiais") &&
          !!simNaoDe(tNorm)) ||
        /^(volta|voltar|pula|pular|corrige|corrigir|troca|trocar)\b/.test(tNorm) ||
        (faltaAtual.opcoes || []).some((o) => norm(o.rotulo) === tNorm || norm(o.valor || "") === tNorm);
      if (ehResposta) {
        await query("UPDATE lumerinho_acoes SET status='respondida' WHERE id=$1", [pendente.id]);
        params._respondidos = [...(params._respondidos || [])];
        params._historico = [...(params._historico || [])];
        delete params._forcar_campo;
        if (/^(volta|voltar)\b/.test(tNorm)) {
          const anterior = params._historico.pop();
          if (!anterior) {
            const r = await responderPergunta(pendente.intencao, params,
              "Ainda não tem resposta anterior para corrigir.");
            if (r) return r;
          } else {
            const historicoRestante = params._historico;
            Object.assign(params, anterior.params);
            params._historico = historicoRestante;
            params._respondidos = (params._respondidos || [])
              .filter((c) => c !== anterior.campo);
            params._forcar_campo = anterior.campo;
            const r = await responderPergunta(pendente.intencao, params,
              "Beleza, vamos corrigir. Responde de novo:");
            if (r) return r;
          }
        } else if (/^(pula|pular)\b/.test(tNorm)) {
          if (!faltaAtual.opcional) {
            const r = await responderPergunta(pendente.intencao, params,
              "Esse dado eu preciso para criar — não dá para pular.");
            if (r) return r;
          }
          params._historico.push({ campo: faltaAtual.campo,
            params: JSON.parse(JSON.stringify({ ...params, _historico: undefined })) });
          if (!params._respondidos.includes(faltaAtual.campo))
            params._respondidos.push(faltaAtual.campo);
          interp = { intencao: pendente.intencao, params };
        } else if (/^(corrige|corrigir|troca|trocar)\s+(?:o\s+|a\s+)?[a-z]+\s+(?:para|por)\b/.test(tNorm)) {
          /* "Troca de módulos, 2, 750" é item da LMN, não correção:
           * corrigir exige "corrige/troca <campo> para <valor>". */
          const mCorr = tNorm.match(/^(?:corrige|corrigir|troca|trocar)\s+(?:o\s+|a\s+)?([a-z]+)\s+(?:para|por)\s+(.+)$/);
          const candidatos = mCorr ? (ALIASES_CAMPO[mCorr[1]] || []) : [];
          const passosFluxo = FLUXOS_GUIADOS[pendente.intencao] || [];
          const passoCorr = passosFluxo.find((s) => candidatos.includes(s.campo));
          if (!passoCorr) {
            const r = await responderPergunta(pendente.intencao, params,
              "Não sei corrigir esse campo. Tenta: \"corrige valor para 600\" ou \"volta\".");
            if (r) return r;
          } else {
            const valorCorr = interpretarResposta(passoCorr,
              texto.slice(texto.toLowerCase().indexOf(mCorr[2].split(" ")[0])));
            if (valorCorr === null || valorCorr === "") {
              const r = await responderPergunta(pendente.intencao, params,
                "Não entendi o novo valor.");
              if (r) return r;
            } else {
              params[passoCorr.campo] = valorCorr;
              if (passoCorr.campo === "projeto") delete params.projeto_id;
              if (passoCorr.campo === "item") delete params.item_id;
              if (passoCorr.campo === "cliente_termo") delete params.projeto_id;
              if (!params._respondidos.includes(passoCorr.campo))
                params._respondidos.push(passoCorr.campo);
              interp = { intencao: pendente.intencao, params };
            }
          }
        } else {
          const passoAtual = (FLUXOS_GUIADOS[pendente.intencao] || [])
            .find((s) => s.campo === faltaAtual.campo) ||
            { campo: faltaAtual.campo, tipo: faltaAtual.tipo };
          const opcoes = faltaAtual.opcoes || [];
          const n = Number((texto.match(/^\d+$/) || [])[0]);
          /* Valor/quantidade digitado é EXATO: "3" módulos é 3 (não a
           * opção 3), "50" é R$ 50 (não o botão R$ 500). Botão clicado
           * manda o próprio valor, então continua funcionando igual. */
          const numericoExato = (faltaAtual.tipo === "numero" ||
            faltaAtual.tipo === "dinheiro") && /^(r\$\s*)?[\d.,]+\s*(reais)?$/i.test(texto.trim());
          const escolhida = numericoExato ? null
            : (n >= 1 && n <= opcoes.length) ? opcoes[n - 1]
            : opcoes.find((o) => norm(o.rotulo) === tNorm ||
                norm(o.valor || "") === tNorm ||
                (tNorm.length >= 3 && norm(o.rotulo).includes(tNorm)));
          params._historico.push({ campo: faltaAtual.campo,
            params: JSON.parse(JSON.stringify({ ...params, _historico: undefined })) });
          if (escolhida && escolhida.patch) {
            Object.assign(params, escolhida.patch);
            if (params[faltaAtual.campo] === undefined && escolhida.valor)
              params[faltaAtual.campo] = escolhida.valor;
          } else {
            const valorResp = interpretarResposta(passoAtual,
              escolhida ? escolhida.valor : texto);
            if (valorResp === null || valorResp === "") {
              params._historico.pop();
              params._forcar_campo = faltaAtual.campo;
              const r = await responderPergunta(pendente.intencao, params,
                "Não entendi a resposta. Tenta de novo, do seu jeito:");
              if (r) return r;
            }
            params[faltaAtual.campo] = valorResp;
            /* LMN guiada: item sem valor (botão de descrição) pede o
             * valor; "mais algum?" Sim guarda o item e pergunta outro,
             * Não fecha a lista. Nada grava até o resumo confirmado. */
            if ((faltaAtual.campo === "servico_item" ||
                 faltaAtual.campo === "material_item") &&
                valorResp && valorResp._sem_valor) {
              params._historico.pop();
              params._forcar_campo = faltaAtual.campo;
              const r = await responderPergunta(pendente.intencao, params,
                `Beleza: ${valorResp.description}. Agora me diz quantidade e valor. ` +
                `Ex.: ${valorResp.description}, 1, 1500`);
              if (r) return r;
            }
            if (faltaAtual.campo === "mais_servicos" ||
                faltaAtual.campo === "mais_materiais") {
              const ehServico = faltaAtual.campo === "mais_servicos";
              const lista = ehServico ? "servicos_itens" : "materiais_itens";
              const itemCampo = ehServico ? "servico_item" : "material_item";
              if (params[itemCampo]) {
                params[lista] = [...(params[lista] || []), params[itemCampo]];
                delete params[itemCampo];
              }
              if (valorResp === "sim") {
                params._respondidos = params._respondidos
                  .filter((c) => c !== itemCampo && c !== faltaAtual.campo);
                delete params[faltaAtual.campo];
              } else {
                params[ehServico ? "_servicos_fechados" : "_materiais_fechados"] = true;
              }
            }
            if (faltaAtual.campo === "data") {
              const hora = horaDe(tNorm);
              if (hora && !params.hora_ini) params.hora_ini = hora;
            }
            if (faltaAtual.campo === "tipo") params._tipo_informado = true;
            if (faltaAtual.campo === "cliente_termo" && params.titulo &&
                /^(instalação|instalacao|visita|manutenção|manutencao|vistoria|serviço|servico|entrega)\s*$/i.test(params.titulo)) {
              params.titulo = `${params.titulo} ${valorResp}`;
            }
          }
          if (!params._respondidos.includes(faltaAtual.campo))
            params._respondidos.push(faltaAtual.campo);
          /* "Mais algum? Sim" reabre item + pergunta (o push acima não
           * pode fechar o ciclo de serviços/materiais da LMN). */
          if ((faltaAtual.campo === "mais_servicos" ||
               faltaAtual.campo === "mais_materiais") &&
              params[faltaAtual.campo] === undefined)
            params._respondidos = params._respondidos
              .filter((c) => c !== faltaAtual.campo &&
                c !== (faltaAtual.campo === "mais_servicos"
                  ? "servico_item" : "material_item"));
          interp = { intencao: pendente.intencao, params };
        }
      } else {
        await query("UPDATE lumerinho_acoes SET status='substituida' WHERE id=$1", [pendente.id]);
      }
    }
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
      return ok({ texto: "Não entendi esse comando ainda. Tenta um destes:\n" + AJUDA, intencao });
    }
    if (intencao === "alertas") {
      const r = await alertas(usuario);
      await auditar(usuario, texto, intencao, "consulta", r.texto.slice(0, 200));
      return ok({ ...r, intencao });
    }
    /* Conversa guiada: faltou dado necessário (ou comando pelado dos
     * botões), pergunta uma coisa de cada vez com resposta rápida.
     * Comando completo não entra aqui e vai direto para o resumo. */
    if (FLUXOS_GUIADOS[intencao] && params) {
      const obrigatorios = (FLUXOS_GUIADOS[intencao] || [])
        .filter((s) => !s.opcional || s.perguntar);
      const faltandoObrigatorio = obrigatorios
        .some((s) => !passoPreenchido(s, params) &&
          !(params._respondidos || []).includes(s.campo));
      /* Pedido do zero (botão ou "cria lead"): conduz também os
       * opcionais com "pula". Comando parcial: pergunta só o que falta
       * do necessário e vai ao resumo, sem fricção extra. */
      if (faltandoObrigatorio && obrigatorios.every((s) =>
        !passoPreenchido(s, params))) params._guiado = true;
      if (body && body.guiado) params._guiado = true;
      if (contexto && contexto.nome && params._guiado &&
          ["custo_projeto", "entrada_estoque", "saida_estoque"].includes(intencao) &&
          !params.projeto && !params.projeto_id &&
          /[A-Za-z]{1,4}-\d+/.test(String(contexto.nome))) {
        params.projeto = String(contexto.nome);
        params._assumidos = [...(params._assumidos || []),
          `projeto ${contexto.nome} (da tela aberta)`];
      }
      if (params._guiado || faltandoObrigatorio) {
        const r = await responderPergunta(intencao, params);
        if (r) return r;
      }
    }
    try {
      if (CONSULTAS[intencao]) {
        // Termo que é ID do cliente (L001) resolve para o nome dele,
        // para as consultas por cliente acharem os registros do cliente.
        if (params && params.termo && intencao !== "busca_universal") {
          const cliCod = await require("./cliente-codigo").clientePorCodigo(all, params.termo).catch(() => null);
          if (cliCod) params = { ...params, termo: cliCod.nome, termo_codigo: params.termo };
        }
        const r = await CONSULTAS[intencao](usuario, params || {});
        await auditar(usuario, texto, intencao, "consulta", r.texto.slice(0, 200));
        return ok({ ...r, intencao });
      }
      if (ESCRITAS[intencao]) {
        const prep = await ESCRITAS[intencao].preparar(usuario, params || {});
        prep.resumo += textoAssumidos(intencao, params || {});
        const token = crypto.randomBytes(18).toString("hex");
        await auditar(usuario, texto, intencao, "aguardando_confirmacao",
          prep.resumo, prep, token);
        return ok({ texto: prep.resumo + "\n\nConfirmo o lançamento?",
          intencao, confirmacao: { token, resumo: prep.resumo },
          acoes: ESCRITAS[intencao].acoes });
      }
    } catch (e) {
      if (e && e.falta) {
        /* Ambiguidade (mais de um projeto/material) também vira
         * pergunta rápida com botões, dentro da conversa guiada. */
        const passos = passosAplicaveis(intencao, params || {});
        const pergunta = { campo: e.falta.campo, pergunta: e.falta.pergunta,
          opcoes: e.falta.opcoes || [], opcional: false,
          progresso: { passo: Math.max(passos.length, 1), total: Math.max(passos.length, 1) },
          pode_voltar: !!((params || {})._historico || []).length, tipo: "texto" };
        await auditar(usuario, texto, intencao, "aguardando_dado",
          pergunta.pergunta, { params: params || {}, falta: pergunta });
        return ok({ texto: pergunta.pergunta, intencao,
          aguardando_dado: true, pergunta });
      }
      throw e;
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
      const estado = acao.status === "confirmando" ? "confirmada" : acao.status;
      throw new ApiError("Essa ação já foi " + estado + ". Repete o comando se quiser de novo.");
    }
    if (body && body.cancelar) {
      const r = await query(
        "UPDATE lumerinho_acoes SET status='cancelada', confirmado_em=$1 " +
        "WHERE id=$2 AND status='aguardando_confirmacao'",
        [new Date().toISOString(), acao.id]);
      if (r.rowCount !== 1) {
        throw new ApiError("Essa ação já foi confirmada. Repete o comando se quiser de novo.");
      }
      return ok({ texto: "Cancelado, nada foi gravado.", intencao: acao.intencao });
    }
    /* Token de uso único de verdade: reivindica a ação de forma atômica
     * antes de executar. Clique duplo (ou reenvio) encontra o status já
     * trocado e não executa de novo — é esta trava, e não a genérica de
     * envio repetido, que impede gravar em dobro pelo Lumerinho. Se a
     * execução falhar, devolve para aguardando para poder tentar de novo. */
    const reivindicada = await query(
      "UPDATE lumerinho_acoes SET status='confirmando' " +
      "WHERE id=$1 AND status='aguardando_confirmacao'", [acao.id]);
    if (reivindicada.rowCount !== 1) {
      throw new ApiError("Essa ação já foi confirmada. Repete o comando se quiser de novo.");
    }
    const payload = JSON.parse(acao.payload || "{}");
    let resultado;
    try {
      resultado = await ESCRITAS[acao.intencao].executar(ctx, payload);
    } catch (e) {
      await query("UPDATE lumerinho_acoes SET status='aguardando_confirmacao' " +
        "WHERE id=$1 AND status='confirmando'", [acao.id]).catch(() => {});
      throw e;
    }
    /* executar() pode devolver texto puro (padrão) ou { texto, acoes }
     * com botões próprios da ação — ex.: o arquivo para impressão
     * (PDF) da proposta recém-gerada. */
    const resultadoTexto = typeof resultado === "string"
      ? resultado : String((resultado && resultado.texto) || "Pronto.");
    const resultadoAcoes = (resultado && Array.isArray(resultado.acoes) &&
      resultado.acoes.length)
      ? resultado.acoes : ESCRITAS[acao.intencao].acoes;
    await query(
      "UPDATE lumerinho_acoes SET status='confirmada', resultado=$1, confirmado_em=$2 WHERE id=$3",
      [resultadoTexto, new Date().toISOString(), acao.id]);
    return ok({ texto: "✅ " + resultadoTexto, intencao: acao.intencao,
      acoes: resultadoAcoes });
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
  agruparContas, textoContasVencendo, classificarEstoque, FLUXOS_GUIADOS,
  TIPOS_NEGOCIO, negocioDe, valorDe, numeroBR, itemPropostaDe };
