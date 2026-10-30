import React, { useEffect, useState } from 'react';

export default function Sidebar() {
  const [collapsed, setCollapsed] = useState(false);
  const [darkTheme, setDarkTheme] = useState(() => localStorage.getItem('lumeris-theme') === 'dark');
  const [communicationCounts, setCommunicationCounts] = useState({ notifications: 0, conversations: 0 });

  useEffect(() => {
    document.documentElement.dataset.theme = darkTheme ? 'dark' : 'light';
    localStorage.setItem('lumeris-theme', darkTheme ? 'dark' : 'light');
  }, [darkTheme]);

  useEffect(() => {
    let active = true;
    const loadCounts = async () => {
      try {
        const response = await fetch('/api/collaboration/summary', { credentials: 'same-origin', cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json();
        if (active && data?.ok) setCommunicationCounts({ notifications: Number(data.unreadNotifications || 0), conversations: Number(data.unreadConversations || 0) });
      } catch (_) { /* A navegação segue disponível mesmo sem o resumo temporariamente. */ }
    };
    loadCounts();
    const timer = window.setInterval(loadCounts, 15000);
    const onFocus = () => loadCounts();
    window.addEventListener('focus', onFocus);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, []);

  function toggleSidebar() {
    setCollapsed((value) => {
      const nextValue = !value;
      document.getElementById('appShell')?.classList.toggle('sidebar-collapsed', nextValue);
      return nextValue;
    });
  }
//teste.
  return (
    <aside className={"sidebar"} aria-label={"Navegação principal"}>
      <div className={"sidebar-controls"}>
        <button className={"sidebar-toggle ghost-btn"} type={"button"} onClick={toggleSidebar} aria-label={collapsed ? "Expandir menu" : "Recolher menu"} aria-expanded={!collapsed} title={collapsed ? "Expandir menu" : "Recolher menu"}>
          {collapsed ? ">" : "<"}
        </button>
        <button className={"theme-toggle ghost-btn"} type={"button"} onClick={() => setDarkTheme((value) => !value)} aria-label={darkTheme ? "Ativar tema claro" : "Ativar tema escuro"} title={darkTheme ? "Tema claro" : "Tema escuro"}>
          {darkTheme ? "☀" : "☾"}
        </button>
      </div>
      <div className={"brand"}>
        <img className={"brand-logo"} src={"/assets/ENGENHARIA.png"} alt={"Lumeris Engenharia"} />
        <div>
          <strong>
            {"CRM LUMERIS ENGENHARIA"}

            
          </strong>
          <small className={"brand-version"}>
            {"24.9"}
          </small>
          
            
         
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
            {"Comunicação"}
          </span>
          <button className={"nav-item"} data-view={"notificacoes"} data-short={"NT"} type={"button"}>
            {"Notificações"}
            {communicationCounts.notifications > 0 && <span className="nav-item-count" aria-label={`${communicationCounts.notifications} notificações não lidas`}>{communicationCounts.notifications > 99 ? '99+' : communicationCounts.notifications}</span>}
          </button>
          <button className={"nav-item"} data-view={"conversas"} data-short={"CV"} type={"button"}>
            {"Conversas"}
            {communicationCounts.conversations > 0 && <span className="nav-item-count" aria-label={`${communicationCounts.conversations} conversas não lidas`}>{communicationCounts.conversations > 99 ? '99+' : communicationCounts.conversations}</span>}
          </button>
        </div>
        <div className={"nav-group"}>
          <span className={"nav-group-title"}>
            {"Vendas"}
          </span>
          <button className={"nav-item"} data-view={"crm"} data-short={"CR"} type={"button"}>
            {"CRM"}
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
            {"Clientes e fornecedores"}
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
          <button className={"nav-item"} data-view={"statusinstalacao"} data-short={"SI"} type={"button"}>
            {"Status Instalação"}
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
// teste