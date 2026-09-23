import React from 'react';
import './FinanceiroGeral.css';

export default function FinanceiroGeralPage() {
  return (
    <section className="view" id="financeirogeral">
      <div className="financial-control-hero">
        <div>
          <span className="financial-control-eyebrow">Central financeira</span>
          <h1>Controle geral financeiro</h1>
          <p>Caixa, contas, orçamento e resultado dos projetos em uma única visão.</p>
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
      <section className="panel financial-conta-azul-strip" id="financeControlContaAzulPanel">
        <div className="panel-head"><div><h2>Conta Azul</h2><small className="muted">Visão externa sincronizada, separada para evitar dupla contagem.</small></div><button className="ghost-btn" id="financeControlContaAzulSyncBtn" type="button">Atualizar Conta Azul</button></div>
        <div className="financial-conta-azul-summary" id="financeControlContaAzulSummary"></div>
      </section>

      <div className="financial-control-main-grid">
        <section className="panel financial-control-projects">
          <div className="panel-head financial-control-section-head">
            <div>
              <h2>Orçamento x custo real por projeto</h2>
              <small className="muted">Acompanhe imediatamente quais obras estão dentro ou fora do custo previsto.</small>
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
                <small className="muted">Todas as entradas e saídas realizadas: bancos, baixas financeiras e notas fiscais, sem duplicar vínculos.</small>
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
            <small className="muted">Contrato, orçamento, custo realizado, saldo e margem.</small>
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
