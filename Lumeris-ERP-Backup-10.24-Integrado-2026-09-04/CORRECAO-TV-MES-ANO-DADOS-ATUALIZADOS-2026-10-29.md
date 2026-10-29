# Correção — atualização dos dados da TV Mês / TV Ano — 29/10/2026

- Reduzido o intervalo de consulta do servidor para 10 segundos.
- Depois da carga inicial, a TV consulta a revisão do servidor e recebe somente os campos alterados; respostas sem alterações não substituem o estado exibido.
- O cache local é carregado somente na inicialização, evitando que uma falha de rede ou uma nova consulta restaure dados antigos sobre a última versão recebida.
- Ao retornar para a aba da TV ou torná-la visível novamente, a tela solicita imediatamente os dados atuais do servidor.
- Respostas sem dados atuais ou ausência de endpoint agora são tratadas como falha de atualização, evitando indicar visualmente que uma atualização foi concluída quando o estado não foi carregado.
- TV Mês e TV Ano usam a fonte unificada do Rank de Vendas: lançamentos manuais e fechamentos do CRM já sincronizados no mesmo registro entram uma única vez. Os indicadores de propostas e conversão continuam vindo do CRM ou dos dados manuais cadastrados para a TV.
- Os botões de TV do Rank de Vendas e do relatório CRM abrem a fonte unificada, e a tela da TV não permite que os indicadores manuais substituam o total de vendas do registro principal.
- Mantidos o layout, a ordem do ranking, o carrossel e as fontes de dados existentes.

## Validação
- `npm run check`: aprovado.
- `node --test server/tests-v3/tv-ranking-refresh.test.js`: aprovado.
- `npm run build`: aprovado.
- A atualização em produção ainda precisa ser confirmada após publicar a versão.
