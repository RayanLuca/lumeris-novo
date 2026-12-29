-- 020: envio das notas para "07- Fiscal" no Drive (29/12/2026, pedido do usuário).
-- Uma linha por arquivo enviado; o estado (ligado, última rodada) fica em fiscal_drive_estado.
CREATE TABLE IF NOT EXISTS fiscal_drive_envios (
    doc text PRIMARY KEY,
    caminho text NOT NULL,
    nome text,
    situacao text NOT NULL DEFAULT 'pendente',
    arquivo_id text,
    arquivo_url text,
    tentativas bigint NOT NULL DEFAULT 0,
    proxima text,
    erro text,
    atualizado text
);
CREATE TABLE IF NOT EXISTS fiscal_drive_estado (
    id bigint PRIMARY KEY,
    ligado bigint NOT NULL DEFAULT 0,
    em_uso_ate text,
    ultima text,
    erro text
);
INSERT INTO fiscal_drive_estado (id, ligado) VALUES (1, 0) ON CONFLICT (id) DO NOTHING;
