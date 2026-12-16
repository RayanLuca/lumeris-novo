import React from 'react';
import './DetalheCustosProjeto.css';
import './CustosProjetos.css';
export default function DetalheCustosProjetoPage(){return(
<section className="view" id="detalhecustoprojeto">
 <div className="project-cost-full-hero">
  <div><span>Financeiro · Custos do Projeto</span><h1 id="projectCostFullTitle">Detalhes do custo do projeto</h1><p id="projectCostFullSubtitle">Selecione um projeto na tela anterior.</p></div>
  <button className="secondary-btn" id="projectCostFullBack" type="button">← Voltar para o controle financeiro</button>
 </div>
 <div className="project-cost-full-kpis" id="projectCostFullKpis"></div>

 <section className="panel project-financial-box received-payments-box"><div className="panel-head"><div><h2>Pagamentos recebidos</h2><small className="muted">Recebimentos de banco conciliados com este projeto. As parcelas só ficam recebidas após a conciliação bancária.</small></div><strong id="projectCostFullReceivedTotal">R$ 0,00</strong></div><div className="project-financial-list" id="projectCostFullReceivedPayments"></div></section>

 <section className="project-financial-operations">
  <section className="panel project-financial-box receivable"><div className="panel-head"><div><h2>Contas a receber</h2><small className="muted">Valores deste projeto. Use as ações para registrar cobrança/recebimento.</small></div><div className="project-financial-head-actions"><button className="primary-btn compact-btn" id="projectCostNewReceivableBtn" type="button">+ Conta a receber</button><strong id="projectCostFullReceivableTotal">R$ 0,00</strong></div></div><div className="project-financial-list" id="projectCostFullReceivables"></div></section>
  <section className="panel project-financial-box payable"><div className="panel-head"><div><h2>Contas a pagar</h2><small className="muted">Compromissos deste projeto. Marque como pago quando o pagamento for realizado.</small></div><div className="project-financial-head-actions"><button className="secondary-btn compact-btn" id="projectCostNewPayableBtn" type="button">+ Conta a pagar</button><strong id="projectCostFullPayableTotal">R$ 0,00</strong></div></div><div className="project-financial-list" id="projectCostFullPayables"></div></section>
 </section>
 <div className="project-cost-full-grid project-cost-detail-with-expense">
  <section className="panel project-cost-full-history"><div className="panel-head"><div><h2>Histórico completo de custos</h2><small className="muted">Todos os lançamentos financeiros e notas fiscais sem duplicidade.</small></div></div><div className="project-cost-full-list" id="projectCostFullList"></div></section>
  <aside className="panel project-cost-expense-panel project-cost-detail-expense">
   <div className="panel-head"><div><h2>Cadastrar gasto</h2><small className="muted">O gasto entra no A Pagar e fica vinculado automaticamente a este projeto.</small></div></div>
   <form id="projectCostExpenseForm" className="project-cost-expense-form">
    <label>Projeto<select id="projectCostExpenseProject" required></select></label>
    <label>Fornecedor<select id="projectCostExpenseSupplier"></select></label>
    <label>Descrição<input id="projectCostExpenseDescription" required maxLength="180" placeholder="Ex.: aluguel de plataforma" /></label>
    <label>Categoria<input id="projectCostExpenseCategory" maxLength="100" placeholder="Ex.: instalação, transporte, material" /></label>
    <div className="project-cost-expense-grid">
     <label>Valor<input id="projectCostExpenseAmount" type="number" min="0.01" step="0.01" required /></label>
     <label>Vencimento<input id="projectCostExpenseDueDate" type="date" required /></label>
    </div>
    <div className="project-cost-expense-grid">
     <label>Situação<select id="projectCostExpenseStatus"><option value="aberto">Em aberto</option><option value="pago">Pago</option></select></label>
     <label>Data do pagamento<input id="projectCostExpensePaidDate" type="date" /></label>
    </div>
    <label>Observações<textarea id="projectCostExpenseNotes" rows="3" maxLength="300"></textarea></label>
    <button className="primary-btn" type="submit">Registrar gasto do projeto</button>
   </form>
  </aside>
 </div>
 <div className="project-cost-full-grid project-cost-detail-secondary">
  <aside className="panel"><div className="panel-head"><div><h2>Custos por categoria</h2><small className="muted">Composição acumulada do projeto.</small></div></div><div className="project-cost-full-categories" id="projectCostFullCategories"></div></aside>
  <section className="panel"><div className="panel-head"><div><h2>Custos adicionais</h2><small className="muted">Notas, movimentos bancários e outros custos adicionais vinculados ao projeto.</small></div></div><div className="project-cost-full-list" id="projectCostFullInvoices"></div></section>
 </div>
</section>)}
