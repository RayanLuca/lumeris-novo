import React from 'react';
import './DetalheVisualizacaoProjeto.css';
import './WorkflowStatus.css';

export default function DetalheVisualizacaoProjetoPage(){
  return (
    <section className="view project-overview-full-page" id="detalhevisualizacaoprojeto">
      <div className="project-overview-full-hero">
        <div>
          <span>Visualização Geral do Projeto</span>
          <h1 id="projectOverviewFullTitle">Detalhes do projeto</h1>
          <p id="projectOverviewFullSubtitle">Selecione um projeto na tela anterior.</p>
        </div>
        <div className="project-overview-full-actions">
          <button className="secondary-btn" id="projectOverviewFullBack" type="button">← Voltar para Visualização Geral</button>
          <button className="danger-btn hidden" id="projectOverviewFullDelete" type="button">Excluir projeto</button>
        </div>
      </div>
      <div className="project-overview-full-status" id="projectOverviewFullStatus"></div>
      <div className="project-overview-full-content" id="projectOverviewFullContent">
        <div className="panel"><div className="muted">Selecione um projeto para visualizar todas as informações.</div></div>
      </div>
    </section>
  );
}
