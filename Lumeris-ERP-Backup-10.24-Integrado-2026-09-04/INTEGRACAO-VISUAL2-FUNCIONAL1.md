# Integração Aplicação 2 (visual) + Aplicação 1 (funcional)

Esta versão foi montada a partir da Aplicação 1 como base funcional. Foram aplicados os estilos e a organização visual da Aplicação 2 nos elementos globais (sidebar, cabeçalho, cartões, formulários, tabelas, estoque, responsividade e tema escuro).

## Preservado da Aplicação 1
- `public/legacy/app.js` e os demais scripts legados de negócio e sincronização.
- Rotas, páginas, serviços, APIs, autenticação, permissões e integrações.
- Fluxos e campos existentes, inclusive a seleção do tipo de oportunidade e os detalhes de proposta mais recentes.
- Estrutura de estoque da Aplicação 1, incluindo o botão de adicionar item abaixo da lista.
- `package.json`, `vite.config.js`, scripts e testes da Aplicação 1.

## Incorporado da Aplicação 2
- Identidade visual executiva com sidebar escura e destaque amarelo.
- Cabeçalho superior com atalhos de notificações, mensagens, tema, sincronização e conta.
- Folhas `lumeris-reference.css`, `layout-fixes.css` e `dark-theme.css`.
- Ajustes visuais base do `modern.css` e recursos gráficos do cabeçalho/estoque.

O modo mock da Aplicação 2 não foi importado, pois a prioridade desta integração é manter o funcionamento da Aplicação 1.
