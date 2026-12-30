"use strict";
// Utilitários de acesso da v2, extraídos do core/auth.js do porte Node
// (Aplicação 2 reescrita) SEM o login/TOTP/CRUD de usuários do porte:
// na versão unificada o login é um só, o da Aplicação 1 (cookie
// lumeris_session, req.auth). Aqui ficam só o que os módulos v2 importam
// (ApiError, trilha, proteger/abrirSegredo, papelRotas) e a guarda de
// permissões por aba (usuarioPode/podeOperacional/masterPode, REGRAS do
// Java), alimentada pelo usuario adaptado de ../permissoes.js.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
// database.js é carregado sob demanda (só trilha/tipoConta usam): assim
// proteger/abrirSegredo e as permissões importam só builtins do Node e
// podem ser testados sem node_modules (pg) nem banco real.
const db = () => require("./database");

const ABAS = [
  ["comercial", "Comercial", "Relatórios"], ["financeiro", "DRE Financeiro", "Relatórios"],
  ["dre_contabil", "DRE Contábil", "Relatórios"], ["planejamento", "Fluxo de Planejamento", "Relatórios"],
  ["avisos", "Comunicação", "Rotina"],
  ["crm", "CRM e oportunidades", "Comercial"], ["vendas", "Vendas e ranking", "Comercial"],
  ["precificacao", "Precificação", "Comercial"], ["clientes", "Cadastro de clientes", "Comercial"],
  ["protocolos", "Central de Protocolos", "Projetos"], ["obras", "Status dos projetos (e Status Vendas)", "Projetos"],
  ["instalacoes", "Instalações", "Instalação"],
  ["instalacao", "Projetos instalação", "Financeiro"], ["manutencao", "Projetos manutenção", "Financeiro"],
  ["continua", "Manutenção Preventiva", "Financeiro"], ["seguro", "Seguro", "Financeiro"],
  ["monitoramento", "Monitoramento", "Financeiro"], ["projeto360", "Projeto 360°", "Financeiro"],
  ["conciliacao", "Conciliação bancária", "Banco"], ["pagar", "Contas a pagar", "Banco"],
  ["receber", "Contas a receber", "Banco"], ["extrato", "Extrato de movimentações", "Banco"],
  ["custos", "Contas fixas", "Banco"], ["fluxo", "Fluxo de caixa", "Banco"],
  ["fiscal", "Painel fiscal", "Fiscal"], ["fiscal_emitidas", "Notas emitidas", "Fiscal"],
  ["fiscal_recebidas", "Notas recebidas", "Fiscal"],
  ["estoque", "Estoque, Produtos e Fornecedores", "Instalação"],
  ["visitas", "Visitas técnicas", "Instalação"],
  ["entregas", "Entrega técnica", "Instalação"],
  ["campo", "App de campo (equipe e projetos)", "Instalação"],
  ["presenca", "Controle de presença", "Instalação"], ["rh", "RH e Pessoas", "Pessoas"],
  ["folha", "Folha de pagamento", "Pessoas"],
];
const CHAVES_ABAS = ABAS.map((a) => a[0]);
const NIVEIS = [["total", "Acesso total"], ["gestor", "Gestor de área"], ["colaborador", "Colaborador"]];
const FUNCOES = [
  ["travar_agenda", "Travar a agenda de todos", "Agenda"],
  ["ver_agenda_todos", "Ver a agenda de todos (sem mexer)", "Agenda"],
  ["ver_salarios", "Ver salários e custo por pessoa", "Pessoas"],
];
const CHAVES_FUNCOES = FUNCOES.map((f) => f[0]);

class ApiError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
class Bloqueado extends Error {}

const s = (v) => (v === null || v === undefined ? "" : String(v));
const truthy = (v) => !(v === null || v === undefined || v === false || v === 0 || v === "" || v === "0" || (Array.isArray(v) && v.length === 0));
function agoraIso(d = new Date()) {
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}


// ------------------------------------------------------------------ segredo cifrado (AES-256-GCM, formato v1: do Java)
// Na Vercel o disco é efêmero: sem LUMERIS_CHAVE válida NÃO se gera chave
// em /tmp (ela sumiria no próximo deploy e nenhum segredo guardado
// abriria de novo) — proteger/abrirSegredo lançam erro claro e nada é
// guardado. Fora da Vercel (GK2/local), sem LUMERIS_CHAVE continua o
// fallback atual: arquivo chave-segredos.bin (0600) na pasta de dados.
function naVercel() {
  return typeof process.env.VERCEL === "string" && process.env.VERCEL.trim() !== "";
}
function erroChave(mensagem, codigo) {
  const e = new Error(mensagem);
  e.code = codigo;
  return e;
}
function erroChaveAusente() {
  return erroChave(
    "Falta definir LUMERIS_CHAVE na Vercel (Production e Preview) para guardar segredos " +
    "cifrados de banco/fiscal: nenhum segredo foi guardado. Defina LUMERIS_CHAVE com " +
    "32 bytes em base64 nas variáveis de ambiente da Vercel (Production e Preview), " +
    "faça um novo deploy e cadastre o certificado/segredo de novo. Não se usa chave " +
    "efêmera em /tmp: ela some no próximo deploy e os segredos guardados não abrem mais.",
    "LUMERIS_CHAVE_AUSENTE");
}
function erroChaveInvalida(detalhe) {
  const onde = naVercel()
    ? "Corrija LUMERIS_CHAVE na Vercel (Production e Preview), faça um novo deploy e cadastre de novo."
    : "Corrija a variável de ambiente ou remova-a para usar a chave local em " +
      "$LUMERIS_DADOS/chave-segredos.bin (0600).";
  return erroChave(
    `LUMERIS_CHAVE inválida: ela precisa ser 32 bytes em base64 (${detalhe}) e nenhum ` +
    `segredo foi guardado. ${onde} Trocar a chave depois impede abrir os segredos já ` +
    "guardados com a chave anterior.",
    "LUMERIS_CHAVE_INVALIDA");
}
/** Buffer de 32 bytes da LUMERIS_CHAVE, ou null se ela não está definida. Lança se definida e inválida. */
function chaveDoAmbiente() {
  const env = process.env.LUMERIS_CHAVE;
  if (!env || !env.trim()) return null;
  const texto = env.trim();
  if (!/^[A-Za-z0-9+/=_-]+$/.test(texto)) {
    throw erroChaveInvalida("o valor não é base64 válido");
  }
  const k = Buffer.from(texto.replace(/-/g, "+").replace(/_/g, "/"), "base64");
  if (k.length !== 32) {
    throw erroChaveInvalida(`o valor decodifica para ${k.length} bytes`);
  }
  return k;
}
/** true só se LUMERIS_CHAVE está definida e válida (não conta o fallback local). Nunca lança. */
function chaveConfigurada() {
  try {
    return chaveDoAmbiente() !== null;
  } catch {
    return false;
  }
}
let chaveCache = null; // { impressao, k } — impressao muda se o ambiente mudar
function chaveSegredos() {
  const impressao = [naVercel() ? "vercel" : "local",
    (process.env.LUMERIS_CHAVE || "").trim(), process.env.LUMERIS_DADOS || ""].join("\0");
  if (chaveCache && chaveCache.impressao === impressao) return chaveCache.k;
  let k = chaveDoAmbiente(); // definida e inválida: erro claro, sem fallback silencioso
  if (!k) {
    if (naVercel()) throw erroChaveAusente();
    const pasta = process.env.LUMERIS_DADOS || path.join(process.cwd(), "dados");
    const arq = path.join(pasta, "chave-segredos.bin");
    if (fs.existsSync(arq)) {
      k = fs.readFileSync(arq);
      if (k.length !== 32) {
        throw erroChave(
          `A chave local dos segredos (${arq}) deve ter 32 bytes e nenhum segredo foi ` +
          "guardado. Não apague nem troque esse arquivo sem migrar os segredos: os já " +
          "guardados foram cifrados com ele.",
          "LUMERIS_CHAVE_INVALIDA");
      }
    } else {
      k = crypto.randomBytes(32);
      fs.mkdirSync(pasta, { recursive: true });
      fs.writeFileSync(arq, k, { mode: 0o600 });
    }
  }
  chaveCache = { impressao, k };
  return k;
}
/**
 * Garante que dá para cifrar/decifrar segredos AGORA (lança o erro claro
 * acima se não der). Chamar ANTES de consumir algo de uso único (ex.: o
 * token provisório do Itaú) ou de gravar qualquer parte do cadastro.
 * Fora da Vercel sem LUMERIS_CHAVE, isto cria a chave local (0600) se
 * ainda não existir — o mesmo que proteger() faria.
 */
function exigirChaveSegredos() {
  chaveSegredos();
  return true;
}
function proteger(texto) {
  if (!texto) return "";
  const chave = chaveSegredos(); // na Vercel sem LUMERIS_CHAVE: erro claro, nada guardado
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", chave, iv);
  const cif = Buffer.concat([c.update(String(texto), "utf8"), c.final(), c.getAuthTag()]);
  return "v1:" + Buffer.concat([iv, cif]).toString("base64");
}
function abrirSegredo(cifrado) {
  if (!cifrado) return "";
  const chave = chaveSegredos(); // idem: falta de chave não vira "outra chave"
  if (!String(cifrado).startsWith("v1:")) {
    throw new Error("Segredo cifrado no Windows (sistema antigo): cadastre de novo neste sistema.");
  }
  try {
    const tudo = Buffer.from(String(cifrado).slice(3), "base64");
    const iv = tudo.subarray(0, 12), tag = tudo.subarray(tudo.length - 16), dados = tudo.subarray(12, tudo.length - 16);
    const d = crypto.createDecipheriv("aes-256-gcm", chave, iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(dados), d.final()]).toString("utf8");
  } catch {
    throw new Error("Não foi possível abrir o segredo (foi cifrado com outra chave).");
  }
}


// ------------------------------------------------------------------ trilha
// SQL e parâmetros de uma linha da trilha: trilhaLinha serve para gravar
// dentro de uma transação (tx.query(...trilhaLinha(...))), junto com o que
// ela registra; trilha() grava sozinha e nunca derruba a operação.
function trilhaLinha(quem, ip, acao, tabela, ref, antes, depois) {
  return ["INSERT INTO trilha (quando, papel, ip, acao, tabela, ref, antes, depois) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)",
    [agoraIso(), quem || null, ip || null, acao, tabela || null, ref === null || ref === undefined ? null : String(ref),
      antes ? JSON.stringify(antes) : null, depois ? JSON.stringify(depois) : null]];
}
async function trilha(quem, ip, acao, tabela, ref, antes, depois) {
  try {
    await db().query(...trilhaLinha(quem, ip, acao, tabela, ref, antes, depois));
  } catch (e) { console.error("trilha:", e.message); }
}


function nivel(u) {
  return u.tipo === "admin" || u.tipo === "master" ? "total" : truthy(u.gestor) ? "gestor" : "colaborador";
}
function rotulo(u) { return `${u.usuario} (${u.tipo})`; }
function papelRotas(u) { return u.tipo === "admin" ? "admin" : u.tipo === "master" ? "master" : "operacional"; }


// ------------------------------------------------------------------ permissões
function masterPode(method, path) {
  const p = String(path).replace(/^\/+|\/+$/g, "");
  if (method !== "GET" && p.startsWith("fiscal/config")) return false;
  if (method === "PUT" && p.startsWith("banco/contas/") && p.endsWith("/api")) return false;
  return !(p === "acesso" || p.startsWith("acesso/"));
}
// Operacional: mapa fino (REGRAS do Java) nas rotas já portadas; nas demais,
// a guarda libera por prefixo conhecido até o módulo entrar. Aba "só ver"
// (abas_ver) vale só para GET, como no Java.
const PREFIXOS_ABA = {
  crm: ["crm", "acompanhamento"], vendas: ["crm"], campo: ["campo", "entrega", "acompanhamento"], obras: ["obras", "crm", "kits", "acompanhamento"],
  instalacoes: ["obras", "acompanhamento"], protocolos: ["obras", "crm", "kits", "acompanhamento"], avisos: ["avisos", "crm"],
  comercial: ["comercial", "operacional"], financeiro: ["dre", "resumo", "kpis", "painel", "relatorio", "relatorios", "fluxo", "export", "banco", "contas", "instalacao", "manutencao", "pontes"],
  dre_contabil: ["dre-contabil", "relatorios"], planejamento: ["planejamento", "relatorios"],
  projeto360: ["instalacao", "manutencao", "estoque", "pessoas", "projeto-dre", "export", "pontes", "acompanhamento"],
  precificacao: ["precificacao", "kits", "acompanhamento"], instalacao: ["instalacao", "forma-pagamento", "estoque", "crm", "fiscal", "comercial", "acompanhamento"],
  manutencao: ["manutencao", "forma-pagamento", "estoque", "crm", "fiscal", "comercial", "acompanhamento"],
  continua: ["preventiva", "continua", "forma-pagamento", "estoque", "crm", "fiscal", "comercial", "acompanhamento"],
  seguro: ["seguros", "forma-pagamento", "estoque", "crm", "fiscal", "comercial", "acompanhamento"],
  monitoramento: ["seguros", "forma-pagamento", "estoque", "crm", "fiscal", "comercial", "acompanhamento"],
  clientes: ["fiscal", "acompanhamento"], custos: ["custos", "banco", "fiscal", "comercial"],
  pagar: ["banco", "contas", "custos"], receber: ["banco", "contas", "custos"],
  conciliacao: ["conciliacao", "banco"], extrato: ["banco"], fluxo: ["banco", "fluxo"],
  fiscal: ["fiscal"], fiscal_emitidas: ["fiscal"], fiscal_recebidas: ["fiscal"],
  visitas: ["visitas"],
  estoque: ["estoque", "acompanhamento"], entregas: ["entrega", "acompanhamento"],
};
// REGRAS finas das rotas portadas (seguranca/AcessoUsuarios.java):
// [métodos ou null=todos, prefixo, exato]
const REGRAS_FINAS = {
  presenca: [[["GET", "PUT"], "pessoas/presenca", true], [["POST"], "pessoas/alocar", true],
    [null, "pessoas/escala", false], [["POST"], "pessoas/confirmar", true]],
  rh: [[null, "pessoas", false], [null, "rh", false], [["GET"], "estoque/saidas", true],
    [["GET"], "export/funcionarios.xlsx", true]],
  folha: [[null, "pessoas/folha", false], [null, "pessoas/contabil", false], [["GET"], "pessoas/rateio", true],
    [["GET"], "pessoas/presenca", true], [["POST"], "pessoas/confirmar", true],
    [["GET"], "pessoas/funcionarios", true], [["GET"], "pessoas/rescisoes", true], [null, "pessoas/bonus", false]],
  projeto360: [[["GET"], "pessoas/escala", true], [["GET"], "pessoas/rateio", true],
    [["GET"], "projeto-dre", true], [["GET"], "export/projeto-dre.xlsx", true]],
  // Financeiro (Fase 4): REGRAS do Java para financeiro/pagar/receber/custos/fluxo.
  financeiro: [[["GET"], "projeto-dre", true], [["GET"], "export/projeto-dre.xlsx", true],
    [["GET"], "dre", false], [["GET"], "resumo", true], [["GET"], "kpis", true],
    [["PUT"], "kpis/metas", true], [["GET"], "painel/composicao", true], [null, "relatorio", true],
    [["GET"], "fluxo", true], [["GET"], "export/relatorio.xlsx", true], [["GET"], "banco/contas", true],
    [["GET"], "contas", true], [["GET"], "instalacao", true], [["GET"], "manutencao", true]],
  custos: [[["GET"], "banco/opcoes", true], [["GET"], "fiscal/tomadores", true],
    [["POST"], "fiscal/tomadores", true], [["GET"], "comercial", true],
    [["GET"], "banco/centros-custo", true], [["GET"], "banco/contas", true], [null, "custos", false]],
  pagar: [[["GET"], "banco/opcoes", true], [["GET"], "banco/centros-custo", true],
    [["GET"], "banco/contas", true], [["GET"], "contas", true], [null, "custos/preparar-mes", true]],
  receber: [[["GET"], "banco/opcoes", true], [["GET"], "banco/centros-custo", true],
    [["GET"], "banco/contas", true], [["GET"], "contas", true], [null, "custos/preparar-mes", true],
    [["GET"], "contas/boleto", false]],
  fluxo: [[["GET"], "banco/opcoes", true], [["GET"], "banco/centros-custo", true],
    [["GET"], "banco/contas", true], [["GET"], "banco/fluxo", true], [["GET"], "fluxo", true]],
  instalacao: [[null, "forma-pagamento/instalacao", false], [["GET"], "projeto-dre", true]],
  manutencao: [[null, "forma-pagamento/manutencao", false], [["GET"], "projeto-dre", true]],
  seguro: [[null, "forma-pagamento/seguros", false]],
  monitoramento: [[null, "forma-pagamento/seguros", false]],
  // CRM/vendas/obras/agenda (Fase 7): REGRAS do Java para essas abas.
  crm: [[["GET"], "crm/opcoes", true], [null, "crm/oportunidades", false],
    [["PUT"], "crm/atividades", false], [["GET", "DELETE"], "crm/anexos", false],
    [["GET"], "crm/vendas", false], [["GET"], "crm/ranking", true],
    [["GET"], "fiscal/tomadores", true]],
  vendas: [[["GET"], "crm/opcoes", true], [["GET"], "crm/vendas", false],
    [["GET"], "crm/ranking", true], [null, "crm/rank", false]],
  obras: [[["GET"], "crm/opcoes", true], [["GET"], "obras/painel", true],
    [["PUT"], "obras/status", true], [["GET", "PUT"], "obras/projetos", false]],
  instalacoes: [[null, "obras/servicos", false], [["GET"], "obras/servicos-opcoes", true]],
  protocolos: [[["GET"], "crm/opcoes", true], [null, "obras/protocolos", false],
    [["GET"], "obras/painel", true], [["GET"], "obras/protocolos-opcoes", true],
    [null, "obras/protocolos-listas", false]],
  avisos: [[["GET"], "crm/opcoes", true], [null, "avisos", false]],
  comercial: [[["GET"], "banco/opcoes", true], [["GET"], "fiscal/tomadores", true],
    [["POST"], "fiscal/tomadores", true], [["GET"], "comercial", true],
    [null, "operacional", false], [["GET"], "comercial/orcado", true],
    [["GET"], "comercial/regras", true]],
  precificacao: [[null, "precificacao", false]],
};
// Cabeças financeiras que só entram pela regra fina (sem prefixo genérico).
const FINAS_FINANCEIRO = ["contas", "custos", "dre", "resumo", "kpis", "fluxo", "painel", "projeto-dre", "forma-pagamento",
  "crm", "obras", "avisos", "comercial", "precificacao"];
const ORIGENS_PROJETO = ["instalacao", "manutencao", "continua", "seguros"];
async function tipoConta(origem, ref) {
  const o = s(origem);
  if (ORIGENS_PROJETO.includes(o)) return "receber";
  if (o === "custo") return "pagar";
  if (o === "lancamento") {
    const id = db().int(ref);
    if (id === null) return null;
    const r = await db().one("SELECT tipo FROM lancamentos WHERE id=$1", [id]);
    if (!r) return null;
    return r.tipo === "Pagar" ? "pagar" : r.tipo === "Receber" ? "receber" : null;
  }
  return null;
}
// contasOk do Java: com uma aba só (pagar ou receber), cada item da mutação
// precisa ser do tipo dela; com as duas, libera.
async function contasOk(abas, p, body) {
  const tem = new Set(["pagar", "receber"].filter((t) => abas.has(t)));
  if (!tem.size) return false;
  if (tem.size === 2) return true;
  const sub = p.includes("/") ? p.split("/").slice(1).join("/") : "";
  const b = body && typeof body === "object" && !Array.isArray(body) ? body : {};
  if (sub === "nova") return tem.has(s(b.tipo).toLowerCase());
  if (sub === "contrato-continuo") return tem.has("receber");
  const itens = (sub === "excluir" || sub === "baixar-lote") && Array.isArray(b.itens) && b.itens.length ? b.itens : [b];
  for (const i of itens) {
    if (!i || typeof i !== "object" || Array.isArray(i)) return false;
    if (!tem.has(await tipoConta(i.origem, i.ref))) return false;
  }
  return true;
}
const ABAS_DO_PROJETO = {
  instalacao: ["instalacao", "projeto360", "financeiro"],
  manutencao: ["manutencao", "projeto360", "financeiro"],
  continua: ["continua", "financeiro"],
};
// Cabeças que operacional nunca alcança (NUNCA do Java, recorte desta fase).
const NUNCA = ["acesso", "trilha", "backup", "importar", "dados-mensais", "categorias", "depara", "plano",
  "empresas", "custos_modelo", "lancamentos"];
const PARAMS_TELA = ["ano", "mes_fechamento"];

// Acesso por funcionalidade: só passa a rota que está na lista da funcionalidade marcada. As travas que
// valem para qualquer usuário que não é administrador (configuração fiscal, credencial de banco,
// centros de custo) continuam.
async function podePorTelas(u, abas, method, p, body, query) {
  if (p === "fiscal/config" || p.startsWith("fiscal/config/")) return false;
  if (method === "PUT" && p.startsWith("banco/contas/") && p.endsWith("/api")) return false;
  if (method !== "GET" && (p === "banco/centros-custo" || p.startsWith("banco/centros-custo/"))) return false;
  if (!require("../acessos-rotas").rotaLiberada(u.telas, method, p)) return false;
  if (method !== "GET" && p.startsWith("contas")) return contasOk(abas, p, body);
  if (p === "projeto-dre" || p === "export/projeto-dre.xlsx") {
    return (ABAS_DO_PROJETO[s(query && query.tab)] || []).some((a) => abas.has(a));
  }
  return true;
}

async function podeOperacional(u, method, sub, body, query) {
  const p = String(sub).replace(/^\/+|\/+$/g, "");
  const todas = new Set(u.abas || []);
  const abas = new Set(todas);
  if (method !== "GET") for (const a of u.abas_ver || []) abas.delete(a);
  if (["ping", "sessao", "logout", "meta", "acesso/minha-senha"].includes(p)) return true;
  if (p === "agenda" || p.startsWith("agenda/")) return true;
  // pop-ups da visita técnica: cada login só recebe os seus (visitas.js)
  if ((method === "GET" && p === "visitas/avisos") || (method === "PUT" && /^visitas\/\d+\/visto$/.test(p))) return true;
  // Lumerinho Agente: qualquer logado conversa; cada intenção exige
  // dentro do módulo a mesma aba/rota que a tela exige.
  if (p === "lumerinho" || p.startsWith("lumerinho/")) return true;
  if (method === "GET" && (p === "params" || (p.startsWith("consulta/") && p.split("/").length === 3))) return true;
  if (p === "params" && method === "PUT") {
    const chaves = body && typeof body === "object" ? Object.keys(body) : [];
    return (todas.size > 0 || (u.telas || []).length > 0) && chaves.length > 0 && chaves.every((k) => PARAMS_TELA.includes(k));
  }
  if (NUNCA.includes(p.split("/")[0])) return false;
  if (u.telas) return podePorTelas(u, abas, method, p, body, query);
  // Hub de Relatórios + Projeto 360° (relatorios/*): só quem tem a aba
  // financeiro — na unificada, setor financeiro, diretoria (todas as
  // abas) e administrador (que nem passa por aqui). Vale leitura e
  // escrita (metas/orçado/leads/parâmetros/premissas/dados-mensais).
  // A rota direta dados-mensais continua NUNCA; a do hub passa por aqui.
  if (p === "relatorios" || p.startsWith("relatorios/")) return abas.has("financeiro");
  // Configuração fiscal é só do administrador, como no menu unificado
  // (canAccessView barra v2-fiscal-config para não-admin, inclusive
  // diretoria). Quem tem aba fiscal continua com painel/emitidas/
  // recebidas/opções/validar; só fiscal/config* (empresa, certificado,
  // integração, modelos, produtos/regras) fica fora. Leitura nenhuma
  // tela fora da configuração usa fiscal/config (conferido fase 5).
  // Banco-config já estava alinhado: categorias/depara/plano são NUNCA,
  // centros-custo escrita e credencial de API idem abaixo.
  if (p === "fiscal/config" || p.startsWith("fiscal/config/")) return false;
  // Banco (Fase 5): gravar credencial de API é só do administrador (como o
  // masterPode já barrava); centros de custo, só admin/master; mutações de
  // conciliação/extrato exigem a aba conciliacao (não "só ver").
  if (method === "PUT" && p.startsWith("banco/contas/") && p.endsWith("/api")) return false;
  if (p === "banco/centros-custo" || p.startsWith("banco/centros-custo/")) {
    return method === "GET" && [...abas].some((a) => (PREFIXOS_ABA[a] || []).includes("banco"));
  }
  if ((p === "banco" || p.startsWith("banco/")) && method !== "GET") return abas.has("conciliacao");
  // Mutações em contas/*: só pagar/receber, item a item (contasOk do Java).
  if ((p === "contas" || p.startsWith("contas/")) && method !== "GET") return contasOk(abas, p, body);
  // projeto-dre: a aba precisa combinar com o tipo do projeto (tab).
  if (p === "projeto-dre" || p === "export/projeto-dre.xlsx") {
    const permitidas = ABAS_DO_PROJETO[s(query && query.tab)] || [];
    if (!permitidas.some((a) => abas.has(a))) return false;
  }
  // Rotas finas: pessoas/*, rh/*, params e financeiro só pelo mapa.
  if (p === "params" || p.startsWith("pessoas/") || p === "pessoas" || p.startsWith("rh/") || p === "rh" ||
      (p === "estoque/saidas" &&
        ![...abas].some((a) => (PREFIXOS_ABA[a] || []).includes("estoque"))) ||
      FINAS_FINANCEIRO.includes(p.split("/")[0])) {
    for (const aba of abas) {
      for (const [metodos, prefixo, exato] of REGRAS_FINAS[aba] || []) {
        if (metodos && !metodos.includes(method)) continue;
        if (p === prefixo || (!exato && p.startsWith(prefixo + "/"))) return true;
      }
    }
    return false;
  }
  const head = p.split("/")[0];
  // 21/12/2026: Kits — o vendedor só lê (a aba obras dele é a do Status Vendas);
  // grava quem é de Projetos, Engenharia ou Protocolos (aba protocolos)
  if (head === "kits" && method !== "GET") return abas.has("protocolos");
  return [...abas].some((aba) => (PREFIXOS_ABA[aba] || []).includes(head));
}
async function usuarioPode(u, method, sub, body, query) {
  if (u.tipo === "master") {
    return masterPode(method, sub) || sub === "acesso/usuarios" || sub === "acesso/perfis" ||
      sub.startsWith("acesso/usuarios/") || sub.startsWith("acesso/perfis/");
  }
  return podeOperacional(u, method, sub, body, query);
}


module.exports = {
  ABAS, CHAVES_ABAS, FUNCOES, CHAVES_FUNCOES, ApiError, Bloqueado,
  truthy, nivel, rotulo, papelRotas, usuarioPode, masterPode, podeOperacional,
  trilha, trilhaLinha, proteger, abrirSegredo, chaveConfigurada, exigirChaveSegredos, naVercel,
};
