import React from 'react';
import './CustosProjetos.css';

export default function CustosProjetosPage() {
  return (
    <section className="view" id="custosprojetos">
      <div className="project-cost-hero">
        <div>
          <span className="project-cost-eyebrow">Financeiro</span>
          <h1>Custos do Projeto</h1>
          <p>Controle completo do orçamento, notas fiscais, gastos cadastrados e custos realizados de cada projeto.</p>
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
              <h2>Projetos</h2>
              <small className="muted">Clique em um projeto para abrir o detalhamento dos custos.</small>
            </div>
            <span id="projectCostFinanceCount">0 projetos</span>
          </div>
          <div className="project-cost-card-grid" id="projectCostFinanceCards"></div>
        </section>

        <aside className="panel project-cost-expense-panel">
          <div className="panel-head">
            <div>
              <h2>Cadastrar gasto</h2>
              <small className="muted">O gasto entra no A Pagar e fica vinculado ao projeto selecionado.</small>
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
            <h3>Notas fiscais vinculadas</h3>
            <div className="project-cost-entry-list" id="projectCostFinanceInvoices"></div>
          </div>
        </div>
      </section>
    </section>
  );
}
