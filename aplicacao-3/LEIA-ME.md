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
`LUMERIS_DADOS` (pasta dos arquivos: anexos, XML, fotos).

## Mexer nas telas com recarga automática

Com o servidor Java rodando na 8790: `cd frontend` e `npm run dev` (abre em http://localhost:5173, e o `/api` vai para a 8790).

## O que ainda não foi passado para o Java

Respondem "ainda não foi passada para a Aplicação 3" (501): configuração do acesso pela rede, apuração/simulação/agenda
da Reforma Tributária no Painel fiscal, backup do PostgreSQL, PowerPoint da entrega técnica e a análise com o Claude.
