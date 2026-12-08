# Correção CRM Backlog / Proposta — v2.4.6

Alteração isolada no acesso às propostas do CRM.

- O sincronismo multiusuário da v2.4.4/v2.4.5 foi preservado.
- Ao clicar no título/card de uma oportunidade na etapa **Proposta**, a janela da oportunidade abre e rola diretamente para o gerador de propostas.
- O botão **Abrir proposta / PDF** faz o mesmo.
- A abertura para visualizar/gerar PDF não solicita lock exclusivo de edição, evitando bloqueios antigos/stale locks.
- O cadastro, edição e sincronismo do CRM não foram alterados.
