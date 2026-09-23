import React from 'react';
import './DetalheCustosProjeto.css';
export default function DetalheCustosProjetoPage(){return(
<section className="view" id="detalhecustoprojeto">
 <div className="project-cost-full-hero">
  <div><span>Financeiro · Projeto</span><h1 id="projectCostFullTitle">Financeiro completo do projeto · nova aba</h1><p id="projectCostFullSubtitle">Todos os valores e vínculos financeiros deste projeto, atualizados pela sincronização com o servidor.</p></div>
  <button className="secondary-btn" id="projectCostFullBack" type="button">← Voltar ao Controle e Custos</button>
 </div>
 <div className="project-cost-full-kpis" id="projectCostFullKpis"></div>

 <section className="project-financial-operations">
  <section className="panel project-financial-box receivable"><div className="panel-head"><div><h2>Contas a receber</h2><small className="muted">Valores deste projeto. Use as ações para registrar cobrança/recebimento.</small></div><strong id="projectCostFullReceivableTotal">R$ 0,00</strong></div><div className="project-financial-list" id="projectCostFullReceivables"></div></section>
  <section className="panel project-financial-box payable"><div className="panel-head"><div><h2>Contas a pagar</h2><small className="muted">Compromissos deste projeto. Marque como pago quando o pagamento for realizado.</small></div><strong id="projectCostFullPayableTotal">R$ 0,00</strong></div><div className="project-financial-list" id="projectCostFullPayables"></div></section>
 </section>
 <div className="project-cost-full-grid">
  <section className="panel project-cost-full-history"><div className="panel-head"><div><h2>Histórico financeiro e de custos</h2><small className="muted">Custos consolidados do projeto, preservando a origem de cada lançamento.</small></div></div><div className="project-cost-full-list" id="projectCostFullList"></div></section>
  <aside className="panel"><div className="panel-head"><div><h2>Custos por categoria</h2><small className="muted">Composição acumulada do projeto.</small></div></div><div className="project-cost-full-categories" id="projectCostFullCategories"></div></aside>
 </div>
 <section className="panel"><div className="panel-head"><div><h2>Tudo vinculado ao projeto</h2><small className="muted">Notas fiscais, entradas e saídas bancárias e movimentações de estoque vinculadas ao projeto.</small></div></div><div className="project-cost-full-list" id="projectCostFullInvoices"></div></section>
</section>)}
