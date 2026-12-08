# Correção de gravação do estoque e filtros por empresa — 16/10/2026

## Alterações

- O endpoint transacional de importação de estoque retorna somente os campos necessários para confirmar o catálogo, em vez de devolver toda a base operacional.
- O frontend mescla os dados autoritativos do estoque com a base remota existente, preservando campos de CRM, projetos e financeiro.
- A importação usa timeout próprio de 120 segundos; gravações de sincronização podem aguardar até 90 segundos e os erros de timeout exibem uma mensagem legível.
- A tela **Contas a receber** inclui filtro por empresa: Todas, Lumeris ou Iluminar.
- A tela **Contas a pagar** inclui filtro por empresa: Todas, Lumeris ou Iluminar.
- Os filtros usam a lógica financeira existente, considerando primeiro o projeto vinculado ao lançamento.
- Foi verificada a grafia da marca nos arquivos ativos: não foram encontradas ocorrências com dois “l” em “Iluminar”.

## Validação

- `npm run check`: aprovado.
- `node --test server/tests-v3/stock-import-company-filters.test.js`: 2 testes aprovados.
- A suíte completa `server/tests-v3` contém falhas pré-existentes em verificações de outras áreas e não pôde executar um teste por ausência do pacote `pg` neste ambiente.
- A compilação Vite não foi concluída porque a instalação de dependências expirou neste ambiente. Fazer build e validar a publicação em ambiente de teste antes de produção.

## Publicação

Publicar frontend e backend juntos. A gravação transacional de estoque depende da rota `/api/stock/import` no backend atualizado. Fazer backup antes de substituir a versão em produção.
