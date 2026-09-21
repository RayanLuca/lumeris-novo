# Lumeris ERP v2.15.0

- Navegação otimizada para pintar a nova tela antes de cálculos pesados.
- Índice em memória para custos/lançamentos por projeto, evitando varrer todas as transações e extratos repetidamente para cada projeto.
- Controle Financeiro agora consolida caixa realizado de extratos bancários, baixas de A Receber/A Pagar e notas fiscais efetivamente recebidas/pagas.
- Vínculos são deduplicados: um lançamento já representado por extrato bancário não é contado novamente.
- O gráfico/resumo mensal usa a mesma fonte consolidada.
