import React from 'react';
import './Vendas.css';

export default function VendasPage() {
  return (
    <section className={"view"} id={"vendas"}>
      <div className={"toolbar invoice-kind-tabs"} id={"salesTabs"}>
        <button type={"button"} className={"chip-tab active"} data-sales-tab={"vendas"}>
          {"Vendas parceladas"}
        </button>
        <button type={"button"} className={"chip-tab"} data-sales-tab={"ranking"}>
          {"Rank de vendas"}
        </button>
      </div>
      <div data-sales-panel={"vendas"}>
        <section className={"panel sales-crm-inbox"}>
          <div className={"panel-head"}>
            <div>
              <h2>{"Oportunidades e propostas vindas do CRM"}</h2>
              <small className={"muted"}>{"As vendas são criadas automaticamente ao concluir o pós-venda no CRM. Use esta tela para consultar e editar vendas já cadastradas."}</small>
            </div>
            <span className={"sales-crm-inbox-count"} id={"salesCrmInboxCount"}>{"0 vendas do CRM"}</span>
          </div>
          <div className={"sales-crm-inbox-list"} id={"salesCrmInbox"}></div>
        </section>
        <div className={"toolbar"}>
          <input id={"salesSearch"} type={"search"} placeholder={"Buscar venda, cliente ou categoria"} />
          <button className={"primary-btn hidden"} id={"newSaleInlineBtn"} type={"button"}>
            {"Nova venda desativada: use o CRM"}
          </button>
        </div>
        <div className={"table-wrap"}>
          <table>
            <thead>
              <tr>
                <th>
                  {"Data"}
                </th>
                <th>
                  {"Cliente"}
                </th>
                <th>
                  {"Descrição"}
                </th>
                <th>
                  {"Parcelas"}
                </th>
                <th>
                  {"Categoria"}
                </th>
                <th className={"money"}>
                  {"Total"}
                </th>
                <th className={"money"}>
                  {"Recebido"}
                </th>
                <th>
                  {"Status"}
                </th>
                <th>
                  {"Ações"}
                </th>
              </tr>
            </thead>
            <tbody id={"salesTable"}></tbody>
          </table>
        </div>
      </div>
      <div className={"hidden"} data-sales-panel={"ranking"}>
        <div className={"sales-rank-layout"}>
          <section className={"panel sales-rank-entry-panel"}>
            <div className={"panel-head"}>
              <div>
                <h2>
                  {"Registrar venda no ranking"}
                </h2>
                <small>
                  {"Lançamento manual até a integração com o fechamento."}
                </small>
              </div>
            </div>
            <form className={"form-grid"} id={"salesRankForm"}>
              <input id={"salesRankEntryId"} type={"hidden"} />
              <label className={"full"}>
                {"Vendedor "}
                <select id={"salesRankSeller"} required>
                  <option value={""}>
                    {"Selecione o vendedor"}
                  </option>
                </select>
              </label>
              <label>
                {"Cliente "}
                <input id={"salesRankClient"} required maxLength={"140"} placeholder={"Nome do cliente"} />
              </label>
              <label>
                {"Cidade "}
                <input id={"salesRankCity"} maxLength={"100"} placeholder={"Cidade"} />
              </label>
              <label>
                {"Valor (R$) "}
                <input id={"salesRankAmount"} required type={"number"} min={"0.01"} step={"0.01"} placeholder={"0,00"} />
              </label>
              <label>
                {"Data da venda "}
                <input id={"salesRankDate"} required type={"date"} />
              </label>
              <label>
                {"Período "}
                <input id={"salesRankPeriod"} required type={"month"} />
              </label>
              <label>
                {"Meta mensal do vendedor (R$) "}
                <input id={"salesRankSellerGoal"} required type={"number"} min={"0.01"} step={"0.01"} defaultValue={"200000.00"} />
              </label>
              <div className={"form-actions full sales-rank-form-actions"}>
                <button className={"primary-btn"} id={"salesRankSubmitBtn"} type={"submit"}>
                  {"Adicionar ao ranking"}
                </button>
                <button className={"secondary-btn hidden"} id={"cancelSalesRankEditBtn"} type={"button"}>
                  {"Cancelar edição"}
                </button>
              </div>
            </form>
            <div className={"sales-rank-recent"}>
              <h3>
                {"Lançamentos do período"}
              </h3>
              <div id={"salesRankEntries"}></div>
            </div>
          </section>
          <section className={"panel sales-rank-board"}>
            <div className={"panel-head sales-rank-head"}>
              <div>
                <h2>
                  {"Ranking de vendas"}
                </h2>
                <small id={"salesRankSummary"}>
                  {"0 vendas no período"}
                </small>
              </div>
              <div className={"row-actions sales-rank-tv-actions"}>
                <button className={"secondary-btn"} id={"openManualSalesRankMonthTvBtn"} type={"button"}>
                  {"TV mês"}
                </button>
                <button className={"secondary-btn"} id={"openManualSalesRankYearTvBtn"} type={"button"}>
                  {"TV ano"}
                </button>
              </div>
              <label>
                {"Período "}
                <input id={"salesRankFilterPeriod"} type={"month"} />
              </label>
            </div>
            <div className={"sales-rank-goal-toolbar"}>
              <label>
                {"Meta mensal (R$) "}
                <input id={"salesRankMonthlyGoal"} type={"number"} min={"0"} step={"0.01"} placeholder={"500.000,00"} />
              </label>
              <button className={"primary-btn"} id={"saveSalesRankGoalBtn"} type={"button"}>
                {"Salvar meta"}
              </button>
            </div>
            <div className={"sales-rank-goal-progress"} id={"salesRankGoalProgress"}></div>
            <section className={"sales-rank-tv-metrics-admin"}>
              <div className={"panel-head"}>
                <div>
                  <h3>{"Dados manuais para TV mês / TV ano"}</h3>
                  <small>{"TV Mês: cadastre os indicadores por faixa de dias para preencher cada card. TV Ano: cadastre o acumulado anual por vendedor."}</small>
                </div>
              </div>
              <form className={"form-grid"} id={"salesRankTvMetricsForm"}>
                <input id={"salesRankTvMetricId"} type={"hidden"} />
                <label>{"Visualização "}<select id={"salesRankTvMetricMode"}><option value={"month"}>{"TV mês"}</option><option value={"year"}>{"TV ano"}</option></select></label>
                <label>{"Período "}<input id={"salesRankTvMetricPeriod"} type={"month"} required /></label>
                <label id={"salesRankTvMetricDecadeField"}>{"Faixa de dias (TV mês) "}<select id={"salesRankTvMetricDecade"} defaultValue={"1-10"}><option value={"1-10"}>{"Dias 1 a 10"}</option><option value={"11-20"}>{"Dias 11 a 20"}</option><option value={"21-31"}>{"Dias 21 a 31"}</option><option value={"all"}>{"Mês completo (somente totais gerais)"}</option></select></label>
                <label>{"Vendedor "}<select id={"salesRankTvMetricSeller"} required><option value={""}>{"Selecione o vendedor"}</option></select></label>
                <label>{"Propostas geradas "}<input id={"salesRankTvMetricProposals"} type={"number"} min={"0"} step={"1"} placeholder={"0"} /></label>
                <label>{"Vendas fechadas "}<input id={"salesRankTvMetricSales"} type={"number"} min={"0"} step={"1"} placeholder={"0"} /></label>
                <label>{"Taxa de conversão "}<input id={"salesRankTvMetricConversion"} type={"text"} placeholder={"0,00%"} readOnly /></label>
                <label>{"Faturamento (R$) "}<input id={"salesRankTvMetricRevenue"} type={"number"} min={"0"} step={"0.01"} placeholder={"0,00"} /></label>
                <div className={"form-actions full"}><button className={"primary-btn"} type={"submit"}>{"Adicionar aos dados da TV"}</button></div>
              </form>
              <div id={"salesRankTvMetricsList"} className={"sales-rank-tv-metrics-list"}></div>
            </section>
            <div className={"sales-rank-list"} id={"salesRankList"}></div>
          </section>
        </div>
      </div>
    </section>
  );
}
