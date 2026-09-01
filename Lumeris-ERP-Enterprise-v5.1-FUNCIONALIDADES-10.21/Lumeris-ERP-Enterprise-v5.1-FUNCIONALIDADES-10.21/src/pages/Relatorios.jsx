import React from 'react';
import './Relatorios.css';

export default function RelatoriosPage() {
  return (
    <section className={"view"} id={"relatorios"}>
      <div className={"toolbar report-toolbar"}>
        <label>
          {"Data inicial "}
          <input id={"reportStart"} type={"date"} />
        </label>
        <label>
          {"Data final "}
          <input id={"reportEnd"} type={"date"} />
        </label>
        <label>
          {"Base do DRE "}
          <select id={"dreBasis"}>
            <option value={"competencia"}>
              {"Competência"}
            </option>
            <option value={"caixa"}>
              {"Caixa"}
            </option>
          </select>
        </label>
        <button className={"secondary-btn"} id={"applyCurrentMonth"} type={"button"}>
          {"Mês atual"}
        </button>
      </div>
      <div className={"kpi-grid report-kpis"}>
        <article className={"kpi"}>
          <span>
            {"Receitas no período"}
          </span>
          <strong id={"reportReceitas"}>
            {"R$ 0,00"}
          </strong>
          <small>
            {"Contas a receber no filtro"}
          </small>
        </article>
        <article className={"kpi"}>
          <span>
            {"Despesas no período"}
          </span>
          <strong id={"reportDespesas"}>
            {"R$ 0,00"}
          </strong>
          <small>
            {"Contas a pagar no filtro"}
          </small>
        </article>
        <article className={"kpi"}>
          <span>
            {"Resultado DRE"}
          </span>
          <strong id={"dreResultado"}>
            {"R$ 0,00"}
          </strong>
          <small>
            {"Receitas menos despesas"}
          </small>
        </article>
        <article className={"kpi"}>
          <span>
            {"Margem líquida"}
          </span>
          <strong id={"dreMargem"}>
            {"0,0%"}
          </strong>
          <small>
            {"Resultado sobre receitas"}
          </small>
        </article>
      </div>
      <div className={"report-grid"}>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"DRE gerencial"}
            </h2>
            <button className={"secondary-btn"} data-export-report={"dre"} type={"button"}>
              {"Exportar DRE"}
            </button>
          </div>
          <div id={"dreReport"} className={"dre-list"}></div>
        </section>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Receber por período"}
            </h2>
            <button className={"secondary-btn"} data-export-report={"receber-periodo"} type={"button"}>
              {"Exportar CSV"}
            </button>
          </div>
          <div id={"receberPeriodReport"} className={"report-list"}></div>
        </section>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Pagar por período"}
            </h2>
            <button className={"secondary-btn"} data-export-report={"pagar-periodo"} type={"button"}>
              {"Exportar CSV"}
            </button>
          </div>
          <div id={"pagarPeriodReport"} className={"report-list"}></div>
        </section>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Resumo por categoria"}
            </h2>
            <select id={"categoryReportType"}>
              <option value={"receber"}>
                {"Receitas"}
              </option>
              <option value={"pagar"}>
                {"Despesas"}
              </option>
            </select>
          </div>
          <div id={"categoryReport"} className={"report-list"}></div>
        </section>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Inadimplência e vencidos"}
            </h2>
          </div>
          <div id={"overdueReport"} className={"report-list"}></div>
        </section>
      </div>
      <div className={"report-grid"}>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Faturamento por NF"}
            </h2>
          </div>
          <div id={"invoiceBillingReport"} className={"report-list"}></div>
        </section>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"NF de despesa recebidas"}
            </h2>
          </div>
          <div id={"invoiceExpenseReport"} className={"report-list"}></div>
        </section>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Despesas sem NF vinculada"}
            </h2>
          </div>
          <div id={"expenseNoInvoiceReport"} className={"report-list"}></div>
        </section>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Contas pagas sem NF"}
            </h2>
          </div>
          <div id={"paidNoInvoiceReport"} className={"report-list"}></div>
        </section>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Contas a receber sem NF emitida"}
            </h2>
          </div>
          <div id={"receivableNoInvoiceReport"} className={"report-list"}></div>
        </section>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Faturamento por projeto"}
            </h2>
          </div>
          <div id={"invoiceByProjectReport"} className={"report-list"}></div>
        </section>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Faturamento por cliente"}
            </h2>
          </div>
          <div id={"invoiceByClientReport"} className={"report-list"}></div>
        </section>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Despesas com NF por fornecedor"}
            </h2>
          </div>
          <div id={"invoiceBySupplierReport"} className={"report-list"}></div>
        </section>
        <section className={"panel full-panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Diferença entre valor financeiro e valor contábil"}
            </h2>
          </div>
          <div className={"table-wrap compact-table"}>
            <table>
              <thead>
                <tr>
                  <th>
                    {"NF"}
                  </th>
                  <th>
                    {"Vínculo"}
                  </th>
                  <th className={"money"}>
                    {"Valor contábil"}
                  </th>
                  <th className={"money"}>
                    {"Valor financeiro"}
                  </th>
                  <th className={"money"}>
                    {"Diferença"}
                  </th>
                </tr>
              </thead>
              <tbody id={"invoiceDivergenceReport"}></tbody>
            </table>
          </div>
        </section>
      </div>
    </section>
  );
}
