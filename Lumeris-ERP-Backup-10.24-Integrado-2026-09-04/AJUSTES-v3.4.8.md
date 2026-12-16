# Ajustes v3.4.8 — Visualização Geral x Kanbans

- Corrigida a divergência entre os cards superiores e os cards detalhados da Visualização Geral do Projeto.
- Todos os blocos de Vendas, Financeiro e Instalação passam a usar o mesmo snapshot do status mais recente do Kanban.
- Protocolos também usam o mesmo recorte do projeto carregado na tela.
- A tela agora é renderizada de forma atômica: cabeçalho, resumo e detalhes são montados antes de substituir o DOM, evitando misturar informações de projetos diferentes se algum dado legado estiver malformado.
- Solicitações de materiais antigas/malformadas não interrompem mais a renderização de todo o detalhe do projeto.
- O snapshot autoritativo do backend continua sendo consultado automaticamente e os registros recebidos são normalizados antes de entrar no estado local.
- Mantida a regra de alerta amarelo após 15 dias sem atualização do setor.
