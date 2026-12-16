# Pontes App 1 ↔ v2 e backup unificado (fase 4)

Implementação: `server/v2/pontes.js` + migração
`migrations/004_ligacao_app1.sql` + ganchos mínimos em
`server/index.js` (venda fechada, backups) e `server/v2/index.js`
(sincronização na leitura). O desenho completo está no cabeçalho de
`pontes.js`; este arquivo guarda o que a integração final precisa.

## Chave de ligação

`lumeris_v2.ligacao_app1 (tipo, id_app1, tabela_v2, id_v2, hash,
criado_em, atualizado_em)`, PK `(tipo, id_app1)`:

| tipo | origem App 1 | destino v2 |
|---|---|---|
| `cliente` | `people` type cliente/ambos | `fiscal_tomadores` |
| `oportunidade` | `opportunities` (todos os buckets) | `crm_oportunidades` |
| `projeto` | `projects` | `instalacao` (+ `projeto_detalhes`, `centros_custo`) |
| `venda` | `sales` com oportunidade | `vendas` |
| `parcela` | `transactions` receber da venda/projeto | `contas_parcelas` (`id_v2` = `n`, origem `instalacao`, ref = projeto v2) |
| `usuario` | `users` | `acesso_usuarios` (id numérico estável) |

Idempotente por hash do registro mapeado: App 1 sem mudança = linha v2
intocada (edição v2 sobrevive); nada é apagado dos dois lados.

## Disparos e rotas

- `POST /api/v2/pontes/sincronizar` (administrador, header `X-Lumeris: 1`)
- `GET /api/v2/pontes/status`, `GET /api/v2/pontes/projeto/:idApp1`
  (leitura consolidada App 1 + v2 + financeiro + entrega + estoque)
- Leitura das telas v2 (`contas`, `instalacao`, `manutencao`,
  `continua`, `preventiva`, `seguros`, `fluxo`, `resumo`,
  `estoque/opcoes`, `entrega/projetos`, `obras/projetos`,
  `crm/oportunidades`): sincroniza se a revisão da App 1 mudou.
- `POST /api/sales/commit-flow`: após a venda, sincroniza e devolve
  `ponte:{ok,...}` no recibo (falha da ponte não desfaz a venda).

## Tabelas de projeto (lacuna fechada nesta fase)

`GET/POST/PUT/DELETE /api/v2/instalacao|manutencao|continua|preventiva|seguros`
(+ `POST .../:id/renovar` em seguros/preventiva) não eram despachadas
por nenhum módulo portado e respondiam 404 — CrudPage (Projetos
instalação/manutenção, Seguro, Monitoramento, Preventiva) e
Projeto360 dependem delas. Porte de `fin/Tabelas.java`,
`fin/Vigencia.java`, `fin/Preventiva.java` e `Projetos.calcSeguros`
em `pontes.js`, com `calcInstalacao/calcManutencao/calcContinua`
exportados de `api/indicadores.js`. `mao_obra`/`bonificacao` na lista
saem 0 (gancho vazio, como em indicadores; custo por pessoa vem de
`pessoas/rateio`). Escrita exige a aba da tabela (ou administrador);
leitura segue a guarda geral.

## Backup unificado

Formato do arquivo: estado da App 1 como hoje **+ chave extra**
`lumerisV2: {versao:1, schema:'lumeris_v2', exportadoEm, tabelas:
{nome:[linhas]}, contagens, observacao}` com todas as tabelas de
`lumeris_v2` exceto `schema_migrations` e `sessoes`.

- `POST /api/admin/backups` → `{ok, backup, dados}` (`dados` = arquivo
  completo). App 1 antiga importa esse arquivo pela tela ignorando `lumerisV2`
  (normalizeState é lista branca; via API direta na versão antiga a
  chave viraria um campo de estado a mais — não quebra, mas incha).
- `POST /api/admin/import-backup` aceita `lumerisV2` no corpo, em
  `data`/`state` ou na raiz do arquivo; sem ele (backup antigo),
  restaura só a App 1 como hoje e responde
  `backupV2:{restaurado:false,...}`. Com ele, valida o formato antes,
  restaura App 1, restaura as tabelas v2 em transação (só tabelas
  conhecidas; desconhecidas ignoradas e relatadas em
  `backupV2.ignoradas`; `trilha` via DISABLE TRIGGER quando possível,
  senão mantida e relatada) e resincroniza a ponte.
- `POST /api/v2/backup/exportar` (arquivo JSON) e
  `POST /api/v2/backup/importar` com
  `{lumerisV2, confirmacao:'restaurar-backup-v2'}` — só administrador.
- Segredos: `banco_cred`/`fiscal_certificados` vão cifrados com
  `LUMERIS_CHAVE` como estão; **a mesma chave precisa acompanhar o
  backup por fora do arquivo**, senão não abrem no destino. Limite de
  35 MB do `express.json` vale para as rotas atuais.

## Religação dos botões (feita na fase 5 — frontend)

Exportar busca o arquivo unificado do servidor (fallback: estado local
com aviso) e importar envia `lumerisV2` inteiro ao servidor, com toast
dizendo se os módulos novos foram restaurados/mantidos. O desenho
aplicado em `public/legacy/app.js` foi:

1. `exportBackup` (linha ~29497) — trocar o corpo por buscar o arquivo
   unificado do servidor (com fallback para o estado local):

```js
async function exportBackup() {
 try {
  const response = await fetchWithTimeout("/api/admin/backups", {
   method: "POST", headers: { "Content-Type": "application/json" },
   credentials: "same-origin", cache: "no-store", body: "{}",
  }, 60000);
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.dados) throw new Error(result.message || result.error || `Falha HTTP ${response.status}`);
  download(`financeiro-lumeris-backup-${todayIso}.json`, JSON.stringify(result.dados, null, 2), "application/json");
  toast("Backup completo exportado (Aplicação 1 + módulos novos).");
 } catch (error) {
  toast(`Não foi possível exportar o backup completo (${error.message}). Exportando só o estado atual.`);
  download(`financeiro-lumeris-backup-${todayIso}.json`, JSON.stringify(state, null, 2), "application/json");
 }
}
```

2. `importBackup` — capturar `lumerisV2` antes do `normalizeState`
   (logo após o bloco `const importedData = ...`, linha ~29541) e
   enviá-lo no corpo (linha ~29566, `data: normalizedData,`):

```js
  const lumerisV2 = source.lumerisV2 || importedData.lumerisV2 || null;
  // ...
     body: JSON.stringify({
      mutationId,
      clientId: syncClientId(),
      data: normalizedData,
      lumerisV2,
     }),
```

Opcional: no sucesso, `result.backupV2` diz se as tabelas novas foram
restauradas (`restaurado`, `tabelas`, `ignoradas`) para o toast.
