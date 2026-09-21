# Lumeris ERP v2.7.1 — Fluxo único integrado

Esta versão corrige o problema em que os vínculos do processo eram perdidos ao editar/trocar a fase de Projetos, Protocolos ou Instalações.

## Regra central
O cadastro nasce uma vez no CRM. Após a venda ganha, oportunidade, contrato, venda, projeto, protocolo, instalação, contas a receber, estoque e custos usam o mesmo `processId` e mantêm referências entre si.

## Correções principais
- `saveProject` preserva `opportunityId`, `contractId`, `saleId`, `protocolId`, `installationId` e `processId`.
- `saveProtocol` preserva todos os vínculos de origem e sincroniza o projeto.
- `saveInstallation` preserva os vínculos do processo e atualiza automaticamente a fase do projeto.
- A normalização repara vínculos antigos usando projectId/opportunityId já existentes.
- Alterar fase não cria novo cadastro; atualiza o mesmo processo.
- Liberação no protocolo move o projeto para liberado para instalação e prepara a instalação existente.
- Instalação programada/em andamento/concluída atualiza o status do mesmo projeto.
- Ao selecionar um projeto em protocolo/instalação, cliente e dados técnicos conhecidos são preenchidos automaticamente.
- Saídas de estoque para projeto herdam o processo, oportunidade, contrato e instalação e entram no custo do mesmo projeto.
- Materiais baixados pela instalação também carregam os vínculos do processo.

## Fluxo
CRM -> Proposta -> Venda ganha -> Contrato -> Projeto -> Protocolo/Homologação -> Instalação -> Estoque -> Custos/Financeiro -> Conclusão.
