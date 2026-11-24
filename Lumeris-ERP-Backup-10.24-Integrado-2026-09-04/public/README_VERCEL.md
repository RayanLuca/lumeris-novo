# Backend na Vercel (Postgres) + anexos no Google Drive

O ERP passou a usar a Vercel para hospedar o front-end estático (`index.html`,
`app.js`, `styles.css`) e as funções serverless em `api/` que fazem a
sincronização geral de dados (Postgres) e a integração bancária. Os **anexos
do CRM continuam indo para o Google Drive via Apps Script**, em qualquer host
— ver seção "Anexos do CRM" abaixo. O Apps Script (`AppsScript_Code.gs`) e o
GitHub Pages ficam também como referência/rollback do backend antigo — veja
[README_GITHUB_PAGES.md](README_GITHUB_PAGES.md).

## Configuração inicial (uma vez)

1. **Importar o repositório na Vercel** (`vercel.com/new`), preset "Other" — o
   projeto não tem build step, é HTML/JS estático na raiz + funções em `api/`.
2. **Storage → Create Database → Postgres (Neon)**, conectar ao projeto. Isso
   injeta `POSTGRES_URL` (pooled) e `POSTGRES_URL_NON_POOLING` nas env vars
   (ou variantes com prefixo customizado — `api/_lib/db.js` reconhece qualquer
   uma delas).
3. As tabelas (`sync_state`, `sync_mutations`, `sync_state_backups`) são
   criadas automaticamente na primeira chamada a `api/sync.js` (ver
   `api/_lib/db.js` → `ensureSchema`). Não precisa rodar migração manual, exceto
   para trazer os dados que já existiam no Apps Script (ver seção de corte
   abaixo).

## Integração bancária (Banco Inter / Receita Federal) — opcional

Se for usar a sincronização automática de extrato do Banco Inter (ou, no
futuro, notas fiscais pela Receita Federal), preencha estas env vars no
projeto Vercel (Settings → Environment Variables). São as mesmas do
`backend-integration/.env.example`, só sem o sufixo `_PATH` — aqui o conteúdo
do certificado entra direto na env var (a Vercel não tem sistema de arquivos
persistente para apontar um caminho):

- `INTER_CLIENT_ID`, `INTER_CLIENT_SECRET`
- `INTER_CERT` e `INTER_KEY` — conteúdo PEM do certificado/chave, colado direto
  (ou `INTER_PFX_BASE64` + `INTER_CERT_PASSPHRASE` se o Inter fornecer PFX/P12)
- `INTER_CA` — opcional, cadeia extra fornecida pelo banco
- `INTER_CONTA_CORRENTE` — opcional, mesma regra do backend local
- Demais opcionais (`INTER_BASE_URL`, `INTER_EXTRATO_PATH`, etc.) — normalmente
  não precisam mudar
- `RECEITA_CNPJ`, `RECEITA_CERT`/`RECEITA_KEY` (ou `RECEITA_PFX_BASE64`),
  `RECEITA_CERT_PASSWORD` — mesma ideia (a consulta em si ainda não está
  implementada, só a validação de configuração)

Depois de configurar, na tela **Financeiro > APIs Bancárias** do ERP, use como
"URL do backend" a própria URL do app na Vercel (ex.:
`https://erp-lumeris.vercel.app/api/bank`) — não mais `http://localhost:8787`.

Para testar localmente com certificado em arquivo (sem publicar nada), o
backend antigo em `backend-integration/` continua funcionando do jeito que
sempre funcionou — ver `backend-integration/README.md`.

## Corte de produção (migrar os dados que já existem no Apps Script)

Se o Apps Script ainda tem dados de produção que precisam ir para o Postgres
novo, faça isso **uma única vez**, com o app em modo de manutenção (para
congelar novas escritas enquanto migra):

```powershell
node tools/migrate_from_apps_script.js "https://script.google.com/macros/s/SEU_ID/exec" "POSTGRES_URL_DA_VERCEL"
```

O script lê o JSON completo do Apps Script e grava como o estado inicial do
`sync_state` no Postgres. Ele se recusa a rodar se `sync_state` já tiver
`revision > 0` (proteção contra sobrescrever dados que já estão em uso pelo
backend novo). Depois de migrar, publique o app com `SHEETS_ENDPOINT =
"/api/sync"` (já é o padrão em `app.js`) e desative o modo de manutenção.

## Anexos do CRM

Os anexos passam pelo backend autenticado em `/api/crm/drive`, que encaminha as
operações `crm.createLeadFolder` e `crm.uploadLeadFile` ao Google Apps Script.
O frontend não chama diretamente o serviço externo e não contém segredos de
integração. O backend suporta tanto o gateway atual autenticado quanto, quando
explicitamente habilitado, o protocolo de capabilities GET da aplicação Financeiro antiga.

## Upload de anexos do CRM para Google Drive

O envio automático do CRM depende destas variáveis no projeto Vercel (Settings → Environment Variables), configuradas para o ambiente Production e para Preview se aplicável:

- `APPS_SCRIPT_URL`: URL de implantação do Google Apps Script (Web App) que atende as ações `crm.capabilities`, `crm.createLeadFolder` e `crm.uploadLeadFile`.
- `APPS_SCRIPT_SHARED_SECRET`: segredo compartilhado configurado no mesmo Apps Script. Deve corresponder ao segredo esperado pelo script.
- `APPS_SCRIPT_LEGACY_DRIVE=true` (opcional): habilite somente se `APPS_SCRIPT_URL` apontar para o Apps Script antigo da aplicação Financeiro. Esse script consulta capabilities por GET e não valida segredo; o backend atual tem fallback compatível, mas a implantação legada é menos segura.

No projeto Apps Script, em **Configurações > Propriedades do script**, defina:

- `LUMERIS_API_SHARED_SECRET`: exatamente o mesmo valor de
  `APPS_SCRIPT_SHARED_SECRET`.
- `LUMERIS_CRM_OPPORTUNITIES_FOLDER_ID`: ID da pasta **Oportunidades** em
  `Meu Drive > 06- Sistema ERP > Oportunidades`, na conta
  `lumeris.engenharia@gmail.com`.

O Apps Script deve executar como `lumeris.engenharia@gmail.com`; se executar
em outra conta, a pasta precisa estar compartilhada com essa conta como
editora. O ID é a parte posterior a `/folders/` na URL da pasta aberta pelo
site do Google Drive — o caminho mostrado pelo Explorador do Windows não
contém esse ID.

Depois de salvar as variáveis e as propriedades, publique uma nova versão do
Apps Script e faça um novo Deploy (Redeploy) para que as funções serverless
recebam as configurações. Não coloque segredos no frontend nem no Git. Cada
oportunidade cria ou reutiliza uma subpasta com cliente e número; links antigos
fora de `Oportunidades` não são usados para novos uploads.

Por limite de requisição da Vercel, o upload direto pelo CRM está limitado a
3 MiB por arquivo. Em um backend Node.js fora da Vercel, o limite anunciado é
9 MiB. Arquivos maiores devem ser enviados diretamente ao Google Drive e o
link deve ser anexado ao lead.


## Geração de propostas em PDF

A proposta **LE** é preenchida diretamente sobre o template PDF oficial de 8 páginas e gerada em A4. As propostas **LSS e LMN** ainda usam os modelos XLSX como etapa interna de conversão. Como a Vercel não inclui LibreOffice, publique o serviço Docker de `proposal-converter/` em um host que aceite Docker e configure na Vercel:

- `PROPOSAL_CONVERTER_URL`: URL base pública do serviço, sem `/convert`.
- `PROPOSAL_CONVERTER_KEY`: segredo igual ao configurado no serviço conversor.

O serviço expõe `/health` para verificação e `/convert` para conversão. Sem o conversor configurado, a aplicação informa o erro e não entrega uma planilha Excel no lugar do PDF.
