# Lumeris ERP v3.3.5 — sincronização multiusuário corrigida

## Problemas encontrados e corrigidos

- Protocolo de sincronização atualizado para **23** no cliente e no servidor.
- `record_conflict` deixou de bloquear a fila por divergência de checksum. O backend agora faz **mesclagem de três vias por campo**: preserva alterações remotas em campos que o navegador não alterou e aplica a intenção local somente no que foi realmente editado.
- Objetos aninhados também são mesclados por campo. Quando dois usuários alteram exatamente o mesmo campo, vale a última gravação recebida pelo servidor, sem travar os demais módulos.
- O frontend mantém compatibilidade com uma instância antiga durante rollout: se ainda receber `record_conflict`, busca a revisão atual, reaplica a intenção local e tenta novamente automaticamente.
- Corrigida uma **lacuna de revisões**: antes, um POST podia sair da revisão 10 e receber a 12 sem incorporar uma gravação de outro usuário feita na revisão 11. Agora todo POST envia `baseRevision`, e o servidor devolve `concurrentData` com qualquer alteração intermediária antes de o cliente avançar seu cursor.
- Rotas diretas de **Usuários, Manutenção, Pessoas, Configurações de Proposta e fluxo de Venda/Pós-venda** também usam reconciliação autoritativa e não avançam o cursor antes de incorporar o estado lido/confirmado.
- Alterações locais pendentes em outra tela são rebaseadas sobre a confirmação do servidor, evitando que uma resposta remota apague silenciosamente trabalho feito na mesma aba.
- `mutationId` só é reaproveitado se o payload for idêntico. Um lote modificado recebe outro ID, evitando que o backend devolva recibo antigo para dados novos.
- Operações `noChanges` também gravam recibo idempotente. Se a resposta se perder e houver um retry depois de outra gravação, a mesma mutação não vira uma escrita nova por engano.
- Comparações do backend agora usam JSON **canônico**, independente da ordem das chaves do `jsonb`. Isso elimina revisões falsas de registros semanticamente iguais.
- Frontend e backend agora usam a mesma identidade estável (`id`, `uuid`, `code`, `key`, `username` ou `name`) para registros legados. Itens antigos sem propriedade `id` deixam de ficar fora do diff de sincronização.
- Confirmações do `/api/sync` usam `operations-v1`: o servidor devolve somente os registros envolvidos na gravação, em vez de reenviar coleções inteiras como pessoas, estoque, projetos etc. Isso reduz payload, latência e risco de timeout.
- O caminho antigo `pushAtomicPatch`, que ainda usava o protocolo incompleto, foi removido para evitar regressão futura.
- A aplicação deixou de iniciar uma gravação de compatibilidade do ranking antes da autenticação/base remota; isso eliminava POSTs 401 e diffs montados sobre cache incompleto durante o boot.
- Heartbeat condicional entre navegadores permanece em 5 s com aba visível e usa leitura parcial por revisão.

## Fluxo Venda / Pós-venda

- O commit do fluxo não envia mais as coleções completas do ERP. Ele envia apenas venda, ranking, financeiro, projeto, centro de custo, instalação, protocolo e histórico relacionados à venda/processo.
- Registros de outros projetos são preservados mesmo quando outro usuário grava durante o mesmo período.
- Exclusões intencionais são aplicadas somente para itens que realmente existiam na base do navegador; isso corrige, por exemplo, parcelas antigas que permaneciam no banco depois de recalcular o contrato.
- A confirmação da venda também recebe alterações concorrentes ocorridas entre a base e o COMMIT, sem apagar edições pendentes de outros módulos.

## Pessoas compartilhadas

- `/api/people/upsert` deixou de devolver a coleção completa de pessoas.
- A rota recebe a versão-base da pessoa e faz merge de três vias, preservando um campo alterado por outro usuário quando o usuário atual editou outro campo.

## Banco de dados

Não há migration destrutiva nem alteração de schema necessária para esta versão. O PostgreSQL/Neon existente pode ser mantido.

## Deploy

1. Publique este código no GitHub.
2. Faça um novo deploy completo na Vercel.
3. Não altere o banco Neon nem restaure backup novamente.
4. Como o protocolo passou para 23 e `APP_BUILD` foi alterado, recarregue abas antigas com **Ctrl+F5** após o deploy.

## Validações executadas

- `npm run check`: **aprovado** para servidor, frontend legado e configuração Vite.
- Suíte focada em concorrência/estabilidade: **22/22 testes aprovados**.
- Casos cobertos: confirmação sem falso sucesso, Kanban CRM atômico, venda sem depender de GET posterior, merge concorrente por campo, objeto aninhado, lote durável, protocolo cliente/servidor, lacuna de revisão, recibo idempotente de no-op, rotas diretas, pessoa com base de três vias, registros legados sem `id` e comparação canônica de JSON.

O build Vite não pôde ser executado neste ambiente porque a instalação das dependências do npm excedeu o limite do sandbox. A validação de sintaxe e a suíte de regressão passaram; no deploy da Vercel as dependências serão instaladas normalmente a partir de `package-lock.json`.

Para a validação final de infraestrutura, faça um teste simultâneo em dois navegadores conectados ao mesmo Neon. Este pacote não contém as credenciais do banco de produção, portanto não foi possível executar um teste real contra o seu Neon daqui.
