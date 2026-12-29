-- 019: pasta do cliente em "02- Propostas" (29/12/2026, pedido do usuário). Separada de
-- drive_pasta_id (018), que é a pasta do projeto dentro de "06- Sistema ERP".
ALTER TABLE crm_oportunidades ADD COLUMN IF NOT EXISTS pasta_proposta_id text;
ALTER TABLE crm_oportunidades ADD COLUMN IF NOT EXISTS pasta_proposta_url text;
