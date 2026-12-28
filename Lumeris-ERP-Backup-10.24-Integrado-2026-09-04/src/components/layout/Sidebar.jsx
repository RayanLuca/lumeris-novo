import React, { useEffect, useState } from 'react';


// [grupo, [[view, rótulo, data-short, id?], ...]] — ordem da especificação.
// 22/12/2026: sidebar restaurada como era antes da Fase A (pedido do
// Rayan); a tela "Hoje" fica só como item normal do grupo Principal,
// sem reorganizar o resto do menu.
const MENU_UNIFICADO = [
  ["Principal", [
    ["hoje", "Hoje", "HJ"],
    ["dashboard", "Dashboard", "DB"],
    // Relatórios no Principal (não no Financeiro): no Lumeris Financeiro é a
    // tela de "Visão geral" — hub comercial/DRE/estoque, não só financeiro.
    ["v2-relatorios", "Relatórios", "RE"],
  ]],
  ["Rotina", [
    ["v2-agenda", "Agenda", "AG"],
    ["v2-avisos", "Comunicação", "CM"],
  ]],
  ["Vendas", [
    ["v2-clientes-fiscais", "Clientes", "CL"],   // 21/12/2026: cadastro único (ID fixo); o CRM busca e cria aqui
    ["v2-crm", "CRM", "CR"],   // 21/12/2026: CRM novo (Aplicação 2); o antigo da App 1 saiu do menu
    ["lss", "Seguro LSS", "LSS"],
    ["v2-rankvendas", "Rank de vendas", "RK"],
    ["v2-statusvendas", "Status Vendas", "SV"],   // 21/12/2026: espelho só de consulta do Status dos Projetos
    ["v2-precificacao", "Proposta", "PR"],
    // 21/12/2026: "Vendas" saiu do menu; a venda consolidada no CRM alimenta o Rank e os Relatórios
  ]],
  ["Projetos", [
    ["protocolos", "Central de protocolos e concessionárias", "CP"],
    ["v2-visaogeral", "Status dos Projetos", "SP"],   // 21/12/2026: antes "Visualização Geral"
    ["v2-homologacoes", "Homologações", "HO"],   // 21/12/2026: kits e homologações novos
    ["v2-bonificacao", "Bonificação operacional", "BO"],
  ]],
  ["Instalação", [
    ["v2-projeto360", "Projeto 360°", "P360"],
    ["v2-instalacoes", "Instalações", "IN"],
    ["v2-entregas", "Entrega técnica", "ET"],
    ["v2-estoque", "Estoque", "ES"],
    ["v2-produtos", "Produtos", "PD"],
    ["v2-fornecedores", "Fornecedores", "FO"],
    ["v2-presenca", "Controle de presença", "PE"],
    // 21/12/2026: "Status Entrega do Kit" saiu do menu; o quadro segue como aba do Status dos Projetos
  ]],
  ["Financeiro", [
    ["v2-instalacao", "Projetos instalação", "PI"],
    ["v2-manutencao", "Projetos manutenção", "PM"],
    ["v2-preventiva", "Manutenção preventiva", "MP"],
    ["v2-seguro", "Seguros", "SG"],
    ["v2-monitoramento", "Monitoramento", "MO"],
  ]],
  ["Banco", [
    ["v2-conciliacao", "Conciliação", "CB"],
    ["v2-pagar", "Contas a pagar", "CP"],
    ["v2-receber", "Contas a receber", "CR"],
    ["v2-extrato", "Extrato", "EX"],
    ["v2-custos", "Contas fixas", "CF"],
    ["v2-fluxo", "Fluxo de caixa", "FC"],
    ["v2-banco-config", "Configurações", "BC"],
  ]],
  ["Fiscal", [
    ["v2-fiscal", "Painel fiscal", "PF"],
    ["v2-fiscal-emitidas", "Notas emitidas", "NE"],
    ["v2-fiscal-recebidas", "Notas recebidas", "NR"],
    ["v2-fiscal-config", "Configuração fiscal", "CFG"],
  ]],
  ["Pessoas", [
    ["v2-rh", "RH e Pessoas", "RH"],
    ["v2-folha", "Folha de pagamento", "FP"],
  ]],
  ["Configurações", [
    ["configpropostas", "Configuração de propostas", "CP", "navProposalSettings"],
    ["v2-kits", "Cadastro Kits Proposta", "KP"],   // 28/12/2026: saiu de Projetos para Configurações (pedido do Rayan)
    ["usuarios", "Usuários", "US", "navUsuarios"],
    ["v2-parametros", "Parâmetros", "PA"],
  ]],
];

export default function Sidebar() {
  const [darkTheme, setDarkTheme] = useState(() => localStorage.getItem('lumeris-theme') === 'dark');

  useEffect(() => {
    const theme = darkTheme ? 'dark' : 'light';
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('lumeris-theme', theme);
    window.dispatchEvent(new CustomEvent('lumeris:theme-changed', { detail: { theme } }));
  }, [darkTheme]);

  useEffect(() => {
    const toggleTheme = () => setDarkTheme((value) => !value);
    window.addEventListener('lumeris:toggle-theme', toggleTheme);
    return () => window.removeEventListener('lumeris:toggle-theme', toggleTheme);
  }, []);
// Mantém os pontos de integração legados da sessão e do logout.
  return (
    <aside className={"sidebar"} aria-label={"Navegação principal"}>
      <div className={"sidebar-controls"} aria-hidden={"true"}></div>
      <div className={"brand"}>
        <img className={"brand-logo"} src={"/assets/ENGENHARIAbg.png"} alt={"Lumeris Engenharia"} />
        <div>
          <strong>{"ERP INTEGRADO"}</strong>
          <small className={"brand-version"}>{"GESTÃO OPERACIONAL"}</small>
          <small className={"brand-version"}>{"VERSÃO 25.5"}</small>
        </div>
      </div>
      <nav className={"nav-list"}>
        {/* Menu único da versão unificada (grupos da especificação): telas da
            Aplicação 1 + telas da Aplicação 2 (views v2-*). As telas antigas
            substituídas saíram do menu; os componentes/legacy delas ficam. */}
        {MENU_UNIFICADO.map(([grupo, itens]) => (
          <div className={"nav-group"} key={grupo}>
            <span className={"nav-group-title"}>{grupo}</span>
            {itens.map(([view, rotulo, curto, id]) => (
              <button
                key={view}
                className={"nav-item" + (view === "hoje" ? " active" : "") + (id ? " hidden" : "")}
                data-view={view}
                data-short={curto}
                id={id}
                type={"button"}
              >
                {rotulo}
              </button>
            ))}
          </div>
        ))}
      </nav>
      <div className={"sidebar-actions"}>
        <button className={"ghost-btn maintenance-toggle-btn hidden"} id={"maintenanceToggleBtn"} type={"button"}>
          {"Ativar manutenção"}
        </button>
        <button className={"ghost-btn"} id={"exportJson"} type={"button"}>
          {"Exportar backup"}
        </button>
        <label className={"ghost-btn file-btn"} htmlFor={"importJson"}>
          {"Importar backup"}
        </label>
        <input id={"importJson"} type={"file"} accept={"application/json"} />
      </div>
      <div className={"session-box legacy-session-hooks"} id={"sessionBox"}>
        <div className={"session-info"}>
          <strong id={"sessionUserName"}></strong>
          <small id={"sessionUserRole"}></small>
        </div>
        <button className={"ghost-btn"} id={"logoutBtn"} type={"button"}>
          {"Sair"}
        </button>
      </div>
    </aside>
  );
}
// teste