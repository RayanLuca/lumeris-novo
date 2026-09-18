# v2.9.0 — Pronto para Conta Azul

Implementado:
- Financeiro > Conta Azul;
- OAuth 2.0 Authorization Code;
- callback `/api/conta-azul/callback`;
- tokens criptografados AES-256-GCM no PostgreSQL;
- renovação automática do access token e refresh token;
- contas financeiras e saldo atual;
- A Receber e A Pagar;
- centros de custo/categorias em cache;
- bloco Conta Azul no Controle Financeiro;
- sincronização manual somente leitura.

Variáveis Render:
CONTA_AZUL_CLIENT_ID
CONTA_AZUL_CLIENT_SECRET
CONTA_AZUL_REDIRECT_URI
CONTA_AZUL_TOKEN_SECRET

A primeira fase é propositalmente somente leitura para evitar duplicidade entre
lançamentos que já nasceram no fluxo CRM > Vendas do Lumeris e os mesmos
lançamentos existentes no Conta Azul.
