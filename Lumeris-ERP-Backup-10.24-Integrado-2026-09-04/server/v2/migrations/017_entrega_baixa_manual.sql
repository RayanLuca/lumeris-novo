-- 017: baixa manual de entrega técnica já feita (29/12/2026, pedido do Rayan).
-- Entregas antigas já realizadas na prática saem das pendências sem gerar
-- PDF/PPT retroativo: guarda data da entrega, responsável, quem baixou e
-- quando. Distinto de gerado_em (documento gerado pelo sistema).
-- Aditiva e idempotente, compatível com o PostgreSQL antigo do GK2.
ALTER TABLE entregas_tecnicas ADD COLUMN IF NOT EXISTS baixa_data text;
ALTER TABLE entregas_tecnicas ADD COLUMN IF NOT EXISTS baixa_responsavel text;
ALTER TABLE entregas_tecnicas ADD COLUMN IF NOT EXISTS baixa_por text;
ALTER TABLE entregas_tecnicas ADD COLUMN IF NOT EXISTS baixa_em text;
