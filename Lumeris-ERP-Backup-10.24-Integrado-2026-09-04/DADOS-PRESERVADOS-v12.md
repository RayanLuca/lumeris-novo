# Dados preservados na entrega

O snapshot de compatibilidade incluído nesta entrega contém a revisão 3626 do backup 10.24, com os seguintes principais volumes:

- 10 usuários
- 1.009 pessoas
- 188 projetos
- 613 itens de estoque
- 47 oportunidades
- 171 transações
- 162 protocolos
- 40 instalações
- 43 lançamentos de ranking de vendas

Em produção, a migração usa primeiro os dados existentes no `sync_state` do Neon atual, portanto alterações feitas depois do snapshot incluído no ZIP também são preservadas ao atualizar o mesmo banco.
