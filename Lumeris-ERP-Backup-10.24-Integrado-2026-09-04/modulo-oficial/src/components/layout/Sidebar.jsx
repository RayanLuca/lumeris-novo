import React, { useEffect, useState } from 'react';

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
        <div className={"nav-group"}>
          <span className={"nav-group-title"}>
            {"Principal"}
          </span>
          <button className={"nav-item active"} data-view={"dashboard"} data-short={"DB"} type={"button"}>
            {"Dashboard"}
          </button>
          <button className={"nav-item"} data-view={"visualizacaoprojeto"} data-short={"VG"} type={"button"}>
            {"Visualização Geral do Projeto"}
          </button>
        </div>
        <div className={"nav-group"}>
          <span className={"nav-group-title"}>
            {"Vendas"}
          </span>
          <button className={"nav-item"} data-view={"clientes"} data-short={"CL"} type={"button"}>
            {"Clientes"}
          </button>
          <button className={"nav-item"} data-view={"crm"} data-short={"CR"} type={"button"}>
            {"CRM"}
          </button>
          <button className={"nav-item"} data-view={"lss"} data-short={"LSS"} type={"button"}>
            {"Seguros LSS"}
          </button>
          <button className={"nav-item"} data-view={"rankvendas"} data-short={"RK"} type={"button"}>
            {"Rank Vendas"}
          </button>
          <button className={"nav-item"} data-view={"vendas"} data-short={"VD"} type={"button"}>
            {"Vendas"}
          </button>
          <button className={"nav-item"} data-view={"statusvendas"} data-short={"SV"} type={"button"}>
            {"Status Vendas"}
          </button>
        </div>
        <div className={"nav-group"}>
          <span className={"nav-group-title"}>
            {"Financeiro"}
          </span>
          <button className={"nav-item"} data-view={"financeirogeral"} data-short={"FG"} type={"button"}>
            {"Controle Financeiro e Custos"}
          </button>
          <button className={"nav-item"} data-view={"statusfinanceiro"} data-short={"SF"} type={"button"}>
            {"Status Financeiro"}
          </button>
          <button className={"nav-item"} data-view={"receber"} data-short={"CR"} type={"button"}>
            {"Contas a receber"}
          </button>
          <button className={"nav-item"} data-view={"pagar"} data-short={"CP"} type={"button"}>
            {"Contas a pagar"}
          </button>
<button className={"nav-item"} data-view={"pessoas"} data-short={"PF"} type={"button"}>
            {"Fornecedores"}
          </button>
          <button className={"nav-item"} data-view={"banco"} data-short={"BC"} type={"button"}>
            {"Bancos"}
          </button>
          <button className={"nav-item"} data-view={"apisbancarias"} data-short={"API"} type={"button"}>
            {"APIs Bancárias"}
          </button>
          <button className={"nav-item"} data-view={"notasfiscais"} data-short={"NF"} type={"button"}>
            {"Notas Fiscais"}
          </button>
          <button className={"nav-item"} data-view={"relatorios"} data-short={"RL"} type={"button"}>
            {"Relatórios"}
          </button>
        </div>
        <div className={"nav-group"}>
          <span className={"nav-group-title"}>
            {"Projetos"}
          </span>
          <button className={"nav-item"} data-view={"projetos"} data-short={"PJ"} type={"button"}>
            {"Projetos"}
          </button>
          <button className={"nav-item"} data-view={"visualizarcustosprojeto"} data-short={"VC"} type={"button"}>
            {"Visualizar custos do projeto"}
          </button>
          <button className={"nav-item"} data-view={"protocolos"} data-short={"PR"} type={"button"}>
            {"Central de Protocolos"}
          </button>
          <button className={"nav-item"} data-view={"statusprotocolos"} data-short={"SP"} type={"button"}>
            {"Status Protocolos"}
          </button>
          <button className={"nav-item"} data-view={"instalacoes"} data-short={"IN"} type={"button"}>
            {"Instalações"}
          </button>
          <button className={"nav-item"} data-view={"presencas"} data-short={"PE"} type={"button"}>
            {"Presenças e equipe"}
          </button>
          <button className={"nav-item"} data-view={"statusinstalacao"} data-short={"SI"} type={"button"}>
            {"Status Instalação"}
          </button>
          <button className={"nav-item"} data-view={"statusentregakit"} data-short={"EK"} type={"button"}>
            {"Status Entrega do Kit"}
          </button>
          <button className={"nav-item"} data-view={"estoque"} data-short={"ES"} type={"button"}>
            {"Estoque"}
          </button>
        </div>
        <div className={"nav-group"}>
          <span className={"nav-group-title"}>
            {"Configurações"}
          </span>
          <button className={"nav-item hidden"} data-view={"configpropostas"} data-short={"CP"} id={"navProposalSettings"} type={"button"}>
            {"Configuração de propostas"}
          </button>
          <button className={"nav-item hidden"} data-view={"usuarios"} data-short={"US"} id={"navUsuarios"} type={"button"}>
            {"Usuários"}
          </button>
        </div>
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