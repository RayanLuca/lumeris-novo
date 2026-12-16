# Lumeris ERP Enterprise v12.0

Nova base empresarial do Lumeris ERP. O frontend e os dados existentes foram preservados, enquanto o backend e o armazenamento foram reconstruídos para uso multiusuário em tempo real.

## Arquitetura

- Frontend: React + Vite + telas legadas preservadas.
- API: Node.js + Express.
- Banco: PostgreSQL/Neon.
- Realtime: PostgreSQL LISTEN/NOTIFY + Socket.IO.
- Persistência: registros independentes em `app_records`, configurações em `app_singletons`, revisão em `app_meta`.
- Concorrência: merge de campos por registro; alterações em registros diferentes nunca regravam o ERP inteiro.
- Idempotência: cada lote usa `mutationId`, impedindo gravação duplicada em retry.
- Segurança: credenciais de usuários não são devolvidas pelo endpoint de sincronização.
- Auditoria: mutações registradas em `audit_events`.
- Backup: snapshots manuais em `app_backups`.

## Migração dos dados atuais

No primeiro start usando o mesmo `DATABASE_URL` do Neon atual, a aplicação lê `sync_state` e migra automaticamente todos os dados para as novas tabelas. A tabela antiga não é apagada.

**Não execute `npm run import-data` ao atualizar o ambiente atual.**

## Render

Build command:

```bash
npm ci --include=dev && npm run build
```

Start command:

```bash
npm start
```

Node recomendado: 22.x.

## Testes

```bash
npm test
npm run check
npm run verify-architecture
```

A suíte desta entrega possui 50 testes automatizados aprovados.

## Execução local (localhost)

```bash
npm install
npm run local
```

Abra `http://localhost:5173`.

A API roda em `http://localhost:8787` e o Vite faz o proxy automaticamente. Mantenha um `.env` na raiz com a `DATABASE_URL` do Neon e as variáveis de autenticação.


## Presenças e alocação de equipe

A navegação **Presenças e equipe** permite registrar presença, falta e saída antecipada por funcionário e data, além de alocar cada pessoa a um projeto/obra com local de atuação, responsável e observações. Os registros são armazenados nos campos compartilhados `attendanceRecords` e `employeeAllocations`, sincronizados pelo escopo operacional de projetos. O acesso é concedido a administradores e aos setores Projetos, Instaladores e Diretoria.
