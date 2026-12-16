# Integração das telas TV Mês e TV Ano — 23/10/2026

O protótipo visual `visual-match-screen-crafter-main` foi integrado à aplicação completa Lumeris ERP sem substituir o aplicativo por outro projeto e sem importar os números de demonstração do protótipo.

## O que foi integrado
- Fundo fotográfico solar do protótipo em `public/assets/ranking-tv-bg-solar.jpg`, combinado com as camadas e o brilho dourado do pódio do ERP.
- Fontes Julius Sans One e Kdam Thmor Pro para os textos e os números das telas de TV.
- Indicadores globais dinâmicos para total vendido, meta e taxa de conversão.
- Preservados o pódio real e os cards individuais, com vendas, meta, percentual atingido, propostas, vendas fechadas, conversão, percentuais por dezena/período e leads por vendedor.
- Corrigida a referência a `rankingTvKpisHtml`, que era chamada no renderizador sem existir, e adicionada uma tela de recuperação para que uma exceção inesperada não deixe somente o fundo vazio.
- Protegida a leitura de registros de ranking em snapshots antigos/incompletos.

## Fontes de dados
O layout usa os dados carregados pelo próprio ERP (CRM, metas e indicadores manuais cadastrados). Os valores de demonstração hardcoded do protótipo React não são utilizados.

## Validação
Executado `node --check public/legacy/app.js` e `npm run check`. O build Vite requer a instalação das dependências do projeto (`npm ci`), que não vieram incluídas no ZIP de origem.
