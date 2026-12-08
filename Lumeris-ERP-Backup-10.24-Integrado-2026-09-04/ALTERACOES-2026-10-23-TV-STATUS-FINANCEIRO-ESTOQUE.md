# Alterações — TV Mês/Ano, Contas, Status Financeiro e Estoque

Data: 23/10/2026

## TV Mês e TV Ano
- O pódio e os cards individuais consideram apenas vendedores com faturamento positivo ou pelo menos uma venda no período selecionado.
- Os cards individuais mantêm o percentual atingido, sem exibir o valor monetário da meta individual.
- Os círculos de percentual por dezena foram ampliados e as regras responsivas foram preservadas.
- O subtítulo de modo/período e o slogan abaixo do título foram ocultados para liberar espaço sem modificar o estilo principal.
- O pódio foi alinhado à mesma lista filtrada usada nos cards individuais, incluindo métricas manuais.

## Contas a pagar e a receber
- O diálogo de edição oferece a classe do projeto (LE, IE, LMN/MN ou LSS).
- A classe é gravada no próprio projeto e sincronizada pelo escopo de projetos para ser reutilizada por toda a aplicação.
- Em lançamentos rateados entre vários projetos, a edição singular de classe/status fica oculta para não classificar incorretamente projetos diferentes.
- Em contas a pagar, há também um seletor de status operacional do projeto: Aberto, Novo ou Encerrado; ele não altera o status contábil da conta (paga/em aberto).

## Status Financeiro
- O Kanban mostra projetos com contas a pagar/receber vinculadas no período, além de projetos criados ou com histórico de status no período. Projetos cancelados que ainda tenham lançamentos financeiros vinculados também continuam visíveis.
- Os filtros de data inicial/final controlam o período de apuração.
- Os cards mostram Total em aberto, Encerrados, Novos, Quantidade atual, Total de MN/LMN, Total de LSS e Total de LE/IE.
- A quantidade atual segue a fórmula solicitada: abertos − encerrados + novos.
- A validação do backend aceita as novas etapas aberto/encerrado/novo e mantém compatibilidade com os estados legados.

## Estoque
- O formulário de novo item limpa os campos de identificação para não reutilizar dados do item anterior.
- Código IE automático obsoleto/duplicado é recalculado ao salvar; código manual duplicado é bloqueado.
- Cadastro duplicado pelo mesmo nome é sinalizado e o campo de nome desativa autocomplete do navegador para reduzir preenchimento indevido.

## Verificações
- `npm run check`: aprovado.
- Testes direcionados para esses módulos e regressões existentes: 21/21 aprovados.
- `npm run build`: não executado com sucesso neste ambiente porque o Vite não está instalado; a tentativa de instalar dependências expirou. Executar `npm ci` e depois `npm run build` no ambiente de desenvolvimento/implantação.
