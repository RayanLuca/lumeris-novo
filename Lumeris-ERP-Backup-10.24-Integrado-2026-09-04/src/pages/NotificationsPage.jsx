import React, { useCallback, useEffect, useMemo, useState } from 'react';
import './Communications.css';

function dateLabel(value) {
  if (!value) return 'Agora';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date);
}

async function api(path, options = {}) {
  const response = await fetch(`/api/collaboration${path}`, {
    credentials: 'same-origin', cache: 'no-store',
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) throw new Error(data.error || `Erro ${response.status}`);
  return data;
}

export default function NotificationsPage() {
  const [notifications, setNotifications] = useState([]);
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const data = await api('/notifications?limit=200');
      setNotifications(Array.isArray(data.notifications) ? data.notifications : []);
      setError('');
    } catch (err) {
      if (err.message !== 'authentication_required') setError(err.message || 'Não foi possível carregar as notificações.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  // Só busca dados quando a tela de notificações está ativa — evita carga
  // desnecessária no boot e em todas as outras telas.
  useEffect(() => {
    let timer = 0;
    let active = false;

    const isThisView = () => {
      const view = document.body?.dataset?.view || '';
      return view === 'notificacoes' || document.querySelector('#notificacoes.view.active');
    };

    const activate = () => {
      if (active) return;
      active = true;
      load();
      timer = window.setInterval(() => { if (isThisView()) load(true); }, 15000);
    };

    const deactivate = () => {
      active = false;
      if (timer) { window.clearInterval(timer); timer = 0; }
    };

    const onView = () => { if (isThisView()) activate(); else deactivate(); };
    const onFocus = () => { if (active && isThisView()) load(true); };

    onView();
    window.addEventListener('lumeris:v2-view', onView);
    window.addEventListener('focus', onFocus);
    // Fallback: observe class changes on the section
    const section = document.getElementById('notificacoes');
    let observer;
    if (section && typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(onView);
      observer.observe(section, { attributes: true, attributeFilter: ['class'] });
    }

    return () => {
      deactivate();
      window.removeEventListener('lumeris:v2-view', onView);
      window.removeEventListener('focus', onFocus);
      if (observer) observer.disconnect();
    };
  }, [load]);

  const unreadCount = useMemo(() => notifications.filter((item) => !item.read).length, [notifications]);
  const visible = useMemo(() => filter === 'unread' ? notifications.filter((item) => !item.read) : notifications, [filter, notifications]);

  async function markRead(item) {
    if (item.read) return;
    try {
      await api(`/notifications/${encodeURIComponent(item.id)}/read`, { method: 'POST', body: '{}' });
      setNotifications((items) => items.map((entry) => entry.id === item.id ? { ...entry, read: true, readAt: new Date().toISOString() } : entry));
    } catch (err) { setError(err.message || 'Não foi possível marcar a notificação como lida.'); }
  }

  async function markAllRead() {
    setWorking(true);
    try {
      await api('/notifications/read-all', { method: 'POST', body: '{}' });
      setNotifications((items) => items.map((item) => ({ ...item, read: true, readAt: item.readAt || new Date().toISOString() })));
    } catch (err) { setError(err.message || 'Não foi possível marcar as notificações como lidas.'); }
    finally { setWorking(false); }
  }

  async function openNotification(item) {
    await markRead(item);
    const target = item.targetView;
    if (target) {
      const nav = document.querySelector(`.nav-item[data-view="${CSS.escape(target)}"]`);
      if (nav) nav.click();
      else if (window.LumerisSetView) window.LumerisSetView(target);
    }
  }

  return (
    <section className="view communication-page" id="notificacoes">
      <div className="communication-heading">
        <div>
          <span className="communication-eyebrow">ACOMPANHAMENTO DO ERP</span>
          <h2>Central de notificações</h2>
          <p>Acompanhe o que foi criado ou alterado nos setores, quem realizou a ação e quando aconteceu.</p>
        </div>
        <div className="communication-heading-actions">
          <span className="communication-count"><strong>{unreadCount}</strong> não lidas</span>
          <button className="secondary-btn" type="button" onClick={markAllRead} disabled={!unreadCount || working}>Marcar todas como lidas</button>
          <button className="secondary-btn" type="button" onClick={() => load()} disabled={loading}>Atualizar</button>
        </div>
      </div>

      <div className="communication-filter-row">
        <button type="button" className={`communication-filter ${filter === 'all' ? 'active' : ''}`} onClick={() => setFilter('all')}>Todas</button>
        <button type="button" className={`communication-filter ${filter === 'unread' ? 'active' : ''}`} onClick={() => setFilter('unread')}>Não lidas <span>{unreadCount}</span></button>
      </div>

      {error && <div className="communication-error" role="alert">{error}</div>}
      {loading ? <div className="communication-empty">Carregando notificações...</div> : visible.length === 0 ? (
        <div className="communication-empty-state">
          <span className="communication-empty-icon">✓</span>
          <strong>{filter === 'unread' ? 'Tudo em dia!' : 'Nenhuma notificação por enquanto'}</strong>
          <p>As próximas atualizações registradas no ERP aparecerão aqui.</p>
        </div>
      ) : (
        <div className="notification-list">
          {visible.map((item) => (
            <article key={item.id} className={`notification-item ${item.read ? 'is-read' : 'is-unread'}`}>
              <div className={`notification-type-icon type-${item.eventType || 'update'}`} aria-hidden="true">
                {item.eventType === 'status' ? '↻' : item.eventType === 'date' ? '▦' : item.eventType === 'message' ? '✉' : item.eventType === 'project' ? '⌂' : '•'}
              </div>
              <button className="notification-content" type="button" onClick={() => openNotification(item)}>
                <div className="notification-meta">
                  <span className="notification-sector">{item.sector || 'Atualização'}</span>
                  <time>{dateLabel(item.createdAt)}</time>
                </div>
                <strong>{item.title}</strong>
                <p>{item.message}</p>
                <div className="notification-byline">
                  <span>Por <b>{item.actorName || 'Usuário'}</b></span>
                  {item.projectName && <span>Projeto: <b>{item.projectName}</b></span>}
                </div>
              </button>
              <div className="notification-actions">
                {!item.read && <span className="notification-unread-dot" title="Não lida" />}
                {!item.read && <button type="button" className="notification-mark-read" onClick={() => markRead(item)}>Marcar como lida</button>}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
