# Ajuste do tema escuro — 30/10/2026

## O que mudou
- Centralizada a identidade do tema escuro em `src/dark-theme.css`, carregada depois das demais folhas pelo `src/main.jsx`.
- Definida uma paleta consistente de carvão/grafite para fundo, cartões, superfícies internas e campos, com bordas discretas e contraste legível.
- Removidas as regras duplicadas de tema escuro em `src/modern.css` e `src/pages/Communications.css` que competiam entre si.
- Padronizados painéis, indicadores, cartões de CRM, cartões financeiros, quadros kanban, grupos bancários, tabelas, filtros, modais, estoque, notificações e conversas.
- Corrigidos fundos de conteúdo de notificações e mensagens para que não apareçam retângulos cinza destoantes dentro dos cartões.
- Preservado o amarelo como cor de destaque e mantidas cores semânticas para estados positivos, atenção e atraso.
- Tema claro permanece sem alterações, pois as novas regras são condicionadas a `data-theme="dark"`.

## Validações
- `npm run check`: aprovado.
- `node --test server/tests-v3/communication-notifications.test.js`: 8 testes aprovados.
- Folhas CSS do tema e das telas de comunicação analisadas com PostCSS: sem erros de sintaxe.
- A compilação Vite não foi executada neste ambiente porque as dependências do frontend (incluindo `vite`) não estão instaladas.
