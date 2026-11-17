# Otimização da gravação na nuvem — 17/11/2026

## Alterações
- A sincronização em lote agora carrega cada campo lógico uma única vez por transação, reutilizando o estado carregado para aplicar as operações seguintes. Isso elimina consultas repetidas ao PostgreSQL por registro em lotes comuns, mantendo o caminho especial de localização de oportunidades administrativas para preservar o comportamento multiusuário do CRM.
- O atraso artificial de debounce do navegador foi reduzido de 450 ms para 250 ms. A fila durável, o recibo de confirmação, os retries idempotentes e a proteção contra conflitos foram mantidos.
- O endpoint POST `/api/sync` agora registra no log `[sync-performance]` requisições com duração igual ou superior a 750 ms, incluindo duração, status HTTP e métricas do pool (conexões aguardando, ociosas e totais). Nenhum dado de negócio ou conteúdo enviado pelo usuário é registrado.
- O identificador de build do frontend foi atualizado para forçar a entrega do código novo aos navegadores.

## Validação executada
- `npm run check`: aprovado.
- Testes direcionados de CRM/sincronização e desempenho: aprovados.
- O build Vite de produção não foi executado nesta sessão porque as dependências de desenvolvimento não estão instaladas no ambiente. A validação de sintaxe Node e os testes automatizados foram executados.

## Observação operacional
A otimização reduz consultas redundantes e o atraso percebido antes do envio. O log `[sync-performance]` permite verificar após o deploy se o tempo restante está no banco, na fila de conexões ou em outra etapa. A velocidade final também depende da latência e do plano do provedor PostgreSQL e da região da função serverless.
