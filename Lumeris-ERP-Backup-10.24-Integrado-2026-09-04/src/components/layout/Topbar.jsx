import React, { useEffect, useState } from 'react';

export default function Topbar() {
  const [communicationCounts, setCommunicationCounts] = useState({ notifications: 0, conversations: 0 });

  useEffect(() => {
    let mounted = true;
    const loadCounts = async () => {
      try {
        const response = await fetch('/api/collaboration/summary', { credentials: 'same-origin', cache: 'no-store' });
        if (!response.ok) return;
        const data = await response.json();
        if (mounted && data?.ok) {
          setCommunicationCounts({
            notifications: Number(data.unreadNotifications || 0),
            conversations: Number(data.unreadConversations || 0),
          });
        }
      } catch (_) { /* Os atalhos continuam disponíveis mesmo sem o resumo. */ }
    };
    loadCounts();
    const timer = window.setInterval(loadCounts, 12000);
    const onFocus = () => loadCounts();
    window.addEventListener('focus', onFocus);
    return () => { mounted = false; window.clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, []);

  const notificationLabel = communicationCounts.notifications > 99 ? '99+' : communicationCounts.notifications;
  const messageLabel = communicationCounts.conversations > 99 ? '99+' : communicationCounts.conversations;

  return (
    <header className={"topbar"}>
      <div>
        <p className={"eyebrow"} id={"currentPeriod"}></p>
        <h1 id={"viewTitle"}>
          {"Painel financeiro"}
        </h1>
      </div>
      <div className={"topbar-actions"}>
        <button className="nav-item topbar-communication-btn" data-view="notificacoes" data-short="NT" type="button" aria-label="Abrir notificações" title="Notificações">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></svg>
          <span className="topbar-icon-sr-only">Notificações</span>
          {communicationCounts.notifications > 0 && <span className="topbar-icon-badge" aria-label={`${communicationCounts.notifications} notificações não lidas`}>{notificationLabel}</span>}
        </button>
        <button className="nav-item topbar-communication-btn" data-view="conversas" data-short="CV" type="button" aria-label="Abrir mensagens" title="Mensagens">
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m4 7 8 6 8-6"/></svg>
          <span className="topbar-icon-sr-only">Mensagens</span>
          {communicationCounts.conversations > 0 && <span className="topbar-icon-badge" aria-label={`${communicationCounts.conversations} conversas não lidas`}>{messageLabel}</span>}
        </button>
        <span className={"sync-status"} id={"syncStatus"} data-state={"offline"}></span>
        <button className={"secondary-btn"} id={"printBtn"} type={"button"}>
          {"Imprimir"}
        </button>
        <button className={"secondary-btn logout-topbar-btn"} id={"topbarLogoutBtn"} type={"button"}>
          {"Sair"}
        </button>
        <button className={"secondary-btn"} id={"newSaleBtn"} type={"button"}>
          {"Venda parcelada"}
        </button>
        <button className={"primary-btn"} id={"newTransactionBtn"} type={"button"}>
          {"Novo lançamento"}
        </button>
      </div>
    </header>
  );
}
