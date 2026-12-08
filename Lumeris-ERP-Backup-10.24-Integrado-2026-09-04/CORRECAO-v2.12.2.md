# Lumeris ERP v2.12.2

Correções:
- inicialização não é mais bloqueada por cache local inválido/indisponível;
- assets HTML/JS/CSS são servidos sem cache no Render;
- mudança de etapa CRM atualiza todas as cópias legadas da oportunidade na mesma transação;
- Ganho é verificado novamente no PostgreSQL antes da confirmação visual;
- fila de Vendas é atualizada após confirmação;
- detalhe de Custos do Projeto usa sempre o ID explicitamente clicado;
- removido fallback automático para o primeiro projeto;
- botão Voltar é permanente e limpa o projeto selecionado.
