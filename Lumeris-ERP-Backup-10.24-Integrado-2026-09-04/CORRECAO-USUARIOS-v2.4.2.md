# Correção usuários v2.4.2

Correção isolada do módulo Usuários.

## Causa
O backend remove `salt` e `passwordHash` antes de devolver usuários ao navegador. O `normalizeState` do frontend reinsere esses campos como strings vazias. O frontend calculava `baseChecksum` incluindo esses campos vazios, enquanto o backend calculava o checksum removendo os campos secretos. Resultado: edição/exclusão de usuário podia retornar `record_conflict` mesmo sem concorrência real.

## Correção
- criado `userSyncPublicRecord()` no frontend;
- criado `userSyncChecksum()` para ignorar `salt`/`passwordHash`;
- cadastro/edição e exclusão usam o mesmo checksum público do backend;
- nenhuma regra dos demais módulos foi alterada;
- cache do script atualizado para `16.2.2-users-checksum-fix`.
