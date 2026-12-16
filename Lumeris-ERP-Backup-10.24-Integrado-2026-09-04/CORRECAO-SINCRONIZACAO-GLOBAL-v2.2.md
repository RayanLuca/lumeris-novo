# Lumeris ERP v2.2 — sincronização global + CRM privado

## Regra de dados

- **Globais para todos os usuários:** Pessoas/Clientes, Vendas, Rank de Vendas, Financeiro, Bancos, Notas Fiscais, Estoque, Projetos, Instalações, Protocolos, Usuários e Configurações.
- **Privados por usuário:** CRM (unidades, pipelines, etapas, oportunidades, histórico, interações e tarefas).

## Exclusões definitivas

A sincronização usa operações explícitas `upsert`, `delete` e `replace`. Uma exclusão confirmada pelo servidor é gravada no PostgreSQL e publicada em tempo real. Um navegador com estado antigo não pode recriar silenciosamente o registro: a tentativa gera conflito de revisão.

## Vendas

A tela Vendas agora usa o escopo próprio `vendas`, separado de CRM. Ao cadastrar uma venda, o sistema confirma em uma única operação os dados de Vendas e as parcelas geradas no Financeiro antes de informar sucesso.

## CRM privado

Os campos do CRM são armazenados com uma chave física por usuário no PostgreSQL. O socket de alterações exclusivamente de CRM é enviado somente para as sessões do mesmo usuário. Na primeira leitura, dados CRM antigos servem como base inicial; depois, cada usuário evolui sua própria cópia.

## Teste recomendado

1. Abra dois navegadores com usuários diferentes.
2. Cadastre um cliente: deve aparecer nos dois.
3. Exclua um cliente sem vínculos: deve desaparecer nos dois e continuar ausente após F5.
4. Cadastre uma venda: deve aparecer nos dois e continuar após F5.
5. Crie uma oportunidade no CRM do usuário A: ela não deve aparecer no CRM do usuário B.
6. Faça alterações em Estoque, Financeiro, Projetos e Protocolos e confirme propagação nos dois navegadores.
