# Correção v14 — propostas usam os dados da criação, não os dados do template

- O nome do cliente e os principais dados de identidade passam a fazer parte do próprio objeto `proposal` salvo na oportunidade.
- A seleção visível do cliente no CRM é priorizada na geração.
- A API aceita `opportunityId` e usa o registro salvo apenas como fallback/validação; os dados atuais enviados pelo formulário continuam prioritários.
- LE: cliente, documento, endereço, cidade e telefone são escritos nas abas de dados e de proposta.
- LMN: os dois blocos de cliente e os caches de fórmula J43/W43 recebem os dados atuais.
- LSS: cliente, documento e telefone são gravados no workbook; preços continuam sendo os valores do formulário.
- O nome do arquivo gerado também usa a identidade da proposta, não o texto do template.
