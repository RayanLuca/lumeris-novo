import React from 'react';
import './CrmSupport.css';

export default function CrmSupportPage() {
  return (
    <section className={"view"} id={"crm-support"} data-parent-view={"crm"}>
      <div className={"toolbar invoice-kind-tabs"} id={"crmTabs"}>
        <button type={"button"} className={"chip-tab active"} data-crm-tab={"followup"}>
          {"Follow-up"}
        </button>
        <button type={"button"} className={"chip-tab"} data-crm-tab={"agenda"}>
          {"Agenda/Tarefas"}
        </button>
        <button type={"button"} className={"chip-tab"} data-crm-tab={"relatorios"}>
          {"Relatórios"}
        </button>
      </div>
      <div className={"crm-panel hidden"} data-crm-panel={"funil"} aria-hidden={"true"}>
        <div className={"toolbar"}>
          <button className={"primary-btn"} id={"newOpportunityBtn"} type={"button"}>
            {"Nova oportunidade"}
          </button>
          <button className={"secondary-btn"} id={"toggleLostOpportunitiesBtn"} type={"button"}>
            {"Mostrar perdidos"}
          </button>
          <button className={"secondary-btn"} id={"manageSellersBtn"} type={"button"}>
            {"Gerenciar vendedores"}
          </button>
          <div className={"segmented-control crm-view-toggle"} aria-label={"Visualização do CRM"}>
            <button type={"button"} className={"active"} data-crm-view={"kanban"}>
              {"Kanban"}
            </button>
            <button type={"button"} data-crm-view={"lista"}>
              {"Lista"}
            </button>
          </div>
        </div>
        <div className={"crm-kanban-metrics"} id={"crmKanbanMetrics"}></div>
        <div className={"pipeline-board"} id={"pipelineBoard"} data-crm-view-panel={"kanban"}></div>
        <section className={"panel hidden"} data-crm-view-panel={"lista"}>
          <div className={"panel-head"}>
            <h2>
              {"Lista de leads"}
            </h2>
            <small id={"crmLeadListSummary"}>
              {"0 lead(s)"}
            </small>
          </div>
          <div className={"table-wrap crm-lead-list-wrap"}>
            <table className={"crm-lead-list-table"}>
              <thead>
                <tr>
                  <th>
                    {"Lead / cliente"}
                  </th>
                  <th>
                    {"Telefone"}
                  </th>
                  <th>
                    {"E-mail"}
                  </th>
                  <th>
                    {"Empresa"}
                  </th>
                  <th>
                    {"Etapa"}
                  </th>
                  <th>
                    {"Valor"}
                  </th>
                  <th>
                    {"Responsável"}
                  </th>
                  <th>
                    {"Projeto"}
                  </th>
                  <th>
                    {"Último movimento"}
                  </th>
                  <th>
                    {"Ações"}
                  </th>
                </tr>
              </thead>
              <tbody id={"crmLeadListTable"}></tbody>
            </table>
          </div>
        </section>
      </div>
      <div className={"crm-panel"} data-crm-panel={"followup"}>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Follow-up"}
            </h2>
            <small className={"muted"}>
              {"Ordenado pelo próximo contato agendado — atrasados aparecem em destaque"}
            </small>
          </div>
          <div className={"toolbar follow-up-toolbar"}>
            <input id={"followUpSearch"} type={"search"} placeholder={"Pesquisar por nome, empresa ou oportunidade..."} aria-label={"Pesquisar follow-up por nome"} />
          </div>
          <div className={"report-list"} id={"followUpList"}></div>
        </section>
      </div>
      <div className={"crm-panel hidden"} data-crm-panel={"agenda"}>
        <div className={"toolbar"}>
          <select id={"taskSellerFilter"}></select>
          <select id={"taskStatusFilter"}>
            <option value={"todas"}>
              {"Todas"}
            </option>
            <option value={"pendente"}>
              {"Pendentes"}
            </option>
            <option value={"concluida"}>
              {"Concluídas"}
            </option>
          </select>
          <button className={"primary-btn"} id={"newTaskBtn"} type={"button"}>
            {"Nova tarefa"}
          </button>
        </div>
        <div className={"report-grid"}>
          <section className={"panel"}>
            <div className={"panel-head"}>
              <h2>
                {"Atrasadas"}
              </h2>
            </div>
            <div className={"report-list"} id={"tasksOverdueList"}></div>
          </section>
          <section className={"panel"}>
            <div className={"panel-head"}>
              <h2>
                {"Hoje"}
              </h2>
            </div>
            <div className={"report-list"} id={"tasksTodayList"}></div>
          </section>
          <section className={"panel"}>
            <div className={"panel-head"}>
              <h2>
                {"Próximos 7 dias"}
              </h2>
            </div>
            <div className={"report-list"} id={"tasksWeekList"}></div>
          </section>
          <section className={"panel"}>
            <div className={"panel-head"}>
              <h2>
                {"Depois"}
              </h2>
            </div>
            <div className={"report-list"} id={"tasksLaterList"}></div>
          </section>
        </div>
      </div>
      <div className={"crm-panel hidden"} data-crm-panel={"relatorios"}>
        <div className={"toolbar report-toolbar"}>
          <label>
            {"Período "}
            <select id={"crmReportPeriod"}>
              <option value={"mes"}>
                {"Mês atual"}
              </option>
              <option value={"ano"}>
                {"Ano atual"}
              </option>
              <option value={"trimestre"}>
                {"Trimestre atual"}
              </option>
              <option value={"personalizado"}>
                {"Personalizado"}
              </option>
            </select>
          </label>
          <label id={"crmReportStartWrap"} className={"hidden"}>
            {"Data inicial "}
            <input id={"crmReportStart"} type={"date"} />
          </label>
          <label id={"crmReportEndWrap"} className={"hidden"}>
            {"Data final "}
            <input id={"crmReportEnd"} type={"date"} />
          </label>
        </div>
        <div className={"kpi-grid"}>
          <article className={"kpi"}>
            <span>
              {"Ticket médio (ganhos)"}
            </span>
            <strong id={"crmAvgTicket"}>
              {"R$ 0,00"}
            </strong>
          </article>
          <article className={"kpi"}>
            <span>
              {"Tempo médio de fechamento"}
            </span>
            <strong id={"crmAvgCloseTime"}>
              {"0 dias"}
            </strong>
          </article>
          <article className={"kpi"}>
            <span>
              {"Negócios ganhos"}
            </span>
            <strong id={"crmWonCount"}>
              {"0"}
            </strong>
          </article>
          <article className={"kpi"}>
            <span>
              {"Negócios perdidos"}
            </span>
            <strong id={"crmLostCount"}>
              {"0"}
            </strong>
          </article>
        </div>
        <div className={"report-grid"}>
          <section className={"panel"}>
            <div className={"panel-head"}>
              <h2>
                {"Taxa de conversão por estágio"}
              </h2>
            </div>
            <div className={"report-list"} id={"crmStageConversionReport"}></div>
          </section>
          <section className={"panel full-panel"}>
            <div className={"panel-head"}>
              <h2>
                {"Ranking de vendedores"}
              </h2>
              <div className={"row-actions"}>
                <button className={"secondary-btn"} id={"openSalesRankMonthTvBtn"} type={"button"}>
                  {"TV ranking mês"}
                </button>
                <button className={"secondary-btn"} id={"openSalesRankYearTvBtn"} type={"button"}>
                  {"TV ranking ano"}
                </button>
              </div>
            </div>
            <div className={"table-wrap compact-table"}>
              <table>
                <thead>
                  <tr>
                    <th>
                      {"Vendedor"}
                    </th>
                    <th className={"money"}>
                      {"Total vendido"}
                    </th>
                    <th>
                      {"Negócios fechados"}
                    </th>
                    <th>
                      {"Taxa de conversão"}
                    </th>
                  </tr>
                </thead>
                <tbody id={"crmSellerRankingTable"}></tbody>
              </table>
            </div>
          </section>
        </div>
      </div>
    </section>
  );
}
