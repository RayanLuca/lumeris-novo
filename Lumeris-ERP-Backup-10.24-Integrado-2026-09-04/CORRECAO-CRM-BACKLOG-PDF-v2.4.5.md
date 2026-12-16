# Lumeris ERP v2.4.5 — Backlog com acesso à proposta/PDF

Base: v2.4.4.

A sincronização multiusuário do CRM não foi alterada.

## Correção
- Os cards do pipeline/backlog agora possuem **Abrir proposta / PDF**.
- O botão abre a oportunidade correspondente no modal completo do CRM.
- A tela rola automaticamente até **Proposta fotovoltaica**.
- Permanecem disponíveis **Imprimir / PDF**, **Criar IE**, **Criar IEP**, **Criar IEV** e **Criar MN**.
- O administrador pode abrir e imprimir propostas consolidadas de outros usuários, inclusive em outro computador, usando os dados já sincronizados pelo PostgreSQL.

## Mantido sem alterações
- PostgreSQL e schema realtime.
- CRM privado por usuário.
- Visão consolidada do administrador.
- Socket.IO e eventos realtime.
- Gravação/edição/exclusão do CRM.
- Todos os demais módulos.
