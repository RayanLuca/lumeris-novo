# Correção v8.1 - criação, persistência e realtime

Esta revisão corrige uma condição de corrida da v8.0: durante uma leitura/revalidação remota, o cliente podia usar o cache local compacto como base para reaplicar alterações pendentes. Como esse cache não contém os dados empresariais completos, um cadastro criado enquanto a leitura estava em andamento podia aparecer na tela, não ser confirmado corretamente e desaparecer após recarregar.

Mudanças principais:
- operações pendentes passam a ser recuperadas do lote/outbox exato antes de qualquer snapshot local;
- refresh remoto preserva alterações feitas em memória durante a requisição;
- cadastro de clientes/fornecedores só informa sucesso após confirmação do servidor;
- protocolo de sincronização elevado para 13 para bloquear escritores antigos em cache;
- mapas de escopo de cliente, engine e resposta parcial alinhados (incluindo salesTargets e proposalPricingConfig);
- 29 testes automatizados aprovados.

Ao publicar sobre uma instalação existente, não execute `npm run import-data`. O Neon existente deve permanecer como fonte dos dados atuais.
