import React from 'react';
import './ContasFinanceiras.css';

export default function ContasFinanceirasPage() {
  return (
    <section className="view" id="contasfinanceiras">
      <section className="financial-accounts-hero">
        <div>
          <span className="eyebrow">Financeiro operacional</span>
          <h2>Contas a receber e a pagar</h2>
          <p>Visualize cobranças e compromissos em uma única tela, com vínculo direto aos projetos.</p>
        </div>
        <div className="financial-accounts-actions">
          <button className="primary-btn" type="button" data-new-finance-transaction="receber">+ Conta a receber</button>
          <button className="secondary-btn" type="button" data-new-finance-transaction="pagar">+ Conta a pagar</button>
        </div>
      </section>

      <div className="financial-accounts-kpis" id="financialAccountsKpis">
        <article><span>A receber em aberto</span><strong>R$ 0,00</strong><small>Carregando...</small></article>
        <article><span>A pagar em aberto</span><strong>R$ 0,00</strong><small>Carregando...</small></article>
        <article><span>Recebimentos vencidos</span><strong>R$ 0,00</strong><small>Carregando...</small></article>
        <article><span>Pagamentos vencidos</span><strong>R$ 0,00</strong><small>Carregando...</small></article>
      </div>

      <div className="financial-accounts-columns">
        <section className="panel financial-account-panel">
          <div className="financial-account-panel-head">
            <div>
              <span className="financial-account-type income">Entrada</span>
              <h2>Contas a receber</h2>
            </div>
            <strong className="toolbar-total" id="receberTotal">Total: R$ 0,00</strong>
          </div>
          <div className="financial-account-toolbar">
            <input id="receberSearch" type="search" placeholder="Cliente, descrição ou categoria" />
            <select id="receberCompanyFilter" aria-label="Empresa das contas a receber">
              <option value="todos">Todas as empresas</option>
              <option value="lumeris">Lumeris</option>
              <option value="iluminar">Iluminar</option>
            </select>
            <select id="receberStatus">
              <option value="todos">Todos</option>
              <option value="aberto">Em aberto</option>
              <option value="recebido">Recebido</option>
              <option value="vencido">Vencido</option>
            </select>
            <select id="receberPeriodMode" aria-label="Período das contas a receber">
              <option value="mes_atual">Mês atual</option>
              <option value="ano">Ano</option>
              <option value="periodo">Período</option>
              <option value="todos">Todos</option>
            </select>
            <select id="receberYear" className="toolbar-year hidden" aria-label="Ano das contas a receber"></select>
            <label className="toolbar-period hidden" data-transaction-custom-period="receber">De <input id="receberPeriodStart" type="date" /></label>
            <label className="toolbar-period hidden" data-transaction-custom-period="receber">Até <input id="receberPeriodEnd" type="date" /></label>
            <button className="secondary-btn" data-export-csv="receber" type="button">CSV</button>
          </div>
          <div className="table-wrap financial-account-table">
            <table>
              <thead><tr>
                <th>Vencimento</th><th>Cliente</th><th>Descrição</th><th>Parcela</th>
                <th>Categoria</th><th>Status</th><th className="money">Valor</th><th>Ações</th>
              </tr></thead>
              <tbody id="receberTable"></tbody>
            </table>
          </div>
        </section>

        <section className="panel financial-account-panel">
          <div className="financial-account-panel-head">
            <div>
              <span className="financial-account-type expense">Saída</span>
              <h2>Contas a pagar</h2>
            </div>
            <strong className="toolbar-total" id="pagarTotal">Total: R$ 0,00</strong>
          </div>
          <div className="financial-account-toolbar">
            <input id="pagarSearch" type="search" placeholder="Fornecedor, descrição ou categoria" />
            <select id="pagarCompanyFilter" aria-label="Empresa das contas a pagar">
              <option value="todos">Todas as empresas</option>
              <option value="lumeris">Lumeris</option>
              <option value="iluminar">Iluminar</option>
            </select>
            <select id="pagarStatus">
              <option value="todos">Todos</option>
              <option value="aberto">Em aberto</option>
              <option value="pago">Pago</option>
              <option value="vencido">Vencido</option>
            </select>
            <select id="pagarPeriodMode" defaultValue="todos" aria-label="Período das contas a pagar">
              <option value="mes_atual">Mês atual</option>
              <option value="ano">Ano</option>
              <option value="periodo">Período</option>
              <option value="todos">Todos</option>
            </select>
            <select id="pagarYear" className="toolbar-year hidden" aria-label="Ano das contas a pagar"></select>
            <label className="toolbar-period hidden" data-transaction-custom-period="pagar">De <input id="pagarPeriodStart" type="date" /></label>
            <label className="toolbar-period hidden" data-transaction-custom-period="pagar">Até <input id="pagarPeriodEnd" type="date" /></label>
            <button className="secondary-btn" data-export-csv="pagar" type="button">CSV</button>
          </div>
          <div className="table-wrap financial-account-table">
            <table>
              <thead><tr>
                <th>Vencimento</th><th>Fornecedor</th><th>Descrição</th><th>Categoria</th>
                <th>Status</th><th className="money">Valor</th><th>Ações</th>
              </tr></thead>
              <tbody id="pagarTable"></tbody>
            </table>
          </div>
        </section>
      </div>
    </section>
  );
}
