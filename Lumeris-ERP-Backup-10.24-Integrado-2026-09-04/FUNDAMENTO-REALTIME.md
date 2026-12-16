# Fundamento de sincronização em tempo real

A arquitetura desta versão segue o comportamento comprovado da aplicação de referência:

```text
Navegador A
  -> salva no backend
  -> backend confirma persistência
  -> backend incrementa revisão
  -> Socket.IO emite state:changed
  -> Navegador B recebe a revisão
  -> Navegador B consulta /api/sync
  -> interface B é atualizada
```

O navegador não é a fonte oficial. `localStorage` funciona apenas como cache e fila de proteção contra falhas temporárias.

Em PostgreSQL, a gravação usa transação e lock de `sync_state`. Em modo local, uma fila serial no processo Node garante que duas gravações simultâneas não escrevam o arquivo ao mesmo tempo.

O servidor mantém mutation IDs para idempotência e o motor faz operações por registro, reduzindo o risco de uma aba sobrescrever silenciosamente alterações de outra.
