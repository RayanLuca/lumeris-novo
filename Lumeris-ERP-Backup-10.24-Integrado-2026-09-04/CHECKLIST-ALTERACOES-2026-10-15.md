# Alterações — 15/10/2026

## Implementado no código

1. **Contas a pagar e a receber:** ação `Duplicar` na tabela. A cópia abre o formulário preenchido para revisão, cria novo lançamento ao salvar e limpa status de quitação, data de pagamento, vínculos bancários, vínculos com venda/parcelas e nota fiscal. A conta original não é modificada.
2. **Histórico das propostas CRM:** registro de criação e edição na coleção persistente `opportunityHistory`, incluindo responsável, timestamp ISO e descrição dos campos alterados com valores anterior/novo. Os registros usam o fluxo de persistência do CRM já existente.
3. **Follow-up:** campo de pesquisa por nome, empresa, oportunidade, número, telefone, e-mail ou responsável; pesquisa parcial, sem diferenciar acentos/maiúsculas.
4. **Estoque:** ação de edição por delegação global de eventos para funcionar tanto na tabela quanto nos cards de categoria; comparação de IDs normalizada entre string/número e remoção de listeners duplicados.
5. **Layout:** ações financeiras permitem quebra de linha e usam cores por variáveis de tema; pesquisa do Follow-up responsiva.

## Validação executada

- `npm run check`: passou.
- `node --check public/legacy/app.js`: passou.
- `npm run test:stability`: 63 testes passaram e 6 falharam no conjunto atual; os erros observados incluem testes de restauração de backup/material-request já divergentes do código e falta do pacote `pg` no ambiente de teste.
- `npm run build`: não foi possível executar porque a instalação de dependências não foi concluída neste ambiente (`vite: not found`). O build precisa ser confirmado após `npm ci` em ambiente com acesso ao registry.

## Importante

Este pacote contém as alterações de código, mas não foi publicado no Vercel nem conectado ao banco de produção. Faça backup antes de substituir a versão em produção e valide os fluxos no ambiente de homologação.
