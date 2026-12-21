import React from 'react';
import './LumerinhoChatbot.css';

export default function LumerinhoChatbot() {
  return (
    <div className="lumerinho-root" id="lumerinhoRoot" aria-live="polite">
      <div className="lumerinho-panel hidden" id="lumerinhoPanel" role="dialog" aria-label="Lumerinho — agente do ERP">
        <header className="lumerinho-panel-head">
          <div>
            <strong>Lumerinho</strong>
            <small>Agente de ação do ERP</small>
          </div>
          <button type="button" className="lumerinho-close" id="lumerinhoCloseBtn" aria-label="Fechar">×</button>
        </header>
        <div className="lumerinho-messages" id="kitChatbotMessages" role="log"></div>
        <form className="lumerinho-form" id="kitChatbotForm" autoComplete="off">
          <label className="sr-only" htmlFor="kitChatbotInput">Pergunte o projeto</label>
          <input
            id="kitChatbotInput"
            type="text"
            placeholder="Ex.: alertas do dia"
            maxLength="200"
          />
          <button className="primary-btn lumerinho-send" type="submit">Enviar</button>
        </form>
      </div>
      <button
        type="button"
        className="lumerinho-fab"
        id="lumerinhoFab"
        title="Lumerinho — agente de ação do ERP"
        aria-label="Abrir Lumerinho"
      >
        <span className="lumerinho-fab-icon" aria-hidden="true">🤖</span>
        <span className="lumerinho-fab-label">Lumerinho</span>
      </button>
    </div>
  );
}
