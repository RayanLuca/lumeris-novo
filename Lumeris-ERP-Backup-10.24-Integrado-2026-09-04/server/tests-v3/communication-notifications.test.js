const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (request === '../core/database' && String(parent?.filename || '').replace(/\\/g, '/').endsWith('/server/enterprise/notifications.js')) {
    return { DB_SCHEMA: 'lumeris_realtime_v2' };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const { diffActivityChanges, createActivityEvent, insertNotifications } = require('../enterprise/notifications');
Module._load = originalLoad;

test('gera evento de notificação para novo projeto', () => {
  const changes = diffActivityChanges('projects', [], [{ id: 'project-1', name: 'Projeto Solar' }]);
  assert.equal(changes.length, 1);
  const event = createActivityEvent(changes[0]);
  assert.equal(event.title, 'Novo projeto cadastrado');
  assert.match(event.message, /Projeto Solar/);
  assert.equal(event.projectId, 'project-1');
});

test('identifica mudança de data em instalação', () => {
  const before = [{ id: 'inst-1', projectId: 'project-1', name: 'Instalação', scheduledDate: '2026-10-30' }];
  const after = [{ id: 'inst-1', projectId: 'project-1', name: 'Instalação', scheduledDate: '2026-11-02' }];
  const changes = diffActivityChanges('installations', before, after);
  const event = createActivityEvent(changes[0]);
  assert.equal(event.title, 'Data de instalação alterada');
  assert.equal(event.eventType, 'date');
  assert.match(event.message, /2026-11-02/);
});

test('registra status do projeto como atualização de status', () => {
  const changes = diffActivityChanges('projectSectorStatuses', [], [{ id: 'status-1', projectId: 'project-1', sector: 'Instalação', stage: 'Agendado' }]);
  const event = createActivityEvent(changes[0]);
  assert.equal(event.title, 'Status do projeto atualizado');
  assert.equal(event.eventType, 'status');
  assert.equal(event.projectId, 'project-1');
});

test('não gera notificações quando o registro não mudou', () => {
  const row = { id: 'protocol-1', projectId: 'project-1', status: 'Em análise' };
  assert.deepEqual(diffActivityChanges('protocols', [row], [{ ...row }]), []);
});

test('notifica cada nova data adicionada ao cronograma de instalação', () => {
  const before = [{ id: 'inst-2', projectId: 'project-1', name: 'Instalação', scheduledDates: ['2026-11-02'] }];
  const after = [{ id: 'inst-2', projectId: 'project-1', name: 'Instalação', scheduledDates: ['2026-11-02', '2026-11-03'] }];
  const changes = diffActivityChanges('installations', before, after);
  const event = createActivityEvent(changes[0]);
  assert.equal(event.title, 'Data de instalação alterada');
  assert.equal(event.eventType, 'date');
  assert.match(event.message, /datas adicionadas: 2026-11-03/);
});

test('gera evento quando uma inspeção técnica é criada ou enviada', () => {
  const created = createActivityEvent({
    field: 'technicalInspections', action: 'created',
    after: { id: 'inspection-1', projectId: 'project-1', name: 'Inspeção completa', status: 'draft' },
  });
  assert.equal(created.title, 'Nova inspeção técnica criada');
  assert.equal(created.projectId, 'project-1');

  const submitted = createActivityEvent({
    field: 'technicalInspections', action: 'updated',
    before: { id: 'inspection-1', projectId: 'project-1', name: 'Inspeção completa', status: 'draft' },
    after: { id: 'inspection-1', projectId: 'project-1', name: 'Inspeção completa', status: 'submitted' },
  });
  assert.equal(submitted.title, 'Inspeção técnica enviada');
  assert.match(submitted.message, /enviada para revisão/);
});

test('gera evento específico para anexo novo em inspeção técnica', () => {
  const event = createActivityEvent({
    field: 'technicalInspections', action: 'updated',
    before: { id: 'inspection-1', projectId: 'project-1', name: 'Inspeção técnica', status: 'draft' },
    after: { id: 'inspection-1', projectId: 'project-1', name: 'Inspeção técnica', status: 'draft' },
    details: { evidence: true, fieldKey: 'panelsBefore', fileName: 'telhado.jpg' },
  });
  assert.equal(event.title, 'Nova evidência na inspeção técnica');
  assert.match(event.message, /telhado.jpg/);
});


test('oculta detalhes financeiros de usuários sem acesso ao financeiro', async () => {
  const inserted = [];
  const client = {
    async query(sql, params = []) {
      if (sql.includes("select data") && sql.includes("field='users'")) {
        return { rows: [{ data: [
          { id: 'admin-user', name: 'Administrador', role: 'administrador', sectors: ['financeiro', 'projetos'], active: true },
          { id: 'finance-user', name: 'Financeiro', role: 'usuario', sectors: ['financeiro'], active: true },
          { id: 'project-user', name: 'Projetos', role: 'usuario', sectors: ['projetos'], active: true },
        ] }] };
      }
      if (sql.includes('insert into lumeris_realtime_v2.app_notifications')) {
        // INSERT em lote: 15 parametros por linha.
        for (let i = 0; i < params.length; i += 15) inserted.push(params.slice(i, i + 15));
        return { rowCount: params.length / 15 };
      }
      return { rows: [], rowCount: 0 };
    },
  };
  await insertNotifications(client, {
    mutationId: 'finance-test', actor: { actorId: 'admin-user', actorName: 'Administrador' },
    events: [{ field: 'transactions', action: 'created', after: { id: 'tx-1', projectId: 'project-1', name: 'Pagamento fornecedor', amount: 12345 }, projectName: 'Projeto Solar', eventKeySuffix: 'tx-1' }],
  });
  const byUser = new Map(inserted.map((row) => [row[2], row]));
  assert.equal(inserted.length, 2, 'o autor da alteração não deve receber notificação');
  assert.equal(byUser.has('admin-user'), false);
  const financeNotification = byUser.get('finance-user');
  const projectNotification = byUser.get('project-user');
  assert.match(financeNotification[5], /Lançamento financeiro criado/);
  assert.equal(projectNotification[5], 'Atualização no financeiro');
  assert.doesNotMatch(projectNotification[6], /12345|Pagamento fornecedor/);
  assert.equal(projectNotification[13], 'visualizacaoprojeto');
  assert.equal(JSON.parse(projectNotification[14]).restricted, true);
});
