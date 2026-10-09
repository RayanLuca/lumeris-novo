import React from 'react';
import './WorkflowStatus.css';
import './VisualizacaoProjeto.css';
export default function VisualizacaoProjetoPage(){return <section className="view project-overview-page" id="visualizacaoprojeto">
  <section className="panel"><div className="project-overview-header"><div><h2>Visualização Geral do Projeto</h2><small className="muted">Visão 360° compartilhada. Clique em um projeto para abrir os status e todas as informações em uma tela interna de detalhes.</small></div></div>
    <div className="project-overview-toolbar"><label>Projeto <select id="projectOverviewSelect"><option value="">Selecione um projeto</option></select></label><label>Buscar <input id="projectOverviewSearch" type="search" placeholder="Projeto, cliente, código ou cidade"/></label></div>
    <div className="project-overview-list" id="projectOverviewList"></div>
  </section>
</section>}
