const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const originalLoad = Module._load;

const users = [
  { id: 'user-a', name: 'Usuário atual', username: 'atual', role: 'usuario', active: true, sectors: ['projetos'], salt: 'private', passwordHash: 'private' },
  { id: 'user-b', name: 'Outro usuário', username: 'outro', role: 'usuario', active: true, sectors: ['instaladores'], salt: 'private', passwordHash: 'private' },
  { id: 'user-disabled', name: 'Desativado', username: 'off', role: 'usuario', active: false, sectors: [] },
];
const fakeDb = {
  async query(sql) {
    if (sql.includes("field='users'")) return { rows: [{ data: users }] };
    return { rows: [], rowCount: 0 };
  },
};
const registeredRoutes = [];
const fakeExpress = {
  Router() {
    return {
      get(path, handler) { registeredRoutes.push({ method: 'GET', path, handler }); },
      post(path, handler) { registeredRoutes.push({ method: 'POST', path, handler }); },
    };
  },
};

Module._load = function patchedLoad(request, parent, isMain) {
  const parentPath = String(parent?.filename || '').replace(/\\/g, '/');
  if (request === 'express' && parentPath.endsWith('/server/api/collaboration.js')) return fakeExpress;
  if (request === '../core/database' && parentPath.endsWith('/server/api/collaboration.js')) {
    return { db: () => fakeDb, transaction: async (fn) => fn(fakeDb), DB_SCHEMA: 'lumeris_realtime_v2' };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const { createCollaborationRouter } = require('../api/collaboration');
Module._load = originalLoad;

function responseStub() {
  return {
    statusCode: 200,
    body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test('a lista de participantes usa o cadastro global e não exige perfil administrador', async () => {
  const router = createCollaborationRouter({ store: {}, auth: { canScope: () => false } });
  const route = registeredRoutes.find((item) => item.method === 'GET' && item.path === '/people');
  assert.ok(route, 'rota GET /people registrada');
  const res = responseStub();
  await route.handler({ auth: { sub: 'user-a', role: 'usuario' } }, res, (error) => { throw error; });

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.users.map((user) => user.id), ['user-b']);
  assert.equal('passwordHash' in res.body.users[0], false);
  assert.equal('salt' in res.body.users[0], false);
});
