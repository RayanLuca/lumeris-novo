import React from 'react';
import './WorkflowStatus.css';
export default function StatusInstalacaoPage(){return <section className="view workflow-status-page" id="statusinstalacao" data-sector-status-page="instalacao">
  <section className="panel"><div className="workflow-status-header"><div><h2>Status do setor — Instalação</h2><small className="muted">Controle compra, entrega do kit, instalação e entrega técnica. Use a data prevista para registrar o planejamento de cada etapa.</small></div></div><div className="workflow-status-summary" id="statusInstalacaoSummary"></div><div className="kanban-board" id="statusInstalacaoKanban" data-sector-status-board="instalacao"></div></section>
</section>}
