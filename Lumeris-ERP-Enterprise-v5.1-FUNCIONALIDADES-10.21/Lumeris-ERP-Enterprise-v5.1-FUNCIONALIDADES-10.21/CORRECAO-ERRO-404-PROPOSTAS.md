# Correção do erro HTTP 404 ao criar propostas

Versão 2.2.1.

O frontend usava `/api/proposals/generate`, mas em alguns cenários de desenvolvimento a requisição passava diretamente pelo proxy do Vite e recebia 404 quando a rota do backend não estava disponível naquele processo.

A versão 2.2.1 possui duas camadas de compatibilidade:

1. O próprio Vite atende `POST /api/proposals/generate` durante `npm run dev`, gerando IE, IEP, IEV e MN diretamente a partir dos templates do projeto.
2. O backend Express também atende a rota principal e os aliases `/api/proposal-generate` e `/api/proposal/generate`.

Para testar a presença da rota no modo de desenvolvimento, abra `http://localhost:5173/api/proposals/generate`. O navegador deve mostrar um JSON informando que a rota existe e aceita POST. Para gerar a planilha, use os botões do CRM.
