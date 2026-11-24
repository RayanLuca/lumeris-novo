# Correção definitiva da geração e impressão de propostas - 24/11/2026

## Arquitetura implementada

- **LE** continua usando o template PDF oficial existente e a geração própria já implementada.
- **LMN** agora gera diretamente um PDF A4 próprio, usando os dados do formulário, os cálculos existentes, tabelas de serviços/materiais e o logotipo do template Excel oficial.
- **LSS** agora gera diretamente um PDF A4 próprio em duas páginas, usando os três preços informados, dados do cliente, tabelas de cobertura e imagens oficiais extraídas do template Excel.
- LMN e LSS não criam, convertem ou exigem arquivos XLSX para gerar PDF.
- Foi removida toda referência a LibreOffice, `soffice`, conversor remoto e `PROPOSAL_CONVERTER_URL` do fluxo de propostas.
- O Excel continua disponível como função opcional de exportação.
- O modelo LMN foi redesenhado em PDF para acompanhar o modelo visual da planilha anexa: cabeçalho do documento, blocos duplos de dados, seções de serviços e materiais, deslocamento, total e forma de pagamento.

## Arquivos alterados

- `server/api/proposal-generate.js`: roteia PDF diretamente por modalidade.
- `server/services/proposal-pdf-lmn-lss.js`: geradores PDF próprios LMN/LSS.
- `public/legacy/app.js`: remove a mensagem antiga de indisponibilidade do LibreOffice.
- `vite.config.js`: habilita geração PDF direta também no servidor de desenvolvimento.
- `server/tests/proposal-pdf.test.js`: testes diretos LE, LMN e LSS.
- `server/tests/proposal-route.test.js`: testes da API e resposta PDF.

## Testes executados

- Testes unitários das APIs e geradores: 23 testes aprovados.
- PDF LE: assinatura PDF válida, 8 páginas A4.
- PDF LMN: assinatura PDF válida, 1 página A4.
- PDF LSS: assinatura PDF válida, 2 páginas A4.
- Validação de pagamentos LMN, descontos e totais.
- Preservação das funcionalidades XLSX existentes.
- Build de produção Vite concluído com sucesso.

## Publicação na Vercel

1. Importe o projeto atualizado no repositório.
2. Configure o comando de build `npm run build`.
3. Configure o diretório de saída `dist`.
4. Faça o deploy.

Não são necessárias variáveis de ambiente para LibreOffice ou conversores externos.
