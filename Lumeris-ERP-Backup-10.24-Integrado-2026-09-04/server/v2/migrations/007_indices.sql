-- 007: indices aditivos (teste 20 usuarios, 18/12/2026).
-- Somente CREATE INDEX IF NOT EXISTS: nao altera dado nem regra.
-- Ficou em branch teste-20-usuarios para o dono decidir promover,
-- porque e migracao de schema (mesmo aditiva) em producao.
CREATE INDEX IF NOT EXISTS ix_estoque_saidas_item ON estoque_saidas (item_id, data);
CREATE INDEX IF NOT EXISTS ix_estoque_saidas_vinc ON estoque_saidas (vinc_tab, vinc_ref);
CREATE INDEX IF NOT EXISTS ix_estoque_saidas_data ON estoque_saidas (data);
CREATE INDEX IF NOT EXISTS ix_estoque_entradas_item ON estoque_entradas (item_id, data);
CREATE INDEX IF NOT EXISTS ix_estoque_devolucoes_saida ON estoque_devolucoes (saida_id);
CREATE INDEX IF NOT EXISTS ix_fiscal_notas_vinc ON fiscal_notas (vinc_tab, vinc_ref, status);
CREATE INDEX IF NOT EXISTS ix_fiscal_notas_empresa ON fiscal_notas (empresa, data_emissao);
CREATE INDEX IF NOT EXISTS ix_fiscal_recebidas_empresa ON fiscal_recebidas (empresa, emissao);
CREATE INDEX IF NOT EXISTS ix_entregas_tecnicas_vinc ON entregas_tecnicas (vinc_tab, vinc_ref);
CREATE INDEX IF NOT EXISTS ix_presenca_data ON presenca (data);
CREATE INDEX IF NOT EXISTS ix_presenca_locais_data ON presenca_locais (data);
CREATE INDEX IF NOT EXISTS ix_escala_periodo ON escala (de, ate);
CREATE INDEX IF NOT EXISTS ix_custos_ano_mes ON custos (ano, mes);
CREATE INDEX IF NOT EXISTS ix_contas_parcelas_prevista ON contas_parcelas (data_prevista);
CREATE INDEX IF NOT EXISTS ix_crm_atividades_oport ON crm_atividades (oportunidade_id, data);
