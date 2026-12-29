import React, { useEffect, useRef, useState } from 'react';

export default function Topbar({ sidebarCollapsed, onToggleSidebar }) {
  const [communicationCounts, setCommunicationCounts] = useState({ notifications: 0, conversations: 0 });
  const [clientProjectQuery, setClientProjectQuery] = useState('');
  const [clientProjectResults, setClientProjectResults] = useState([]);
  const [clientV2Results, setClientV2Results] = useState([]);
  const [clientProjectSearchOpen, setClientProjectSearchOpen] = useState(false);
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || localStorage.getItem('lumeris-theme') || 'light');
  const [currentUser, setCurrentUser] = useState('');
  const [currentRole, setCurrentRole] = useState('');
  const [currentUserAvatar, setCurrentUserAvatar] = useState('');
  const clientProjectSearchRef = useRef(null);

  const searchClientProjects = (query) => {
    window.dispatchEvent(new CustomEvent('lumeris:search-client-projects', { detail: { query } }));
  };

  const openClientProjectResult = (result) => {
    if (result.kind === 'client-v2') {
      // Cliente do cadastro único (v2): abre Clientes e serviços já filtrado
      // pelo ID L001 (ou pelo nome), onde ficam os projetos dele.
      const busca = result.codigo || result.label || '';
      window.__lumerisClienteBusca = busca;
      window.dispatchEvent(new CustomEvent('lumeris:abrir-cliente', { detail: { busca } }));
      if (typeof window.LumerisSetView === 'function') window.LumerisSetView('v2-clientes-fiscais');
      else document.querySelector('.nav-item[data-view="v2-clientes-fiscais"]')?.click();
    } else {
      window.dispatchEvent(new CustomEvent('lumeris:open-client-project-search-result', { detail: result }));
    }
    setClientProjectQuery('');
    setClientProjectResults([]);
    setClientV2Results([]);
    setClientProjectSearchOpen(false);
    clientProjectSearchRef.current?.querySelector('input')?.blur();
  };

  useEffect(() => {
    const handleResults = (event) => {
      if (event.detail?.query !== clientProjectQuery.trim()) return;
      setClientProjectResults(Array.isArray(event.detail?.results) ? event.detail.results : []);
    };
    const handleOutsideClick = (event) => {
      if (!clientProjectSearchRef.current?.contains(event.target)) setClientProjectSearchOpen(false);
    };
    window.addEventListener('lumeris:client-project-search-results', handleResults);
    document.addEventListener('pointerdown', handleOutsideClick);
    searchClientProjects(clientProjectQuery.trim());
    return () => {
      window.removeEventListener('lumeris:client-project-search-results', handleResults);
      document.removeEventListener('pointerdown', handleOutsideClick);
    };
  }, [clientProjectQuery]);

  // 29/12/2026 (simulação LE+LMN): a busca do topo só lia o estado da
  // Aplicação 1; cliente criado no CRM novo (fiscal_tomadores, ID L001)
  // não aparecia nem pelo ID nem pelo nome. Soma a mesma rota da tela
  // Clientes e serviços, que já casa L001/l01/001 e nome sem acento.
  useEffect(() => {
    const q = clientProjectQuery.trim();
    if (q.length < 2) { setClientV2Results([]); return undefined; }
    let vivo = true;
    const t = window.setTimeout(() => {
      fetch(`/api/v2/fiscal/tomadores?q=${encodeURIComponent(q)}`, {
        credentials: 'same-origin', cache: 'no-store', headers: { 'X-Lumeris': '1' },
      }).then((r) => (r.ok ? r.json() : [])).then((lista) => {
        if (!vivo || !Array.isArray(lista)) return;
        setClientV2Results(lista.slice(0, 5).map((c) => ({
          kind: 'client-v2',
          id: String(c.id),
          codigo: c.codigo_lumeris || c.codigo_cliente || '',
          label: c.nome || 'Cliente sem nome',
          description: [c.codigo_lumeris || c.codigo_cliente, c.municipio ? `${c.municipio}${c.uf ? '/' + c.uf : ''}` : '', 'Abrir em Clientes e serviços'].filter(Boolean).join(' · '),
        })));
      }).catch(() => { if (vivo) setClientV2Results([]); });
    }, 250);
    return () => { vivo = false; window.clearTimeout(t); };
  }, [clientProjectQuery]);

  const normNome = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const nomesV2 = new Set(clientV2Results.map((r) => normNome(r.label)));
  const mergedResults = [
    ...clientV2Results,
    ...clientProjectResults.filter((r) => r.kind !== 'client' || !nomesV2.has(normNome(r.label))),
  ];

  useEffect(() => {
    let mounted = true;
    const loadCounts = async () => {
      // Só consulta o resumo depois que a autenticação liberar o aplicativo.
      const shell = document.getElementById('appShell');
      const signedUser = document.getElementById('sessionUserName')?.textContent?.trim();
      if (!shell || shell.classList.contains('hidden') || !signedUser) return;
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
    const timer = window.setInterval(loadCounts, 30000);
    const onFocus = () => loadCounts();
    window.addEventListener('focus', onFocus);
    return () => { mounted = false; window.clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, []);

  useEffect(() => {
    const readSession = () => {
      const nameSource = document.getElementById('sessionUserName');
      const avatar = nameSource?.getAttribute('data-avatar') || '';
      setCurrentUser(nameSource?.textContent?.trim() || '');
      setCurrentUserAvatar(avatar.startsWith('data:image/') ? avatar : '');
      setCurrentRole(document.getElementById('sessionUserRole')?.textContent?.trim() || '');
    };
    readSession();
    const source = document.getElementById('sessionUserName');
    const roleSource = document.getElementById('sessionUserRole');
    const observer = new MutationObserver(readSession);
    if (source) observer.observe(source, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-avatar'] });
    if (roleSource) observer.observe(roleSource, { childList: true, subtree: true, characterData: true });
    const onThemeChange = (event) => setTheme(event.detail?.theme || document.documentElement.dataset.theme || 'light');
    window.addEventListener('lumeris:theme-changed', onThemeChange);
    return () => {
      observer.disconnect();
      window.removeEventListener('lumeris:theme-changed', onThemeChange);
    };
  }, []);

  const notificationLabel = communicationCounts.notifications > 99 ? '99+' : communicationCounts.notifications;
  const messageLabel = communicationCounts.conversations > 99 ? '99+' : communicationCounts.conversations;
  const userInitials = currentUser
    ? currentUser.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()
    : 'LU';

  return (
    <header className={"topbar"}>
      <div className="topbar-title-group">
        <button
          className="sidebar-toggle-outside"
          type="button"
          onClick={onToggleSidebar}
          aria-label={sidebarCollapsed ? 'Expandir menu' : 'Recolher menu'}
          aria-expanded={!sidebarCollapsed}
          title={sidebarCollapsed ? 'Expandir menu' : 'Recolher menu'}
        >
          {sidebarCollapsed ? '›' : '‹'}
        </button>
        <div>
          <p className={"eyebrow"} id={"currentPeriod"}></p>
          <h1 id={"viewTitle"}>{"Painel financeiro"}</h1>
        </div>
      </div>
      <div className={"topbar-actions"}>
        <div className="topbar-client-search" ref={clientProjectSearchRef}>
          <label className="topbar-client-search-sr-only" htmlFor="topbarClientProjectSearch">Buscar cliente ou projeto</label>
          <input
            id="topbarClientProjectSearch"
            type="search"
            value={clientProjectQuery}
            placeholder="Buscar por cliente, ID L001 ou projeto..."
            autoComplete="off"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={clientProjectSearchOpen && Boolean(clientProjectQuery.trim())}
            aria-controls="topbarClientProjectResults"
            onFocus={() => {
              setClientProjectSearchOpen(true);
            }}
            onChange={(event) => {
              setClientProjectQuery(event.target.value);
              setClientProjectSearchOpen(true);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                setClientProjectSearchOpen(false);
                event.currentTarget.blur();
              } else if (event.key === 'Enter' && mergedResults.length) {
                event.preventDefault();
                openClientProjectResult(mergedResults[0]);
              }
            }}
          />
          {clientProjectSearchOpen && clientProjectQuery.trim() && (
            <div className="topbar-client-search-results" id="topbarClientProjectResults" role="listbox" aria-label="Clientes e projetos encontrados">
              {mergedResults.length ? mergedResults.map((result) => (
                <button
                  type="button"
                  className="topbar-client-search-result"
                  key={`${result.kind}:${result.id}`}
                  role="option"
                  aria-selected="false"
                  onClick={() => openClientProjectResult(result)}
                >
                  <span className="topbar-client-search-result-kind">{result.kind === 'client' ? 'Cliente' : 'Projeto'}</span>
                  <span className="topbar-client-search-result-copy">
                    <strong>{result.label}</strong>
                    <small>{result.description}</small>
                  </span>
                </button>
              )) : (
                <p className="topbar-client-search-empty">Nenhum cliente ou projeto encontrado.</p>
              )}
            </div>
          )}
        </div>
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
        <button className="topbar-theme-toggle" type="button" onClick={() => window.dispatchEvent(new Event('lumeris:toggle-theme'))} aria-label={theme === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro'} title={theme === 'dark' ? 'Tema claro' : 'Tema escuro'}>
          {theme === 'dark' ? '☀' : '☾'}
        </button>
        <span className={"sync-status"} id={"syncStatus"} data-state={"offline"} title="Status da sincronização"></span>
        <button className={"secondary-btn topbar-print-btn"} id={"printBtn"} type={"button"} title="Imprimir">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 8V3h10v5M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2M7 14h10v7H7z"/></svg>
        </button>
        <div className="topbar-user" title={currentRole || 'Conta do usuário'}>
          <span className="topbar-avatar" aria-hidden="true">{currentUserAvatar ? <img src={currentUserAvatar} alt="" /> : userInitials}</span>
          <span className="topbar-user-copy">
            <strong>{currentUser || 'Usuário'}</strong>
            <small>{currentRole || 'Conta'}</small>
          </span>
        </div>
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
