# Lumeris ERP Enterprise Realtime v9.0

Esta versão endurece o fluxo de persistência e sincronização para o cenário multiusuário no Render + Neon.

## Correções principais

- Persistência **cloud-first**: falha/quota de `localStorage` não bloqueia o POST ao backend.
- Lote de mutações possui fallback em memória e continua usando `mutationId` idempotente.
- Cadastro rápido de cliente/fornecedor usa o escopo funcional correto (CRM, Financeiro, Estoque, Protocolo ou Projetos) e só informa sucesso após confirmação do servidor.
- Se o cadastro rápido não for confirmado, a tela reverte o estado otimista para não fingir que houve gravação.
- Exclusão de usuário passa a esperar confirmação e reverte localmente em caso de falha.
- Reset de senha não usa mais senha padrão embutida no JavaScript; administrador informa uma senha temporária explicitamente.
- Removidas senhas master/padrão hardcoded do frontend.
- Resposta de sincronização enviada aos navegadores remove `passwordHash` e `salt` dos usuários.
- Backend preserva as credenciais existentes ao receber alteração de metadados de usuário sem hash/salt.
- Protocolo de sincronização atualizado para **14**, bloqueando clientes antigos em cache.
- Mantidos Socket.IO + heartbeat + PostgreSQL LISTEN/NOTIFY + revisão global + operações atômicas por registro.

## Testes

`npm test`: 34/34 aprovados.

O build Vite deve ser executado no Render com:

```bash
npm ci --include=dev && npm run build
```

## Atualização segura

Não execute `npm run import-data` ao atualizar uma instalação já conectada ao Neon. A atualização desta versão é de código; os dados atuais permanecem no banco.
