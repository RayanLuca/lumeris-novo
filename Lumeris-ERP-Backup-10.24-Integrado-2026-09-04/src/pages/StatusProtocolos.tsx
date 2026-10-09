import React from 'react';
import './WorkflowStatus.css';
import './StatusProtocolos.css';
export default function StatusProtocolosPage(){return <section className="view workflow-status-page" id="statusprotocolos">
  <section className="panel"><div className="workflow-status-header"><div><h2>Status do setor — Protocolos</h2><small className="muted">O kanban da Central de Protocolos foi movido para cá. Arraste os tickets para atualizar o processo.</small></div></div><div className="workflow-status-search"><label htmlFor="statusProtocolProjectSearch">Buscar projeto</label><div className="workflow-status-search-control"><input id="statusProtocolProjectSearch" type="search" placeholder="Nome do projeto, cliente, código ou cidade" autoComplete="off"/><button className="secondary-btn" type="button" data-protocol-status-search-clear="true">Limpar</button></div><small className="muted">A busca mostra somente os protocolos vinculados aos projetos encontrados.</small></div><div className="kanban-board" id="protocolKanbanBoard" aria-label="Protocolos por status"></div></section>
</section>}
