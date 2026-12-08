# Ajuste CRM — data de criação e código manual do projeto

- A data exibida na criação da oportunidade é agora `Data de criação`, somente leitura, derivada do registro `createdAt`.
- A `Data de fechamento` fica oculta enquanto a oportunidade está aberta e aparece quando a etapa selecionada indica ganho/perda/fechamento. Ao fechar sem data preenchida, sugere a data atual.
- Adicionado o campo opcional `Código do projeto (manual)` para informar códigos como `LE-12345` enquanto a numeração automática ainda não cobre o fluxo todo.
- O código manual é salvo no campo `projectCode` da oportunidade e sincronizado com o código da proposta.
