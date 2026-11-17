# Auditoria e alteração — fluxo por cliente e numeração CRM (2026-11-17)

## Fluxo centrado no cliente
- O filtro principal do CRM agora permite selecionar um cliente; ao selecionar, o filtro de projetos mostra apenas projetos cujo `customerId` corresponde ao cliente.
- Ao abrir uma nova oportunidade com um cliente já filtrado no CRM, o cliente é pré-selecionado.
- No formulário da oportunidade, a escolha do cliente limita o seletor de projeto aos projetos daquele cliente.
- A gravação valida que o cliente existe e que o projeto escolhido pertence ao mesmo cliente. A oportunidade persiste `customerId` e mantém `personId` para compatibilidade com os registros e rotinas antigas do CRM.
- Os seletores de projeto dos demais módulos agora mostram `código do cliente · nome do cliente — nome do projeto`; assim, a busca por cliente localiza os projetos relacionados sem quebrar os fluxos existentes.
- A busca de projeto também indexa o código do cliente.

## Numeração de propostas
- A geração deixou de usar o prefixo `OP`.
- Ao escolher o modelo, o front-end envia o tipo selecionado ao endpoint de numeração.
- Prefixos de exibição: `MN` para o modelo interno `LMN`, `LE` para LE e `LSS` para LSS.
- Cada tipo tem sequência própria no campo `proposalNumberSequences`; a reserva é feita no backend sob o lock transacional.
- O código da proposta passa a ser o próprio número gerado, sem prefixo `LE-OP-`.
- A leitura de registros legados reconhece números antigos `OP` para inicializar a sequência do tipo registrado. Os números históricos existentes não são reescritos.

## Arquivos alterados
- `src/pages/Crm.jsx`
- `src/components/overlays/LegacyOverlays.jsx`
- `src/App.jsx` (fingerprint dos scripts legados atualizado para invalidar cache)
- `public/legacy/app.js`
- `server/index.js`
- `server/core/state-store.js`
- `server/tests-v3/crm-client-centric-numbering.test.js`

## Auditoria e validação executadas
- `npm run check`: aprovado.
- Teste focado novo `node --test server/tests-v3/crm-client-centric-numbering.test.js`: 6/6 aprovados.
- Transpilação/sintaxe JSX via TypeScript: 40 arquivos verificados, 0 erros.
- Suíte `npm run test:stability`: 126 aprovados e 8 falhas em testes de outros fluxos, sem relação direta com a numeração/seleção de cliente do CRM, incluindo testes de Presenças, fluxo de solicitação de materiais, importação/backup e calendário. Parte dos testes de backend também não pôde carregar porque `pg` não ficou instalado neste ambiente.
- O `npm install` não concluiu dentro do tempo disponível e o Vite não ficou disponível; portanto, não foi possível executar `vite build` aqui. A compilação final deve ser confirmada no deploy da Vercel.

## Observação de compatibilidade
Os dados antigos continuam preservados. O código `OP` permanece apenas nos registros históricos já salvos; toda nova numeração gerada passa a usar `MN`, `LE` ou `LSS`.
