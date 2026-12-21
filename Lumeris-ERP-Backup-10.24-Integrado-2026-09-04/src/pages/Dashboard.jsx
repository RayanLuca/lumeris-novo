import React from 'react';
import './Dashboard.css';

export default function DashboardPage() {
  return (
    <section className={"view active"} id={"dashboard"}>
      <section className={"panel management-area management-sales"} id={"dashboardSalesManagement"}>
        <div className={"management-area-head"}>
          <div>
            <span className={"management-step"}>
              {"1 · Comercial"}
            </span>
            <h2>
              {"Metas e resultados de vendas"}
            </h2>
            <p>
              {"Visão do mês e do desempenho de cada dezena, com o detalhamento por vendedor."}
            </p>
          </div>
          <div className={"management-area-actions"}>
            <span className={"management-period"} id={"dashboardSalesPeriod"}></span>
            <button className={"secondary-btn"} type={"button"} data-dashboard-view={"v2-rankvendas"}>
              {"Abrir Rank Vendas"}
            </button>
          </div>
        </div>
        <div className={"management-sales-grid"}>
          <article className={"management-goal-hero"}>
            <span>
              {"Meta mensal da equipe"}
            </span>
            <strong id={"dashboardSalesGoal"}>
              {"R$ 0,00"}
            </strong>
            <div className={"management-goal-result"}>
              <div>
                <small>
                  {"Realizado"}
                </small>
                <b id={"dashboardSalesResult"}>
                  {"R$ 0,00"}
                </b>
              </div>
              <div>
                <small>
                  {"Atingimento"}
                </small>
                <b id={"dashboardSalesPercentage"}>
                  {"0,0%"}
                </b>
              </div>
            </div>
            <div className={"management-progress"}>
              <i id={"dashboardSalesProgress"}></i>
            </div>
            <small id={"dashboardSalesGap"}>
              {"Defina a meta mensal no Rank Vendas."}
            </small>
          </article>
          <div className={"management-decades"} id={"dashboardSalesDecades"}></div>
        </div>
        <section className={"management-year-chart-panel"} aria-labelledby={"dashboardSalesYearTitle"}>
          <div className={"management-year-chart-head"}>
            <div>
              <span className={"management-step"}>{"Visão anual"}</span>
              <h3 id={"dashboardSalesYearTitle"}>{"Evolução das vendas no ano"}</h3>
              <small className={"muted"} id={"dashboardSalesYearDescription"}>{"Faturamento mensal comparado à meta de cada mês."}</small>
            </div>
            <div className={"management-year-summary"} id={"dashboardSalesYearSummary"} aria-live={"polite"}></div>
          </div>
          <div className={"management-year-legend"} aria-label={"Legenda do gráfico"}>
            <span><i className={"sales-legend-bar"}></i>{"Faturado"}</span>
            <span><i className={"sales-legend-target"}></i>{"Meta do mês"}</span>
          </div>
          <div className={"management-year-chart"} id={"dashboardSalesYearChart"} role={"img"} aria-label={"Gráfico anual de faturamento por mês"}></div>
        </section>
        <div className={"management-subhead"}>
          <div>
            <h3>
              {"Contribuição por vendedor"}
            </h3>
            <small className={"muted"}>
              {"Resultados divididos por dezena e comparados com a meta individual."}
            </small>
          </div>
        </div>
        <div className={"management-seller-table"} id={"dashboardSalesSellers"}></div>
        <div className={"management-subhead"}><div><h3>{"Propostas geradas no mês"}</h3><small className={"muted"}>{"Quantidade por responsável comercial."}</small></div><strong id={"dashboardProposalTotal"}>{"0"}</strong></div>
        <div className={"management-seller-table"} id={"dashboardProposalSellers"}></div>
        <div className={"management-flow"} aria-label={"Relação entre as áreas do processo"}>
          <article>
            <span>
              {"Vendas no mês"}
            </span>
            <strong id={"dashboardFlowSales"}>
              {"0"}
            </strong>
            <small>
              {"negócios registrados"}
            </small>
          </article>
          <i aria-hidden={"true"}>
            {"→"}
          </i>
          <article>
            <span>
              {"Protocolos abertos"}
            </span>
            <strong id={"dashboardFlowProtocols"}>
              {"0"}
            </strong>
            <small>
              {"tramitações pendentes"}
            </small>
          </article>
          <i aria-hidden={"true"}>
            {"→"}
          </i>
          <article>
            <span>{"Itens em estoque"}</span>
            <strong id={"dashboardFlowStock"}>{"0"}</strong>
            <small>{"itens ativos cadastrados"}</small>
          </article>
          <i aria-hidden={"true"}>{"→"}</i>
          <article>
            <span>
              {"Instalações pendentes"}
            </span>
            <strong id={"dashboardFlowInstallations"}>
              {"0"}
            </strong>
            <small>
              {"serviços a executar"}
            </small>
          </article>
          <i aria-hidden={"true"}>
            {"→"}
          </i>
          <article>
            <span>
              {"A receber"}
            </span>
            <strong id={"dashboardFlowReceivables"}>
              {"R$ 0,00"}
            </strong>
            <small>
              {"saldo financeiro aberto"}
            </small>
          </article>
        </div>
      </section>
      <section className={"panel management-area management-protocols"} id={"dashboardProtocolManagement"}>
        <div className={"management-area-head"}>
          <div>
            <span className={"management-step"}>
              {"2 · Protocolos"}
            </span>
            <h2>
              {"Protocolos e liberações"}
            </h2>
            <p>
              {"Gargalos de concessionária e documentos que impactam a liberação dos projetos."}
            </p>
          </div>
          <button className={"secondary-btn"} type={"button"} data-dashboard-view={"protocolos"}>
            {"Abrir Central de Protocolos"}
          </button>
        </div>
        <div className={"management-kpi-grid"} id={"dashboardProtocolKpis"}></div>
        <div className={"management-status-layout"}>
          <div>
            <div className={"management-subhead"}>
              <h3>
                {"Distribuição dos protocolos em aberto"}
              </h3>
            </div>
            <div className={"management-status-bars"} id={"dashboardProtocolStatuses"}></div>
          </div>
          <article className={"management-focus-card"} id={"dashboardProtocolFocus"}></article>
        </div>
      </section>
      <section className={"panel management-area management-stock"} id={"dashboardStockManagement"}>
        <div className={"management-area-head"}>
          <div><span className={"management-step"}>{"3 · Estoque"}</span><h2>{"Estoque e reposição"}</h2><p>{"Valor imobilizado, níveis mínimos e movimentações que exigem ação."}</p></div>
          <div className={"management-area-actions"}><span className={"management-period"} id={"dashboardStockPeriod"}></span><button className={"secondary-btn"} type={"button"} data-dashboard-view={"estoque"}>{"Abrir Estoque"}</button></div>
        </div>
        <div className={"management-kpi-grid management-stock-kpis"} id={"dashboardStockKpis"}></div>
        <div className={"management-status-layout"}>
          <div><div className={"management-subhead"}><h3>{"Distribuição por situação"}</h3></div><div className={"management-status-bars"} id={"dashboardStockStatuses"}></div></div>
          <article className={"management-focus-card"} id={"dashboardStockFocus"}></article>
        </div>
      </section>
      <section className={"panel management-area management-installations"} id={"dashboardInstallationManagement"}>
        <div className={"management-area-head"}>
          <div>
            <span className={"management-step"}>
              {"4 · Operação"}
            </span>
            <h2>
              {"Instalações e execução"}
            </h2>
            <p>
              {"Capacidade operacional, serviços sem programação e entregas que exigem ação."}
            </p>
          </div>
          <button className={"secondary-btn"} type={"button"} data-dashboard-view={"instalacoes"}>
            {"Abrir Instalações"}
          </button>
        </div>
        <div className={"management-kpi-grid"} id={"dashboardInstallationKpis"}></div>
        <div className={"management-status-layout"}>
          <div>
            <div className={"management-subhead"}>
              <h3>
                {"Fila operacional por situação"}
              </h3>
            </div>
            <div className={"management-status-bars"} id={"dashboardInstallationStatuses"}></div>
          </div>
          <article className={"management-focus-card"} id={"dashboardInstallationFocus"}></article>
        </div>
      </section>
      <section className={"panel management-area management-finance"} id={"dashboardFinanceManagement"}>
        <div className={"management-area-head"}>
          <div>
            <span className={"management-step"}>
              {"5 · Financeiro"}
            </span>
            <h2>
              {"Indicadores financeiros"}
            </h2>
            <p>
              {"Alterne entre a visão de caixa atual e o acompanhamento dos status dos projetos financeiros."}
            </p>
          </div>
          <button className={"secondary-btn"} type={"button"} data-dashboard-view={"receber"}>
            {"Abrir Contas a Receber"}
          </button>
        </div>
        <div className={"dashboard-finance-view-switch"} role={"group"} aria-label={"Visualização da seção Financeiro"}>
          <button className={"secondary-btn is-active"} type={"button"} data-dashboard-finance-mode={"caixa"} aria-pressed={"true"}>
            {"Dados atuais"}
          </button>
          <button className={"secondary-btn"} type={"button"} data-dashboard-finance-mode={"status"} aria-pressed={"false"}>
            {"Status Financeiro"}
          </button>
        </div>
        <div id={"dashboardFinanceCurrentView"} className={"dashboard-finance-view"}>
        <div className={"kpi-grid dashboard-kpis"}>
          <article className={"kpi"}>
            <span>
              {"A receber em aberto"}
            </span>
            <strong id={"kpiReceberAberto"}>
              {"R$ 0,00"}
            </strong>
            <small id={"kpiReceberVencido"}>
              {"R$ 0,00 vencido"}
            </small>
          </article>
          <article className={"kpi"}>
            <span>
              {"A pagar em aberto"}
            </span>
            <strong id={"kpiPagarAberto"}>
              {"R$ 0,00"}
            </strong>
            <small id={"kpiPagarVencido"}>
              {"R$ 0,00 vencido"}
            </small>
          </article>
          <article className={"kpi kpi-danger"}>
            <span>
              {"A receber vencido"}
            </span>
            <strong id={"kpiReceberVencidoCard"}>
              {"R$ 0,00"}
            </strong>
            <small id={"kpiReceberVencidoCount"}>
              {"0 lançamento(s) vencido(s)"}
            </small>
          </article>
          <article className={"kpi"}>
            <span>
              {"Saldo previsto"}
            </span>
            <strong id={"kpiSaldoPrevisto"}>
              {"R$ 0,00"}
            </strong>
            <small>
              {"Recebimentos menos pagamentos abertos"}
            </small>
          </article>
          <article className={"kpi"}>
            <span>
              {"Resultado do mês"}
            </span>
            <strong id={"kpiRealizadoMes"}>
              {"R$ 0,00"}
            </strong>
            <small>
              {"Entradas menos saídas baixadas"}
            </small>
          </article>
        </div>
        <div className={"management-finance-grid"}>
          <section className={"management-inner-panel bank-balances-panel"}>
            <div className={"panel-head"}>
              <div>
                <h3>
                  {"Saldos bancários"}
                </h3>
                <small className={"muted"}>
                  {"Saldo mais atual conforme OFX importado"}
                </small>
              </div>
            </div>
            <div className={"bank-balance-list"} id={"bankBalanceList"}></div>
          </section>
          <section className={"management-inner-panel"}>
            <div className={"panel-head"}>
              <h3>
                {"Próximos vencimentos"}
              </h3>
            </div>
            <div className={"mini-list"} id={"upcomingList"}></div>
          </section>
        </div>
        <section className={"management-inner-panel management-cashflow-panel"}>
          <div className={"panel-head"}>
            <h3>
              {"Fluxo dos próximos 6 meses"}
            </h3>
          </div>
          <div className={"bars"} id={"cashflowBars"}></div>
        </section>
        <div className={"management-subhead"}>
          <h3>
            {"Notas fiscais e despesas do mês"}
          </h3>
        </div>
        <div className={"kpi-grid invoice-kpis management-invoice-kpis"}>
          <article className={"kpi"}>
            <span>
              {"Faturado no mês (NF)"}
            </span>
            <strong id={"kpiInvoiceMonthTotal"}>
              {"R$ 0,00"}
            </strong>
          </article>
          <article className={"kpi"}>
            <span>
              {"Faturado em serviço"}
            </span>
            <strong id={"kpiInvoiceServiceTotal"}>
              {"R$ 0,00"}
            </strong>
          </article>
          <article className={"kpi"}>
            <span>
              {"Faturado em material/produto"}
            </span>
            <strong id={"kpiInvoiceMaterialTotal"}>
              {"R$ 0,00"}
            </strong>
          </article>
          <article className={"kpi"}>
            <span>
              {"Despesas com NF (mês)"}
            </span>
            <strong id={"kpiInvoiceExpenseTotal"}>
              {"R$ 0,00"}
            </strong>
          </article>
          <article className={"kpi"}>
            <span>
              {"Despesas sem NF (mês)"}
            </span>
            <strong id={"kpiExpenseNoInvoice"}>
              {"R$ 0,00"}
            </strong>
          </article>
          <article className={"kpi"}>
            <span>
              {"NF emitidas ainda não recebidas"}
            </span>
            <strong id={"kpiInvoiceIssuedPending"}>
              {"R$ 0,00"}
            </strong>
          </article>
          <article className={"kpi"}>
            <span>
              {"NF recebidas ainda não pagas"}
            </span>
            <strong id={"kpiInvoiceReceivedPending"}>
              {"R$ 0,00"}
            </strong>
          </article>
        </div>
        </div>
        <div id={"dashboardFinanceStatusView"} className={"dashboard-finance-view"} hidden aria-labelledby={"dashboardFinanceStatusTitle"}>
          <div className={"dashboard-finance-status-heading"}>
            <div>
              <h3 id={"dashboardFinanceStatusTitle"}>{"Indicadores do Status Financeiro"}</h3>
              <p>{"Os mesmos critérios de cálculo utilizados na tela Status Financeiro."}</p>
            </div>
            <button className={"secondary-btn"} type={"button"} data-dashboard-view={"statusfinanceiro"}>
              {"Abrir Status Financeiro"}
            </button>
          </div>
          <div className={"kpi-grid financial-status-kpi-grid dashboard-financial-status-kpis"} id={"dashboardFinancialStatusKpis"}></div>
          <small className={"muted financial-status-filter-note"} id={"dashboardFinancialStatusPeriodNote"}></small>
        </div>
      </section>
    </section>
  );
}
