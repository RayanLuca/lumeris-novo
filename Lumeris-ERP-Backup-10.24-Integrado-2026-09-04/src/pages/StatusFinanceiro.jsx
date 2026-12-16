import React from 'react';
import './WorkflowStatus.css';
export default function StatusFinanceiroPage(){return <section className="view workflow-status-page" id="statusfinanceiro" data-sector-status-page="financeiro">
  <section className="panel">
    <div className="workflow-status-header"><div><h2>Status do setor — Financeiro</h2><small className="muted">Acompanhe todos os projetos com contas a pagar e a receber. A classificação do projeto é compartilhada com os demais módulos.</small></div></div>
    <div className="workflow-status-period-filter" aria-label="Filtrar status financeiro por período">
      <label htmlFor="statusFinanceiroPeriodStart">Data inicial<input id="statusFinanceiroPeriodStart" type="date" /></label>
      <label htmlFor="statusFinanceiroPeriodEnd">Data final<input id="statusFinanceiroPeriodEnd" type="date" /></label>
      <button className="primary-btn" type="button" id="statusFinanceiroApplyPeriod">Aplicar período</button>
      <button className="secondary-btn" type="button" id="statusFinanceiroClearPeriod">Mês atual</button>
    </div>
    <div className="workflow-status-search"><label htmlFor="statusFinanceiroProjectSearch">Buscar projeto</label><div className="workflow-status-search-control"><input id="statusFinanceiroProjectSearch" type="search" placeholder="Nome do projeto, cliente, código ou cidade" autoComplete="off"/><button className="secondary-btn" type="button" data-sector-search-clear="financeiro">Limpar</button></div><small className="muted">A busca filtra todas as colunas do Kanban sem alterar a classificação.</small></div>
    <div className="workflow-status-summary" id="statusFinanceiroSummary"></div>
    <div className="kanban-board" id="statusFinanceiroKanban" data-sector-status-board="financeiro"></div>
    <section className="financial-projects-below-backlog" aria-labelledby="statusFinanceiroProjectsTitle">
      <div id="statusFinanceiroProjectsBelowBacklog"></div>
    </section>
  </section>
</section>}
