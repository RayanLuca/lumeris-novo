# Correção de usuários em tempo real

Versão 2.0.2.

## O que foi corrigido

- O cadastro de usuário agora só exibe sucesso depois que o PostgreSQL confirma a gravação.
- O login consulta a lista compartilhada de usuários no servidor antes de validar usuário e senha.
- Um segundo navegador não depende mais da cópia antiga de usuários no localStorage para autenticar um usuário recém-criado.
- Em caso de falha de rede, o usuário fica preservado localmente e a interface informa que ainda não houve confirmação na nuvem.

## Teste recomendado

1. Inicie API e frontend com `npm run dev`.
2. Entre como administrador no navegador A.
3. Cadastre um usuário novo e aguarde a mensagem `Usuário salvo e sincronizado`.
4. Abra o navegador B em `http://localhost:5173`.
5. Faça login com o usuário recém-criado.

Se o servidor estiver conectado ao mesmo PostgreSQL, o login deve funcionar sem recarregar manualmente a página.
