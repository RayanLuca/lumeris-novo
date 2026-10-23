# Ajuste — Central de Protocolos: filtro por movimentação

- A seleção de período mantém visíveis os protocolos ainda em acompanhamento, mesmo que tenham sido abertos antes do intervalo selecionado.
- Também inclui protocolos cuja condição ou cujo status foi alterado dentro do período, usando `protocolHistory.createdAt`.
- Alterações de responsável, checklist ou observações, isoladamente, não são tratadas como mudança de condição/status para este filtro.
- Ao editar um protocolo e mudar a condição, a aplicação registra o evento no histórico para que ele seja encontrado por filtros de período futuros.
- O rótulo do filtro rápido foi atualizado para “Período rápido de movimentação”.
