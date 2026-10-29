# Correção — atualização dos dados da TV Mês / TV Ano — 29/10/2026

- Reduzido o intervalo de consulta do servidor de 65 para 30 segundos.
- Ao retornar para a aba da TV ou torná-la visível novamente, a tela solicita imediatamente os dados atuais do servidor.
- Respostas sem dados atuais ou ausência de endpoint agora são tratadas como falha de atualização, evitando indicar visualmente que uma atualização foi concluída quando o estado não foi carregado.
- Mantidos o layout, a ordem do ranking, o carrossel e as fontes de dados existentes.

## Validação
- `node --check public/legacy/app.js`: aprovado.
- A atualização em produção ainda precisa ser confirmada com a aplicação conectada ao servidor real.
