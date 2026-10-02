import React from 'react';
import './ConfiguracaoPropostas.css';

export default function ConfiguracaoPropostasPage() {
  return (
    <section className="view" id="configpropostas">
      <section className="panel proposal-settings-empty">
        <div className="panel-head">
          <div>
            <h2>Configuração de propostas</h2>
            <p className="muted">Os parâmetros internos do gerador de propostas são carregados automaticamente pela aplicação.</p>
          </div>
        </div>
        <div className="proposal-settings-empty-message">
          <strong>Configurações automáticas</strong>
          <span>Não há campos manuais para preenchimento nesta tela.</span>
        </div>
      </section>
    </section>
  );
}
