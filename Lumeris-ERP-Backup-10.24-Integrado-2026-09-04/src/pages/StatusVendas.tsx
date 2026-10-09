import React from 'react';
import './WorkflowStatus.css';
import './StatusVendas.css';
export default function StatusVendasPage(){return <section className="view workflow-status-page" id="statusvendas" data-sector-status-page="vendas">
  <section className="panel"><div className="workflow-status-header"><div><h2>Status do setor — Vendas</h2><small className="muted">Arraste o projeto para a etapa correta. Toda mudança pede descrição e pode receber uma data prevista.</small></div></div><div className="workflow-status-search"><label htmlFor="statusVendasProjectSearch">Buscar projeto</label><div className="workflow-status-search-control"><input id="statusVendasProjectSearch" type="search" placeholder="Nome do projeto, cliente, código ou cidade" autoComplete="off"/><button className="secondary-btn" type="button" data-sector-search-clear="vendas">Limpar</button></div><small className="muted">A busca filtra todas as colunas do Kanban sem alterar o status dos projetos.</small></div><div className="workflow-status-summary" id="statusVendasSummary"></div><div className="kanban-board" id="statusVendasKanban" data-sector-status-board="vendas"></div></section>
</section>}
