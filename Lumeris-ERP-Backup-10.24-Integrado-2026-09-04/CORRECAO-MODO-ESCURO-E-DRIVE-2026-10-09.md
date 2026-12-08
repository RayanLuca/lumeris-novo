# Correção do tema escuro e diagnóstico do Google Drive — 09/10/2026

## Tema escuro

- Status de setores/protocolos em dia (`.project-overview-status-pill:not(.stale)`) agora usa fundo azul com texto claro.
- Status desatualizados (`.stale`) ficam em vermelho escuro, com contraste equivalente ao alerta do tema claro.
- O diálogo de Nova oportunidade/proposta tinha fundos claros definidos diretamente em `public/legacy/styles.css` (principalmente `.opportunity-section`, `.proposal-model-card` e `.opportunity-modal-actions`). Foram adicionados overrides no fim de `src/modern.css` para evitar cards brancos e manter inputs e textos legíveis no modo escuro.

## Fotos de perfil dos usuários

A foto do usuário não é enviada ao Google Drive no código atual. Ela é reduzida no navegador, convertida para JPEG base64 e armazenada no campo `avatarDataUrl` do registro de usuário. A gravação compartilhada usa `POST /api/sync` e depende do backend e do banco configurados. Se a foto só aparece no computador em que foi escolhida, confira se a aplicação está aberta com `?localtest=1` (modo local, sem sincronização compartilhada), se o endpoint `/api/sync` responde corretamente e se a gravação do usuário confirma a revisão do servidor. O código da tela reverte a mudança quando a gravação remota falha.

## Anexos de imagem/PDF no CRM

O fluxo existente de anexos de oportunidades usa `POST /api/crm/drive`, encaminhado pelo backend ao Google Apps Script. Ele não grava anexos no Drive em modo `?localtest=1` ou `?desktoptest=1`. Para a integração em nuvem funcionar:

1. No backend, configure `APPS_SCRIPT_URL` com a URL publicada que termina em `/exec`.
2. Configure `APPS_SCRIPT_SHARED_SECRET` no backend.
3. Nas propriedades do Apps Script, configure `LUMERIS_API_SHARED_SECRET` com exatamente o mesmo valor.
4. Publique uma nova implantação do conteúdo atual de `AppsScript_Code.gs`.
5. Na tela Nova oportunidade, aguarde a confirmação de upload e depois clique em **Salvar oportunidade** para registrar os links na oportunidade.

As respostas de erro de configuração agora são específicas para facilitar o diagnóstico no frontend. Nenhum segredo é enviado para o navegador.

## Limites/escopo

- O upload direto via UI existente está implementado para anexos da oportunidade/CRM; não significa que todo campo de arquivo de todas as áreas do ERP automaticamente seja enviado ao Drive.
- Fotos de perfil continuam sendo sincronizadas como parte do registro de usuário no backend, não como arquivos individuais no Drive. Para colocá-las no Drive exigiria um fluxo próprio de upload e uma política segura de acesso aos arquivos; não é adequado torná-las públicas por padrão.
