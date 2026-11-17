# Ajuste visual TV Mês / TV Ano — 20/10/2026

- Cabeçalho reorganizado para manter a marca à esquerda, o título centralizado e data/relógio discretos à direita.
- TV Mês recebe a cápsula cinza de meta centralizada, pódio de três cartões e três painéis inferiores com percentuais e tabela comercial compacta.
- TV Ano mantém seus indicadores anuais no mesmo padrão visual, reutilizando a identidade de fundo preto, grafite e dourado.
- Tipografia definida por contexto: Julius Sans One para textos e Kdam Thmor Pro para valores e percentuais.
- Os dados do ranking continuam dinâmicos e ligados ao estado atual da aplicação; não foram fixados valores de vendas ou metas no CSS.

## Validação
testando
- `node --check public/legacy/app.js`: aprovado.
- `npm run check`: aprovado.
- `npm run build`: não executado com sucesso neste ambiente porque a dependência local `vite` não está instalada.
- `npm run test:stability`: 80 testes passaram e 3 falharam por questões preexistentes no ambiente/código de base: dois testes não conseguem carregar `pg`, e um teste de estoque espera timeout de 90000 ms enquanto o código atual usa 55000 ms. Esses pontos não estão relacionados à tela de TV.

## Correção complementar — 20/10/2026
- Corrigida a regra antiga `aspect-ratio: 1` nos indicadores da dezena, que fazia o percentual ficar no centro vertical do painel e empurrava a tabela para fora.
- Removida a altura fixa relativa de 100% na tabela interna; ela agora usa somente o espaço restante do cartão.
- Ajustada a distância entre pódio e painéis e reservado espaço inferior para que os cartões não fiquem cortados na borda da tela.
- Ajustada a distribuição vertical da TV Ano para manter cabeçalho, pódio e indicadores no mesmo viewport.

### Complemento — barras de progresso (2026-10-20)
- Reativada a barra de progresso dentro da cápsula da meta mensal, usando o percentual dinâmico `--goal-width`.
- Reativada a barra horizontal sob o percentual de cada dezena, usando `--period-progress` para preencher proporcionalmente a meta.
- Neutralizada a borda inferior antiga do percentual para que ela não pareça uma segunda barra.
- Alteração somente visual em `public/legacy/styles.css`; os cálculos e os dados de vendas foram preservados.

### Ajuste visual complementar — faixa da meta e proporções (20/10/2026)
- Atualizado o cabeçalho para a linha compacta da referência, com logo à esquerda, título central e data/hora discretas à direita.
- Substituída a cápsula cinza da meta mensal por uma faixa horizontal transparente: percentual centralizado, realizado à esquerda, meta à direita e barra de progresso logo abaixo.
- Ajustadas as proporções do pódio, mantendo o primeiro colocado um pouco mais alto e as laterais niveladas na base.
- Rebalanceados os três cartões das dezenas, com o percentual perto do cabeçalho, barra de progresso fina e tabela compacta dentro do cartão.
- TV Ano e TV Mês via CRM continuam sem reservar espaço para uma meta mensal que não aparece nesses modos.
- Nenhum valor comercial foi fixado no CSS; os números continuam vindo dos cálculos e registros já existentes.


### Coluna de % atingida nos cards inferiores — 20/10/2026
- Restaurada a quinta coluna `% atingida` na tabela de cada dezena: vendedor, propostas, vendas, taxa de conversão e atingimento da meta.
- O percentual é dinâmico: soma o valor de vendas daquele vendedor na dezena e compara com um terço da meta individual mensal cadastrada em Rank de Vendas (`salesRankSellerTargetForPeriod`).
- A contagem de propostas continua vindo das oportunidades reais do CRM e a contagem/valor de vendas vem dos lançamentos reais do ranking no estado sincronizado da aplicação. Nenhum percentual ou registro de venda foi fixado no layout.
- Ajustada a grade CSS para acomodar as cinco colunas dentro dos cards compactos da TV.
- Validação desta correção: `node --check public/legacy/app.js`; checagem de sintaxe estrutural do CSS.

### Integração dos indicadores manuais de TV — 21/10/2026
- Conectados os campos de propostas geradas, vendas fechadas, taxa de conversão e faturamento cadastrados em **Dados manuais para TV mês / TV ano** à exibição da TV.
- TV Mês agora permite escolher a faixa de dias (1–10, 11–20 ou 21–31). Os valores de propostas e vendas da faixa selecionada alimentam a tabela do card correspondente; a taxa de conversão é calculada a partir dessas quantidades.
- TV Ano agrega os indicadores manuais do ano selecionado e passa a exibir propostas, vendas e conversão nos indicadores gerais e no texto de resumo do pódio por vendedor.
- Para totais mensais, as faixas detalhadas têm prioridade sobre um registro antigo de mês completo, evitando somar os mesmos valores duas vezes. Os registros antigos continuam preservados como totais gerais.
- O cadastro agora atualiza um registro existente para o mesmo vendedor, visualização, período e faixa, em vez de criar duplicatas. Após salvar, mantém o modo e período selecionados para facilitar o lançamento de vários vendedores.
- A coluna `% atingida` permanece calculada pela meta individual e pelos valores registrados no ranking de vendas; quando não há indicador manual cadastrado para uma faixa, a tela preserva os dados calculados da aplicação.
- Validação: `node --check public/legacy/app.js`, `npm run check`, transpilation de JSX em `src/pages/Vendas.jsx` e teste isolado de agregação/uso das métricas manuais aprovados. `npm run build` não pôde ser executado porque `vite` não está instalado no ambiente de trabalho.
