# Aplicação 3 — ERP Lumeris em Java + React + PostgreSQL

- `backend/` — servidor Java (Spring Boot 3, Java 21). Atende `/api/...` e entrega as telas.
- `frontend/` — telas em React (Vite), as mesmas do ERP "visual oficial". O `npm run build` grava o resultado em
  `backend/src/main/resources/static`, que vai dentro do `.jar`: no uso normal basta o Java.

## Rodar neste computador

Precisa de: Java 21, Maven e PostgreSQL (o de teste está na porta 5433).

1. Compilar as telas (só quando mudar algo em `frontend/`):

       cd frontend
       npm install
       npm run build

2. Compilar o servidor:

       cd backend
       mvn -q package -DskipTests

3. Abrir: `INICIAR.bat` (pede a senha do PostgreSQL na hora; ela não fica gravada em arquivo).
   O sistema abre em http://localhost:8790.

Variáveis aceitas pelo servidor: `LUMERIS_DB_URL`, `LUMERIS_DB_USUARIO`, `LUMERIS_DB_SENHA`, `LUMERIS_PORTA`,
`LUMERIS_DADOS` (pasta dos arquivos: anexos, XML, fotos), `LUMERIS_ACESSO_REDE`, `LUMERIS_HOSTS`, `LUMERIS_PG_DUMP`,
`LUMERIS_BACKUP` e `LUMERIS_CLAUDE_CLI` (veja abaixo).

## Mexer nas telas com recarga automática

Com o servidor Java rodando na 8790: `cd frontend` e `npm run dev` (abre em http://localhost:5173, e o `/api` vai para a 8790).

## Acesso de outros aparelhos (servidor)

Não há mais tela "Acesso pela rede". No notebook o sistema só aceita o próprio computador. No servidor, ligue:

- `LUMERIS_ACESSO_REDE=1`: aceita acesso de outros aparelhos (cada pessoa entra com o próprio login);
- `LUMERIS_HOSTS=erp.suaempresa.com.br`: nomes pelos quais o sistema é aberto (separe vários com vírgula).

O HTTPS fica com o servidor (proxy na frente do Java). Quem pode o quê continua em Parâmetros › Acessos dos funcionários:
o administrador libera telas (ver ou editar), funções e acesso total; só o administrador cria quem tem acesso total.

## Cópias de segurança (backup)

O botão "Criar cópia agora" (Dados e backup) roda o `pg_dump` oficial e grava um arquivo `.dump`. Ele só lê o banco
(funciona com o PostgreSQL local ou com o Neon).

- `LUMERIS_PG_DUMP`: caminho do pg_dump, se não estiver no PATH (versão igual ou mais nova que a do banco);
- `LUMERIS_BACKUP`: pasta das cópias (padrão: `backups` ao lado do sistema; fica fora do git).

Restaurar substitui o banco inteiro, então não é feito pelo sistema. No servidor, num banco vazio:

    pg_restore --no-owner --dbname=<banco> arquivo.dump

## O que ainda não foi passado para o Java

Tudo foi passado. A validação do XML pelos XSD da NFS-e precisa dos arquivos oficiais em `dados/fiscal/xsd/nfse`.
