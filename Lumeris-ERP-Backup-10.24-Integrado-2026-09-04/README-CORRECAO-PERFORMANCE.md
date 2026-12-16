# Correção de performance — telas demorando para abrir
**Data:** 2026-12-16  
**Aplicação:** Lumeris ERP v3.5.0

## Como aplicar

Copie os arquivos desta pasta por cima da instalação existente, mantendo a estrutura:

```
src/App.jsx                         →  (raiz do projeto)/src/App.jsx
src/layout-fixes.css                →  (raiz do projeto)/src/layout-fixes.css
src/pages/NotificationsPage.jsx     →  (raiz do projeto)/src/pages/NotificationsPage.jsx
src/pages/ConversationsPage.jsx     →  (raiz do projeto)/src/pages/ConversationsPage.jsx
src/components/auth/LoginScreen.jsx →  (raiz do projeto)/src/components/auth/LoginScreen.jsx
public/legacy/app.js                →  (raiz do projeto)/public/legacy/app.js
```

Depois:

```bash
npm run build   # se usar build de produção
# ou
npm run dev     # desenvolvimento
```

Limpe o cache do navegador (Ctrl+Shift+R) após o deploy.

## Problemas encontrados

### 1. Scripts legados carregados em série (~2,1 MB)
No `App.jsx` original, 8 scripts eram carregados um após o outro (`async=false` + `await` em loop):
- `pdf-lib.min.js` (~525 KB) — só usado para gerar PDF de proposta
- `app.js` (~1,5 MB) — núcleo legado
- + 6 outros

Isso atrasava o boot e a abertura de qualquer tela.

### 2. Notificações buscando dados no boot
`NotificationsPage` fazia fetch + polling a cada 15s **sempre**, mesmo com a tela fechada, competindo com a sincronização principal do ERP.

### 3. Conversas com polling contínuo
O intervalo de 12s de conversas rodava mesmo com a view inativa.

### 4. Troca de tela sem feedback visual
Renders pesados (kanban do CRM, tabelas de estoque/financeiro) bloqueavam a thread principal sem indicador, gerando a sensação de “ficou carregando”.

### 5. Imagens do login
Sem `decoding="async"` / prioridade de fetch.

## Correções aplicadas

| Arquivo | O que mudou |
|---------|-------------|
| `src/App.jsx` | Núcleo em **paralelo**; `app.js` depois; PDF **adiado** (background + sob demanda) |
| `src/pages/NotificationsPage.jsx` | Fetch/polling **só** com a view `notificacoes` ativa |
| `src/pages/ConversationsPage.jsx` | Polling **só** com a tela ativa |
| `public/legacy/app.js` | Feedback `view-switching` / `view-rendering` no `setView`; espera libs de PDF |
| `src/layout-fixes.css` | Spinner + cursor de progresso na troca de tela |
| `src/components/auth/LoginScreen.jsx` | `decoding="async"` e `fetchPriority` |

## Recomendação extra (forte impacto)

O arquivo `public/assets/logo-lumeris.png` tem **~3,7 MB** (há cópia em `public/legacy/assets/` também).  
Comprima para WebP ou JPEG otimizado (< 200 KB) e atualize as referências. Isso sozinho acelera muito o login e qualquer tela que carregue a marca.

## O que esperar depois do patch

- Boot mais rápido (scripts em paralelo, sem esperar 525 KB de PDF)
- Menos tráfego de rede em segundo plano (notificações/conversas sob demanda)
- Troca de tela com spinner e cursor de progresso (menos sensação de “travou”)
- PDF de proposta continua funcionando (libs carregam em background ou na 1ª geração)
