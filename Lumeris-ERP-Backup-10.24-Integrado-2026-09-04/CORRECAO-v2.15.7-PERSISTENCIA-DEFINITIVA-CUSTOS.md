# v2.15.7 — Persistência definitiva de custos

## Problema corrigido
Bancos e instalações podiam aparecer imediatamente em Custos do Projeto, mas alguns segundos depois o servidor rejeitava a sincronização e a interface revertia o estado, removendo o custo.

## Causa
Os salvamentos de Banco e Instalações estavam usando `persistAndConfirm("all")`. Isso enviava todos os módulos do ERP e fazia o backend validar permissões de módulos não alterados. Para usuários setoriais, o commit podia ser rejeitado mesmo que o usuário tivesse permissão no Banco/Instalações.

## Correção
- Banco confirma somente o escopo `financeiro`.
- Instalações confirmam somente `projetos`, `financeiro` e `estoque`.
- Mantida a confirmação obrigatória do PostgreSQL antes da mensagem de sucesso.
- Mantido rollback em erro real do servidor.
- Mantida a regra de permitir custos acima de 100% do orçamento.
- Mantida a exibição de movimentos bancários em Notas Fiscais do Projeto.
