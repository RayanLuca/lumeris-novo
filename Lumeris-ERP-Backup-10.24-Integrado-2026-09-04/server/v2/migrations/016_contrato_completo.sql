-- 016: dados do kit que saem no contrato (28/12/2026): baterias do sistema híbrido e a fornecedora do kit.
-- Aditiva e idempotente; nos kits antigos ficam vazias (o contrato usa a fornecedora padrão dos Dados do contrato).
ALTER TABLE kits_proposta ADD COLUMN IF NOT EXISTS baterias jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE kits_proposta ADD COLUMN IF NOT EXISTS fornecedor jsonb NOT NULL DEFAULT '{}'::jsonb;
