# Teste de aceite multiusuário

Execute este roteiro depois do deploy.

- `/api/health` deve retornar `ok: true`, `storage: "postgres"`, `authoritativeStore: "postgresql"` e `database.ok: true`.
- Abra dois navegadores/perfis. Em ambos, o indicador realtime deve conectar.
- No navegador A, crie um registro em CRM. No B ele deve aparecer sem recarregar a página.
- No B, edite o registro. No A a alteração deve aparecer sem recarregar.
- Atualize os dois navegadores: o dado deve continuar igual, vindo do PostgreSQL.
- Repita para estoque, projetos/protocolos e financeiro com usuários que tenham os setores necessários.
- Crie um usuário administrador/permitido em A e valide o login dele em B.
- Desconecte temporariamente a rede de B, altere algo em A, reconecte B: o heartbeat/revisão deve fazer B convergir para a revisão mais nova.
- Reinicie o serviço Node. Após voltar, os dados devem permanecer, porque não dependem da memória do processo.
