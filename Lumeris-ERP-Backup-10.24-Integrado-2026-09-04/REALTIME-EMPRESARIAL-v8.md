# Lumeris ERP Enterprise Realtime v8

Esta versao corrige o problema observado em navegadores diferentes onde um deles exibia **Sem espaco local para sincronizacao segura**.

## Causa raiz
A base completa do ERP (aprox. 10 MB no backup atual) era gravada no `localStorage` como estado local e novamente como base de sincronizacao. Navegadores normalmente limitam `localStorage` a poucos MB por origem. Quando a cota era excedida, `initRemoteSync()` recusava aplicar a revisao remota e o segundo navegador ficava parado em uma versao antiga.

## Correcao v8
- PostgreSQL/Neon e a fonte da verdade.
- O estado completo e a base completa nao sao mais persistidos em `localStorage`.
- O navegador guarda somente bootstrap pequeno de usuario/configuracao, metadados, outbox e o lote exato de operacoes pendentes.
- O lote de alteracoes e persistido antes do debounce de envio.
- O Socket.IO continua recebendo `state:changed` e heartbeat; ao receber revisao nova o cliente busca a base atual no servidor e renderiza.
- Scripts legados recebem cache-bust `8.0.0-realtime`.
- Protocolo de sincronizacao 12 impede clientes antigos de gravar com contrato defasado.
- Debounce reduzido para 120 ms.

## Regra de deploy
Atualize somente o codigo. Nao execute `npm run import-data` em uma base Neon que ja esta em uso.
