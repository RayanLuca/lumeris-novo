# Alteração — Fluxo iniciado por clientes (2026-11-17)

## O que mudou
- Nova tela **Clientes**, acessível pela navegação principal.
- Cadastro, pesquisa, edição e consulta dos projetos vinculados a cada cliente.
- Código Lumeris no formato `L000`, gerado automaticamente e exibido como somente leitura.
- A geração e a validação de unicidade do código são feitas também no backend, evitando colisões entre usuários simultâneos.
- Cadastros antigos de clientes sem código recebem um código quando a tela Clientes é aberta, com confirmação no servidor.
- Clientes criados pelas telas antigas de cadastro rápido também recebem código.
- A criação/edição do projeto principal e a criação rápida de projetos exigem um cliente válido.
- Os projetos continuam usando `customerId` como referência a um único cadastro de cliente; um cliente pode possuir vários projetos.
- A importação de requisições de estoque não cria um projeto novo sem um cliente válido.

## Compatibilidade
A alteração reaproveita a coleção compartilhada `people` já utilizada pelo ERP e a propriedade `projects.customerId`. Não remove nem recria projetos, vendas, lançamentos ou outros registros existentes. Projetos legados sem cliente continuam preservados e precisam receber um cliente ao serem editados/salvos.

## Validação
Foram executadas verificações de sintaxe Node.js nos arquivos JavaScript alterados. A compilação Vite completa não foi executada neste ambiente porque a instalação das dependências não terminou dentro do tempo disponível.
