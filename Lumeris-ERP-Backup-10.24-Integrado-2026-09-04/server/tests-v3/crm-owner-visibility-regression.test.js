const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const appPath = path.join(__dirname, '../../public/legacy/app.js');
const source = fs.readFileSync(appPath, 'utf8');

test('CRM trata IDs de responsáveis como strings e preserva fallback de registros legados', () => {
  assert.match(source, /function opportunityOwnerDisplay\(opportunity = \{\}\)/);
  assert.match(source, /String\(user\?\.id \|\| ""\)\.trim\(\) === ownerUserId/);
  assert.match(source, /function canViewOpportunity\(opportunity = \{\}\)/);
  assert.match(source, /if \(linkedUserExists\) return false/);
  assert.match(source, /\.includes\(owner\)/);
});

test('CRM oferece responsáveis ativos sem duplicar IDs e resolve nomes sem diferenciar maiúsculas', () => {
  assert.match(source, /function opportunityOwnerSelectOptions\(currentOpportunity = null\)/);
  assert.match(source, /user\.active !== false/);
  assert.match(source, /normalizeLoginText\(user\.name \|\| user\.username\)/);
  assert.match(source, /function readOpportunityOwnerFromForm\(\)/);
});

test('sessão resolve o usuário por ID textual ou username normalizado', () => {
  assert.match(source, /function currentSessionUser\(\)/);
  assert.match(source, /String\(item\?\.id \|\| ""\)\.trim\(\) === sessionUserId/);
  assert.match(source, /normalizeLoginText\(item\?\.username \|\| ""\) === sessionUsername/);
});
