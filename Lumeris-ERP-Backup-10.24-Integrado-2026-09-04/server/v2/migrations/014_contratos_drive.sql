-- 014: envio do contrato ao Google Drive (28/12/2026, pedido do Rayan).
-- O PDF e o DOCX gerados sobem para a pasta da oportunidade no Drive
-- (integração Apps Script existente); aqui ficam o estado do envio, os
-- links e o erro, para mostrar na prévia/Lumerinho e permitir reenvio
-- sem perder o contrato salvo. Aditiva e idempotente, compatível com o
-- PostgreSQL antigo do GK2.
ALTER TABLE contratos ADD COLUMN IF NOT EXISTS drive_estado text NOT NULL DEFAULT 'PENDENTE';
ALTER TABLE contratos ADD COLUMN IF NOT EXISTS drive_pasta_url text;
ALTER TABLE contratos ADD COLUMN IF NOT EXISTS drive_pdf_id text;
ALTER TABLE contratos ADD COLUMN IF NOT EXISTS drive_pdf_url text;
ALTER TABLE contratos ADD COLUMN IF NOT EXISTS drive_docx_id text;
ALTER TABLE contratos ADD COLUMN IF NOT EXISTS drive_docx_url text;
ALTER TABLE contratos ADD COLUMN IF NOT EXISTS drive_erro text;
ALTER TABLE contratos ADD COLUMN IF NOT EXISTS drive_enviado_em text;
