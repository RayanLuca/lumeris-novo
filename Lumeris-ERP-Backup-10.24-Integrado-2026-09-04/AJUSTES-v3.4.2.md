# Lumeris ERP v3.4.2 — Visualização Geral do Projeto

## Correção solicitada

A Visualização Geral do Projeto deixou de abrir o detalhamento abaixo da grade de projetos. Agora o clique em qualquer card abre uma tela interna dedicada, na mesma guia do navegador, seguindo o padrão já utilizado no detalhamento de custos do Controle Financeiro.

## Comportamento novo

- Clique no card do projeto → abre `Detalhes do Projeto` dentro do ERP.
- O seletor de projeto também abre diretamente o detalhamento.
- Botão `← Voltar para Visualização Geral` retorna à lista.
- Cards-resumo de Vendas, Financeiro, Protocolos e Instalação são clicáveis e levam ao bloco correspondente.
- Dados do projeto, Vendas, Financeiro, Protocolos, Instalação e Solicitações de materiais usam cards expansíveis (`details`) para garantir que todos possam ser abertos.
- Vendas, Financeiro e Instalação exibem etapa atual, descrição, data prevista, data realizada/atualização, responsável, última atualização e histórico completo.
- Protocolos exibem atividade, status, concessionária, previsão, observações e histórico de mudanças.
- Instalação também exibe os dados do serviço/agendamento vinculado.
- Solicitações de materiais mostram situação, solicitante, data, itens, quantidades e saída quando atendida.
- O detalhamento continua liberado para todos os setores que já possuíam acesso à Visualização Geral.
- Cards dos Kanbans setoriais que levam à visão geral passam a abrir diretamente o detalhamento do projeto.

## Validação

- `npm run check`: aprovado.
- Testes focados da visualização/layout/fluxos: 9/9 aprovados.
- Suíte `server/tests-v3/*.test.js`: 30 testes aprovados; 1 arquivo (`stability.test.js`) não iniciou porque o pacote `pg` não está instalado neste ambiente (o ZIP não contém `node_modules`).
