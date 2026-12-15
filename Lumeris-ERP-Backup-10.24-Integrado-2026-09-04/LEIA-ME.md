# Aplicação 2 — ERP Lumeris (estrutura alinhada à Aplicação 1)

Estrutura reorganizada para ficar igual à Aplicação 1 e permitir deploy na Vercel no lugar dela.

- **Raiz** — frontend React (Vite): `index.html`, `package.json`, `vite.config.js`, `src/`, `public/`, `vercel.json`
- `backend/` — servidor Java (Spring Boot 3, Java 21). Atende `/api/...` e pode entregar as telas quando empacotado via Docker.

## Deploy na Vercel (no lugar da Aplicação 1)

1. Faça o deploy desta pasta na Vercel (mesmo projeto ou substituindo o da Aplicação 1).
2. O `vercel.json` já está configurado:
   - Build: `npm run build` → gera `dist/`
   - SPA rewrite para `index.html`
   - `/api/*` é redirecionado para o backend Java em `https://lumeris-erp-backend.onrender.com`
3. Se o backend Java estiver em outra URL, altere apenas a linha do `destination` no `vercel.json`.

## Rodar neste computador (desenvolvimento)

Precisa de: Node 22, Java 21, Maven e PostgreSQL (o de teste está na porta 5433).

### Frontend (raiz)

    npm install
    npm run dev

Abre em http://localhost:5173 e o `/api` é proxy para o Java na porta 8790.

### Backend Java

    cd backend
    mvn -q package -DskipTests

Depois use o `INICIAR.bat` (pede a senha do PostgreSQL na hora).
O sistema Java abre em http://localhost:8790.

Variáveis aceitas pelo servidor: `LUMERIS_DB_URL`, `LUMERIS_DB_USUARIO`, `LUMERIS_DB_SENHA`, `LUMERIS_PORTA`,
`LUMERIS_DADOS` (pasta dos arquivos: anexos, XML, fotos), `LUMERIS_ACESSO_REDE`, `LUMERIS_HOSTS`, `LUMERIS_PG_DUMP`,
`LUMERIS_BACKUP` e `LUMERIS_CLAUDE_CLI`.

## Docker (stack completa: frontend embutido no .jar Java)

    docker build -t lumeris-erp .
    docker run -p 10000:10000 ... lumeris-erp

O Dockerfile compila o frontend na raiz, copia o `dist/` para dentro do backend e gera o `.jar`.

## Acesso de outros aparelhos (servidor)

- `LUMERIS_ACESSO_REDE=1`: aceita acesso de outros aparelhos
- `LUMERIS_HOSTS=erp.suaempresa.com.br`: nomes pelos quais o sistema é aberto

## Cópias de segurança (backup)

O botão "Criar cópia agora" (Dados e backup) roda o `pg_dump` e grava um arquivo `.dump`.

- `LUMERIS_PG_DUMP`: caminho do pg_dump
- `LUMERIS_BACKUP`: pasta das cópias (padrão: `backups`)

Restaurar (banco vazio):

    pg_restore --no-owner --dbname=<banco> arquivo.dump
