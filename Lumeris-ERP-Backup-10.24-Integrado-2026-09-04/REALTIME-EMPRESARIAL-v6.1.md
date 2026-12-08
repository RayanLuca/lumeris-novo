# Lumeris ERP Enterprise Realtime v6.1

Esta versão corrige a propagação entre navegadores/usuários.

- `io.emit` ocorre imediatamente após cada commit confirmado em `/api/sync`.
- PostgreSQL `LISTEN/NOTIFY` replica eventos entre múltiplas instâncias, sem eco local duplicado.
- O bridge PostgreSQL reconecta automaticamente se a conexão dedicada cair.
- O navegador mantém watchdog de revisão a cada 3 s, mesmo com WebSocket conectado.
- Reconexão, foco, retorno de aba e retomada de internet fazem conferência imediata da revisão.
- Nenhum F5 é necessário para convergir o estado compartilhado.

O PostgreSQL continua sendo a fonte de verdade. O watchdog só baixa o estado completo quando a revisão mudou.
