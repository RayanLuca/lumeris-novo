-- Fase 4 (pontes de fluxo): chave de ligação estável entre os registros
-- da Aplicação 1 (estado JSON em lumeris_realtime_v2, ids textuais) e as
-- linhas relacionais da v2 (ids bigint). Uma linha por registro da App 1
-- espelhado pela ponte (server/v2/pontes.js):
--   tipo='cliente'      -> fiscal_tomadores   (people type cliente/ambos)
--   tipo='oportunidade' -> crm_oportunidades  (opportunities)
--   tipo='projeto'      -> instalacao         (projects)
--   tipo='venda'        -> vendas             (sales com oportunidade)
--   tipo='parcela'      -> contas_parcelas    (transactions receber da
--                          venda; id_v2 é o n da parcela, origem/ref são
--                          'instalacao'/id do projeto v2)
--   tipo='usuario'      -> acesso_usuarios    (users; id_v2 é o id
--                          numérico estável de permissoes.idNumerico)
-- hash = sha256 do registro da App 1 já mapeado: se não mudou, a ponte
-- não toca a linha v2 (edições feitas nas telas v2 sobrevivem até a
-- App 1 mudar o registro). Nada é apagado dos dois lados: registro que
-- some da App 1 mantém a linha v2 e a ligação.
-- Idempotente como as demais (IF NOT EXISTS; o runner registra uma vez).
CREATE TABLE IF NOT EXISTS ligacao_app1 (
    tipo text NOT NULL,
    id_app1 text NOT NULL,
    tabela_v2 text NOT NULL,
    id_v2 bigint NOT NULL,
    hash text,
    criado_em text,
    atualizado_em text,
    PRIMARY KEY (tipo, id_app1)
);

CREATE INDEX IF NOT EXISTS ix_ligacao_app1_v2 ON ligacao_app1 (tabela_v2, id_v2);
