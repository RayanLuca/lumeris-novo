# v2.4.4 — CRM/propostas entre computadores

Correção isolada do CRM.

- Cada usuário continua recebendo o próprio CRM privado.
- O administrador recebe no servidor uma visão consolidada das oportunidades/propostas de todos os usuários.
- O consolidado é montado diretamente no PostgreSQL, sem depender de localStorage ou do navegador onde outro usuário entrou.
- O administrador é inscrito em um canal realtime próprio e recebe alterações de oportunidades privadas feitas por qualquer usuário.
- Ao administrador editar uma oportunidade de outro vendedor, a alteração é roteada para o campo privado do proprietário (`ownerUserId`), e não para o CRM privado do administrador.
- As demais telas e escopos não foram alterados.
