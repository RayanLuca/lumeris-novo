# Deploy Lumeris ERP na Vercel

## Arquivos corrigidos neste pacote

1. **vite.config.js** — os módulos de proposta (PDF/Excel) só são carregados no modo *dev*.
   Antes eles eram carregados no início do build e podiam derrubar o `vite build` na Vercel.
2. **package.json** — React movido para `dependencies`; Vite estabilizado em 5.x; engines mais flexível.
3. **vercel.json** — `installCommand` explícito com `--include=dev` e rewrites corretos.

## Como publicar

### Opção A — Novo projeto na Vercel (recomendado)

1. Extraia este ZIP.
2. No GitHub, crie/atualize o repositório com **o conteúdo deste ZIP na raiz**
   (package.json, vercel.json, src/, server/, api/, public/ devem estar na raiz do repo,
   **não** dentro de uma pasta `Lumeris-ERP-Backup-...`).
3. Em vercel.com → New Project → importe o repositório.
4. Root Directory: deixe **em branco** (raiz).
5. Framework Preset: Other (ou Vite se aparecer).
6. Build Command: `npm run build`
7. Output Directory: `dist`
8. Adicione as variáveis de ambiente:
   - `DATABASE_URL` ou `POSTGRES_URL` (Neon)
   - demais secrets do app (auth, Apps Script, etc.)
9. Deploy.

### Opção B — Repo já existente com pasta aninhada

Se o código ainda estiver em `Lumeris-ERP-Backup-10.24-Integrado-2026-09-04/`:

1. Em Project Settings → General → **Root Directory**, aponte para essa pasta.
2. Substitua dentro dela os arquivos `vite.config.js`, `package.json` e `vercel.json` deste pacote.
3. Redeploy.

## Sobre o aviso de vulnerabilidades

```
7 vulnerabilities (1 moderate, 3 high, 3 critical)
```

Isso **não é erro de build**. É só aviso do `npm audit`. O deploy continua.
Para reduzir: rode localmente `npm audit fix` e faça commit do lockfile.

## Se o build ainda falhar

Copie o log **completo** a partir da linha `> lumeris-erp-realtime-v2@3.5.0 build`
até o final (incluindo stack traces em vermelho). O trecho que para só no `build` sem mensagem
não mostra a causa real.
