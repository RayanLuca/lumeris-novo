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
              Data prevista e observação são opcionais.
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

      <section className="panel kit-chatbot-panel" aria-label="Assistente de status do kit">
        <div className="kit-chatbot-header">
          <div>
            <h3>Lumerinho — Status do Kit</h3>
            <small className="muted">Sou o Lumerinho. Pergunte pelo projeto e eu digo a etapa atual da entrega do kit, com datas e observações.</small>
          </div>
        </div>
        <div className="kit-chatbot-messages" id="kitChatbotMessages" role="log" aria-live="polite"></div>
        <form className="kit-chatbot-form" id="kitChatbotForm" autoComplete="off">
          <label className="sr-only" htmlFor="kitChatbotInput">Pergunte o projeto</label>
          <input
            id="kitChatbotInput"
            type="text"
            placeholder="Ex.: qual o status do kit do projeto IE 1255?"
            maxLength="200"
          />
          <button className="primary-btn" type="submit">Consultar</button>
        </form>
      </section>
    </section>
  );
}
