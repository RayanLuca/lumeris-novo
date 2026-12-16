import React from 'react';
import './FinanceiroGeral.css';
import './CustosProjetos.css';

export default function FinanceiroGeralPage() {
  return (
    <section className="view" id="financeirogeral">
      <div className="financial-control-hero">
        <div>
          <span className="financial-control-eyebrow">Central financeira</span>
          <h1>Controle financeiro e custos dos projetos</h1>
          <p>Saldo bancário, fluxo de caixa, contas e todos os custos dos projetos em uma única tela.</p>
        </div>
        <div className="financial-control-filters">
          <label>
            Empresa
            <select id="financeControlCompany" defaultValue="todos" aria-label="Filtrar controle financeiro por empresa">
              <option value="todos">Lumeris + Iluminar</option>
              <option value="lumeris">Somente Lumeris</option>
              <option value="iluminar">Somente Iluminar</option>
            </select>
          </label>
          <label>
            Período
            <select id="financeControlPeriod" defaultValue="mes_atual">
              <option value="mes_atual">Mês atual</option>
              <option value="ano_atual">Ano atual</option>
              <option value="todos">Todo o histórico</option>
            </select>
          </label>
          <label>
            Projeto
            <select id="financeControlProject">
              <option value="todos">Todos os projetos em aberto</option>
            </select>
          </label>
          <label>
            Situação de orçamento
            <select id="financeControlBudgetStatus" defaultValue="todos">
              <option value="todos">Todas</option>
              <option value="saudavel">Dentro do limite de custos</option>
              <option value="atencao">Próximo ao limite de custos</option>
              <option value="maximo">Custo máximo atingido</option>
              <option value="estourado">Ultrapassou o orçamento</option>
              <option value="sem_orcamento">Sem valor do projeto</option>
            </select>
          </label>
        </div>
      </div>

      <div className="financial-control-kpis" id="financeControlKpis"></div>

      <div className="financial-control-main-grid financial-control-main-grid-no-project-card">
        <section className="panel financial-control-projects financial-control-project-costs">
          <div className="panel-head financial-control-section-head">
            <div>
              <h2>Custos dos projetos</h2>
              <small className="muted">Mesma visão detalhada da antiga tela de Custos do Projeto, agora integrada ao financeiro.</small>
            </div>
            <span className="financial-control-count" id="projectCostFinanceCount">0 projetos</span>
          </div>

          <div className="project-cost-filters project-cost-filters-inline">
            <label className="project-cost-name-search">
              Buscar projeto
              <input id="projectCostFinanceSearch" type="search" placeholder="Digite o nome completo do projeto" autoComplete="off" />
            </label>
            <label>
              Projeto
              <select id="projectCostFinanceProject">
                <option value="todos">Todos os projetos</option>
              </select>
            </label>
            <label>
              Situação
              <select id="projectCostFinanceStatus">
                <option value="todos">Todas</option>
                <option value="saudavel">Dentro do limite de custos</option>
                <option value="atencao">Próximo ao limite de custos</option>
                <option value="maximo">Custo máximo atingido</option>
                <option value="estourado">Ultrapassou o orçamento</option>
                <option value="sem_orcamento">Sem valor do projeto</option>
              </select>
            </label>
          </div>

          <div className="project-cost-kpis" id="projectCostFinanceKpis"></div>
          <div className="project-cost-card-grid" id="projectCostFinanceCards"></div>
          <div id="financeControlMaterialChecklist"></div>
        </section>

        <aside className="financial-control-side">
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2>Fluxo de caixa</h2>
                <small className="muted">Entradas e saídas realizadas, sem dupla contagem entre banco, baixas e notas fiscais.</small>
              </div>
            </div>
            <div className="financial-cash-summary" id="financeControlCashSummary"></div>
            <div className="financial-cash-months" id="financeControlCashMonths"></div>
          </section>

          <section className="panel">
            <div className="panel-head">
              <div>
                <h2>Alertas financeiros</h2>
                <small className="muted">Pontos que precisam de atenção da equipe financeira.</small>
              </div>
            </div>
            <div className="financial-alert-list" id="financeControlAlerts"></div>
          </section>
        </aside>
      </div>

      <section className="panel financial-control-table-panel">
        <div className="panel-head">
          <div>
            <h2>Resumo consolidado dos projetos em aberto</h2>
            <small className="muted">Contrato, orçamento, custo realizado, saldo, recebimentos, pagamentos e resultado.</small>
          </div>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Projeto</th>
                <th>Cliente</th>
                <th>Status</th>
                <th className="money">Contratado</th>
                <th className="money">Orçamento</th>
                <th className="money">Custo realizado</th>
                <th className="money">Desvio</th>
                <th>Uso do orçamento</th>
                <th className="money">Recebido</th>
                <th className="money">A receber</th>
                <th className="money">A pagar</th>
                <th>Resultado</th>
              </tr>
            </thead>
            <tbody id="financeControlProjectTable"></tbody>
          </table>
        </div>
      </section>
    </section>
  );
}
