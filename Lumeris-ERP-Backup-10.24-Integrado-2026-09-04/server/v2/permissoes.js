"use strict";
// Ponte de sessão/permissões da versão unificada.
//
// Um login só: o da Aplicação 1. O middleware dela (server/core/auth.js)
// já validou o cookie e pôs em req.auth {sub, username, name, role,
// sectors}. Aqui esse usuário vira o `usuario` que os módulos portados
// da Aplicação 2 esperam: {id, nome, usuario, tipo, abas, abas_ver,
// funcoes, gestor, areas, equipe_mais, equipe_menos}, com
// tipo admin|master|operacional e abas nos nomes da App 2
// (core/auth-util.js: ABAS). A guarda fina por rota continua sendo a do
// porte (usuarioPode: REGRAS/PREFIXOS_ABA/NUNCA), sem regra nova.
//
// Mapa setores (App 1) -> abas (App 2), também em PERMISSOES.md:
// - role "administrador"  -> tipo "admin", TODAS as abas e funções
//   (acesso total, inclusive cadastros que o operacional nunca alcança).
// - setor "diretoria"     -> operacional com TODAS as abas e funções,
//   mas NÃO admin/master: continua barrado nas cabeças NUNCA do porte
//   (acesso, backup, importar, categorias, plano, empresas, trilha...),
//   que na App 1 também são só do administrador.
// - demais setores       -> operacional com a união das abas do mapa
//   abaixo (espelha os perfis-semente da App 2 e os escopos canScope
//   da App 1). Setor desconhecido não libera aba nenhuma.
// - sem setor nenhum      -> só as rotas que o porte libera a qualquer
//   logado (ping, sessao, meta, agenda própria, params de tela).
// abas_ver fica vazio: a App 1 não tem "só ver" por setor; quem tem a
// aba pode escrever nela (como nos escopos da App 1).
const { CHAVES_ABAS, CHAVES_FUNCOES } = require("./core/auth-util");
// 23/12/2026: usuário com acesso por funcionalidade (campo views) não passa pelos setores.
const { telasDe } = require("../../src/acessos");
const PORTELA = require("./acessos-rotas");

const SETOR_ABAS = {
  // Espelha o perfil-semente "Financeiro" da App 2 + painel fiscal.
  // + abas do hub de Relatórios (comercial do hub fica em relatorios/*,
  // cuja guarda é a aba financeiro — ver core/auth-util.js).
  financeiro: ["financeiro", "dre_contabil", "planejamento", "instalacao", "manutencao", "continua", "seguro",
    "monitoramento", "projeto360", "conciliacao", "pagar", "receber", "extrato",
    "custos", "fluxo", "fiscal", "fiscal_emitidas", "fiscal_recebidas",
    "clientes", "avisos", "obras"],
  // 21/12/2026: "obras" = Status Vendas e Visualização Geral novas (na App 1 esses setores já viam statusvendas/visualizacaoprojeto)
  comercial: ["comercial", "crm", "vendas", "precificacao", "clientes", "avisos", "obras"],
  // Perfil-semente "Vendedor" da App 2.
  vendas: ["crm", "vendas", "precificacao", "clientes", "avisos", "obras"],
  // Perfil-semente "Projetos e obras" + estoque (escopo projetos da
  // App 1 já alcança estoque) e presenças da equipe de obra.
  projetos: ["obras", "protocolos", "instalacoes", "visitas", "entregas", "campo",
    "projeto360", "estoque", "presenca", "avisos"],
  instaladores: ["instalacoes", "visitas", "entregas", "campo", "presenca", "obras", "avisos"],
  // Só presença: sem rh/folha (salários continuam fora, como no
  // canScope "presencas" da App 1, que exige o setor exato).
  presencas: ["presenca", "avisos"],
  engenharia: ["obras", "protocolos", "instalacoes", "visitas", "entregas", "campo",
    "projeto360", "estoque", "precificacao", "avisos"],
  // Perfil-semente "Almoxarifado" da App 2 (estoque cobre Produtos e
  // Fornecedores, que são a mesma aba na App 2).
  estoque: ["estoque", "entregas", "campo", "obras", "avisos"],
  protocolos: ["protocolos", "obras", "avisos"],
  diretoria: [...CHAVES_ABAS],
};

// 30/12/2026: ver a agenda dos outros é de administrador e gerente comercial (ou marcado no acesso da pessoa), não do setor
const SETOR_FUNCOES = {
  diretoria: CHAVES_FUNCOES.filter((f) => f !== "ver_agenda_todos"), // travar_agenda, ver_salarios
  financeiro: ["ver_salarios"],
};

// id numérico estável para os módulos que guardam dono_id/eu como
// bigint (agenda/crm): sub numérico vai como está; sub textual da App 1
// (ex.: "master-adm" do bootstrap) vira um inteiro positivo estável
// (FNV-1a), sem colidir com os ids pequenos de acesso_usuarios do porte
// (tabela que na unificada fica vazia: usuários são da App 1).
function idNumerico(sub) {
  const texto = String(sub === null || sub === undefined ? "" : sub).trim();
  if (/^\d+$/.test(texto)) return Number(texto);
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) {
    h ^= texto.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return 1000000000 + (h % 1000000000);
}

function usuarioDe(auth) {
  const a = auth || {};
  const setores = Array.isArray(a.sectors) ? a.sectors.map((x) => String(x).trim().toLowerCase()).filter(Boolean) : [];
  const administrador = String(a.role || "") === "administrador";
  const telas = telasDe(a);
  const abas = new Set();
  const funcoes = new Set();
  if (administrador) {
    for (const aba of CHAVES_ABAS) abas.add(aba);
    for (const f of CHAVES_FUNCOES) funcoes.add(f);
  } else if (telas) {
    for (const k of telas) {
      for (const aba of PORTELA.ABAS[k] || []) abas.add(aba);
      for (const f of PORTELA.FUNCOES[k] || []) funcoes.add(f);
    }
  } else {
    for (const setor of setores) {
      for (const aba of SETOR_ABAS[setor] || []) abas.add(aba);
      for (const f of SETOR_FUNCOES[setor] || []) funcoes.add(f);
    }
  }
  if (String(a.role || "") === "gerente_comercial") funcoes.add("ver_agenda_todos");
  return {
    id: idNumerico(a.sub),
    nome: String(a.name || a.username || ""),
    usuario: String(a.username || "").toLowerCase(),
    tipo: administrador ? "admin" : "operacional",
    // Na ordem canônica das abas da App 2, como o porte devolvia.
    abas: CHAVES_ABAS.filter((aba) => abas.has(aba)),
    abas_ver: [],
    funcoes: CHAVES_FUNCOES.filter((f) => funcoes.has(f)),
    // lista fechada de funcionalidades, ou null quando o acesso é por setor
    telas,
    gestor: 0,
    areas: [],
    equipe_mais: [],
    equipe_menos: [],
    // Origem (App 1), para trilha/depuração; os módulos ignoram.
    _app1: { sub: a.sub === undefined ? null : a.sub, role: a.role || null, sectors: setores },
  };
}

module.exports = { SETOR_ABAS, SETOR_FUNCOES, idNumerico, usuarioDe };
