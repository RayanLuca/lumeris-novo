-- 014: dados do kit que saem na proposta (28/12/2026): padrão de entrada necessário e se o módulo é bifacial.
-- Aditiva e idempotente; nos kits antigos o padrão fica vazio (a proposta mostra "A confirmar").
ALTER TABLE kits_proposta ADD COLUMN IF NOT EXISTS padrao_entrada text NOT NULL DEFAULT '';
ALTER TABLE kits_proposta ADD COLUMN IF NOT EXISTS modulo_bifacial boolean NOT NULL DEFAULT true;
