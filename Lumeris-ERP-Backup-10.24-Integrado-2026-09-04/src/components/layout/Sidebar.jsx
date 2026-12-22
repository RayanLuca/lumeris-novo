import React, { useEffect, useState } from 'react';


// Fase A (22/12/2026) — menu simples: uma porta por assunto, ~16 itens
// principais visíveis; o resto continua acessível em "Mais opções" de cada
// grupo (nenhuma tela some). Formato:
// [grupo, [[view, rótulo simples, data-short, id?, subtítulo?], ...] principais,
//          [[...], ...] mais opções]
// Permissão continua decidida pelo legacy (canAccessView esconde o item);
// aqui só muda a organização e o nome.
const MENU_UNIFICADO = [
  ["Começo", [
    ["hoje", "Hoje", "HJ", null, "o que fazer agora"],
    ["v2-agenda", "Agenda", "AG", null, "compromissos e instalações"],
  ], [
    ["dashboard", "Visão geral", "DB", null, "dashboard"],
    ["v2-avisos", "Avisos da equipe", "CM", null, "comunicação"],
  ]],
  ["Vendas", [
    ["v2-crm", "Clientes e leads", "CR", null, "CRM"],
    ["v2-precificacao", "Propostas", "PR", null, "preço e proposta"],
    ["v2-rankvendas", "Rank de vendas", "RK"],
  ], [
    ["v2-clientes-fiscais", "Cadastro de clientes", "CL"],
    ["v2-statusvendas", "Status de vendas", "SV"],
    ["lss", "Seguro LSS", "LSS"],
    ["v2-kits", "Kits de proposta", "KP"],
  ]],
  ["Projetos e obra", [
    ["v2-visaogeral", "Projetos", "SP", null, "status de todos"],
    ["v2-projeto360", "Projeto completo", "P360", null, "Projeto 360°"],
    ["protocolos", "Concessionária", "CP", null, "protocolos"],
  ], [
    ["v2-instalacoes", "Instalações", "IN"],
    ["v2-entregas", "Entrega técnica", "ET"],
    ["v2-instalacao", "Projetos de instalação", "PI"],
    ["v2-manutencao", "Projetos de manutenção", "PM"],
    ["v2-preventiva", "Manutenção preventiva", "MP"],
    ["v2-homologacoes", "Homologações", "HO"],
    ["v2-bonificacao", "Bonificação", "BO"],
    ["v2-seguro", "Seguros", "SG"],
    ["v2-monitoramento", "Monitoramento", "MO"],
  ]],
  ["Material", [
    ["v2-estoque", "Estoque", "ES", null, "chegou, saiu e saldo"],
    ["v2-fornecedores", "Compras e fornecedores", "FO"],
  ], [
    ["v2-produtos", "Produtos", "PD"],
  ]],
  ["Dinheiro", [
    ["v2-pagar", "Contas a pagar", "CP"],
    ["v2-receber", "Contas a receber", "CR"],
    ["v2-conciliacao", "Banco", "CB", null, "conciliação do extrato"],
    ["v2-relatorios", "Relatórios e fechamento", "RE", null, "resultado do mês (DRE)"],
  ], [
    ["v2-fiscal", "Notas fiscais", "PF", null, "painel fiscal"],
    ["v2-fiscal-emitidas", "Notas emitidas", "NE"],
    ["v2-fiscal-recebidas", "Notas recebidas", "NR"],
    ["v2-extrato", "Extrato do banco", "EX"],
    ["v2-custos", "Contas fixas", "CF"],
    ["v2-fluxo", "Fluxo de caixa", "FC"],
  ]],
  ["Gente", [
    ["v2-presenca", "Presença da equipe", "PE"],
    ["v2-rh", "Equipe", "RH", null, "RH e pessoas"],
  ], [
    ["v2-folha", "Folha de pagamento", "FP"],
  ]],
  ["Ajustes", [], [
    ["configpropostas", "Configuração de propostas", "CP", "navProposalSettings"],
    ["usuarios", "Usuários", "US", "navUsuarios"],
    ["v2-parametros", "Parâmetros", "PA"],
    ["v2-banco-config", "Banco · configurações", "BC"],
    ["v2-fiscal-config", "Notas · configuração", "CFG", null, "configuração fiscal"],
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
        {MENU_UNIFICADO.map(([grupo, itens, mais]) => (
          <div className={"nav-group"} key={grupo}>
            <span className={"nav-group-title"}>{grupo}</span>
            {itens.map(([view, rotulo, curto, id, sub]) => (
              <button
                key={view}
                className={"nav-item" + (view === "hoje" ? " active" : "") + (id ? " hidden" : "")}
                data-view={view}
                data-short={curto}
                id={id}
                type={"button"}
              >
                {rotulo}
                {sub ? <small className={"nav-item-sub"}>{sub}</small> : null}
              </button>
            ))}
            {mais && mais.length ? (
              <details className={"nav-mais"}>
                <summary className={"nav-mais-btn"}>{"Mais opções"}</summary>
                {mais.map(([view, rotulo, curto, id, sub]) => (
                  <button
                    key={view}
                    className={"nav-item nav-item-mais" + (id ? " hidden" : "")}
                    data-view={view}
                    data-short={curto}
                    id={id}
                    type={"button"}
                  >
                    {rotulo}
                    {sub ? <small className={"nav-item-sub"}>{sub}</small> : null}
                  </button>
                ))}
              </details>
            ) : null}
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