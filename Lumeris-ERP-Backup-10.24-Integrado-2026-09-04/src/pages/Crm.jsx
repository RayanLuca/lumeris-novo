import React from 'react';
import './Crm.css';

export default function CrmPage() {
  return (
    <section className={"view"} id={"crm"}>
      <div className={"crm-toolbar"}>
        <label>
          {"Unidade "}
          <select id={"crmUnitFilter"}></select>
        </label>
        <label>
          {"Pipeline "}
          <select id={"crmPipelineFilter"}></select>
        </label>
        <label>
          {"Responsável "}
          <select id={"crmOwnerFilter"}></select>
        </label>
        <label>
          {"Etapa "}
          <select id={"crmStageFilter"}></select>
        </label>
        <label>
          {"Cliente "}
          <select id={"crmClientFilter"}></select>
        </label>
        <label>
          {"Projeto "}
          <select id={"crmProjectFilter"}></select>
        </label>
        <label>
          {"Busca rápida "}
          <input id={"crmSearch"} type={"search"} placeholder={"Cliente, empresa, telefone, oportunidade"} />
        </label>
        <label>
          {"Valor mínimo "}
          <input id={"crmMinValue"} type={"number"} min={"0"} step={"0.01"} />
        </label>
        <label>
          {"Valor máximo "}
          <input id={"crmMaxValue"} type={"number"} min={"0"} step={"0.01"} />
        </label>
        <label className={"crm-date-mode-filter"}>
          {"Filtrar período por "}
          <select id={"crmDateFilterMode"}>
            <option value={"fechamento"}>Data de fechamento</option>
            <option value={"criacao"}>Data de criação</option>
          </select>
        </label>
        <label>
          {"Data inicial "}
          <input id={"crmCloseStart"} type={"date"} />
        </label>
        <label>
          {"Data final "}
          <input id={"crmCloseEnd"} type={"date"} />
        </label>
        <label className={"checkbox-line crm-check"}>
          <input id={"crmPendingOnly"} type={"checkbox"} />
          {" Atividade pendente "}
        </label>
        <label className={"checkbox-line crm-check"}>
          <input id={"crmStaleOnly"} type={"checkbox"} />
          {" Sem movimento "}
        </label>
        <button className={"secondary-btn"} id={"clearCrmFilters"} type={"button"}>
          {"Limpar filtros"}
        </button>
        <button className={"secondary-btn"} id={"crmMapBtn"} type={"button"}>
          {"Mapa de leads"}
        </button>
        <button className={"primary-btn"} id={"newOpportunityBtn"} type={"button"}>
          {"Nova oportunidade"}
        </button>
      </div>
      <div className={"crm-summary"}>
        <article className={"kpi"}>
          <span>
            {"Oportunidades visíveis"}
          </span>
          <strong id={"crmVisibleCount"}>
            {"0"}
          </strong>
          <small id={"crmVisibleValue"}>
            {"R$ 0,00 no pipeline"}
          </small>
        </article>
        <article className={"kpi"}>
          <span>
            {"Atividades pendentes"}
          </span>
          <strong id={"crmPendingCount"}>
            {"0"}
          </strong>
          <small>
            {"Cards com atenção"}
          </small>
        </article>
        <article className={"kpi"}>
          <span>
            {"Sem movimentação"}
          </span>
          <strong id={"crmStaleCount"}>
            {"0"}
          </strong>
          <small>
            {"Mais de 15 dias"}
          </small>
        </article>
      </div>
      <section className={"crm-proposal-stats-panel"}>
        <div className={"crm-proposal-stats-head"}>
          <div><strong>{"Propostas geradas"}</strong><small>{"Seu perfil vê sua produção; administradores e gerentes veem toda a equipe."}</small></div>
        </div>
        <div className={"crm-proposal-stats"} id={"crmProposalStats"}></div>
        <div className={"crm-proposal-sellers"} id={"crmProposalStatsSellers"}></div>
      </section>
      <div className={"kanban-board"} id={"kanbanBoard"} aria-label={"Pipeline comercial"}></div>
    </section>
  );
}
