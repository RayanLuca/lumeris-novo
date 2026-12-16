# TV Mês / TV Ano — cards individuais por vendedor — 23/10/2026

## Alterações
- Mantido o cabeçalho, os indicadores globais e o pódio atual, reforçando visualmente o total vendido e a meta e reduzindo o destaque da taxa de conversão global.
- Refeito o conteúdo dos três cards inferiores visíveis para que cada card apresente somente o desempenho do vendedor correspondente, sem repetir uma tabela geral de vendedores.
- Substituído o indicador “Dias na atividade” por “% atingida”, calculado com o faturamento do vendedor e sua meta no período.
- Cada card individual agora mostra total de vendas, meta de vendas, barra de atingimento, propostas, vendas fechadas, conversão, gráficos circulares por período, barras de leads por período, total de leads e média de leads.
- TV Mês usa as três dezenas (1–10, 11–20 e 21–último dia do mês). TV Ano mantém o mesmo desenho e apresenta os três quadrimestres (jan–abr, mai–ago, set–dez), mais adequados ao período anual.
- A contagem de leads é derivada das oportunidades/lead cadastradas no CRM e agrupada por vendedor e data. Percentuais de subperíodos anuais sem detalhamento disponível são mostrados como “—”, para não inventar uma distribuição de vendas.
- Preservado o carrossel horizontal com três cards por vez e avanço automático, mantendo os vendedores adicionais.

## Arquivos alterados
- `public/legacy/app.js`
- `public/legacy/styles.css`

## Validação
- `npm run check`: aprovado.
- Regras CSS adicionadas neste ajuste: parser CSS sem erros.
- `npm run build`: não executado com sucesso porque o ambiente não possui a dependência local `vite` (`vite: not found`).
