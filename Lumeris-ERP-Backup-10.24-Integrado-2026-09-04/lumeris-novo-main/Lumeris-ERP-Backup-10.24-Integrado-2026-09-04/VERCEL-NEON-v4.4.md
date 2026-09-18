# Lumeris ERP v4.4 — Login Vercel + Neon

Correção do login administrativo para ambiente Vercel.

- `INITIAL_ADMIN_PASSWORD` (ou alias `ADMIN_PASSWORD`) habilita recuperação administrativa na Vercel.
- `INITIAL_ADMIN_USERNAME` (ou alias `ADMIN_USERNAME`) define o login; padrão `adm`.
- `/api/auth/status` mostra apenas se as configurações existem, nunca seus valores.
- A tela de login diferencia senha não configurada, recuperação desativada e backend indisponível.
- Nenhum segredo é incluído no código.

Após configurar variáveis na Vercel, faça um novo Production Redeploy.
