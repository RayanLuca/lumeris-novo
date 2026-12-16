# v2.13.0 — CRM autoritativo e contador de propostas sem record_conflict

- Geração de proposta não usa mais o sync genérico do CRM.
- Cada impressão/exportação grava um evento dedicado no PostgreSQL.
- Contadores IE/IEP/IEV/MN são lidos diretamente do servidor.
- Admin e gerente comercial visualizam a equipe; usuário comum visualiza seus próprios eventos.
- Mudança de etapa espera qualquer sync CRM anterior terminar antes de gravar a etapa atômica.
- Oportunidades usam resolução last-write-wins apenas no conflito de upsert do CRM.
- Salvamento do formulário de oportunidade tenta uma rebase automática uma vez em caso de record_conflict.
