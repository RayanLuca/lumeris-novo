# TV Mês / TV Ano — integridade dos indicadores e zoom

Data: 23/10/2026

## Fontes e regras dos dados

- A TV compartilhada usa os registros de oportunidades de toda a equipe (`state.opportunities`), sem herdar filtros de visibilidade da aba administrativa aberta pelo usuário. Os filtros de permissão da aplicação principal não foram alterados.
- O mês/ano selecionado no ranking principal é repassado para as URLs da TV, tanto com fonte CRM quanto com dados manuais.
- No modo CRM, vendas e conversão seguem as regras do ranking: oportunidades ganhas/perdidas por data de fechamento. A taxa individual não é recalculada como vendas fechadas no período dividido por propostas recém-criadas no mesmo período.
- Propostas e leads seguem a data de criação da oportunidade. O faturamento e o percentual atingido usam os valores de venda e as metas cadastradas no ERP.
- No modo manual, os indicadores continuam usando os registros de ranking e os dados manuais de TV cadastrados; o painel geral consolida esses valores por vendedor sem somar novamente os lançamentos de período completo quando existem registros por dezena.
- A meta mensal geral é lida de `state.salesTargets`. Na TV Ano, a meta geral é a soma das metas mensais do ano selecionado.
- O painel geral abaixo da data/hora consolida todo o time. Na TV Mês, exibe os percentuais por dezena (1–10, 11–20 e 21–último dia), incluindo a regra de carregar excedente para a próxima dezena. Na TV Ano, exibe os percentuais por quadrimestre.
- Quando há apenas um total agregado e não há datas/detalhamento para distribuir vendas entre períodos, o indicador de cada período mostra “—” em vez de estimar.

## Responsividade

O layout padrão da referência não foi redesenhado. Em janelas estreitas ou com pouco espaço vertical (como zoom alto), a TV muda para uma composição fluida e rolável, em vez de cortar cards. Foram exercitadas as larguras/alturas 1648×900, 1536×864, 1280×720, 1024×768, 1280×600, 960×540, 700×900 e 420×800 em Chromium; não houve overflow horizontal.

## Validação executada

- `npm run check`: aprovado.
- Testes direcionados de lógica TV: aprovados (período selecionado, conversão CRM, percentuais gerais com excedente por dezena).
- `npm run test:stability`: 84 testes passaram e 3 falharam neste ambiente por dependências ausentes (`pg`, pois `node_modules` não está instalado) e uma asserção existente relacionada a importação de estoque fora do escopo desta alteração. Não foram alterados arquivos de estoque ou backend para este ajuste.
- Não foi possível executar o build Vite completo sem instalar as dependências do projeto. A verificação de produção também exige configurar `DATABASE_URL`, `AUTH_SECRET` e `WEB_ORIGIN` do ambiente real; nenhum segredo foi incluído no pacote.
