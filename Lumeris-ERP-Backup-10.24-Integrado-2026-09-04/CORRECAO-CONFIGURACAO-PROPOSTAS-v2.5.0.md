# v2.5.0 — Configuração de propostas

A tela não usa mais o lote genérico `config` para salvar as regras.
O lote incluía usuários, manutenção e configuração de propostas e podia gerar
`record_conflict` por uma alteração que não tinha relação com a tela.

Agora o salvamento:
- busca a configuração mais recente no servidor;
- envia somente `proposalPricingConfig`;
- usa o checksum atual do servidor;
- confirma o commit;
- tenta novamente uma vez se houver conflito concorrente;
- só mantém o valor local depois da confirmação.

O CRM/realtime da v2.4.9 foi preservado.
