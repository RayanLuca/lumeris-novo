# Lumeris ERP v2.17.3

## Correções
- Ação de Vendas renomeada para **Editar venda / contrato** para ficar visível na tabela.
- Edição permite cliente, descrição/contrato, data, valor total, entrada e demais parcelas.
- Venda e A Receber são persistidos juntos e o modal só fecha após confirmação do PostgreSQL.
- Em falha de gravação, a alteração é revertida e o modal permanece disponível para nova tentativa.
- Realtime recebeu menor latência de reação a eventos Socket.IO (10 ms; espera ocupada 25 ms; retry 200 ms).
- Mantidas as proteções contra sobrescrever alterações locais pendentes.

## Observação de arquitetura
O sistema ainda sincroniza campos agregados/estado por escopo. Para 10 usuários é utilizável com merge por registro e PostgreSQL autoritativo, mas a evolução ideal é migrar gradualmente operações críticas para endpoints CRUD/transacionais por entidade.
