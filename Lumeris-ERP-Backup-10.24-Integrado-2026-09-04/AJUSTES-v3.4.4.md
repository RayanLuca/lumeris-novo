# Lumeris ERP v3.4.4 — alerta de status parado

## Visualização Geral do Projeto

- Os textos/pílulas de status de Vendas, Financeiro, Protocolos e Instalação agora ficam pretos/neutros em situação normal.
- Quando um status permanece **mais de 15 dias sem mudança**, o indicador passa automaticamente para amarelo/atenção.
- A idade é calculada por setor. Atualizar Financeiro, por exemplo, não renova a contagem de Vendas ou Instalação.
- Protocolos usa a última mudança de status/movimentação do protocolo.
- Em projetos ainda sem registro de status setorial, a contagem parte da criação/início do projeto.
- A mesma regra aparece nos cards da lista geral e nos quatro cards de status no detalhe do projeto.
- A tela reavalia a cor automaticamente a cada 15 minutos quando permanece aberta, sem necessidade de F5.
- O limite está centralizado em `PROJECT_STATUS_STALE_DAYS = 15` para futura alteração simples.
