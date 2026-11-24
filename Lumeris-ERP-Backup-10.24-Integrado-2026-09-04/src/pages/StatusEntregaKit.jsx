import React from 'react';
import './WorkflowStatus.css';
import './StatusEntregaKit.css';

export default function StatusEntregaKitPage() {
  return (
    <section className="view workflow-status-page status-entrega-kit-page" id="statusentregakit" data-sector-status-page="entrega_kit">
      <section className="panel">
        <div className="workflow-status-header">
          <div>
            <h2>Status da Entrega do Kit</h2>
            <small className="muted">
              Controle centralizado das etapas de compra e entrega do kit. Informe a etapa atual de cada projeto.
              Data prevista e observação são opcionais. Use o Lumerinho (botão no canto inferior direito) para consultar o status.
            </small>
          </div>
        </div>

        <div className="workflow-status-search">
          <label htmlFor="statusEntregaKitProjectSearch">Buscar projeto</label>
          <div className="workflow-status-search-control">
            <input
              id="statusEntregaKitProjectSearch"
              type="search"
              placeholder="Nome do projeto, cliente, código ou cidade"
              autoComplete="off"
            />
            <button className="secondary-btn" type="button" data-sector-search-clear="entrega_kit">
              Limpar
            </button>
          </div>
          <small className="muted">A busca filtra todas as colunas sem alterar o status dos projetos.</small>
        </div>

        <div className="workflow-status-summary" id="statusEntregaKitSummary"></div>
        <div className="kanban-board" id="statusEntregaKitKanban" data-sector-status-board="entrega_kit"></div>
      </section>
    </section>
  );
}
