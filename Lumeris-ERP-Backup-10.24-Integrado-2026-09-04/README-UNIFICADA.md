# Lumeris ERP — versão unificada v1 (16/12/2026)

Uma só aplicação nos padrões da Aplicação 1 (a que roda no GK2/cPanel:
Node + Express + PostgreSQL, `package.json`, `server/`, `src/`,
`public/`, `dist/`), com:

- **Da Aplicação 1, como estavam:** login, dashboard, configuração de
  propostas, usuários, visualização geral do projeto, CRM, clientes,
  Seguro LSS, rank de vendas, status vendas, exportar/importar backup.
- **Da Aplicação 2, no mesmo menu e fluxo:** agenda e cronograma,
  comunicação, precificação, instalação, estoque, produtos,
  fornecedores, entrega técnica, controle de presenças, custo do
  projeto, projetos de instalação/manutenção, seguro, monitoramento,
  conciliação bancária, contas a pagar/receber, extrato, contas fixas,
  fluxo de caixa, configurações (banco), painel fiscal, notas
  emitidas/recebidas, configuração fiscal, RH e pessoas, folha de
  pagamento.

Um login só (o da Aplicação 1; setores viram permissões das telas novas —
mapa em `server/v2/PERMISSOES.md`), um menu só, backend Node único:
rotas atuais intactas + módulos novos sob `/api/v2/` com tabelas
relacionais no schema aditivo `lumeris_v2` do **mesmo PostgreSQL**
(nenhuma tabela atual é alterada ou apagada; migração idempotente na
subida). Cliente/projeto/venda do CRM aparecem nas telas novas
(contas, estoque, custo, entrega) por pontes idempotentes
(`server/v2/PONTES.md`). O backup exportado inclui os dois lados e a
importação aceita backup antigo da Aplicação 1.

## Instalar em paralelo no GK2 (sem tocar a aplicação em uso)

1. Envie esta pasta (sem `node_modules`) para uma **pasta nova** da
   conta, ex.: `~/lumeris-unificada/` — não sobrescreva a aplicação
   atual. O `dist/` já vai compilado no zip.
2. Use um **subdomínio de teste** (ex.: `teste.erp.lumeris.eco.br`) e,
   de preferência, um **banco PostgreSQL novo** copiado do atual para
   testar; a versão unificada cria o schema `lumeris_v2` ao lado das
   tabelas atuais sem alterá-las, mas a primeira virada deve ser
   conferida fora do banco de produção.
3. Crie o `.env` na pasta a partir de `.env.example`:
   `DATABASE_URL` do banco de teste, `PG_SSL=false` (banco local do
   GK2), `AUTH_SECRET` novo e forte, `WEB_ORIGIN` com o subdomínio de
   teste, `INITIAL_ADMIN_USERNAME`/`INITIAL_ADMIN_PASSWORD` só para a
   primeira subida se o banco estiver vazio, `LUMERIS_DADOS` numa pasta
   com backup e `LUMERIS_BANCO_SIMULADO=1`.
   Guarde a `LUMERIS_CHAVE` (ou o arquivo
   `$LUMERIS_DADOS/chave-segredos.bin`) junto do backup: sem ela os
   segredos bancários/fiscais cifrados não abrem.
4. No terminal da conta, Node 22: `npm install --omit=dev`
   (o build do front já está em `dist/`; para recompilar,
   `npm install && npm run build`).
5. No Application Manager do cPanel, registre a aplicação apontando
   para a pasta nova, arquivo de inicialização `app.js`, no
   subdomínio de teste, e reinicie.
6. Abra o subdomínio, entre com o usuário atual (se o banco é cópia do
   de produção) ou com o admin inicial, e confira: menu novo, uma tela
   de cada grupo, exportar backup.
7. Virada para o domínio oficial só depois de conferir módulo a
   módulo, mantendo a aplicação antiga guardada para voltar atrás.
   Para voltar: aponte o domínio de volta para a pasta antiga; o
   schema `lumeris_v2` pode ficar no banco, ele não interfere na
   aplicação antiga.

## Rodar local

```bash
cp .env.example .env   # ajuste DATABASE_URL e AUTH_SECRET
npm install
npm run build
npm start              # http://localhost:8787
```

## Subir para o GitHub (quando Rayan escolher)

Em branch nova (`unificada-v1`), sem tocar a `main` de produção. O
conteúdo desta pasta corresponde exatamente à subpasta
`Lumeris-ERP-Backup-10.24-Integrado-2026-09-04/` do repositório
`RayanLuca/lumeris-novo` — é para dentro dela que os arquivos vão
(nada na raiz do repo), removendo na branch as pastas `backend/` e
`frontend/` do Java. Fora do commit: `node_modules/`, `.env`/segredos,
`dados/`, `backups/` e `dist/` (o deploy compila; force só se o
destino não compilar). As migrações `server/v2/migrations/*.sql`
entram (exceção já no `.gitignore`). Roteiro completo com comandos em
`GITHUB.md`, junto do `PROGRESSO.md` da construção; depois, Pull
Request para revisão antes de qualquer merge.

## Limites desta entrega (homologação separada)

- Integrações reais Itaú/Inter, emissão fiscal (SEFAZ/prefeitura/
  provedor), certificado A1 e sincronização com app de campo externo
  estão em **modo simulado/sem credencial**: as telas funcionam, os
  estados ficam registrados localmente (ex.: nota "pronta" para emitir
  no site, como na Aplicação 2 sem credencial) e nada é enviado para
  fora. Homologar com credenciais reais é etapa separada, com
  aprovação.
- DANFE/DANFSe e PDF/PPT da entrega técnica são relatórios em texto
  simplificados (mesmos dados, sem o desenho oficial/fotos embutidas).
- RH/folha: sem setor de RH na Aplicação 1, essas telas ficam para
  administrador/diretoria até Rayan decidir criar o setor.
- Cadastro fiscal (CNPJ/endereço das empresas) começa genérico: o
  financeiro preenche em Fiscal > Configuração antes de emitir.
- Backup: limite de 35 MB por arquivo na importação/exportação via
  tela; segredos vão cifrados e a `LUMERIS_CHAVE` precisa acompanhar
  o backup por fora do arquivo.
