import React from 'react';
import './VisualizarCustosProjeto.css';

export default function VisualizarCustosProjetoPage() {
  return (
    <section className="view" id="visualizarcustosprojeto">
      <div className="project-overview-hero">
        <div>
          <span>Visão compartilhada</span>
          <h1>Visão geral dos projetos</h1>
          <p>Informações comerciais, financeiras, operacionais, materiais, protocolos, arquivos e agenda reunidas em uma única visão somente leitura.</p>
        </div>
        <div className="project-overview-controls">
          <label>
            Projeto
            <select id="projectCostViewerProject"></select>
          </label>
          <button className="secondary-btn" id="projectOverviewOpenProjectBtn" type="button">Abrir cadastro do projeto</button>
          <small className="project-overview-sync-note">Atualizado pelo mesmo estado sincronizado do ERP</small>
        </div>
      </div>

      <div className="project-overview-kpis" id="projectCostViewerKpis"></div>

      <div className="project-overview-grid project-overview-grid-main">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Dados do projeto</h2>
              <small className="muted" id="projectCostViewerSubtitle">Selecione um projeto.</small>
            </div>
          </div>
          <div className="project-overview-summary" id="projectCostViewerSummary"></div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Status dos processos</h2>
              <small className="muted">Situação atual de cada etapa ligada ao projeto.</small>
            </div>
          </div>
          <div className="project-process-grid" id="projectOverviewProcesses"></div>
        </section>
      </div>

      <div className="project-overview-grid">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Agenda e prazos</h2>
              <small className="muted">Datas registradas no projeto, CRM, protocolos e instalações.</small>
            </div>
          </div>
          <div className="project-overview-list" id="projectOverviewSchedule"></div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Arquivos e documentos</h2>
              <small className="muted">Anexos, pasta do Drive, fotos técnicas e comprovantes ligados ao projeto.</small>
            </div>
          </div>
          <div className="project-overview-list" id="projectOverviewFiles"></div>
        </section>
      </div>

      <section className="panel project-overview-financial-panel">
        <div className="panel-head">
          <div>
            <h2>Financeiro e custos</h2>
            <small className="muted">Resumo consolidado usando os mesmos lançamentos do Controle Financeiro.</small>
          </div>
        </div>
        <div className="project-overview-financial" id="projectOverviewFinancial"></div>
      </section>

      <div className="project-overview-grid">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Protocolos, concessionária e vistoria</h2>
              <small className="muted">Todos os protocolos vinculados, prazos e situação da vistoria/visita técnica quando registrada.</small>
            </div>
          </div>
          <div className="project-overview-list" id="projectOverviewProtocols"></div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Instalações e serviços</h2>
              <small className="muted">Agenda, equipe, conclusão, entrega técnica e observações de execução.</small>
            </div>
          </div>
          <div className="project-overview-list" id="projectOverviewInstallations"></div>
        </section>
      </div>

      <div className="project-overview-grid">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Materiais e estoque</h2>
              <small className="muted">Planejamento, necessidade de compra, movimentações e prazo de entrega informado na proposta.</small>
            </div>
          </div>
          <div className="project-overview-list" id="projectOverviewMaterials"></div>
        </section>

        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Custos por categoria</h2>
              <small className="muted">Composição do custo realizado do projeto.</small>
            </div>
          </div>
          <div className="project-cost-category-list" id="projectCostViewerCategories"></div>
        </section>
      </div>

      <div className="project-overview-grid">
        <section className="panel">
          <div className="panel-head"><div><h2>Últimos gastos</h2><small className="muted">Lançamentos financeiros vinculados ao projeto.</small></div></div>
          <div className="project-cost-view-list" id="projectCostViewerEntries"></div>
        </section>
        <section className="panel">
          <div className="panel-head"><div><h2>Notas fiscais e saídas bancárias</h2><small className="muted">Custos adicionais registrados por outros módulos.</small></div></div>
          <div className="project-cost-view-list" id="projectCostViewerInvoices"></div>
        </section>
      </div>

      <section className="panel">
        <div className="panel-head">
          <div>
            <h2>Observações e contexto</h2>
            <small className="muted">Anotações relevantes encontradas no projeto, oportunidade e execução.</small>
          </div>
        </div>
        <div className="project-overview-notes" id="projectOverviewNotes"></div>
      </section>
    </section>
  );
}
