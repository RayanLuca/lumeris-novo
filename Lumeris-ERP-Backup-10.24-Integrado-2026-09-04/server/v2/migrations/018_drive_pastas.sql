-- 018: pastas do Google Drive por cliente e projeto (29/12/2026, Rayan).
-- Guarda o ID e o link da pasta do cliente (L#### - Nome) e da pasta do
-- projeto (LE/LMN/LSS ...) dentro de "06- Sistema ERP", para reutilizar a
-- mesma pasta (renomear quando o nome entrar) em vez de duplicar.
-- Aditiva e idempotente, compatível com o PostgreSQL antigo do GK2.
ALTER TABLE fiscal_tomadores ADD COLUMN IF NOT EXISTS drive_pasta_id text;
ALTER TABLE fiscal_tomadores ADD COLUMN IF NOT EXISTS drive_pasta_url text;
ALTER TABLE crm_oportunidades ADD COLUMN IF NOT EXISTS drive_pasta_id text;
ALTER TABLE crm_oportunidades ADD COLUMN IF NOT EXISTS drive_pasta_url text;
ALTER TABLE precificacoes ADD COLUMN IF NOT EXISTS drive_pasta_id text;
ALTER TABLE precificacoes ADD COLUMN IF NOT EXISTS drive_pasta_url text;
ALTER TABLE instalacao ADD COLUMN IF NOT EXISTS drive_pasta_id text;
ALTER TABLE instalacao ADD COLUMN IF NOT EXISTS drive_pasta_url text;
ALTER TABLE manutencao ADD COLUMN IF NOT EXISTS drive_pasta_id text;
ALTER TABLE manutencao ADD COLUMN IF NOT EXISTS drive_pasta_url text;
ALTER TABLE preventiva ADD COLUMN IF NOT EXISTS drive_pasta_id text;
ALTER TABLE preventiva ADD COLUMN IF NOT EXISTS drive_pasta_url text;
ALTER TABLE seguros ADD COLUMN IF NOT EXISTS drive_pasta_id text;
ALTER TABLE seguros ADD COLUMN IF NOT EXISTS drive_pasta_url text;
