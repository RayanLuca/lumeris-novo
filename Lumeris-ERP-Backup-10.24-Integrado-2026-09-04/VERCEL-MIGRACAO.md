# Lumeris ERP v2.18.0 — Vercel + Neon

Esta versão mantém o frontend e regras atuais e troca a execução de produção para Vercel Serverless, usando PostgreSQL/Neon como fonte de verdade.

## Vercel
- Root Directory: `Lumeris-ERP-Backup-10.24-Integrado-2026-09-04` (se o repositório mantiver a pasta externa)
- Framework: Vite
- Build: `npm run build`
- Output: `dist`
- Node: 22.x

## Variáveis obrigatórias
Copie para Vercel as mesmas variáveis seguras da produção atual, principalmente:
- `DATABASE_URL` = connection string pooled do Neon
- `AUTH_SECRET`
- `INITIAL_ADMIN_PASSWORD` somente quando necessário para bootstrap
- demais credenciais de integrações usadas pela empresa

Nunca coloque segredos em arquivos commitados.

## Sincronização
A API Express atual roda como função serverless em `/api/index`. O PostgreSQL continua autoritativo. Como Vercel não mantém Socket.IO persistente, o frontend usa verificação curta de revisão (1,2–1,5 s) e baixa dados somente quando a revisão muda. Uma gravação só é considerada concluída depois da resposta do servidor.

## Importante sobre PDF
A Vercel não fornece LibreOffice/soffice no runtime serverless. A geração XLSX continua disponível, mas qualquer fluxo que exija conversão XLSX→PDF por LibreOffice deve permanecer em um serviço Docker separado ou ser migrado para conversão sem binário nativo.

## Homologação antes de desligar Render
1. Faça deploy na Vercel apontando para um banco de homologação/cópia.
2. Teste login e permissões.
3. Abra dois navegadores e faça alterações simultâneas em CRM, Vendas, Projetos, Banco, Estoque e Instalações.
4. Confirme que as alterações aparecem no segundo navegador em ~1–2 s e sobrevivem ao F5.
5. Teste pós-venda completo e custos do projeto.
6. Só depois aponte `DATABASE_URL` para a produção ou migre os dados e altere o domínio.
