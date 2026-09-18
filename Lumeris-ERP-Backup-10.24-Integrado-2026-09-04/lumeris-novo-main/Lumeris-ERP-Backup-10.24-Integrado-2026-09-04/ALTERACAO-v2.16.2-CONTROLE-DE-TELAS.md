# v2.16.2 — Controle de telas por setor

- Menu lateral mostra somente telas autorizadas pelos setores do usuário.
- Grupos de menu sem nenhuma tela autorizada ficam ocultos.
- Navegação direta para tela sem permissão é bloqueada por `canAccessView`/`setView`.
- Ações de exportar/importar backup ficam visíveis somente ao administrador.
- Configuração de propostas e Usuários permanecem exclusivas do administrador.
- Matriz de telas por setor foi alinhada aos módulos atuais (Financeiro, Comercial, Vendas, Projetos, Instaladores, Engenharia e Diretoria).
- Backend continua validando os escopos de gravação em `/api/sync` via `auth.canScope`, impedindo que ocultar o menu seja a única proteção.

Validação executada: `npm run check`.
