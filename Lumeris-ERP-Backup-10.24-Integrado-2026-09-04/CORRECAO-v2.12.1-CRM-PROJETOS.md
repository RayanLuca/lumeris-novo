# v2.12.1

Correções:
- mudança de etapa do CRM agora é atômica no backend;
- Ganho salva stage, stageId, readyForSale, wonAt e closedDate juntos;
- falha no backend reverte a alteração local em vez de mostrar falso sucesso;
- Vendas recebe imediatamente a oportunidade confirmada em Ganho;
- detalhe de Custos do Projeto abre pelo ID exato clicado, sem fallback para o primeiro projeto;
- botão Voltar deixou de usar listener once e funciona em todas as aberturas;
- tela de detalhe é sempre renderizada novamente quando outro projeto é selecionado.
