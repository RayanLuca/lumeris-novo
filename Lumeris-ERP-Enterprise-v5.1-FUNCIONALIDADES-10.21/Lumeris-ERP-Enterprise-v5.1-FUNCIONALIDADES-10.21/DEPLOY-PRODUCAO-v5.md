# Implantação da versão integrada 5.0

## Pré-requisitos

- Node.js 20 ou Docker;
- PostgreSQL 16 ou superior;
- domínio HTTPS com suporte a WebSocket;
- backup validado da aplicação e do banco atuais.

## Variáveis obrigatórias

```env
NODE_ENV=production
PORT=8787
WEB_ORIGIN=https://erp.seudominio.com.br
DATABASE_URL=postgresql://usuario:senha@host:5432/lumeris?sslmode=require
AUTH_SECRET=gere-um-segredo-aleatorio-de-pelo-menos-64-caracteres
ADMIN_TOKEN=gere-outro-segredo-aleatorio
AUTH_TOKEN_TTL_SECONDS=28800
```

Em banco completamente vazio, configure temporariamente `INITIAL_ADMIN_USERNAME` e `INITIAL_ADMIN_PASSWORD`. Entre uma vez, confirme que o administrador foi gravado, altere sua senha na tela de usuários e remova as variáveis temporárias.

## Migração segura

1. Faça dump completo do PostgreSQL atual.
2. Restaure o dump em banco de homologação.
3. Aponte a versão 5.0 para a homologação.
4. Teste login, permissões, CRM, propostas, financeiro, projetos, protocolos, instalações, estoque e relatórios.
5. Valide contagens, totais e relacionamentos.
6. Congele gravações na aplicação antiga durante o corte.
7. Faça novo backup e então altere o domínio.

## Execução

```bash
npm ci
npm test
npm run build
npm start
```

Ou, com `.env` preenchido:

```bash
docker compose up -d --build
```

## Teste de aceite

- dois navegadores recebem mudanças sem F5;
- segundo usuário não edita oportunidade bloqueada;
- cada perfil acessa somente seus setores;
- chamadas sem token recebem 401;
- auditoria e backups exigem administrador;
- PDF LEV e planilhas IE/IEP/IEV/MN abrem corretamente;
- restauração é testada somente em banco isolado;
- carga de 50 sessões é executada antes da liberação geral.

Uma instância Node atende o realtime desta versão. Para duas ou mais instâncias, configure Redis adapter para Socket.IO e lock distribuído.
