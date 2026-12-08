# Correção isolada — Usuários v2.4.1

Esta versão altera somente o fluxo de persistência do módulo Usuários e o controle de concorrência de registros de usuário no backend.

- Cadastro/edição usa `sync.patch` atômico somente no campo `users`.
- Em `record_conflict`, a tela recarrega a versão atual e tenta a operação uma única vez sobre a base nova.
- O checksum de concorrência de usuários ignora `salt` e `passwordHash`, pois esses campos são secretos e não são devolvidos pelo GET `/api/sync`.
- Reset de senha e exclusão usam o mesmo fluxo isolado.
- Login duplicado é verificado novamente contra a lista mais recente do servidor.
- Nenhum módulo empresarial, CRM, estoque, financeiro, vendas ou ranking foi alterado.
