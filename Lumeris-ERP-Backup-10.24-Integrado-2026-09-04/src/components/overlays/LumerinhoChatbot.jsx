import React from 'react';
import './LumerinhoChatbot.css';

// Botões das coisas mais usadas (22/12/2026): tocar já inicia a
// conversa guiada — o Lumerinho pergunta uma coisa de cada vez, com
// botões de resposta rápida, até ter tudo para criar.
const EXEMPLOS = [
  ['➕ Novo lead', 'novo lead'],
  ['🧮 Proposta', 'gerar proposta'],
  ['📅 Agendar serviço', 'agendar serviço'],
  ['💸 Custo no projeto', 'lançar custo'],
  ['📦 Entrada de material', 'entrada de material'],
  ['🚚 Saída de material', 'saída de material'],
  ['🧾 Lançar conta', 'lança conta'],
  ['🙋 Presença', 'registra presença'],
  ['🏗️ Ver projetos', 'ver projetos'],
];

function iniciarExemplo(texto) {
  const input = document.getElementById('kitChatbotInput');
  const form = document.getElementById('kitChatbotForm');
  if (!input || !form) return;
  input.value = texto;
  if (form.requestSubmit) form.requestSubmit();
  else form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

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
        <div className="lumerinho-exemplos" aria-label="Exemplos de comando">
          {EXEMPLOS.map(([rotulo, comando]) => (
            <button
              key={rotulo}
              type="button"
              className="lumerinho-exemplo"
              title={comando}
              onClick={() => iniciarExemplo(comando)}
            >
              {rotulo}
            </button>
          ))}
        </div>
        <form className="lumerinho-form" id="kitChatbotForm" autoComplete="off">
          <label className="sr-only" htmlFor="kitChatbotInput">Pergunte o projeto</label>
          <input
            id="kitChatbotInput"
            type="text"
            placeholder="Ex.: novo lead (eu pergunto o resto)"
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
