# Ajustes no CRM: data de criação, data de fechamento e código manual

- A data de criação da oportunidade é preenchida automaticamente e fica somente para leitura; ao editar, usa a data original salva no registro.
- A data de fechamento fica oculta enquanto a oportunidade está aberta e aparece quando a etapa indicar ganho, perda ou fechamento.
- O campo Código do projeto (manual) permite informar códigos como `LE-12345` sem alterar o número automático da oportunidade.
- O código manual é salvo na oportunidade e usado no código da proposta. As alterações continuam no código da aplicação; é necessário executar build e validar no ambiente de testes antes de publicar.

A versão foi baseada no pacote que preserva o calendário inline de Instalações.
