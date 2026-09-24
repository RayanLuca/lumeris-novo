import React from 'react';
import './WorkflowStatus.css';
export default function StatusProtocolosPage(){return <section className="view workflow-status-page" id="statusprotocolos">
  <section className="panel"><div className="workflow-status-header"><div><h2>Status do setor — Protocolos</h2><small className="muted">O kanban da Central de Protocolos foi movido para cá. Arraste os tickets para atualizar o processo.</small></div></div><div className="kanban-board" id="protocolKanbanBoard" aria-label="Protocolos por status"></div></section>
</section>}
