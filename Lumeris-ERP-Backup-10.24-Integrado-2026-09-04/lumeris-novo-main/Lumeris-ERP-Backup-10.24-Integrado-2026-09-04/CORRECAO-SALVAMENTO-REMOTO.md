# Correção do salvamento remoto

Esta versão corrige o falso bloqueio **“Salvamento remoto bloqueado até a atualização segura do sistema.”**.

## O que foi alterado

- O frontend não bloqueia mais o primeiro salvamento usando apenas uma versão de protocolo local ainda não carregada.
- Todo `sync.patch` continua enviando `protocolVersion: 10`.
- O backend continua sendo a autoridade de segurança e rejeita clientes realmente antigos.
- Uma incompatibilidade de versão não marca mais a fila como conflito de dados permanente.
- O número de protocolo retornado pelo servidor é propagado para a mensagem de diagnóstico.
- Foram adicionados testes de contrato para impedir regressão desse erro.

## Teste rápido

1. Configure `.env` com `DATABASE_URL`.
2. Rode `npm install`.
3. Rode `npm run dev`.
4. Abra `http://localhost:5173` em dois navegadores.
5. Faça uma alteração e salve em um deles.
6. O outro deve receber a revisão pelo Socket.IO e atualizar os dados compartilhados.

Para validar o backend, `http://localhost:8787/api/sync` deve retornar `protocolVersion: 10`.
