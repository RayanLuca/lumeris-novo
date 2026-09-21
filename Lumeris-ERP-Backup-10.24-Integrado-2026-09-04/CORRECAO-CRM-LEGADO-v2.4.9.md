# Lumeris ERP v2.4.9 — CRM com comportamento legado

Esta versão usa a v2.4.4 como base para preservar o novo modelo de sincronização multiusuário.

## Alterações exclusivas no CRM

- O Backlog volta a abrir o mesmo modal usado por **Nova oportunidade**.
- A oportunidade clicada é carregada no formulário antes da abertura.
- Após abrir, o modal posiciona o usuário no painel **Proposta fotovoltaica**, pronto para gerar/imprimir PDF.
- O clique funciona em qualquer etapa do funil.
- O card inteiro também pode abrir a oportunidade, exceto controles internos como seletor de etapa e botões.
- A duplicidade de IDs `opportunityDialog` / `opportunityForm` foi eliminada no React.
- Foi removida apenas a trava visual de abertura do CRM para reproduzir o comportamento da aplicação antiga; a persistência e o realtime continuam na arquitetura nova.

## Preservado

- PostgreSQL/Neon como fonte de verdade.
- Socket.IO e sincronização realtime.
- CRM privado por usuário.
- Administrador com visão consolidada.
- `persistAndConfirm("crm")` no salvamento.
- Demais módulos sem alteração funcional.
