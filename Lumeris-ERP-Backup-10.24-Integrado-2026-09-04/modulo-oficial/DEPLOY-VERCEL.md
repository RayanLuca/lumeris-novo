# Deploy na Vercel — Lumeris ERP v3.5.0 (estrutura corrigida)

## Correção aplicada

O ERP oficial agora está dentro de `Lumeris-ERP-Backup-10.24-Integrado-2026-09-04/modulo-oficial/`.
Essa pasta contém `package.json`, `package-lock.json`, `vercel.json`, `api/`, `server/`, `src/` e `public/`.

## Na Vercel

1. **Root Directory**: `Lumeris-ERP-Backup-10.24-Integrado-2026-09-04/modulo-oficial`
2. **Framework Preset**: Other (ou Vite)
3. **Build Command**: `npm run build` (já no vercel.json)
4. **Output Directory**: `dist`
5. **Install Command**: `npm install --include=dev`
6. **Node.js Version**: 22.x

## Variáveis de ambiente (obrigatórias)

```
DATABASE_URL=postgresql://...
AUTH_SECRET=chave-secreta-longa
WEB_ORIGIN=https://seu-app.vercel.app
NODE_ENV=production
PG_SSL=true
```

Opcionais:
```
INITIAL_ADMIN_USERNAME=adm
INITIAL_ADMIN_PASSWORD=...
ADMIN_RECOVERY_ENABLED=false
AUTH_TOKEN_TTL_SECONDS=28800
```

## Banco

Use **Neon**, **Supabase** ou **Vercel Postgres**.  
A aplicação cria o schema automaticamente na primeira inicialização (`migrate()`).

## Push para o GitHub

```bash
# Na pasta modulo-oficial (raiz do ERP)
git init
git add .
git commit -m "Lumeris ERP v3.5.0 - estrutura corrigida para Vercel"
git branch -M main
git remote add origin https://github.com/RayanLuca/lumeris-novo.git
git push -u origin main --force   # cuidado: sobrescreve a main
```

Ou faça merge sem `--force` se quiser preservar histórico.

## Teste local

```bash
npm install
# suba um Postgres e configure .env
npm run dev
```

## Healthcheck

Após o deploy:
- `https://seu-app.vercel.app/health`
- `https://seu-app.vercel.app/ready`
