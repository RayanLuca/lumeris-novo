import React from 'react';
import './LumerinhoChatbot.css';

// Exemplos prontos das 6 coisas mais usadas (22/12/2026): clicar preenche
// o comando para a pessoa só trocar nome/valor e enviar. Se faltar dado,
// o Lumerinho pergunta só o que falta.
const EXEMPLOS = [
  ['➕ Novo lead', 'novo lead Maria Silva, Sorocaba, conta de R$ 800'],
  ['🧮 Proposta', 'proposta para Maria Silva, 10 módulos, kit de R$ 12000'],
  ['📅 Agendar serviço', 'agenda instalação da Maria sexta às 9h'],
  ['💸 Custo no projeto', 'lança custo de R$ 500 de frete no projeto da Maria'],
  ['📦 Material no projeto', 'entrada de 10 módulos para o projeto da Maria'],
  ['🏗️ Ver projetos', 'ver projetos'],
];

function preencherExemplo(texto) {
  const input = document.getElementById('kitChatbotInput');
  if (!input) return;
  input.value = texto;
  input.focus();
  try { input.setSelectionRange(texto.length, texto.length); } catch (_) { /* ok */ }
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
              onClick={() => preencherExemplo(comando)}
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
            placeholder="Ex.: novo lead Maria, Sorocaba"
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
