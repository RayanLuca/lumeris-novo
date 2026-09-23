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
          <p>Caixa, contas, orçamento, custos, notas fiscais e resultado dos projetos reunidos em uma única tela.</p>
        </div>
        <div className="financial-control-filters">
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
              <option value="saudavel">Dentro do orçamento</option>
              <option value="atencao">Atenção</option>
              <option value="estourado">Acima do orçamento</option>
              <option value="sem_orcamento">Sem orçamento inicial</option>
            </select>
          </label>
        </div>
      </div>

      <div className="financial-control-kpis" id="financeControlKpis"></div>

      <div className="financial-control-action-grid">
        <article className="financial-action-card primary-action">
          <div>
            <span className="financial-action-eyebrow">Lançamento rápido</span>
            <h2>Cadastrar gasto</h2>
            <p>Registre um gasto e vincule diretamente ao projeto. O lançamento entra em A Pagar e sincroniza com os demais usuários.</p>
          </div>
          <button type="button" className="primary-btn" id="financeControlNewExpenseBtn">Cadastrar gasto</button>
        </article>
        <article className="financial-action-card">
          <div>
            <span className="financial-action-eyebrow">Financeiro por projeto</span>
            <h2>Abrir detalhamento</h2>
            <p>Clique em qualquer card de projeto. O detalhamento completo será aberto em uma nova aba do navegador.</p>
          </div>
        </article>
      </div>

      <div className="financial-control-main-grid">
        <section className="panel financial-control-projects">
          <div className="panel-head financial-control-section-head">
            <div>
              <h2>Saúde financeira dos projetos em aberto</h2>
              <small className="muted">Orçamento, custo realizado e desvio. Abra qualquer projeto para ver A Receber, A Pagar e todos os vínculos financeiros.</small>
            </div>
            <span className="financial-control-count" id="financeControlProjectCount">0 projetos</span>
          </div>
          <div className="financial-project-grid" id="financeControlProjectCards"></div>
        </section>

        <aside className="financial-control-side">
          <section className="panel">
            <div className="panel-head">
              <div>
                <h2>Fluxo de caixa</h2>
                <small className="muted">Entradas e saídas realizadas por bancos, baixas financeiras e notas fiscais, sem dupla contagem.</small>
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
            <small className="muted">Contrato, orçamento, custo realizado, recebimentos, pagamentos e resultado.</small>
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

      <div className="financial-cost-divider">
        <div>
          <span className="financial-control-eyebrow">Detalhamento operacional</span>
          <h2>Custos por projeto</h2>
          <p>Cadastre gastos e acompanhe notas fiscais, saídas bancárias, materiais e uso do orçamento sem sair do Controle Financeiro.</p>
        </div>
        <div className="project-cost-filters">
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
              <option value="saudavel">Dentro do orçamento</option>
              <option value="atencao">Atenção</option>
              <option value="estourado">Acima do orçamento</option>
              <option value="sem_orcamento">Sem orçamento</option>
            </select>
          </label>
        </div>
      </div>

      <div className="project-cost-kpis" id="projectCostFinanceKpis"></div>

      <div className="project-cost-layout">
        <section className="panel">
          <div className="panel-head">
            <div>
              <h2>Financeiro por projeto</h2>
              <small className="muted">Clique no card inteiro para abrir, em uma nova aba, A Receber, A Pagar, gastos, notas fiscais, banco, estoque e todo o histórico financeiro.</small>
            </div>
            <span id="projectCostFinanceCount">0 projetos</span>
          </div>
          <div className="project-cost-card-grid" id="projectCostFinanceCards"></div>
        </section>

        <aside className="panel project-cost-expense-panel" id="projectCostExpenseCard">
          <div className="panel-head">
            <div>
              <h2>Cadastrar gasto</h2>
              <small className="muted">O lançamento entra no A Pagar e fica vinculado ao projeto selecionado.</small>
            </div>
          </div>
          <form id="projectCostExpenseForm" className="project-cost-expense-form">
            <label>
              Projeto
              <select id="projectCostExpenseProject" required></select>
            </label>
            <label>
              Fornecedor
              <select id="projectCostExpenseSupplier"></select>
            </label>
            <label>
              Descrição
              <input id="projectCostExpenseDescription" required maxLength="180" placeholder="Ex.: aluguel de plataforma" />
            </label>
            <label>
              Categoria
              <input id="projectCostExpenseCategory" maxLength="100" placeholder="Ex.: instalação, transporte, material" />
            </label>
            <div className="project-cost-expense-grid">
              <label>
                Valor
                <input id="projectCostExpenseAmount" type="number" min="0.01" step="0.01" required />
              </label>
              <label>
                Vencimento
                <input id="projectCostExpenseDueDate" type="date" required />
              </label>
            </div>
            <div className="project-cost-expense-grid">
              <label>
                Situação
                <select id="projectCostExpenseStatus">
                  <option value="aberto">Em aberto</option>
                  <option value="pago">Pago</option>
                </select>
              </label>
              <label>
                Data do pagamento
                <input id="projectCostExpensePaidDate" type="date" />
              </label>
            </div>
            <label>
              Observações
              <textarea id="projectCostExpenseNotes" rows="3" maxLength="300"></textarea>
            </label>
            <button className="primary-btn" type="submit">Registrar gasto do projeto</button>
          </form>
        </aside>
      </div>

      <section className="panel project-cost-detail-panel">
        <div className="panel-head">
          <div>
            <h2 id="projectCostFinanceDetailTitle">Detalhamento do projeto</h2>
            <small className="muted" id="projectCostFinanceDetailSubtitle">Selecione um projeto para visualizar os custos.</small>
          </div>
        </div>
        <div className="project-cost-detail-kpis" id="projectCostFinanceDetailKpis"></div>
        <div className="project-cost-detail-grid">
          <div>
            <h3>Gastos e movimentações</h3>
            <div className="project-cost-entry-list" id="projectCostFinanceEntries"></div>
          </div>
          <div>
            <h3>Notas fiscais e saídas bancárias</h3>
            <div className="project-cost-entry-list" id="projectCostFinanceInvoices"></div>
          </div>
        </div>
      </section>
    </section>
  );
}
