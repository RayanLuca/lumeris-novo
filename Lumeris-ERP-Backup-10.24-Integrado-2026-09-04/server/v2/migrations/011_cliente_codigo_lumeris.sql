-- 011: ID de identificação imutável do cliente (23/12/2026, pedido do Rayan).
-- Cada cliente (fiscal_tomadores) ganha um código L001, L002, ... (L de
-- Lumeris + sequência numérica), gerado na criação e nunca alterado: pode
-- mudar nome, documento e o resto do cadastro, o código fica. Cliente
-- excluído não libera o número (a sequência só anda para frente).
--
-- Aditiva e idempotente, compatível com o PostgreSQL antigo do GK2:
-- sem a sintaxe de gatilho do PostgreSQL 14+/11+;
-- DROP TRIGGER IF EXISTS + CREATE TRIGGER na forma antiga, como na 003.
-- Rodar de novo não renumera ninguém: o preenchimento só toca quem está
-- sem código, a partir do maior número já usado.

ALTER TABLE fiscal_tomadores ADD COLUMN IF NOT EXISTS codigo_lumeris text;

CREATE SEQUENCE IF NOT EXISTS fiscal_tomadores_codigo_seq START WITH 1;

-- Clientes já existentes: numera uma única vez, em ordem estável (id),
-- continuando depois do maior código que já existir.
UPDATE fiscal_tomadores t
SET codigo_lumeris = 'L' || CASE
        WHEN base.maior + s.ordem < 10 THEN '00' || (base.maior + s.ordem)::text
        WHEN base.maior + s.ordem < 100 THEN '0' || (base.maior + s.ordem)::text
        ELSE (base.maior + s.ordem)::text
    END
FROM (
    SELECT id, row_number() OVER (ORDER BY id) AS ordem
    FROM fiscal_tomadores
    WHERE codigo_lumeris IS NULL
) s,
(
    SELECT COALESCE(MAX(substring(codigo_lumeris from 2)::bigint), 0) AS maior
    FROM fiscal_tomadores
    WHERE codigo_lumeris ~ '^L[0-9]+$'
) base
WHERE t.id = s.id;

-- A sequência continua depois do maior código em uso (nunca reutiliza).
DO $$
DECLARE maior bigint; atual bigint; chamado boolean;
BEGIN
    SELECT COALESCE(MAX(substring(codigo_lumeris from 2)::bigint), 0) INTO maior
    FROM fiscal_tomadores WHERE codigo_lumeris ~ '^L[0-9]+$';
    -- nunca volta a sequência: número de cliente excluído não é reutilizado,
    -- nem se esta migração for reaplicada na mão.
    SELECT last_value, is_called INTO atual, chamado FROM fiscal_tomadores_codigo_seq;
    IF NOT chamado THEN atual := atual - 1; END IF;
    maior := GREATEST(maior, atual);
    IF maior > 0 THEN
        PERFORM setval('fiscal_tomadores_codigo_seq', maior, true);
    ELSE
        PERFORM setval('fiscal_tomadores_codigo_seq', 1, false);
    END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS fiscal_tomadores_codigo_lumeris_idx
    ON fiscal_tomadores (codigo_lumeris)
    WHERE codigo_lumeris IS NOT NULL;

-- Geração e trava no banco, valendo para qualquer caminho de escrita
-- (tela de clientes, nota fiscal, importação, Lumerinho):
--  INSERT sem código: recebe o próximo da sequência (único mesmo com
--    criações simultâneas, nextval não repete).
--  INSERT com código (restauração de backup): mantém o código gravado e
--    empurra a sequência para nunca colidir com ele depois.
--  UPDATE: código já gerado nunca muda, tentativa de troca é ignorada;
--    linha antiga sem código recebe o próximo da sequência.
CREATE OR REPLACE FUNCTION fiscal_tomadores_codigo_imutavel() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE n bigint;
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.codigo_lumeris IS NULL OR btrim(NEW.codigo_lumeris) = '' THEN
            n := nextval('fiscal_tomadores_codigo_seq');
            NEW.codigo_lumeris := 'L' || CASE
                WHEN n < 10 THEN '00' || n::text
                WHEN n < 100 THEN '0' || n::text
                ELSE n::text
            END;
        ELSIF NEW.codigo_lumeris ~ '^L[0-9]+$' THEN
            PERFORM setval('fiscal_tomadores_codigo_seq',
                GREATEST(substring(NEW.codigo_lumeris from 2)::bigint,
                         (SELECT last_value FROM fiscal_tomadores_codigo_seq)), true);
        END IF;
        RETURN NEW;
    END IF;
    IF OLD.codigo_lumeris IS NOT NULL THEN
        NEW.codigo_lumeris := OLD.codigo_lumeris;
    ELSIF NEW.codigo_lumeris IS NULL OR btrim(NEW.codigo_lumeris) = '' THEN
        n := nextval('fiscal_tomadores_codigo_seq');
        NEW.codigo_lumeris := 'L' || CASE
            WHEN n < 10 THEN '00' || n::text
            WHEN n < 100 THEN '0' || n::text
            ELSE n::text
        END;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS fiscal_tomadores_codigo ON fiscal_tomadores;
CREATE TRIGGER fiscal_tomadores_codigo
    BEFORE INSERT OR UPDATE ON fiscal_tomadores
    FOR EACH ROW EXECUTE PROCEDURE fiscal_tomadores_codigo_imutavel();
