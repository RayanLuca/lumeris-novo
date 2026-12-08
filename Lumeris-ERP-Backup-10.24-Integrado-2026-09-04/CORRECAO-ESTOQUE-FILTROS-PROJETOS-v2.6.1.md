# v2.6.1 — Estoque: filtros integrados e projetos em aberto

## Tela mais limpa
O painel fixo de filtros foi removido da área principal.
Ao clicar em um card de categoria, o detalhe aberto contém:
- o filtro completo do estoque;
- a categoria visual já selecionada;
- os materiais daquela categoria;
- status verde/amarelo/vermelho preservado.

## Saída de materiais
O campo "Projeto de destino" agora é preenchido diretamente a partir de `state.projects`,
a mesma fonte usada pela tela Projetos.

São exibidos apenas projetos em aberto, excluindo:
- concluído;
- cancelado;
- finalizado;
- encerrado.

Projetos ativos, em orçamento, homologação, liberados para instalação e pausados continuam disponíveis.

## Preservado
- sincronização realtime/Neon;
- baixa automática por instalações;
- movimentos de estoque;
- financeiro;
- CRM e propostas.
