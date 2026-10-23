# Correção — TV Mês / TV Ano sem conteúdo (23/10/2026)

## Causa tratada
Os cards individuais consultam a meta por vendedor. A função antiga de leitura da meta assumia que `state.salesRankingEntries` e `state.salesTargets` sempre existiam como arrays. Em snapshots incompletos/legados da TV, a consulta podia lançar uma exceção enquanto o HTML era montado; como a atribuição de `innerHTML` é atômica, a tela ficava apenas com o fundo.

## Correções
- Tornada defensiva a leitura de metas individuais e metas globais quando uma coleção não está disponível.
- A preparação dos vendedores tem fallback para as linhas principais do ranking se um snapshot contiver dados opcionais incompletos.
- Os indicadores e os cards inferiores são preparados com tratamento de exceção isolado; uma falha nos detalhes não pode deixar toda a tela vazia.
- Preservado o layout TV Mês / TV Ano com cards individuais, pódio e dados dinâmicos da aplicação.

## Verificação
- `npm run check`: passou.
- Os testes de estabilidade foram executados; parte falhou no ambiente de validação por dependências ausentes (`pg`) e por testes existentes sem relação direta com a TV. O build não pôde ser executado porque `vite` não está instalado neste ambiente.
