# Upload de anexos do CRM — portabilidade e compatibilidade

O CRM envia arquivos para o Google Drive através do endpoint relativo `/api/crm/drive`, processado pelo backend Node.js. O frontend não contém URL fixa da Vercel; publique frontend e backend na mesma origem ou encaminhe `/api/*` para o backend.

## Método compatível com a aplicação Financeiro antiga

A aplicação Financeiro antiga consulta os recursos do Google Drive com `GET ?capabilities=drive`, enquanto o gateway atual usa `POST crm.capabilities`. O backend agora suporta os dois protocolos sem alterar a interface de seleção de arquivos. O envio mantém as ações `crm.createLeadFolder` e `crm.uploadLeadFile` e o padrão de pasta `Dados Oportunidades/Cliente - OP`.

### Opção recomendada: gateway autenticado atual

No ambiente do backend, configure:

- `APPS_SCRIPT_URL`: URL da implantação ativa do `AppsScript_Code.gs` atual.
- `APPS_SCRIPT_SHARED_SECRET`: segredo compartilhado que deve ser idêntico ao valor `LUMERIS_API_SHARED_SECRET` nas propriedades do Apps Script.

Deixe `APPS_SCRIPT_LEGACY_DRIVE` ausente ou `false`. Publique/reinicie o backend após configurar as variáveis.

### Compatibilidade intencional com o Apps Script antigo do Financeiro

Se precisar apontar para a implantação já utilizada pela aplicação Financeiro antiga, configure no backend:

- `APPS_SCRIPT_URL`: URL da implantação antiga do Apps Script.
- `APPS_SCRIPT_LEGACY_DRIVE=true`.

Nesse modo, o segredo compartilhado é opcional porque o script antigo não valida `authToken`. O endpoint do backend do Lumeris continua exigindo sessão autenticada e permissão CRM, mas a implantação antiga do Apps Script é um endpoint legado público e deve ser usada somente se você confiar nela. Para maior segurança, prefira atualizar/publicar o gateway autenticado atual e configurar `APPS_SCRIPT_SHARED_SECRET`.

A compatibilidade GET é opt-in: o backend só tenta o protocolo antigo quando `APPS_SCRIPT_LEGACY_DRIVE=true`, evitando downgrade silencioso do gateway seguro.

## Limites de arquivo

A interface recebe o limite a partir do backend:

- Vercel/serverless: até 3 MiB por arquivo para manter o JSON/Base64 dentro do limite prático de requisição.
- Node.js hospedado fora da Vercel: até 9 MiB por arquivo, seguindo o limite usado pela aplicação Financeiro antiga.

O limite inclui também os limites impostos pela hospedagem, proxy e Apps Script. Para arquivos maiores, envie pelo Google Drive e adicione o link compartilhado à oportunidade.

## Checklist de publicação

1. Publicar frontend e backend da mesma versão.
2. Encaminhar `/api/*` para o backend Node.js.
3. Configurar a URL e a modalidade do Apps Script no backend.
4. Confirmar que o Apps Script está implantado e que a conta que executa o script tem acesso ao Drive.
5. Entrar no ERP, abrir uma oportunidade de teste, criar a pasta e enviar um arquivo pequeno.
6. Confirmar que o link retornado fica salvo na oportunidade e abre para os usuários autorizados.
