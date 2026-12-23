import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { filtraBusca } from '../v2/lib/busca';
import './Communications.css';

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
function dateLabel(value, full = false) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('pt-BR', full ? { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' }).format(date);
}
function itemSummary(item = {}) {
  const parts = [item.name || item.description || item.title || item.templateLabel || item.template || item.code || item.id, item.status || item.stage, item.date || item.scheduledDate || item.submittedAt || item.expectedDate];
  return parts.filter(Boolean).map((value) => String(value)).join(' · ');
}

// Os dados compartilhados preservam as chaves originais do cadastro, mas os
// rótulos são apresentados em português para quem recebe o resumo no chat.
const PROJECT_FIELD_LABELS = {
  'name': 'Nome',
  'project name': 'Nome do projeto',
  'client name': 'Nome do cliente',
  'notes': 'Observações',
  'description': 'Descrição',
  'sale id': 'ID da venda',
  'status': 'Status',
  'process id': 'ID do processo',
  'start date': 'Data de início',
  'end date': 'Data de término',
  'customer id': 'ID do cliente',
  'protocol id': 'ID do protocolo',
  'business unit': 'Unidade de negócio',
  'company brand': 'Marca da empresa',
  'cost center id': 'ID do centro de custo',
  'stock enabled': 'Estoque habilitado',
  'target margin': 'Margem alvo',
  'contract value': 'Valor do contrato',
  'expected costs': 'Custos previstos',
  'opportunity id': 'ID da oportunidade',
  'project id': 'ID do projeto',
  'project code': 'Código do projeto',
  'client id': 'ID do cliente',
  'created at': 'Criado em',
  'updated at': 'Atualizado em',
  'created by': 'Criado por',
  'responsible': 'Responsável',
  'seller': 'Vendedor',
  'company': 'Empresa',
  'address': 'Endereço',
  'city': 'Cidade',
  'state': 'Estado',
  'phone': 'Telefone',
  'email': 'E-mail',
  'power': 'Potência',
  'system power': 'Potência do sistema',
  'module power': 'Potência do módulo',
  'module quantity': 'Quantidade de módulos',
  'inverter': 'Inversor',
  'inverter model': 'Modelo do inversor',
  'installation date': 'Data de instalação',
  'expected date': 'Data prevista',
  'scheduled date': 'Data agendada',
  'business type': 'Tipo de negócio',
  'source': 'Origem',
  'stage': 'Etapa',
  'unit': 'Unidade',
  'quantity': 'Quantidade',
  'value': 'Valor',
  'total value': 'Valor total',
  'discount': 'Desconto',
  'payment method': 'Forma de pagamento',
  'payment condition': 'Condição de pagamento',
  'stock quantity': 'Quantidade em estoque',
  'active': 'Ativo',
};

function projectFieldLabel(key) {
  const normalized = String(key)
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return PROJECT_FIELD_LABELS[normalized] || normalized.replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function projectFieldValue(value) {
  return typeof value === 'boolean' ? (value ? 'Sim' : 'Não') : String(value);
}

function ProjectShareCard({ message }) {
  const shared = message.sharedProject;
  if (!shared) return null;
  const project = shared.project || {};
  const details = Object.entries(project).filter(([, value]) => value == null || ['string', 'number', 'boolean'].includes(typeof value)).filter(([key, value]) => value !== '' && value != null && !['id', 'updatedAt', 'createdAt'].includes(key));
  const sections = [
    ['Status por setor', shared.projectSectorStatuses],
    ['Instalações e datas', shared.installations],
    ['Protocolos', shared.protocols],
    ['Solicitações de materiais', shared.materialRequests],
    ['Inspeções técnicas', shared.technicalInspections],
    ['Movimentações de estoque', shared.stockMovements],
    ['Contas e lançamentos', shared.transactions],
    ['Notas fiscais', shared.invoices],
    ['Movimentações bancárias', shared.bankMovements],
    ['Checklist de materiais', shared.projectMaterialChecklists],
  ].filter(([, rows]) => Array.isArray(rows) && rows.length);
  return (
    <details className="chat-project-share">
      <summary>
        <span className="chat-project-share-icon">⌂</span>
        <span><b>Projeto compartilhado: {message.sharedProjectName || project.name || project.clientName || 'Projeto'}</b><small>Resumo salvo no momento do compartilhamento · {details.length} informações principais</small></span>
        <span className="chat-share-open">Ver dados</span>
      </summary>
      <div className="chat-project-share-body">
        {details.length > 0 && <div className="chat-project-facts">{details.map(([key, value]) => <div key={key}><small>{projectFieldLabel(key)}</small><b>{projectFieldValue(value)}</b></div>)}</div>}
        {sections.map(([title, rows]) => (
          <div className="chat-project-share-section" key={title}>
            <strong>{title} <span>{rows.length}</span></strong>
            {rows.slice(0, 12).map((row, index) => (
              <div className="chat-project-share-row" key={row.id || index}>
                <p>{itemSummary(row) || JSON.stringify(row)}</p>
                {title === 'Inspeções técnicas' && Array.isArray(row.attachments) && row.attachments.length > 0 && (
                  <div className="chat-project-files">
                    {row.attachments.map((file) => file.fileId ? (
                      <a key={file.id || file.fileId} href={`/api/technical-inspections/file/${encodeURIComponent(file.fileId)}`} target="_blank" rel="noopener noreferrer">↗ {file.fileName || 'Abrir evidência'}</a>
                    ) : <span key={file.id || file.fileName}>{file.fileName || 'Evidência'}</span>)}
                  </div>
                )}
              </div>
            ))}
            {rows.length > 12 && <small>+ {rows.length - 12} registros neste compartilhamento</small>}
          </div>
        ))}
        <p className="chat-share-note">Este é um retrato dos dados disponíveis no momento do envio. Novas alterações aparecerão nas notificações do ERP.</p>
      </div>
    </details>
  );
}

export default function ConversationsPage() {
  const [users, setUsers] = useState([]);
  const [peopleLoading, setPeopleLoading] = useState(true);
  const [peopleError, setPeopleError] = useState('');
  const [projects, setProjects] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [messages, setMessages] = useState([]);
  const [draft, setDraft] = useState('');
  const [shareProjectId, setShareProjectId] = useState('');
  const [search, setSearch] = useState('');
  const [newConversationOpen, setNewConversationOpen] = useState(false);
  const [selectedUsers, setSelectedUsers] = useState([]);
  const [newProjectId, setNewProjectId] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [currentUserId, setCurrentUserId] = useState('');
  const [isActive, setIsActive] = useState(false);
  const messageEndRef = useRef(null);

  const loadConversations = useCallback(async (silent = false) => {
    try {
      const data = await api('/conversations');
      const list = Array.isArray(data.conversations) ? data.conversations : [];
      setConversations(list);
      setSelectedId((current) => current || list[0]?.id || '');
      setError('');
    } catch (err) {
      if (err.message !== 'authentication_required') setError(err.message || 'Não foi possível carregar as conversas.');
    } finally { if (!silent) setLoading(false); }
  }, []);

  const loadMessages = useCallback(async (conversationId, silent = false) => {
    if (!conversationId) { setMessages([]); return; }
    try {
      const data = await api(`/conversations/${encodeURIComponent(conversationId)}/messages`);
      setMessages(Array.isArray(data.messages) ? data.messages : []);
      setConversations((items) => items.map((item) => item.id === conversationId ? { ...item, unreadCount: 0 } : item));
    } catch (err) {
      if (!silent) setError(err.message || 'Não foi possível carregar as mensagens.');
    }
  }, []);

  // A página React existe antes do login; carregar participantes nessa fase
  // recebe 401 e deixava a lista vazia permanentemente. Buscar dados somente
  // quando a área for aberta, já dentro de uma sessão autenticada.
  useEffect(() => {
    if (!isActive) return undefined;
    let alive = true;
    setPeopleLoading(true);
    setPeopleError('');
    api('/people').then((data) => {
      if (alive) setUsers(Array.isArray(data.users) ? data.users : []);
    }).catch((err) => {
      if (alive) setPeopleError(err.message || 'Não foi possível carregar os usuários cadastrados.');
    }).finally(() => { if (alive) setPeopleLoading(false); });
    api('/projects').then((data) => { if (alive) setProjects(Array.isArray(data.projects) ? data.projects : []); }).catch(() => {});
    fetch('/api/auth/session', { credentials: 'same-origin', cache: 'no-store' })
      .then((response) => response.json())
      .then((data) => { if (alive) setCurrentUserId(data.user?.id || ''); })
      .catch(() => {});
    loadConversations();
    return () => { alive = false; };
  }, [isActive, loadConversations]);

  // Polling só enquanto a tela de conversas estiver ativa
  useEffect(() => {
    if (!isActive) return undefined;
    const timer = window.setInterval(() => loadConversations(true), 12000);
    const onFocus = () => loadConversations(true);
    window.addEventListener('focus', onFocus);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', onFocus); };
  }, [isActive, loadConversations]);

  useEffect(() => {
    const node = document.getElementById('conversas');
    if (!node) return undefined;
    const updateActive = () => setIsActive(node.classList.contains('active'));
    updateActive();
    const observer = new MutationObserver(updateActive);
    observer.observe(node, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!isActive || !selectedId) { setMessages([]); return undefined; }
    loadMessages(selectedId);
    const timer = window.setInterval(() => loadMessages(selectedId, true), 7000);
    return () => window.clearInterval(timer);
  }, [isActive, selectedId, loadMessages]);

  useEffect(() => { messageEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [messages.length, selectedId]);

  const selectedConversation = conversations.find((item) => item.id === selectedId) || null;
  const filteredConversations = useMemo(() => filtraBusca(conversations, search, (item) => [item.title, item.projectName, ...(item.members || []).map((member) => member.name)]), [conversations, search]);

  async function createConversation(event) {
    event.preventDefault();
    if (!selectedUsers.length) { setError('Selecione pelo menos uma pessoa para iniciar a conversa.'); return; }
    setSending(true); setError('');
    try {
      const data = await api('/conversations', { method: 'POST', body: JSON.stringify({ participantIds: selectedUsers, projectId: newProjectId, title: newTitle }) });
      await loadConversations(true);
      setSelectedId(data.conversationId);
      setNewConversationOpen(false);
      setSelectedUsers([]); setNewProjectId(''); setNewTitle('');
    } catch (err) { setError(err.message || 'Não foi possível criar a conversa.'); }
    finally { setSending(false); }
  }

  async function sendMessage(event) {
    event.preventDefault();
    if (!selectedId || (!draft.trim() && !shareProjectId)) return;
    setSending(true); setError('');
    try {
      const data = await api(`/conversations/${encodeURIComponent(selectedId)}/messages`, { method: 'POST', body: JSON.stringify({ body: draft.trim(), shareProjectId }) });
      setMessages((items) => [...items, data.message]);
      setDraft(''); setShareProjectId('');
      await loadConversations(true);
    } catch (err) { setError(err.message || 'Não foi possível enviar a mensagem.'); }
    finally { setSending(false); }
  }

  return (
    <section className="view communication-page conversations-page" id="conversas">
      <div className="communication-heading chat-page-heading">
        <div>
          <span className="communication-eyebrow">COMUNICAÇÃO INTERNA</span>
          <h2>Conversas</h2>
          <p>Converse com qualquer usuário e compartilhe os dados de um projeto diretamente na mensagem.</p>
        </div>
        <button type="button" className="primary-btn" onClick={() => setNewConversationOpen((value) => !value)}>＋ Nova conversa</button>
      </div>

      {error && <div className="communication-error" role="alert">{error}</div>}

      {newConversationOpen && (
        <form className="new-chat-panel" onSubmit={createConversation}>
          <div className="new-chat-panel-head"><div><b>Iniciar conversa</b><small>Escolha uma ou mais pessoas. Você também pode vincular a conversa a um projeto.</small></div><button type="button" className="chat-close-btn" onClick={() => setNewConversationOpen(false)}>×</button></div>
          <div className="new-chat-fields">
            <div className="chat-field chat-field-people">
              <span>Participantes</span>
              <div className="chat-participant-list">
                {peopleLoading ? <small>Carregando usuários cadastrados...</small> : users.length === 0 ? <small>{peopleError ? `Falha ao carregar participantes: ${peopleError}` : 'Nenhum outro usuário habilitado foi encontrado no cadastro do ERP.'}</small> : users.map((user) => (
                  <label className={`chat-person-choice ${selectedUsers.includes(String(user.id)) ? 'selected' : ''}`} key={user.id}>
                    <input type="checkbox" checked={selectedUsers.includes(String(user.id))} onChange={(event) => setSelectedUsers((current) => event.target.checked ? [...current, String(user.id)] : current.filter((id) => id !== String(user.id)))} />
                    <span className="chat-person-avatar">{String(user.name || 'U').trim().slice(0, 1).toUpperCase()}</span>
                    <span><b>{user.name}</b><small>{user.username || user.role || 'Usuário'}</small></span>
                  </label>
                ))}
              </div>
              <small>{selectedUsers.length} participante(s) selecionado(s). Os usuários habilitados aparecem aqui mesmo quando estão offline.</small>
            </div>
            <label className="chat-field">Projeto vinculado <span className="chat-field-optional">Opcional</span>
              <select value={newProjectId} onChange={(event) => setNewProjectId(event.target.value)}>
                <option value="">Nenhum projeto</option>
                {projects.map((project) => <option key={project.id} value={project.id}>{project.code ? `${project.code} · ` : ''}{project.name}</option>)}
              </select>
            </label>
            <label className="chat-field">Nome do grupo <span className="chat-field-optional">Opcional</span>
              <input value={newTitle} onChange={(event) => setNewTitle(event.target.value)} maxLength={180} placeholder="Ex.: Alinhamento do projeto" />
            </label>
          </div>
          <div className="new-chat-actions"><button className="secondary-btn" type="button" onClick={() => setNewConversationOpen(false)}>Cancelar</button><button className="primary-btn" type="submit" disabled={sending || !selectedUsers.length}>{sending ? 'Criando...' : 'Criar conversa'}</button></div>
        </form>
      )}

      <div className="chat-layout">
        <aside className="chat-sidebar">
          <div className="chat-sidebar-title"><b>Mensagens</b><span>{conversations.length}</span></div>
          <div className="chat-search"><span>⌕</span><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar conversa..." aria-label="Buscar conversa" /></div>
          {loading ? <div className="communication-empty">Carregando conversas...</div> : filteredConversations.length === 0 ? <div className="chat-list-empty">Nenhuma conversa encontrada.<small>Use “Nova conversa” para começar.</small></div> : (
            <div className="chat-conversation-list">
              {filteredConversations.map((conversation) => {
                const others = (conversation.members || []).filter((member) => String(member.id) !== currentUserId);
                const label = conversation.projectName || (conversation.type === 'direct' ? others[0]?.name : conversation.title) || conversation.title || 'Conversa';
                return (
                  <button type="button" key={conversation.id} className={`chat-conversation-row ${selectedId === conversation.id ? 'active' : ''}`} onClick={() => setSelectedId(conversation.id)}>
                    <span className="chat-avatar">{String(label).trim().slice(0, 1).toUpperCase()}</span>
                    <span className="chat-conversation-copy"><b>{label}</b><small>{conversation.lastMessage ? `${conversation.lastMessage.senderName}: ${conversation.lastMessage.body || 'Projeto compartilhado'}` : conversation.type === 'project' ? 'Conversa de projeto' : 'Conversa iniciada'}</small></span>
                    <span className="chat-conversation-side"><time>{dateLabel(conversation.lastMessage?.createdAt || conversation.updatedAt)}</time>{conversation.unreadCount > 0 && <i>{conversation.unreadCount}</i>}</span>
                  </button>
                );
              })}
            </div>
          )}
        </aside>

        <section className="chat-main">
          {!selectedConversation ? (
            <div className="chat-welcome"><span>✉</span><h3>Suas conversas ficam aqui</h3><p>Selecione uma conversa ou inicie uma nova para trocar informações com a equipe.</p><button className="primary-btn" type="button" onClick={() => setNewConversationOpen(true)}>Iniciar conversa</button></div>
          ) : (
            <>
              <header className="chat-main-header">
                <span className="chat-avatar">{String(selectedConversation.projectName || selectedConversation.title || 'C').slice(0, 1).toUpperCase()}</span>
                <div><b>{selectedConversation.projectName || selectedConversation.title || 'Conversa'}</b><small>{(selectedConversation.members || []).map((member) => member.name).join(' · ')}</small></div>
                {selectedConversation.projectId && <span className="chat-project-linked">Projeto vinculado</span>}
              </header>
              <div className="chat-message-list">
                {messages.length === 0 ? <div className="chat-first-message">Esta conversa começou agora. Envie a primeira mensagem.</div> : messages.map((message) => {
                  const own = String(message.senderId) === currentUserId;
                  return (
                    <article key={message.id} className={`chat-message ${own ? 'own' : ''}`}>
                      {!own && <small className="chat-message-author">{message.senderName}</small>}
                      {message.body && <p>{message.body}</p>}
                      <ProjectShareCard message={message} />
                      <time>{dateLabel(message.createdAt, true)}</time>
                    </article>
                  );
                })}
                <div ref={messageEndRef} />
              </div>
              <form className="chat-composer" onSubmit={sendMessage}>
                <textarea value={draft} onChange={(event) => setDraft(event.target.value)} rows={2} maxLength={8000} placeholder="Escreva uma mensagem..." aria-label="Mensagem" />
                <div className="chat-composer-tools">
                  <label className="chat-share-picker"><span>＋ Compartilhar projeto</span>
                    <select value={shareProjectId} onChange={(event) => setShareProjectId(event.target.value)} aria-label="Selecionar projeto para compartilhar">
                      <option value="">Selecionar projeto...</option>
                      {projects.map((project) => <option key={project.id} value={project.id}>{project.code ? `${project.code} · ` : ''}{project.name}</option>)}
                    </select>
                  </label>
                  <button className="primary-btn chat-send-btn" type="submit" disabled={sending || (!draft.trim() && !shareProjectId)}>{sending ? 'Enviando...' : 'Enviar ↗'}</button>
                </div>
                {shareProjectId && <small className="chat-share-selected">As informações disponíveis deste projeto serão incluídas na mensagem.</small>}
              </form>
            </>
          )}
        </section>
      </div>
    </section>
  );
}
