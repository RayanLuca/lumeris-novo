-- 012: frete e seguro do kit (28/12/2026, pedido do Rayan): a leitura do PDF da
-- cotação puxa produtos, frete e seguro separados e o valor final do kit é a soma.
-- Aditiva e idempotente; kits antigos ficam com frete/seguro 0 (valor final = custo).
ALTER TABLE kits_proposta ADD COLUMN IF NOT EXISTS frete numeric(14,2) NOT NULL DEFAULT 0 CHECK (frete >= 0);
ALTER TABLE kits_proposta ADD COLUMN IF NOT EXISTS seguro numeric(14,2) NOT NULL DEFAULT 0 CHECK (seguro >= 0);
