# Correção — Pesquisa por dia na alocação de funcionários

## Problema
Na tela **Presenças e alocação de equipe**, a pesquisa por dia (filtro de histórico de alocações) não retornava resultados de forma confiável.

### Causas identificadas
1. O filtro de histórico era preenchido automaticamente com a **data de hoje**. Se não houvesse alocações cadastradas no dia corrente, a tabela aparecia vazia ("não está retornando").
2. Comparação de data estrita (`item.date !== date`) sem normalização — qualquer diferença de formato (espaços, ISO parcial, etc.) fazia o filtro descartar registros válidos.
3. Filtro só era aplicado ao clicar em "Pesquisar histórico" (submit do formulário). Mudanças na data ou no funcionário não atualizavam a lista automaticamente.

## Correções aplicadas (em `public/legacy/app.js`)

1. **Não força mais a data de hoje no filtro de histórico**  
   Ao abrir a tela, o campo "Pesquisar por dia" fica vazio e lista **todas** as alocações. O usuário escolhe o dia quando quiser filtrar.

2. **Normalização de data** (`normalizeAllocationDate`)  
   Garante comparação correta em formato `YYYY-MM-DD`, aceitando pequenas variações de formato nos registros já salvos.

3. **Filtro em tempo real**  
   Ao alterar a data, o funcionário ou o texto de busca, a lista atualiza imediatamente (sem precisar clicar em "Pesquisar histórico").

4. **Mensagem de vazio mais clara**  
   Indica quando o resultado está vazio por causa dos filtros e sugere limpar a data para ver o histórico completo.

## Como validar
1. Abrir a tela Presenças.
2. Verificar que a tabela de alocações mostra o histórico completo (sem filtro de data por padrão).
3. Selecionar uma data no campo "Pesquisar por dia" → a lista deve filtrar na hora.
4. Limpar a data → volta a mostrar todas as alocações.
5. Salvar uma nova alocação → o filtro é preenchido com a data salva e a lista mostra o que acabou de ser registrado.

Arquivo corrigido: `public/legacy/app.js` (também disponível como `app.js-fixed-alocacao.js` nesta pasta).
