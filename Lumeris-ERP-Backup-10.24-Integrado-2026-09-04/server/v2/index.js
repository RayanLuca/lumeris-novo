"use strict";
// Roteador dos módulos da Aplicação 2 na versão unificada: middleware
// Express montado em /api/v2 DEPOIS do auth.middleware da Aplicação 1
// (req.auth já validado). <sub> é o caminho após /api/v2/, o mesmo que
// as telas da App 2 chamavam em /api/<sub>; o despacho segue o padrão do
// server/index.js do porte Node: rotaX(method, sub, body, query, quem,
// ip, usuario) -> {tratado, valor} ou {tratado, arquivo:{...}}.
// Erros no formato {erro: mensagem} que as telas da App 2 esperam.
const crypto = require("crypto");
const path = require("path");
const { all, query, migrate } = require("./core/database");
const authUtil = require("./core/auth-util");
const { ApiError } = authUtil;
const { usuarioDe } = require("./permissoes");
const cadastros = require("./api/cadastros");
const pessoas = require("./api/pessoas");
const financeiro = require("./api/financeiro");
const indicadores = require("./api/indicadores");
const banco = require("./api/banco");
const estoque = require("./api/estoque");
const crm = require("./api/crm");
const comercial = require("./api/comercial");
const obras = require("./api/obras");
const agenda = require("./api/agenda");
const precificacao = require("./api/precificacao");
const kitsHomologacoes = require("./api/kits-homologacoes");
const { rotaRelatoriosNotebook } = require("./api/relatorios-notebook"); // Comercial, semanal/mensal, DRE contábil e planejamento
const relatorios = require("./api/relatorios"); // hub de Relatórios + Projeto 360° (migração 005)
const pontes = require("./pontes");
const lumerinho = require("./api/lumerinho");
const acompanhamento = require("./api/acompanhamento"); // acompanhamento do projeto sem financeiro (29/12/2026) // agente de ação (fases 1 e 2) // fase 4: pontes App 1<->v2, backup unificado, tabelas de projeto

// Fase 3 (outra frente, em paralelo): entrega/fiscal/rh entram por
// require opcional tolerante a ausência. Carregado preguiçosamente a
// cada despacho até existir, para não exigir reinício durante a
// construção; erro de sintaxe/dependência no módulo NÃO é engolido.
const opcionais = { entrega: null, fiscal: null, rh: null };
function moduloOpcional(nome, exportado) {
  if (opcionais[nome]) return opcionais[nome];
  let mod;
  try {
    mod = require(`./api/${nome}`);
  } catch (e) {
    if (e && e.code === "MODULE_NOT_FOUND" && String(e.message).includes(`./api/${nome}`)) return null;
    throw e;
  }
  if (!mod || typeof mod[exportado] !== "function") {
    throw new Error(`server/v2/api/${nome}.js não exporta ${exportado}(method, sub, body, query, quem, ip, usuario).`);
  }
  opcionais[nome] = mod[exportado];
  return opcionais[nome];
}

const VERSAO = "5.0.0-unificada";

// ------------------------------------------------------------------ banco
let bancoPronto = false;
let bancoErro = null;
let subida = null;
// Dispara a migração v2 sem derrubar o servidor se o banco falhar:
// as rotas v2 respondem 503 {erro} até o banco estar pronto, e uma
// nova tentativa é feita na próxima chamada (ex.: banco voltou).
function garantirBanco() {
  if (bancoPronto) return Promise.resolve(true);
  if (!subida) {
    subida = migrate()
      .then(() => {
        bancoPronto = true;
        bancoErro = null;
        console.log("Banco v2 pronto (schema lumeris_v2).");
        return true;
      })
      .catch((e) => {
        bancoErro = e;
        subida = null;
        console.error("Banco v2 indisponível (o servidor continua de pé; /api/v2 responde 503):", e.message);
        return false;
      });
  }
  return subida;
}

// ------------------------------------------------------------------ casca
const ehLocal = (req) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket && req.socket.remoteAddress);
const ipDe = (req) => String(req.headers["x-forwarded-for"] || (req.socket && req.socket.remoteAddress) || "").split(",")[0].trim();

function sessaoTela(usuario, local) {
  // Mesmo formato do porte; criar_admin/trocar_senha sempre false:
  // administrador e senha são da Aplicação 1.
  return {
    papel: usuario.tipo === "admin" ? "admin" : "usuario",
    local,
    criar_admin: false,
    usuario: {
      nome: usuario.nome,
      usuario: usuario.usuario,
      tipo: usuario.tipo,
      abas: usuario.abas,
      telas: usuario.telas || null,
      abas_ver: usuario.abas_ver || [],
      funcoes: usuario.funcoes || [],
      nivel: authUtil.nivel(usuario),
      trocar_senha: false,
    },
  };
}

// meta (Rotas.rotaConfig do Java, como no porte)
let metaCache = null;
let metaCacheEm = 0;
let metaVoando = null;
async function rotaMeta() {
  if (metaCache && Date.now() - metaCacheEm < 20000) return metaCache;
  if (!metaVoando) metaVoando = rotaMetaSemCache().finally(() => { metaVoando = null; });
  return metaVoando;
}
async function rotaMetaSemCache() {
  // Meta muda pouco (plano/empresas/categorias/params): cache curto por
  // instância + consultas em paralelo, para a tela abrir sem esperar
  // seis viagens sequenciais ao banco.
  if (metaCache && Date.now() - metaCacheEm < 20000) return metaCache;
  const [plano, empresas, cats, subcategorias, params, categoria_codigo] = await Promise.all([
    all("SELECT * FROM plano_contas ORDER BY codigo"),
    all("SELECT * FROM empresas"),
    all("SELECT nome FROM categorias ORDER BY lower(nome)"),
    all("SELECT nome, codigo FROM categorias WHERE codigo IS NOT NULL ORDER BY lower(nome)"),
    cadastros.paramsTela(),
    cadastros.categoriaCodigo(),
  ]);
  metaCache = {
    plano,
    empresas,
    categorias: cats.map((r) => r.nome),
    subcategorias,
    params,
    versao: VERSAO,
    categoria_codigo,
    banco: "PostgreSQL",
    pasta_backup: process.env.LUMERIS_BACKUP || path.join(process.env.LUMERIS_DADOS || "dados", "backup"),
  };
  metaCacheEm = Date.now();
  return metaCache;
}

// Espelho do usuário da App 1 em lumeris_v2.acesso_usuarios: os módulos
// portados referenciam essa tabela (dono da agenda, listas de
// vendedores/responsáveis no CRM/obras). O cadastro continua sendo o da
// App 1; aqui entra só um espelho sem senha utilizável (não há login
// v2), atualizado quando nome/setores mudam. Usuário que nunca abriu
// uma tela v2 ainda não aparece nas listas (ponte completa é fase 4).
const espelhados = new Map();
async function espelharUsuario(usuario) {
  const chave = JSON.stringify([usuario.id, usuario.usuario, usuario.nome, usuario.tipo, usuario.abas, usuario.funcoes]);
  if (espelhados.get(usuario.id) === chave) return;
  const agora = new Date().toISOString().slice(0, 19);
  try {
    await query(
      `INSERT INTO acesso_usuarios (id, usuario, nome, func_id, tipo, abas, senha_hash, trocar_senha,
         erros, bloqueado, criado, atualizado, abas_ver, funcoes, gestor, areas, equipe_mais, equipe_menos)
       VALUES ($1,$2,$3,NULL,$4,$5,'app1-sem-senha',0,0,0,$6,$6,'[]',$7,0,'[]','[]','[]')
       ON CONFLICT (id) DO UPDATE SET usuario=EXCLUDED.usuario, nome=EXCLUDED.nome, tipo=EXCLUDED.tipo,
         abas=EXCLUDED.abas, funcoes=EXCLUDED.funcoes, bloqueado=0, atualizado=EXCLUDED.atualizado`,
      [usuario.id, usuario.usuario || `app1-${usuario.id}`, usuario.nome || usuario.usuario, usuario.tipo,
       JSON.stringify(usuario.abas), agora, JSON.stringify(usuario.funcoes)]
    );
    espelhados.set(usuario.id, chave);
  } catch (e) {
    console.error("Espelho de usuário v2 falhou (segue sem espelhar):", e.message);
  }
}

// Consulta CEP/CNPJ (front chamava e nao havia handler: 404 sempre).
// BrasilAPI primeiro, ViaCEP/ReceitaWS de reserva; cache curto em memoria.
const consultaCache = new Map();
async function buscarJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(6000), headers: { accept: "application/json" } });
  if (!r.ok) throw new Error("consulta " + r.status);
  return r.json();
}
async function rotaConsulta(sub) {
  const [, tipo, bruto] = sub.split("/");
  const digitos = String(bruto || "").replace(/\D/g, "");
  const chave = `${tipo}:${digitos}`;
  const emCache = consultaCache.get(chave);
  if (emCache && Date.now() - emCache.em < 3600000) return emCache.valor;
  let valor;
  if (tipo === "cep") {
    if (digitos.length !== 8) throw new ApiError("CEP inválido.");
    try {
      const d = await buscarJson(`https://brasilapi.com.br/api/cep/v2/${digitos}`);
      valor = { cep: digitos, logradouro: d.street || "", bairro: d.neighborhood || "",
        municipio: d.city || "", uf: d.state || "", cod_municipio: (d.ibge && d.ibge.city) || "" };
    } catch {
      const d = await buscarJson(`https://viacep.com.br/ws/${digitos}/json/`);
      if (d.erro) throw new ApiError("CEP não encontrado.", 404);
      valor = { cep: digitos, logradouro: d.logradouro || "", bairro: d.bairro || "",
        municipio: d.localidade || "", uf: d.uf || "", cod_municipio: d.ibge || "" };
    }
  } else if (tipo === "cnpj") {
    if (digitos.length !== 14) throw new ApiError("CNPJ inválido.");
    try {
      const d = await buscarJson(`https://brasilapi.com.br/api/cnpj/v1/${digitos}`);
      valor = { razao: d.razao_social || "", fantasia: d.nome_fantasia || "", cep: d.cep || "",
        logradouro: d.logradouro || "", numero: d.numero || "", complemento: d.complemento || "",
        bairro: d.bairro || "", municipio: d.municipio || "", uf: d.uf || "",
        cod_municipio: d.codigo_municipio_ibge || "", cnae: d.cnae_fiscal || "",
        email: d.email || "", telefone: d.ddd_telefone_1 || "" };
    } catch {
      const d = await buscarJson(`https://receitaws.com.br/v1/cnpj/${digitos}`);
      if (d.status === "ERROR") throw new ApiError(d.message || "CNPJ não encontrado.", 404);
      valor = { razao: d.nome || "", fantasia: d.fantasia || "", cep: String(d.cep || "").replace(/\D/g, ""),
        logradouro: d.logradouro || "", numero: d.numero || "", complemento: d.complemento || "",
        bairro: d.bairro || "", municipio: d.municipio || "", uf: d.uf || "", cod_municipio: "",
        cnae: (d.atividade_principal && d.atividade_principal[0] && d.atividade_principal[0].code) || "",
        email: d.email || "", telefone: d.telefone || "" };
    }
  } else {
    throw new ApiError("Rota não encontrada.", 404);
  }
  consultaCache.set(chave, { em: Date.now(), valor });
  return valor;
}

function responder(res, r) {
  if (r.arquivo) {
    // arquivo para abrir na aba (imprimir): a política das páginas impede o leitor de PDF do navegador
    if (r.arquivo.abrir) res.removeHeader("Content-Security-Policy");
    res.setHeader("Content-Type", r.arquivo.contentType || "application/octet-stream");
    res.setHeader("Content-Disposition", `${r.arquivo.abrir ? "inline" : "attachment"}; filename="${String(r.arquivo.nome || "arquivo").replace(/["\r\n]/g, "_")}"`);
    // Resultado do Drive no download (29/12/2026): antes arquivo.drive era
    // descartado aqui e a tela nunca mostrava sucesso nem erro do envio.
    if (r.arquivo.drive) {
      const d = r.arquivo.drive;
      res.setHeader("X-Lumeris-Drive", d.ok ? "ok" : "erro");
      res.setHeader("X-Lumeris-Drive-Mensagem", encodeURIComponent(d.ok
        ? (d.mensagem || "Arquivo enviado ao Google Drive.")
        : (d.aviso || "Google Drive: não foi possível enviar o arquivo.")));
      const urlDrive = d.arquivoUrl || d.projetoPastaUrl || d.clientePastaUrl;
      if (urlDrive) res.setHeader("X-Lumeris-Drive-Url", urlDrive);
    }
    return res.send(r.arquivo.buffer);
  }
  return res.json(r.valor === undefined ? { ok: true } : r.valor);
}

// Envio repetido (clique duplo, reenvio do navegador), como no Financeiro
// (server.py, ENVIO_JANELA): o mesmo POST (mesmo IP, pessoa, rota e dados) em
// menos de 10 s é recusado com 409. A chave fica na tabela envios (vale para
// todas as instâncias da Vercel) e o INSERT ... ON CONFLICT decide de forma
// atômica. Se a rota falhar, a chave é apagada para poder tentar de novo.
// Ficam de fora as rotas que só consultam ou que já tratam a repetição.
// "lumerinho": conversa — o corpo é só {texto}, então respostas iguais em
// perguntas diferentes do guiado ("não" p/ mais serviço e p/ mais material,
// "pula" em dois opcionais) são envios legítimos, não clique duplo; a
// escrita só acontece no confirmar, com token de uso único reivindicado de
// forma atômica (lumerinho.js), que é quem barra gravar em dobro.
const ENVIO_JANELA_MS = 10 * 1000;
const ENVIO_ISENTOS = ["login", "logout", "fiscal/validar", "estoque/nf/ler", "backup", "importar", "contas/baixar",
  "contas/baixar-lote", "fiscal/recebidas/distribuir", "fiscal/config/testar", "estoque/nf/fila", "lumerinho"];
function envioIsento(sub) {
  return ENVIO_ISENTOS.some((p) => sub === p || sub.startsWith(p + "/")) ||
    (sub.startsWith("banco/contas/") && sub.endsWith("/importar"));
}
function jsonOrdenado(v) {
  if (Array.isArray(v)) return "[" + v.map(jsonOrdenado).join(",") + "]";
  if (v && typeof v === "object") {
    return "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + jsonOrdenado(v[k])).join(",") + "}";
  }
  return JSON.stringify(v === undefined ? null : v);
}
async function registrarEnvio(chave, rota) {
  const agora = Date.now();
  const r = await query(
    "INSERT INTO envios (chave, rota, criado) VALUES ($1, $2, $3) ON CONFLICT (chave) DO UPDATE SET criado=EXCLUDED.criado " +
    "WHERE envios.criado < $4",
    [chave, rota, new Date(agora).toISOString(), new Date(agora - ENVIO_JANELA_MS).toISOString()]);
  if (Math.random() < 0.05) {          // limpeza de vez em quando: o que passou de um dia não serve mais
    query("DELETE FROM envios WHERE criado < $1", [new Date(agora - 86400000).toISOString()]).catch(() => {});
  }
  return r.rowCount === 1;
}
// Rota falhou: esquece a chave para a pessoa poder tentar de novo na hora.
// (Fora de despachar, onde "query" é o objeto da URL.)
async function esquecerEnvio(chave) {
  try { await query("DELETE FROM envios WHERE chave=$1", [chave]); } catch { /* não derruba o erro original */ }
}

async function despachar(req, res) {
  const method = req.method;
  // req.path já vem sem o prefixo /api/v2 (mount do Express).
  const sub = decodeURIComponent(req.path || "/").replace(/^\/+|\/+$/g, "");
  const body = req.body && typeof req.body === "object" ? req.body : {};
  const query = req.query || {};
  const ip = ipDe(req);
  const usuario = usuarioDe(req.auth);
  const quem = authUtil.rotulo(usuario);

  // Escrita exige o header anti-CSRF das telas da App 2, como no porte.
  if (method !== "GET" && req.headers["x-lumeris"] !== "1") {
    throw new ApiError("Requisição não autorizada.", 403);
  }
  if (!bancoPronto && !(await garantirBanco())) {
    throw new ApiError("Banco de dados indisponível: " + (bancoErro ? bancoErro.message : "subindo"), 503);
  }

  await espelharUsuario(usuario);

  // Casca
  if (sub === "ping" && method === "GET") {
    return res.json({ ok: true, app: "lumeris-financeiro", versao: VERSAO });
  }
  if ((sub === "sessao" || sub === "me") && method === "GET") {
    return res.json(sessaoTela(usuario, ehLocal(req)));
  }
  if (sub === "logout") {
    // A sessão é da Aplicação 1 (/api/auth/logout); aqui só confirma,
    // sem apagar o cookie, para as telas da App 2 não deslogarem à toa.
    return res.json({ ok: true });
  }
  if (sub === "login" || sub.startsWith("acesso/admin/") || sub === "acesso/minha-senha") {
    throw new ApiError("O login é o da Aplicação 1: use a tela de entrada do sistema.", 403);
  }
  // Usuários/perfis são da Aplicação 1 (tela Usuários); os do porte não entram.
  if (sub === "acesso/usuarios" || sub.startsWith("acesso/usuarios/") ||
      sub === "acesso/perfis" || sub.startsWith("acesso/perfis/")) {
    throw new ApiError("Usuários e perfis são gerenciados na tela Usuários da Aplicação 1.", 403);
  }

  // Permissão por aba (guarda do porte): administrador passa direto;
  // os demais, pelo mapa setores -> abas (permissoes.js/PERMISSOES.md).
  if (usuario.tipo !== "admin" && !(await authUtil.usuarioPode(usuario, method, sub, body, query))) {
    throw new ApiError("Acesso restrito: esta tela não foi liberada para o seu usuário.", 403);
  }

  if (sub === "meta" && method === "GET") return res.json(await rotaMeta());
  if (method === "GET" && sub.startsWith("consulta/")) {
    return res.json(await rotaConsulta(sub));
  }
  // Ponte App 1 -> v2 na leitura das telas relevantes (fase 4): só roda
  // se a revisão do estado da App 1 mudou; erro nunca derruba a leitura.
  if (method === "GET" && /^(contas|instalacao|manutencao|continua|preventiva|seguros|fluxo|resumo|relatorios(\/|$)|estoque\/opcoes|entrega\/projetos|obras\/projetos|crm\/oportunidades|pontes\/)/.test(sub)) {
    await pontes.sincronizarSeNecessario(`leitura:${sub.split("/")[0]}`);
  }
  // Rotina do mês do Java: toda escrita garante o mês corrente aberto.
  if (method !== "GET") await financeiro.garantirMesAtual();

  // Despacho na mesma ordem do server/index.js do porte, com os módulos
  // da fase 3 (entrega/fiscal/rh) antes do financeiro, como no Java.
  const rotas = [
    () => lumerinho.rotaLumerinho(method, sub, body, query, quem, ip, usuario),
    () => acompanhamento.rotaAcompanhamento(method, sub, body, query, quem, ip, usuario),
    () => cadastros.rotaCadastros(method, sub, body, query, quem, ip),
    () => pessoas.rotaPessoas(method, sub, body, query),
    () => banco.rotaBanco(method, sub, body, query, quem, ip),
    () => estoque.rotaEstoque(method, sub, body, query, quem, ip, usuario),
    () => crm.rotaCrm(method, sub, body, query, quem, ip, usuario),
    () => comercial.rotaComercial(method, sub, body, query, quem, ip, usuario),
    () => obras.rotaObras(method, sub, body, query, quem, ip, usuario),
    () => agenda.rotaAgenda(method, sub, body, query, quem, ip, usuario),
    () => precificacao.rotaPrecificacao(method, sub, body, query, quem, ip, usuario),
    () => kitsHomologacoes.rotaKitsHomologacoes(method, sub, body, query, quem, ip),
    () => rotaRelatoriosNotebook(method, sub, body, query),
    () => relatorios.rotaRelatorios(method, sub, body, query, quem, ip, usuario),
    () => pontes.rotaPontes(method, sub, body, query, quem, ip, usuario),
  ];
  const rotaEntrega = moduloOpcional("entrega", "rotaEntrega");
  if (rotaEntrega) rotas.push(() => rotaEntrega(method, sub, body, query, quem, ip, usuario));
  const rotaFiscal = moduloOpcional("fiscal", "rotaFiscal");
  if (rotaFiscal) rotas.push(() => rotaFiscal(method, sub, body, query, quem, ip, usuario));
  const rotaRh = moduloOpcional("rh", "rotaRh");
  if (rotaRh) rotas.push(() => rotaRh(method, sub, body, query, quem, ip, usuario));
  rotas.push(
    () => financeiro.rotaFinanceiro(method, sub, body, query, quem, ip),
    () => indicadores.rotaIndicadores(method, sub, body, query, { itensContas: financeiro.itensContas })
  );

  let chaveEnvio = null;
  if (method === "POST" && !envioIsento(sub)) {
    chaveEnvio = crypto.createHash("sha256").update(`${ip}|${quem}|${sub}|${jsonOrdenado(body)}`, "utf8").digest("hex");
    if (!(await registrarEnvio(chaveEnvio, sub))) {
      throw new ApiError("Este envio é igual a outro feito há poucos segundos e foi ignorado para não gravar em dobro. " +
        "Se foi de propósito, aguarde alguns segundos e envie de novo.", 409);
    }
  }
  try {
    for (const rota of rotas) {
      const r = await rota();
      if (r && r.tratado) return responder(res, r);
    }
    throw new ApiError(`Rota não encontrada (${sub}).`, 404);
  } catch (e) {
    if (chaveEnvio) await esquecerEnvio(chaveEnvio);
    throw e;
  }
}

function middlewareV2(req, res) {
  res.setHeader("Cache-Control", "no-store");
  despachar(req, res).catch((e) => {
    if (res.headersSent) return;
    if (e instanceof ApiError) return res.status(e.status).json({ erro: e.message });
    if (e && e.code === "23505") {
      const cod = crypto.randomBytes(3).toString("hex").toUpperCase();
      console.error(`[erro v2 ${cod}] integridade:`, e.message);
      return res.status(409).json({ erro: `Registro duplicado ou inválido: já existe um igual ou falta um campo obrigatório (código ${cod}).` });
    }
    const cod = crypto.randomBytes(3).toString("hex").toUpperCase();
    console.error(`[erro v2 ${cod}]`, e);
    return res.status(500).json({ erro: `Erro interno (código ${cod}). Os detalhes ficaram no registro do sistema.` });
  });
}

module.exports = { middlewareV2, garantirBanco, sessaoTela, VERSAO };
