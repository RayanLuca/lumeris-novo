/* Acessos por módulo e por funcionalidade (23/12/2026).
 *
 * O usuário comum tem `views`: a lista das funcionalidades marcadas em Configurações > Usuários.
 * Quem ainda não tem `views` continua pelos setores antigos, sem mudança. O administrador tem tudo.
 * O mesmo arquivo serve ao navegador (window.LumerisAcessos) e ao servidor (require), para o menu
 * e a guarda das rotas usarem uma regra só. As rotas de cada funcionalidade ficam em
 * server/v2/acessos-rotas.js. */
(function (raiz, fabrica) {
  if (typeof module === "object" && module.exports) module.exports = fabrica();
  else raiz.LumerisAcessos = fabrica();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";
  // [módulo, [[chave, nome], ...]] na ordem do menu. Chave = tela do menu, aba de Relatórios (rel-*)
  // ou uma permissão extra (f-*).
  var MODULOS = [
    ["Relatórios", [["rel-comercial", "Comercial"], ["rel-financeiro", "DRE Financeiro, painel e KPIs"],
      ["rel-contabil", "DRE Contábil"], ["rel-planejamento", "Fluxo de Planejamento"], ["rel-estoque", "Controle do estoque"]]],
    ["Rotina", [["v2-agenda", "Agenda"], ["v2-avisos", "Comunicação"],
      ["f-agenda-todos", "Ver a agenda de todos"], ["f-agenda-travar", "Travar a agenda de todos"]]],
    ["Vendas", [["v2-clientes-fiscais", "Clientes"], ["v2-crm", "CRM"], ["lss", "Seguro LSS"], ["v2-rankvendas", "Rank de vendas"],
      ["v2-statusvendas", "Status Vendas (só consulta)"], ["v2-precificacao", "Proposta"]]],
    ["Projetos", [["protocolos", "Central de protocolos e concessionárias"], ["v2-visaogeral", "Status dos Projetos"],
      ["v2-kits", "Cadastro Kits Proposta"], ["v2-homologacoes", "Homologações"], ["v2-bonificacao", "Bonificação operacional"]]],
    ["Instalação", [["v2-projeto360", "Projeto 360°"], ["v2-instalacoes", "Instalações"], ["v2-entregas", "Entrega técnica"],
      ["v2-estoque", "Estoque"], ["v2-produtos", "Produtos"], ["v2-fornecedores", "Fornecedores"], ["v2-presenca", "Controle de presença"]]],
    ["Financeiro", [["v2-instalacao", "Projetos instalação"], ["v2-manutencao", "Projetos manutenção"],
      ["v2-preventiva", "Manutenção preventiva"], ["v2-seguro", "Seguros"], ["v2-monitoramento", "Monitoramento"]]],
    ["Banco", [["v2-conciliacao", "Conciliação"], ["v2-pagar", "Contas a pagar"], ["v2-receber", "Contas a receber"],
      ["v2-extrato", "Extrato"], ["v2-custos", "Contas fixas"], ["v2-fluxo", "Fluxo de caixa"]]],
    ["Fiscal", [["v2-fiscal", "Painel fiscal"], ["v2-fiscal-emitidas", "Notas emitidas"], ["v2-fiscal-recebidas", "Notas recebidas"]]],
    ["Pessoas", [["v2-rh", "RH e Pessoas (mostra salários)"], ["v2-folha", "Folha de pagamento (mostra salários)"]]],
    ["Configurações", [["v2-parametros", "Parâmetros"]]],
  ];
  var CHAVES = [];
  MODULOS.forEach(function (m) { m[1].forEach(function (f) { CHAVES.push(f[0]); }); });
  // Telas antigas que uma funcionalidade nova ainda usa por dentro.
  var ANTIGAS = {
    "v2-crm": ["crm"], "v2-clientes-fiscais": ["clientes"], "v2-statusvendas": ["statusvendas"],
    "v2-visaogeral": ["visualizacaoprojeto", "detalhevisualizacaoprojeto"], protocolos: ["statusprotocolos"],
    "v2-instalacoes": ["instalacoes", "statusinstalacao"], "v2-estoque": ["estoque"], "v2-presenca": ["presencas"],
  };
  var LIVRES = ["hoje", "notificacoes", "conversas"];

  /** Funcionalidades do usuário, ou null se ele ainda é pelos setores (ou é administrador). */
  function telasDe(user) {
    if (!user || user.role === "administrador" || !Array.isArray(user.views)) return null;
    return CHAVES.filter(function (k) { return user.views.indexOf(k) >= 0; });
  }
  function podeTela(telas, view) {
    if (LIVRES.indexOf(view) >= 0 || telas.indexOf(view) >= 0) return true;
    if (view === "v2-relatorios") return telas.some(function (k) { return k.indexOf("rel-") === 0; });
    if (view === "v2-estoque-controle") return telas.indexOf("rel-estoque") >= 0;
    return telas.some(function (k) { return (ANTIGAS[k] || []).indexOf(view) >= 0; });
  }
  // Setor equivalente, só para o que ainda pergunta por setor (lista de vendedores, avisos, tela Hoje).
  function setoresDasTelas(telas) {
    var tem = function (k) { return telas.indexOf(k) >= 0; }, out = [];
    if (tem("v2-pagar") && tem("v2-receber") && tem("v2-conciliacao")) out.push("financeiro");
    if (tem("v2-crm")) out.push("vendas");
    if (tem("v2-instalacoes") || tem("v2-entregas")) out.push("instaladores");
    if (tem("v2-presenca")) out.push("presencas");
    if (tem("v2-estoque")) out.push("estoque");
    if (tem("protocolos")) out.push("protocolos");
    return out;
  }
  // Escopos dos dados da Aplicação 1 (/api/sync).
  var ESCOPOS = {
    crm: ["v2-crm"], vendas: ["v2-crm"], protocolo: ["protocolos"], estoque: ["v2-estoque"],
    projetos: ["v2-instalacoes", "v2-entregas"], lss: ["lss"], presencas: ["v2-presenca"],
  };
  function podeEscopo(telas, escopo) {
    if (escopo === "financeiro") return setoresDasTelas(telas).indexOf("financeiro") >= 0;
    return (ESCOPOS[escopo] || []).some(function (k) { return telas.indexOf(k) >= 0; });
  }
  // Quem usa projetos, clientes e protocolos da Aplicação 1 em alguma tela.
  function usaProjetos(telas) {
    return ["v2-crm", "lss", "protocolos", "v2-visaogeral", "v2-statusvendas", "v2-homologacoes", "v2-projeto360", "v2-instalacoes",
      "v2-entregas", "v2-estoque", "v2-presenca"].some(function (k) { return telas.indexOf(k) >= 0; });
  }
  /** Traduz os setores antigos em funcionalidades, para abrir o cadastro já marcado como é hoje. */
  function telasDosSetores(setores, viewsDosSetores) {
    var tem = function (x) { return setores.indexOf(x) >= 0; };
    return CHAVES.filter(function (k) {
      if (k.indexOf("rel-") === 0) return viewsDosSetores.indexOf("v2-relatorios") >= 0;
      if (k === "f-agenda-todos") return tem("projetos") || tem("engenharia") || tem("diretoria");
      if (k === "f-agenda-travar") return tem("diretoria");
      return viewsDosSetores.indexOf(k) >= 0;
    });
  }
  /** "Vendas (tudo), Conciliação" para a lista de usuários. */
  function resumo(telas) {
    var out = [];
    MODULOS.forEach(function (m) {
      var marcadas = m[1].filter(function (f) { return telas.indexOf(f[0]) >= 0; });
      if (!marcadas.length) return;
      if (marcadas.length === m[1].length) out.push(m[0] + (m[1].length > 1 ? " (tudo)" : ""));
      else out.push(m[0] + ": " + marcadas.map(function (f) { return f[1]; }).join(", "));
    });
    return out.join(" · ") || "Nenhuma funcionalidade";
  }
  return { MODULOS: MODULOS, CHAVES: CHAVES, telasDe: telasDe, podeTela: podeTela, setoresDasTelas: setoresDasTelas,
    podeEscopo: podeEscopo, usaProjetos: usaProjetos, telasDosSetores: telasDosSetores, resumo: resumo };
});
