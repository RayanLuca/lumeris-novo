# Auditoria de sincronização e CRM — Lumeris ERP

**Data:** 16/10/2026  
**Base examinada:** pacote `lumeris-novo-main.zip` fornecido na conversa.

## Resultado executivo

Foram encontrados e corrigidos defeitos de contrato entre frontend e backend que afetavam a movimentação do CRM e alterações de dados que dependem da sincronização. Também foram ajustados os limites das consultas em segundo plano e a recuperação de importações de estoque cuja resposta se perde após o servidor concluir a gravação.

A auditoria foi feita no código-fonte e com testes locais. Ela não substitui a validação com a URL, as variáveis de ambiente e o PostgreSQL reais da instalação hospedada.

## Arquitetura de sincronização encontrada

- Fonte autoritativa: PostgreSQL, operado por `server/core/state-store.js`.
- Endpoint genérico ativo: `GET/POST /api/sync` em `server/index.js`; `api/index.js` encaminha as requisições da Vercel para o mesmo aplicativo Express.
- Protocolo atual: versão 24 em `public/legacy/app.js` e `server/core/state-store.js`.
- Atualização entre usuários/dispositivos: polling adaptativo; as abas visíveis consultam a revisão aproximadamente a cada 3 segundos e pedem os campos alterados quando a revisão muda. Não foi encontrado um WebSocket ativo no caminho de produção; mensagens `NOTIFY` do banco, sozinhas, não significam que o navegador esteja recebendo push.
- Escrita: lotes com `mutationId`, confirmação do servidor, fila pendente no navegador e repetição de gravação; o backend usa transações e bloqueio da revisão para serializar gravações concorrentes.

## Problemas encontrados e correções aplicadas

### 1. CRM — “Negociações Futuras” era rejeitada

A etapa aparecia no seletor, mas faltava na lista de valores aceitos pelo backend. Além disso, a normalização de etapa no salvamento do formulário não incluía a chave no conjunto válido; isso podia reverter a etapa ao editar uma proposta.

**Correção:** `negociacao_futura` agora é aceita na validação do servidor e no conjunto de estágios do cliente. O movimento continua usando a rota atômica `/api/crm/opportunities/:id/stage`, que grava a etapa e o histórico sob a mesma transação. O rótulo de etapa também passou a tolerar registros legados desconhecidos sem quebrar a renderização.

### 2. Divergência de escopos — solicitações de material

O backend já incluía `materialRequests` nos escopos Estoque e Projetos, mas o mapa de `SAVE_SCOPE_FIELDS` do frontend não os incluía em ambos. Isso deixava esses dados de fora de diffs genéricos de escopo.

**Correção:** os mapas de frontend e backend agora incluem a coleção nos escopos correspondentes. Os endpoints especializados de criar/atender solicitações continuam sendo a rota autoritativa para suas mutações.

### 3. Polling concorria com gravações no limitador da API

O heartbeat consulta `/api/sync` a cada 3 segundos; a tela de detalhe de projeto também consulta `/api/project-overview/:id` nesse intervalo. Antes, as leituras frequentes compartilhavam o balde padrão de 600 requisições por 15 minutos com as gravações. Em contas com várias abas/dispositivos, o limite podia bloquear chamadas legítimas.

**Correção:** as duas rotas de leitura periódica usam um balde de leitura separado, configurável por `SYNC_READ_RATE_LIMIT` (padrão 3600/15 min por usuário/processo). As gravações e os demais endpoints continuam sujeitos ao limite geral `API_RATE_LIMIT` (padrão 600/15 min).

**Limite restante:** esse limitador usa memória do processo; em implantação serverless com múltiplas instâncias ele não é um contador global distribuído. Para proteção global uniforme, seria necessário um armazenamento compartilhado de rate-limit, não configurado no pacote recebido.

### 4. Timeout do cliente maior que o limite da função

O cliente aguardava 90 segundos nas gravações genéricas e 120 segundos na importação de estoque, enquanto `vercel.json` limita a função a 60 segundos. A chamada podia continuar aguardando no navegador depois de a plataforma já ter encerrado a função.

**Correção:** os timeouts dessas gravações foram alinhados a 55 segundos, antes do limite de 60 segundos, deixando margem para o cliente tratar o erro e tentar recuperar a confirmação.

### 5. Importação de estoque sem recuperação após resposta perdida

A importação transacional fazia uma única chamada. Se o PostgreSQL concluísse o `COMMIT`, mas a resposta se perdesse ou expirasse, o navegador podia mostrar falha mesmo com os dados gravados.

**Correção:** a importação tenta novamente até três vezes em erros transitórios, reutilizando a mesma `mutationId`. Como o endpoint é idempotente, a repetição recupera a confirmação da gravação anterior sem duplicar a mutação. A interface diferencia uma confirmação recuperada de uma importação nova para não informar incorretamente quantos itens antigos foram removidos.

### 6. Falha invisível ao atualizar solicitações de materiais

A atualização direta da lista só registrava falhas no console. A pessoa usuária podia interpretar uma lista local/desatualizada como se fosse a lista atual do servidor.

**Correção:** o pedido agora tem timeout explícito e, se falhar, a interface mantém os dados locais e mostra um aviso visível de que podem estar desatualizados.

### 7. Implementação duplicada e desatualizada do endpoint de sincronização

`server/api/sync.js` mantinha uma implementação antiga com contrato/protocolo anterior ao endpoint ativo.

**Correção anterior preservada:** esse arquivo agora atua como adaptador para o aplicativo Express oficial, evitando manter dois caminhos com protocolos e armazenamento distintos. A entrada serverless efetiva permanece `api/index.js` → `server/index.js`.

## Arquivos principais alterados

- `public/legacy/app.js`
- `public/legacy/styles.css`
- `public/styles.css`
- `server/index.js`
- `server/core/state-store.js`
- `server/api/sync.js`
- `server/tests-v3/sync-crm-audit.test.js`
- testes de contrato existentes atualizados para o fluxo vigente

## Verificações executadas

- `npm run check`: aprovado (sintaxe dos arquivos Node/JavaScript verificados pelo projeto).
- Testes direcionados de auditoria e regressão: **23 aprovados, 0 falharam**.
- Tentativa de instalar dependências para compilar o frontend: expirou neste ambiente antes de disponibilizar os executáveis Vite e os módulos completos; por isso, não foi possível confirmar um build Vite nem os testes que exigem conexão PostgreSQL/dependências instaladas.
- Não foi possível testar a sincronização contra a base PostgreSQL de produção, verificar configurações secretas do servidor ou confirmar o comportamento sob carga real sem acesso à instalação hospedada.

## Checklist recomendado após publicação

1. Publicar frontend e backend juntos, não apenas os arquivos visuais.
2. Confirmar `/api/health` e `/ready` com sessão/servidor válidos.
3. Em dois navegadores ou dispositivos, mudar um campo de teste e confirmar a atualização no outro em poucos segundos.
4. Repetir a movimentação de uma proposta para **Negociações Futuras**, atualizar a página e confirmar que a etapa e o histórico permanecem.
5. Fazer uma importação de estoque de teste; conferir se a mensagem de sucesso só aparece após confirmação e se a lista atualizada coincide com o servidor.
6. Consultar logs de HTTP 429, `sync_busy`, `request_timeout`, `client_update_required` e `record_conflict` após a publicação.
