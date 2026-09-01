import React from 'react';

export default function Sidebar() {
  return (
    <aside className={"sidebar"} aria-label={"Navegação principal"}>
      <div className={"brand"}>
        <img className={"brand-logo"} src={"assets/logo-lumeris-wide.jpeg"} alt={"Lumeris Engenharia"} />
        <div>
          <strong>
            {"Lumeris Engenharia"}
          </strong>
          <small>
            {"Gestão operacional"}
          </small>
          <small className={"brand-version"}>
            {"Versão 10.21 integrada"}
          </small>
        </div>
      </div>
      <nav className={"nav-list"}>
        <div className={"nav-group"}>
          <span className={"nav-group-title"}>
            {"Principal"}
          </span>
          <button className={"nav-item active"} data-view={"dashboard"} type={"button"}>
            {"Dashboard"}
          </button>
        </div>
        <div className={"nav-group"}>
          <span className={"nav-group-title"}>
            {"Vendas"}
          </span>
          <button className={"nav-item"} data-view={"crm"} type={"button"}>
            {"CRM"}
          </button>
          <button className={"nav-item"} data-view={"rankvendas"} type={"button"}>
            {"Rank Vendas"}
          </button>
          <button className={"nav-item"} data-view={"vendas"} type={"button"}>
            {"Vendas"}
          </button>
        </div>
        <div className={"nav-group"}>
          <span className={"nav-group-title"}>
            {"Financeiro"}
          </span>
          <button className={"nav-item"} data-view={"receber"} type={"button"}>
            {"A Receber"}
          </button>
          <button className={"nav-item"} data-view={"pagar"} type={"button"}>
            {"A Pagar"}
          </button>
          <button className={"nav-item"} data-view={"pessoas"} type={"button"}>
            {"Clientes e fornecedores"}
          </button>
          <button className={"nav-item"} data-view={"banco"} type={"button"}>
            {"Bancos"}
          </button>
          <button className={"nav-item"} data-view={"apisbancarias"} type={"button"}>
            {"APIs Bancárias"}
          </button>
          <button className={"nav-item"} data-view={"notasfiscais"} type={"button"}>
            {"Notas Fiscais"}
          </button>
          <button className={"nav-item"} data-view={"relatorios"} type={"button"}>
            {"Relatórios"}
          </button>
        </div>
        <div className={"nav-group"}>
          <span className={"nav-group-title"}>
            {"Projetos"}
          </span>
          <button className={"nav-item"} data-view={"projetos"} type={"button"}>
            {"Projetos"}
          </button>
          <button className={"nav-item"} data-view={"protocolos"} type={"button"}>
            {"Central de Protocolos"}
          </button>
          <button className={"nav-item"} data-view={"instalacoes"} type={"button"}>
            {"Instalações"}
          </button>
          <button className={"nav-item"} data-view={"estoque"} type={"button"}>
            {"Estoque"}
          </button>
        </div>
        <div className={"nav-group"}>
          <span className={"nav-group-title"}>
            {"Configurações"}
          </span>
          <button className={"nav-item hidden"} data-view={"configpropostas"} id={"navProposalSettings"} type={"button"}>
            {"Configuração de propostas"}
          </button>
          <button className={"nav-item hidden"} data-view={"usuarios"} id={"navUsuarios"} type={"button"}>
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
      <div className={"session-box"} id={"sessionBox"}>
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
