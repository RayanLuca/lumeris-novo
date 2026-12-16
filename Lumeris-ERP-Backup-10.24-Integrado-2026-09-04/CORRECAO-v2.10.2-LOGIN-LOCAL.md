# v2.10.2 — Recuperação de login local

O banco já possui usuários, então `INITIAL_ADMIN_PASSWORD` não era usado pelo login normal.

Agora existe um modo de recuperação explícito, sem alterar a senha persistida:

```env
INITIAL_ADMIN_USERNAME=adm
INITIAL_ADMIN_PASSWORD=SUA_SENHA_DE_RECUPERACAO
ADMIN_RECOVERY_ENABLED=true
```

Reinicie `npm run dev` e entre com o usuário configurado acima.

Depois que recuperar o acesso, volte `ADMIN_RECOVERY_ENABLED=false` e reinicie.

Esse modo não deve ficar habilitado em produção.
