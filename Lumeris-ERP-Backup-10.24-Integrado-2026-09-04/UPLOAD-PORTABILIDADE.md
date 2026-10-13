# Upload de anexos do CRM — configuração independente da hospedagem

O CRM usa o endpoint relativo `/api/crm/drive`, processado pelo backend Node.js. O frontend não contém URL fixa da Vercel; portanto, frontend e backend devem ser publicados no mesmo domínio/origem ou a hospedagem deve encaminhar `/api/*` para o backend.

## Configuração obrigatória no servidor de destino

Configure no ambiente do backend:

- `APPS_SCRIPT_URL`: URL da implantação ativa do Google Apps Script usada para criar pastas e enviar arquivos.
- `APPS_SCRIPT_SHARED_SECRET`: segredo compartilhado que deve ser igual ao valor `LUMERIS_API_SHARED_SECRET` definido nas propriedades do Apps Script.

Não coloque esses segredos no frontend nem os versione no Git. Após configurar/alterar as variáveis, reinicie ou publique novamente o backend.

## Limite de arquivos

O envio automático do CRM aceita arquivos de até 20 MB por arquivo. O arquivo é enviado em Base64, que aumenta o payload em cerca de 33%; o backend atual aceita JSON até 35 MB. O limite evita exceder o tamanho máximo do corpo antes de o Apps Script processar o arquivo. Limites do provedor, proxy ou Apps Script podem ser menores e devem ser confirmados no ambiente final. Para arquivos maiores, use um link compartilhado do armazenamento e cole-o no campo de anexos do CRM.

## Checklist ao migrar de hospedagem

1. Publicar o frontend e o backend da mesma versão.
2. Encaminhar `/api/*` ao backend Node.js.
3. Configurar as duas variáveis acima no ambiente de produção.
4. Garantir que o Apps Script esteja publicado e acessível pelo backend.
5. Entrar no ERP, abrir uma oportunidade de teste, criar a pasta e enviar um arquivo pequeno.
6. Confirmar que o link gerado abre para os usuários autorizados e que o anexo permanece disponível depois de reiniciar o backend.

A alteração não presume que a Vercel seja o servidor definitivo. A integração com o Google Drive continua sendo um serviço externo, por isso suas variáveis também precisam ser configuradas no servidor escolhido.
