# v2.15.5 — Persistência de custos: Bancos + Instalações

Esta versão reaplica e preserva as regras da v2.15.3 na aplicação atual.

- **Bancos:** saída/nota classificada ou rateada para um projeto entra no centro de custos do projeto mesmo sem conta a pagar conciliada.
- **Persistência bancária:** o salvamento aguarda confirmação do backend/PostgreSQL. Se o servidor não confirmar, a alteração local é revertida e o usuário recebe erro — não há falso salvamento que desaparece após F5.
- **Instalações:** mão de obra interna e terceirização geram/atualizam automaticamente uma transação de custo vinculada ao projeto.
- **Materiais da instalação/estoque:** continuam vinculados ao projeto e persistidos no mesmo ciclo de confirmação.
- **Orçamento:** atingir ou ultrapassar 100% NÃO bloqueia novos custos. O percentual utilizado é somente indicador gerencial e pode passar de 100%.
- **Cache de custos:** o índice de alocações do projeto é invalidado antes/depois da confirmação para refletir imediatamente os novos custos.
- **Confirmação atômica:** instalação e seus efeitos financeiros/estoque/projeto são confirmados em conjunto no backend.

Arquivo efetivamente carregado em produção pelo React: `public/legacy/app.js`.
