import React from 'react';
import './VisualizarCustosProjeto.css';

export default function VisualizarCustosProjetoPage() {
  return (
    <section className="view" id="visualizarcustosprojeto">
      <div className="project-cost-view-hero">
        <div>
          <span>Projetos</span>
          <h1>Visualizar custos do projeto</h1>
          <p>Acompanhe orçamento, gastos, notas fiscais e situação financeira sem alterar os lançamentos do Financeiro.</p>
        </div>
        <label>
          Projeto
          <select id="projectCostViewerProject"></select>
        </label>
      </div>

      <div className="project-cost-view-kpis" id="projectCostViewerKpis"></div>

      <section className="panel project-material-checklist-panel-wrap" id="projectCostViewerMaterialChecklistPanel">
        <div id="projectCostViewerMaterialChecklist"></div>
      </section>

      <div className="project-cost-view-grid">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Resumo do projeto</h2>
              <small className="muted" id="projectCostViewerSubtitle">Selecione um projeto.</small>
            </div>
          </div>
          <div className="project-cost-view-summary" id="projectCostViewerSummary"></div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Custos por categoria</h2>
              <small className="muted">Composição dos gastos registrados.</small>
            </div>
          </div>
          <div className="project-cost-category-list" id="projectCostViewerCategories"></div>
        </section>
      </div>

      <div className="project-cost-view-grid">
        <section className="panel">
          <div className="panel-head"><h2>Últimos gastos</h2></div>
          <div className="project-cost-view-list" id="projectCostViewerEntries"></div>
        </section>
        <section className="panel">
          <div className="panel-head"><h2>Custos adicionais</h2></div>
          <div className="project-cost-view-list" id="projectCostViewerInvoices"></div>
        </section>
      </div>
    </section>
  );
}
