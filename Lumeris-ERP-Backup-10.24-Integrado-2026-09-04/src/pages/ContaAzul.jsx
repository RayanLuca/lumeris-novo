import React from 'react';
import './ContaAzul.css';
export default function ContaAzulPage(){return(
<section className="view" id="contaazul">
 <div className="conta-azul-hero">
  <div><span className="conta-azul-eyebrow">Integração financeira</span><h1>Conta Azul</h1><p>Conecte o Conta Azul ao Lumeris para consultar saldos, contas a receber e contas a pagar no Controle Financeiro.</p></div>
  <div className="conta-azul-actions"><button className="primary-btn" id="contaAzulConnectBtn" type="button">Conectar Conta Azul</button><button className="secondary-btn" id="contaAzulSyncBtn" type="button">Sincronizar agora</button><button className="ghost-btn danger" id="contaAzulDisconnectBtn" type="button">Desconectar</button></div>
 </div>
 <div className="conta-azul-status-grid">
  <article className="panel conta-azul-status-card"><span>Configuração</span><strong id="contaAzulConfigured">Verificando...</strong><small>Credenciais e callback no Render.</small></article>
  <article className="panel conta-azul-status-card"><span>Conexão</span><strong id="contaAzulConnected">Verificando...</strong><small id="contaAzulConnectedAt">Aguardando status.</small></article>
  <article className="panel conta-azul-status-card"><span>Última sincronização</span><strong id="contaAzulLastSync">Nunca</strong><small>Somente leitura nesta versão.</small></article>
 </div>
 <section className="panel conta-azul-summary-panel"><div className="panel-head"><div><h2>Resumo financeiro recebido</h2><small className="muted">Separado do financeiro nativo para evitar duplicidade durante a validação.</small></div></div><div className="conta-azul-summary" id="contaAzulSummary"></div></section>
 <div className="conta-azul-grid">
  <section className="panel"><div className="panel-head"><div><h2>Contas financeiras</h2><small className="muted">Contas correntes, cartões e aplicações retornadas pela API.</small></div></div><div className="conta-azul-account-list" id="contaAzulAccounts"></div></section>
  <section className="panel"><div className="panel-head"><div><h2>Checklist</h2><small className="muted">Ativação em produção.</small></div></div><div className="conta-azul-checklist"><div><b>1</b><span>Criar aplicação no Portal do Desenvolvedor.</span></div><div><b>2</b><span>Callback: <code>/api/conta-azul/callback</code>.</span></div><div><b>3</b><span>Adicionar variáveis no Render e fazer deploy.</span></div><div><b>4</b><span>Conectar e autorizar sua conta ERP.</span></div><div><b>5</b><span>Sincronizar e conferir Controle Financeiro.</span></div></div><div className="conta-azul-warning-list" id="contaAzulWarnings"></div></section>
 </div>
</section>)}
