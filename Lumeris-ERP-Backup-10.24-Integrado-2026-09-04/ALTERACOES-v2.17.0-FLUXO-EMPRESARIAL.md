# Lumeris ERP v2.17.0 — Fluxo empresarial consolidado

- Concluir fluxo de pós-venda no CRM agora cria a venda automaticamente.
- O mesmo commit confirma recebíveis, projeto, custos previstos, ranking, instalação e protocolo.
- Vendas passa a ser consulta/edição; cadastro manual ocultado.
- Commit transacional mescla registros por ID sob lock para reduzir sobrescrita entre usuários concorrentes.
- Enter em campos de modais não envia/fecha o formulário; avança entre campos. Textarea mantém nova linha.
- Falha de confirmação do pós-venda reverte o estado visual, evitando sucesso parcial no navegador.

Fluxo: CRM ganho -> Concluir pós-venda -> Venda + Ranking + A Receber + Projeto + custos previstos + Instalação + Protocolo -> PostgreSQL -> realtime.
