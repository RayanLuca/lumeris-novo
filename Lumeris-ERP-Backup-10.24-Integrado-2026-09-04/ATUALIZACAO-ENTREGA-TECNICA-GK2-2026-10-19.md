# Atualização — Entrega Técnica integrada ao gateway do CRM (GK2 Cloud)

Esta alteração foi preparada para o servidor real da aplicação (GK2 Cloud / backend Node), sem depender de Vercel.

## O que mudou

- O módulo de entrega técnica tenta usar as ações especializadas `technical.createInspectionFolder` e `technical.uploadInspectionFile` quando o Apps Script publicado já as oferece.
- Se o Apps Script atualmente implantado ainda só conhece as ações existentes do CRM e responder `unsupported_action`, o backend usa automaticamente `crm.createLeadFolder` e `crm.uploadLeadFile`.
- No modo compatível, a pasta recebe o nome `ENTREGA TÉCNICA - [código] - [projeto] - [modelo] - [id]` e fica sob a mesma raiz de anexos do CRM configurada no Apps Script. Os arquivos continuam privados no Drive.
- O formulário público, tokens aleatórios, status e referências dos arquivos continuam persistidos no PostgreSQL; os bytes dos arquivos vão para o Google Drive por meio do mesmo gateway já utilizado pelo CRM.

## Variáveis de ambiente

Não configure isso no Vercel se ele for apenas o ambiente de teste. No painel do serviço/backend do GK2 Cloud (ou no `.env` carregado pelo processo Node), mantenha as configurações já usadas pelo CRM:

- `APPS_SCRIPT_URL`: URL `/exec` do Web App Apps Script já usado pelos anexos do CRM.
- `APPS_SCRIPT_SHARED_SECRET`: mesmo valor da propriedade `LUMERIS_API_SHARED_SECRET` no Apps Script.
- `DATABASE_URL` e/ou `POSTGRES_URL`: conexão PostgreSQL que a aplicação real já usa.
- `WEB_ORIGIN`: origem pública real do ERP, caso o backend precise validar CORS.
- `PUBLIC_APP_URL`: opcional. Configure para a URL pública real do ERP caso o backend fique atrás de um proxy/subdomínio diferente do frontend. Exemplo de formato: `https://erp.seudominio.com` (substituir pelo domínio verdadeiro).

Não substitua ou gere uma nova chave se os anexos do CRM já funcionam. O módulo reaproveita as configurações atuais. A propriedade `LUMERIS_CRM_OPPORTUNITIES_FOLDER_ID` do Apps Script deve continuar apontando para a pasta oficial de anexos do CRM.

## Publicação no GK2 Cloud

1. Faça upload/substitua os arquivos deste pacote no repositório/pasta que alimenta o serviço real do GK2 Cloud. Não altere o projeto Vercel de teste como se fosse produção.
2. No diretório do `package.json`, instale dependências conforme o procedimento habitual do serviço (`npm ci`, se aplicável).
3. Gere os arquivos estáticos com `npm run build`.
4. Reinicie/republique o processo Node que executa `npm start` para carregar os arquivos backend atualizados. As variáveis já configuradas no serviço devem ser preservadas.
5. Acesse o ERP pelo domínio real, abra um projeto, selecione o modelo e clique em **Gerar link e copiar**.
6. Confirme que o feedback mostra o link. Abra-o em uma janela anônima/celular; depois envie uma foto de teste e verifique tanto a pasta correspondente no Drive quanto a evidência dentro do projeto.

## Diagnóstico se ainda falhar

- `apps_script_url_not_configured`: o processo Node no GK2 não recebeu `APPS_SCRIPT_URL`, ou não foi reiniciado depois da configuração.
- `apps_script_secret_not_configured` / `unauthorized`: compare `APPS_SCRIPT_SHARED_SECRET` do processo Node com `LUMERIS_API_SHARED_SECRET` nas propriedades do Apps Script.
- `crm_attachments_root_not_configured` / `crm_attachments_root_not_accessible`: a propriedade `LUMERIS_CRM_OPPORTUNITIES_FOLDER_ID` do Apps Script está ausente ou a conta que executa o script não tem acesso à pasta.
- `invalid_or_expired_link`: o link pode ter expirado (90 dias) ou o token não corresponde a uma inspeção existente no banco PostgreSQL usado pelo servidor.

A alteração do código, por si só, não altera as variáveis no painel do GK2 nem executa a publicação no servidor remoto. É necessário publicar este pacote no serviço real para que entre em vigor.
