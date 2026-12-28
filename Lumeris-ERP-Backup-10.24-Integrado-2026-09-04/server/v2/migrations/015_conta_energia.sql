-- 015: conta de energia lida do PDF na oportunidade do CRM (28/12/2026): titular, endereço, UC e consumo mês a mês, em JSON.
-- Aditiva e idempotente; as oportunidades antigas ficam sem conta e nada muda nelas.
ALTER TABLE crm_oportunidades ADD COLUMN IF NOT EXISTS conta_energia text;
