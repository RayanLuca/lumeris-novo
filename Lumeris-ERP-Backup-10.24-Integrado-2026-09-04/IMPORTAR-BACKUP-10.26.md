# Lumeris ERP 10.26 — Importação de backup

A opção **Importar backup** aceita o JSON simples exportado pelo ERP e o envelope `production-sync-full.json` (lê o campo `data`).

## Importar em um Neon novo
1. Configure a variável de conexão PostgreSQL na Vercel e publique.
2. Entre com usuário autorizado e clique em **Importar backup**.
3. Selecione `production-sync-full.json` extraído do backup.
4. Confirme o banco de destino e aguarde a confirmação de gravação na nuvem.

A importação substitui o estado compartilhado. Faça em banco novo/vazio ou após backup do destino. O bundle financeiro complementar não é importado automaticamente.
