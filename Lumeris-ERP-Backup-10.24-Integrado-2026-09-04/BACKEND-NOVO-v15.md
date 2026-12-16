# Lumeris ERP — Backend v15 PostgreSQL Authoritative

Esta versão troca o comportamento de persistência por um backend com **uma única fonte de verdade: PostgreSQL**. O navegador mantém somente cache de interface/sessão; dados empresariais válidos são confirmados no servidor antes de serem considerados sincronizados.

## Arquitetura

- **Frontend:** React + telas legadas já existentes, preservadas para não perder funcionalidades.
- **API:** Node.js + Express.
- **Banco:** PostgreSQL (Neon, Render PostgreSQL ou PostgreSQL próprio).
- **Tempo real:** Socket.IO para os navegadores e PostgreSQL `LISTEN/NOTIFY` entre instâncias do servidor.
- **Concorrência:** cada mutation é executada em transação e a revisão global é bloqueada com `FOR UPDATE`, serializando commits concorrentes de forma consistente.
- **Idempotência:** `mutationId` impede aplicar a mesma alteração duas vezes em reconexões/retries.
- **Convergência:** eventos instantâneos + heartbeat de revisão. Se um evento WebSocket for perdido, o cliente compara revisão e busca somente os campos alterados ou o snapshot necessário.
- **Segurança:** `/api/*` e o Socket.IO exigem token autenticado. O bypass antigo de `/api/sync` sem Bearer token foi removido.
- **Fail-fast:** sem `DATABASE_URL`, o servidor não inicia. O fallback JSON fica disponível somente para desenvolvimento quando `ALLOW_LOCAL_STORAGE=true` e nunca em produção.

## Dados preservados

O arquivo `server/data/realtime-store.json` incluído nesta entrega contém o snapshot existente da aplicação. Ele pode ser importado para o PostgreSQL com:

```bash
npm run import-data -- --dry-run
npm run import-data
```

Se o banco escolhido já tiver registros e você quiser conscientemente substituí-los pelo snapshot incluído:

```bash
npm run import-data -- --force
```

**Antes de usar `--force`, faça backup do banco atual.**

## Variáveis obrigatórias

```env
NODE_ENV=production
DATABASE_URL=postgresql://...
AUTH_SECRET=gere-um-segredo-longo-e-unico
ADMIN_TOKEN=gere-outro-segredo-longo-e-unico
INITIAL_ADMIN_USERNAME=adm
INITIAL_ADMIN_PASSWORD=senha-temporaria-forte
WEB_ORIGIN=https://SEU-DOMINIO
PG_POOL_MAX=10
REALTIME_HEARTBEAT_MS=5000
ALLOW_LOCAL_STORAGE=false
```

No Render, use o Web Service com `npm ci && npm run build` como Build Command e `npm start` como Start Command. Em Neon, copie a connection string pooled para `DATABASE_URL`.

## Como validar dois usuários

1. Publique backend/frontend com o mesmo serviço Node desta versão.
2. Importe o snapshot no PostgreSQL uma única vez.
3. Abra a aplicação em dois navegadores/perfis diferentes e autentique.
4. Crie ou edite um registro no navegador A.
5. O commit é feito no PostgreSQL, o `NOTIFY` é publicado apenas depois da transação confirmar e os sockets recebem `state:changed`.
6. O navegador B compara a nova revisão e atualiza os campos afetados. Atualizar a página não deve desfazer a alteração porque o snapshot volta do PostgreSQL.

## Regras de produção

Não configure `ALLOW_LOCAL_STORAGE=true` em produção. Não hospede esta versão como site apenas estático, pois Socket.IO e API precisam do processo Node ativo. Não use múltiplas bases diferentes entre instâncias. Todas as instâncias devem apontar para a mesma `DATABASE_URL`.
