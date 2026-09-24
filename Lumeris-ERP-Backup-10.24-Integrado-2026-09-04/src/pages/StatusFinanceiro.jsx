import React from 'react';
import './WorkflowStatus.css';
export default function StatusFinanceiroPage(){return <section className="view workflow-status-page" id="statusfinanceiro" data-sector-status-page="financeiro">
  <section className="panel"><div className="workflow-status-header"><div><h2>Status do setor — Financeiro</h2><small className="muted">Acompanhe o pagamento do projeto e registre observações em cada mudança.</small></div></div><div className="workflow-status-summary" id="statusFinanceiroSummary"></div><div className="kanban-board" id="statusFinanceiroKanban" data-sector-status-board="financeiro"></div></section>
</section>}
