# Lumeris ERP — Entrega técnica com link e evidências

## O que foi implementado

- Dois templates no formulário público: **Inspeção completa** e **Antes e depois** (placas, inversores e minis/acessórios MN).
- Geração de link único por inspeção na área **Visualização Geral do Projeto → Entrega técnica**.
- O responsável preenche pelo celular sem entrar no painel administrativo; o rascunho pode ser retomado pelo mesmo link.
- Upload de fotos, vídeos e PDFs (PDFs podem complementar as evidências, mas não contam como foto/vídeo obrigatório).
- Fotos e vídeos vão para o Google Drive por meio do gateway de Drive já utilizado pelo CRM. Os arquivos não são tornados públicos.
- Respostas, status, nomes, tamanhos e identificadores dos arquivos são persistidos no PostgreSQL e associados ao projeto.
- A entrega só pode ser submetida após informar data e responsável, confirmar os seis itens do checklist e incluir foto/vídeo em todos os campos obrigatórios do template.
- A tela do projeto permite ver rascunhos e entregas enviadas, abrir arquivos através do backend autenticado, abrir a pasta do Drive e gerar um novo link para um rascunho. A geração de um novo link invalida o anterior.
- Os tokens públicos têm 256 bits de aleatoriedade, são armazenados apenas como hash no banco e expiram em 90 dias. O endpoint público possui limite de requisições; anexos têm limite total por inspeção.

## Alterações principais

- `server/api/technical-inspections.js`: rotas, persistência PostgreSQL, tokens, validações e gateway para arquivos.
- `server/index.js`: montagem de rotas públicas por token e rotas privadas autenticadas.
- `AppsScript_Code.gs`: criação das pastas e upload de evidências na pasta `Entregas Técnicas`, dentro da raiz de anexos configurada para o CRM.
- `public/entrega-tecnica.html`, `public/entrega-tecnica.css`, `public/entrega-tecnica.js`: formulário público responsivo.
- `public/legacy/app.js` e `src/pages/DetalheVisualizacaoProjeto.css`: controles na tela do projeto.
- `server/tests-v3/technical-inspections.test.js`: verificações automatizadas das rotas, token, templates e integração de Drive.

## Passos necessários para ativar em produção

1. Faça backup do código e do PostgreSQL antes de substituir arquivos.
2. Publique/reimplante o código do projeto no servidor e execute a instalação das dependências e o build da aplicação normalmente (`npm ci` e `npm run build`). A tabela `technical_inspections` é criada automaticamente no primeiro acesso ao módulo.
3. Abra o projeto do Google Apps Script que corresponde à variável `APPS_SCRIPT_URL`. Substitua o conteúdo por este `AppsScript_Code.gs`, salve e publique uma **nova versão** da implantação existente como Web App. Preserve a URL `/exec` usada pelo backend e confirme que a conta que executa o script tem acesso à pasta oficial de anexos do CRM.
4. Mantenha as propriedades e variáveis já usadas pelo CRM: `APPS_SCRIPT_URL`, `APPS_SCRIPT_SHARED_SECRET`, `LUMERIS_API_SHARED_SECRET` e `LUMERIS_CRM_OPPORTUNITIES_FOLDER_ID`. Os dois valores de segredo precisam continuar iguais entre backend e Apps Script. Não cole nem compartilhe os segredos em mensagens.
5. Configure `PUBLIC_APP_URL` no backend com a URL pública canônica do frontend, por exemplo `https://erp.suaempresa.com`, se frontend e backend não forem servidos no mesmo domínio. Quando não definida, o backend tenta usar a origem autorizada da requisição ou o host atual.
6. Entre no ERP, abra um projeto, expanda **Entrega técnica**, selecione um template e clique em **Gerar link e copiar**. Abra o link no celular ou em uma janela anônima, faça um envio de teste com fotos e vídeo e confirme tanto a pasta do Drive quanto a listagem de arquivos na tela do projeto.

## Limites de upload

O limite por arquivo é informado pelo backend: até **18 MiB** em Node tradicional e **3 MiB** em implantação Vercel, para manter o payload Base64 dentro dos limites práticos da plataforma. O Apps Script mantém limite de 20 MiB. Se o ambiente de produção tiver limites diferentes, a capacidade retornada pelo backend é a referência mostrada no formulário.

## Verificações feitas neste ambiente

- `npm run check`: passou (sintaxe JavaScript do backend e frontend).
- `node --test server/tests-v3/technical-inspections.test.js`: 5 testes passaram.
- A suíte ampla `npm run test:stability` não foi considerada validação final: o pacote recebido não continha dependências instaladas completas e a suíte tem, também, uma asserção preexistente que espera `SYNC_WRITE_TIMEOUT_MS = 90000`, enquanto o código recebido já define `55000`. A compilação completa do Vite e o teste real contra o Google Drive de produção ainda precisam ser executados no ambiente com as dependências e credenciais reais.
