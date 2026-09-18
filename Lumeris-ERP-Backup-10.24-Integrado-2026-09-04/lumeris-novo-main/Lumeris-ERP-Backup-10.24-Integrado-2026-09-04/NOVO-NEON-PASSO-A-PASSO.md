# Lumeris ERP v2.15.4 - Novo Neon

Esta versão já aceita o novo banco somente pela variável `DATABASE_URL`. Nenhuma senha fica gravada no código.

## 1. Preparar localmente
1. Copie `.env.neon.example` para `.env`.
2. Substitua somente `DATABASE_URL` pela **Pooled connection string** do novo projeto Neon.
3. Não envie `.env` ao GitHub.
4. Abra PowerShell nesta pasta e carregue a URL na sessão:
   `$env:DATABASE_URL="SUA_CONNECTION_STRING_DO_NOVO_NEON"`
5. Rode: `npm run neon:setup`

## 2. Restaurar o backup 10.24
Com a mesma sessão do PowerShell e o `DATABASE_URL` definido:
`npm run neon:restore -- "C:\CAMINHO\production-sync-full.json"`

O script se recusa a sobrescrever um banco com dados sem `--force`.

## 3. Conferir antes de mudar o Render
Rode a aplicação local e confira login, usuários, projetos, financeiro, estoque e CRM.

## 4. Trocar o Render
Somente depois da conferência:
- Render > serviço Lumeris > Environment
- altere `DATABASE_URL` para a Pooled connection string do NOVO Neon
- mantenha `PG_SSL=true`
- salve e faça novo deploy

O backend executa a migração/criação do schema automaticamente na inicialização.
