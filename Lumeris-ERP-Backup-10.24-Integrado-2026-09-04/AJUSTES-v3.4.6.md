# Ajustes v3.4.6 — status da Visualização Geral

## Correção principal

A tela **Detalhes do Projeto** agora consulta um endpoint autoritativo do backend (`GET /api/project-overview/:projectId`) ao abrir e durante a atualização automática. Isso evita que um snapshot/cache antigo mantenha Vendas, Financeiro, Protocolos ou Instalação em uma etapa anterior.

## Regras aplicadas

- A atualização de um Kanban setorial só informa sucesso depois de reler o projeto no servidor e confirmar a etapa gravada.
- Registros duplicados de status do mesmo projeto/setor não mascaram mais o status atual: a interface escolhe o registro mais recente.
- Ao salvar uma nova mudança setorial, o backend consolida eventuais duplicidades e mantém um único registro atual por projeto/setor.
- A tela de detalhes continua atualizando automaticamente enquanto permanece aberta.
- Protocolos também forçam a releitura autoritativa do projeto após a confirmação remota.
- Comparações de IDs na Visualização Geral foram normalizadas como texto para evitar falhas com dados migrados/restaurados.
- A consulta parcial do projeto não avança a revisão global do sincronismo, evitando pular alterações de outros módulos.

## Compatibilidade

Nenhum dado existente é apagado. Históricos já gravados permanecem disponíveis. Se houver registros antigos duplicados, eles são consolidados na próxima alteração daquele setor.
