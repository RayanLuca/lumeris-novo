# Arquitetura v12

## Por que o backend foi substituído

As versões anteriores mantinham praticamente todo o ERP em uma única linha JSONB (`sync_state`). Isso fazia alterações de CRM, estoque, financeiro e projetos disputarem o mesmo estado global e aumentava a possibilidade de conflitos e divergência entre navegadores.

A v12 usa armazenamento por entidade e registro:

```text
app_records
  (entity_type, record_id) -> data JSONB

app_singletons
  key -> data JSONB

app_meta
  revision / version / updated_at

app_mutations
  mutation_id -> revision

app_revision_fields
  revision -> campos alterados
```

Uma criação em `people`, por exemplo, grava somente aquele cliente. Uma alteração em `stockItems` grava somente aquele item.

## Concorrência

Quando dois usuários alteram campos diferentes do mesmo registro, o backend faz merge das diferenças usando a base enviada pelo navegador. Se ambos alterarem exatamente o mesmo campo, a última transação confirmada vence. Isso evita que um conflito isolado bloqueie outros módulos.

## Realtime

Após o COMMIT, a mesma transação publica um evento PostgreSQL. Todas as instâncias Node conectadas ao banco recebem o `NOTIFY` e repassam o evento pelo Socket.IO. O navegador também recebe heartbeat de revisão como contingência.

## Sincronização parcial

Depois da carga inicial, o backend registra quais entidades mudaram em cada revisão. Os navegadores podem receber apenas os campos alterados em vez de baixar o ERP inteiro a cada evento.
