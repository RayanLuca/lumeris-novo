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

## Geração de propostas em PDF
- **LE:** usa diretamente o template PDF oficial de 8 páginas incluído no projeto. O arquivo é preenchido com os dados do CRM e entregue em A4, sem conversão intermediária por Excel.
- **LSS e LMN:** dependem do LibreOffice. Como a Vercel não fornece `soffice` no runtime serverless, publique `proposal-converter/` em um serviço Docker (por exemplo, Render).

Para LSS e LMN:
1. Configure `PROPOSAL_CONVERTER_KEY` no serviço conversor.
2. Configure na Vercel `PROPOSAL_CONVERTER_URL` com a URL pública do conversor (sem `/convert`) e `PROPOSAL_CONVERTER_KEY` com o mesmo segredo.
3. Verifique `https://URL-DO-CONVERSOR/health` e gere uma proposta de teste.

O fluxo do botão **Gerar / visualizar proposta** não baixa mais um Excel como alternativa quando a conversão falha: ele informa o problema e não registra a proposta como gerada. As planilhas usadas internamente na conversão são configuradas para papel A4, retrato e ajuste de largura em uma página, preservando quebras verticais quando o conteúdo ocupar mais de uma folha.

## Homologação antes de desligar Render
1. Faça deploy na Vercel apontando para um banco de homologação/cópia.
2. Teste login e permissões.
3. Abra dois navegadores e faça alterações simultâneas em CRM, Vendas, Projetos, Banco, Estoque e Instalações.
4. Confirme que as alterações aparecem no segundo navegador em ~1–2 s e sobrevivem ao F5.
5. Teste pós-venda completo e custos do projeto.
6. Só depois aponte `DATABASE_URL` para a produção ou migre os dados e altere o domínio.
