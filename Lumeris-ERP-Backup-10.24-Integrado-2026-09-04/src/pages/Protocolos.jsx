import React from 'react';
import './Protocolos.css';

export default function ProtocolosPage() {
  return (
    <section className={"view"} id={"protocolos"}>
      <section className={"panel"}>
        <div className={"panel-head"}>
          <div>
            <h2>
              {"Central de Protocolos e Concessionárias"}
            </h2>
            <small className={"muted"}>
              {"Toda comunicação com as concessionárias, com ou sem projeto vinculado"}
            </small>
          </div>
          <div className={"row-actions"}>
            <button className={"secondary-btn"} id={"protocolSettingsBtn"} type={"button"}>
              {"Concessionárias e tipos"}
            </button>
            <button className={"primary-btn"} id={"newProtocolBtn"} type={"button"}>
              {"Novo protocolo"}
            </button>
          </div>
        </div>
        <section className={"protocol-kpi-section"} aria-labelledby={"protocolConditionHeading"}>
          <div className={"panel-head protocol-kpi-heading"}>
            <h3 id={"protocolConditionHeading"}>{"Condição"}</h3>
          </div>
          <div className={"kpi-grid protocol-kpi-grid"} id={"protocolConditionKpis"}></div>
        </section>
        <section className={"protocol-kpi-section"} aria-labelledby={"protocolStatusHeading"}>
          <div className={"panel-head protocol-kpi-heading"}>
            <h3 id={"protocolStatusHeading"}>{"Status"}</h3>
          </div>
          <div className={"kpi-grid protocol-kpi-grid"} id={"protocolStatusKpis"}></div>
        </section>
        <div className={"panel-head"}>
          <h3>
            {"Alertas"}
          </h3>
        </div>
        <div className={"project-chip-row"} id={"protocolAlerts"}></div>
      </section>
      <section className={"panel"}>
        <div className={"toolbar invoice-kind-tabs"} id={"protocolTabs"}>
          <button type={"button"} className={"chip-tab active"} data-protocol-tab={"tabela"}>
            {"Tabela"}
          </button>
          <button className={"primary-btn toolbar-action-right"} id={"newProtocolInlineBtn"} type={"button"}>
            {"Novo protocolo"}
          </button>
        </div>
        <div className={"project-filters"}>
          <label>
            {"Buscar "}
            <input id={"protocolSearch"} type={"search"} placeholder={"Cliente, protocolo, número interno, UC"} />
          </label>
          <label>
            {"Concessionária "}
            <select id={"protocolFilterUtility"}>
              <option value={"todos"}>
                {"Todas"}
              </option>
            </select>
          </label>
          <label>
            {"Tipo de atividade "}
            <select id={"protocolFilterActivityType"}>
              <option value={"todos"}>
                {"Todos"}
              </option>
            </select>
          </label>
          <label>
            {"Condição "}
            <select id={"protocolFilterCondition"}>
              <option value={"todos"}>{"Todas"}</option>
              <option value={"aberto"}>{"Aberto"}</option>
              <option value={"atrasado"}>{"Em atraso"}</option>
              <option value={"cancelado"}>{"Cancelado"}</option>
              <option value={"fechado"}>{"Fechado"}</option>
            </select>
          </label>
          <label>
            {"Status "}
            <select id={"protocolFilterStatus"}>
              <option value={"todos"}>
                {"Todos"}
              </option>
            </select>
          </label>
          <label>
            {"Responsável "}
            <select id={"protocolFilterResponsible"}>
              <option value={"todos"}>
                {"Todos"}
              </option>
            </select>
          </label>
          <label>
            {"Cidade "}
            <input id={"protocolFilterCity"} type={"text"} placeholder={"Cidade"} />
          </label>
          <label>
            {"Projeto "}
            <select id={"protocolFilterProject"}>
              <option value={"todos"}>
                {"Todos"}
              </option>
            </select>
          </label>
          <label>
            {"Prazo "}
            <select id={"protocolFilterDeadline"}>
              <option value={"todos"}>
                {"Todos"}
              </option>
              <option value={"atraso"}>
                {"Em atraso"}
              </option>
              <option value={"hoje"}>
                {"Vence hoje"}
              </option>
              <option value={"semana"}>
                {"Vence esta semana"}
              </option>
              <option value={"dentro"}>
                {"Dentro do prazo"}
              </option>
            </select>
          </label>
          <label>
            {"Prioridade "}
            <select id={"protocolFilterPriority"}>
              <option value={"todos"}>
                {"Todas"}
              </option>
              <option value={"alta"}>
                {"Alta"}
              </option>
              <option value={"media"}>
                {"Média"}
              </option>
              <option value={"baixa"}>
                {"Baixa"}
              </option>
            </select>
          </label>
          <label>
            {"Data inicial "}
            <input id={"protocolFilterStartDate"} type={"date"} />
          </label>
          <label>
            {"Data final "}
            <input id={"protocolFilterEndDate"} type={"date"} />
          </label>
          <label>
            {"Período rápido de movimentação "}
            <select id={"protocolFilterPeriod"}>
              <option value={"todos"}>
                {"Todos"}
              </option>
              <option value={"hoje"}>
                {"Hoje"}
              </option>
              <option value={"ontem"}>
                {"Ontem"}
              </option>
              <option value={"7dias"}>
                {"Últimos 7 dias"}
              </option>
              <option value={"30dias"}>
                {"Últimos 30 dias"}
              </option>
              <option value={"mes_atual"}>
                {"Mês atual"}
              </option>
              <option value={"mes_anterior"}>
                {"Mês anterior"}
              </option>
              <option value={"trimestre"}>
                {"Trimestre atual"}
              </option>
              <option value={"ano"}>
                {"Ano atual"}
              </option>
            </select>
          </label>
          <button className={"secondary-btn"} id={"clearProtocolFilters"} type={"button"}>
            {"Limpar filtros"}
          </button>
        </div>
        <div className={"crm-panel"} data-protocol-panel={"tabela"}>
          <div className={"table-wrap compact-table"}>
            <table>
              <thead>
                <tr>
                  <th>{"Condição"}</th>
                  <th>{"Status"}</th>
                  <th>
                    {"Prazo"}
                  </th>
                  <th>
                    {"Concessionária"}
                  </th>
                  <th>
                    {"Cliente"}
                  </th>
                  <th>
                    {"Projeto"}
                  </th>
                  <th>
                    {"Protocolo"}
                  </th>
                  <th>
                    {"Responsável"}
                  </th>
                  <th>
                    {"Tipo de atividade"}
                  </th>
                  <th>
                    {"Última movimentação"}
                  </th>
                  <th>
                    {"Prioridade"}
                  </th>
                </tr>
              </thead>
              <tbody id={"protocolsTable"}></tbody>
            </table>
          </div>
        </div>
      </section>
      <aside className={"project-drawer"} id={"protocolDrawer"} aria-hidden={"true"}>
        <div className={"project-drawer-backdrop"} data-close-protocol-drawer={""}></div>
        <section className={"project-drawer-panel"} role={"dialog"} aria-modal={"true"} aria-labelledby={"protocolDrawerTitle"}>
          <button className={"icon-btn drawer-close"} type={"button"} data-close-protocol-drawer={""}>
            {"×"}
          </button>
          <div id={"protocolDrawerContent"}></div>
        </section>
      </aside>
    </section>
  );
}
