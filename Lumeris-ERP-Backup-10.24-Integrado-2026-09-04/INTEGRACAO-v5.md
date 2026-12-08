# Integração das duas aplicações - versão 5.0

## Base escolhida

A Enterprise 4.0 foi usada como base por já possuir React, Node/Express, Socket.IO, auditoria, backups, locks e propostas Excel. Os recursos gerenciais da 10.21 foram incorporados sem alterar os nomes das coleções sincronizadas, permitindo reutilizar o mesmo PostgreSQL.

## Recursos unidos

- páginas React para os módulos empresariais;
- dashboard com vendas, protocolos, estoque, instalações e financeiro;
- CRM, ranking, vendas, pessoas, bancos, notas, projetos, protocolos, instalações, estoque, usuários e relatórios;
- sincronização atômica por registro e atualização imediata por Socket.IO;
- presença e bloqueio simultâneo de oportunidades;
- proposta oficial LEV em PDF;
- propostas Excel IE, IEP, IEV e MN;
- auditoria completa, backups automáticos e restauração administrativa;
- importação bancária CSV/XLSX com leitor atualizado e limite de 10 MB.

## Segurança acrescentada

- login validado pelo backend;
- token HMAC com expiração;
- identidade do ator definida pelo servidor;
- APIs protegidas contra acesso anônimo;
- autorização de gravação por papel e setor;
- Socket.IO autenticado;
- CORS limitado a WEB_ORIGIN;
- auditoria restrita a administrador;
- produção bloqueada sem PostgreSQL, AUTH_SECRET e ADMIN_TOKEN;
- remoção da dependência XLSX vulnerável;
- auditoria npm sem vulnerabilidades conhecidas na versão entregue.

## Compatibilidade de dados

As coleções e o protocolo 10 foram preservados. Para usar os dados atuais, conecte a mesma DATABASE_URL somente depois de criar um backup e validar a versão em homologação. Não execute simultaneamente a aplicação antiga e a versão 5.0 gravando no mesmo banco durante o corte.

## Validações da entrega

- 21 testes automatizados aprovados;
- checagem sintática aprovada;
- build Vite de produção aprovado;
- verificação estrutural aprovada;
- npm audit aprovado com zero vulnerabilidades conhecidas;
- propostas IE, IEP, IEV e MN geradas pelos testes;
- autenticação assinada e adulteração de token testadas.

## Antes de liberar para a empresa

Ainda são obrigatórios: homologação com os dados reais, teste de backup/restauração, configuração de HTTPS, teste das credenciais bancárias em sandbox, teste visual das propostas e teste de carga com 50 sessões. Esses passos dependem do ambiente de hospedagem e não podem ser comprovados apenas pelo código local.
