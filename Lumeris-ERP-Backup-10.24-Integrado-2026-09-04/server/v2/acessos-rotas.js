"use strict";
// Rotas de /api/v2 que cada funcionalidade libera (usuário com acesso por funcionalidade).
// Lista fechada: o que não está aqui é negado. "*" no método = qualquer; "*" no caminho = um
// pedaço; "/**" no fim = o caminho e tudo abaixo dele.
const LISTAS = ["GET banco/opcoes", "GET banco/centros-custo", "GET banco/contas"];
const CLIENTE = ["GET fiscal/tomadores", "POST fiscal/tomadores"];
const PROJETO = [...LISTAS, ...CLIENTE, "GET comercial", "GET estoque/projeto/**"];
const CONTAS = [...LISTAS, "GET contas", "* contas/**", "* custos/preparar-mes"];
const DRE_PROJETO = ["GET projeto-dre", "GET export/projeto-dre.xlsx"];

const ROTAS = {
  "rel-comercial": ["GET comercial/**", "* operacional/**", ...LISTAS, ...CLIENTE],
  "rel-financeiro": ["GET dre/**", "GET resumo", "GET kpis", "PUT kpis/metas", "GET painel/composicao", "* relatorio", "GET fluxo",
    "GET export/relatorio.xlsx", "GET contas", "GET instalacao", "GET manutencao", ...LISTAS, ...DRE_PROJETO],
  "rel-contabil": ["GET dre-contabil/**"],
  "rel-planejamento": ["GET planejamento/**"],
  "rel-estoque": ["GET estoque/itens", "* estoque/controle/**", "* estoque/liberacoes/**", "* estoque/perdas/**", "* estoque/pendencias/**"],
  "v2-agenda": [],                        // a agenda é de todo login (só a própria)
  "f-agenda-todos": [], "f-agenda-travar": [],
  "v2-avisos": ["GET crm/opcoes", "* avisos/**"],
  "v2-clientes-fiscais": ["* fiscal/tomadores/**", "GET acompanhamento"],
  "v2-crm": ["GET acompanhamento", "GET crm/opcoes", "* crm/oportunidades/**", "* crm/atividades/**", "* crm/anexos/**", "GET crm/vendas/**", "GET crm/ranking",
    "GET precificacao/orcamentos/*/pdf", "GET kits", ...CLIENTE],
  lss: [],                                // tela da Aplicação 1 (escopo lss do /api/sync)
  "v2-rankvendas": ["GET crm/opcoes", "GET crm/vendas/**", "GET crm/ranking", "* crm/rank/**"],
  "v2-statusvendas": ["GET acompanhamento", "GET crm/opcoes", "GET obras/projetos/**"],
  "v2-precificacao": ["GET acompanhamento", "* precificacao/**", "GET kits/**", "GET crm/opcoes", "GET crm/oportunidades/**", "POST crm/oportunidades/*/vincular-orcamento"],
  protocolos: ["GET crm/opcoes", "* obras/protocolos/**", "GET obras/painel", "GET obras/protocolos-opcoes", "* obras/protocolos-listas/**"],
  "v2-visaogeral": ["GET acompanhamento", "GET crm/opcoes", "GET obras/painel", "PUT obras/status", "* obras/projetos/**"],
  "v2-kits": ["* kits/**"],
  "v2-homologacoes": ["GET crm/opcoes", "* homologacoes/**", ...CLIENTE],
  "v2-bonificacao": ["* pessoas/bonus/**"],
  "v2-projeto360": ["GET instalacao", "GET manutencao", "GET estoque/saidas", "GET estoque/projeto/**", "GET pessoas/rateio", "GET pessoas/escala",
    "GET relatorios/projeto360/**", ...DRE_PROJETO],
  "v2-instalacoes": ["GET acompanhamento", "* obras/servicos/**", "GET obras/servicos-opcoes"],
  "v2-entregas": ["GET acompanhamento", "* entrega/**", "* campo/**"],
  "v2-estoque": ["GET acompanhamento", "* estoque/**"],
  "v2-produtos": ["GET estoque/**", "* estoque/itens/**", "* estoque/pedidos/**", "POST estoque/fornecedores", "POST estoque/lote-entradas"],
  "v2-fornecedores": ["GET estoque/opcoes", "GET estoque/produtos/**", "* estoque/fornecedores/**"],
  "v2-presenca": ["GET pessoas/presenca", "PUT pessoas/presenca", "POST pessoas/alocar", "* pessoas/escala/**", "POST pessoas/confirmar"],
  "v2-instalacao": ["GET acompanhamento", "* instalacao/**", "* forma-pagamento/instalacao/**", ...PROJETO, ...DRE_PROJETO],
  "v2-manutencao": ["GET acompanhamento", "* manutencao/**", "* forma-pagamento/manutencao/**", ...PROJETO, ...DRE_PROJETO],
  "v2-preventiva": ["GET acompanhamento", "* preventiva/**", "* continua/**", "* forma-pagamento/preventiva/**", "* forma-pagamento/continua/**", ...PROJETO, ...DRE_PROJETO],
  "v2-seguro": ["GET acompanhamento", "* seguros/**", "* forma-pagamento/seguros/**", ...PROJETO],
  "v2-monitoramento": ["GET acompanhamento", "* seguros/**", "* forma-pagamento/seguros/**", ...PROJETO],
  "v2-conciliacao": ["* banco/**", "* conciliacao/**", "GET contas"],
  "v2-pagar": CONTAS,
  "v2-receber": CONTAS,
  "v2-extrato": ["GET banco/extrato", ...LISTAS],
  "v2-custos": ["* custos/**", "GET comercial", ...LISTAS, ...CLIENTE],
  "v2-fluxo": ["GET banco/fluxo", "GET fluxo", ...LISTAS],
  "v2-fiscal": ["GET fiscal/painel", "GET fiscal/agenda", "* fiscal/apuracao", "POST fiscal/simular", "POST fiscal/inutilizar", "GET fiscal/opcoes",
    "GET fiscal/sefaz-status"],
  "v2-fiscal-emitidas": ["* fiscal/notas/**", "GET fiscal/opcoes", "POST fiscal/validar", "GET fiscal/cliente-projeto", "* fiscal/conferir-claude",
    "GET fiscal/planilha-notas", "GET fiscal/sefaz-status", "POST fiscal/inutilizar", ...CLIENTE],
  "v2-fiscal-recebidas": ["* fiscal/recebidas/**", "GET fiscal/opcoes", "GET fiscal/sefaz-status"],
  "v2-rh": ["* pessoas/**", "* rh/**", "GET estoque/saidas", "GET export/funcionarios.xlsx"],
  "v2-folha": ["* pessoas/folha/**", "* pessoas/contabil/**", "GET pessoas/rateio", "GET pessoas/presenca", "POST pessoas/confirmar", "GET pessoas/funcionarios",
    "GET pessoas/rescisoes", "GET pessoas/holerite", "GET estoque/saidas"],
  "v2-parametros": ["GET crm/numeracao", "* relatorios/parametros/**", "* relatorios/dados-mensais/**"],
};

// Abas do porte: só para as checagens de dentro dos módulos (Lumerinho, valores do cliente, campo).
const ABAS = {
  "rel-comercial": ["comercial"], "rel-financeiro": ["financeiro"], "rel-contabil": ["dre_contabil"], "rel-planejamento": ["planejamento"],
  "v2-avisos": ["avisos"], "v2-clientes-fiscais": ["clientes"], "v2-crm": ["crm"], "v2-rankvendas": ["vendas"],
  "v2-statusvendas": ["obras"], "v2-precificacao": ["precificacao"], protocolos: ["protocolos"], "v2-visaogeral": ["obras"],
  "v2-projeto360": ["projeto360"], "v2-instalacoes": ["instalacoes"], "v2-entregas": ["entregas", "campo"], "v2-estoque": ["estoque"],
  "v2-presenca": ["presenca"], "v2-instalacao": ["instalacao"], "v2-manutencao": ["manutencao"], "v2-preventiva": ["continua"],
  "v2-seguro": ["seguro"], "v2-monitoramento": ["monitoramento"], "v2-conciliacao": ["conciliacao"], "v2-pagar": ["pagar"],
  "v2-receber": ["receber"], "v2-extrato": ["extrato"], "v2-custos": ["custos"], "v2-fluxo": ["fluxo"], "v2-fiscal": ["fiscal"],
  "v2-fiscal-emitidas": ["fiscal_emitidas"], "v2-fiscal-recebidas": ["fiscal_recebidas"], "v2-rh": ["rh"], "v2-folha": ["folha"],
};
const FUNCOES = { "f-agenda-todos": ["ver_agenda_todos"], "f-agenda-travar": ["travar_agenda"], "v2-rh": ["ver_salarios"], "v2-folha": ["ver_salarios"] };

const compiladas = new Map();
function compilar(regra) {
  if (!compiladas.has(regra)) {
    const [metodo, caminho] = regra.split(" "), fundo = caminho.endsWith("/**");
    const base = (fundo ? caminho.slice(0, -3) : caminho).split("/").map((x) => (x === "*" ? "[^/]+" : x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("/");
    compiladas.set(regra, { metodo, re: new RegExp(`^${base}${fundo ? "(/.*)?" : ""}$`) });
  }
  return compiladas.get(regra);
}
/** A rota está liberada por alguma das funcionalidades? */
function rotaLiberada(telas, metodo, caminho) {
  return telas.some((k) => (ROTAS[k] || []).some((r) => {
    const c = compilar(r);
    return (c.metodo === "*" || c.metodo === metodo) && c.re.test(caminho);
  }));
}
module.exports = { ROTAS, ABAS, FUNCOES, rotaLiberada };
