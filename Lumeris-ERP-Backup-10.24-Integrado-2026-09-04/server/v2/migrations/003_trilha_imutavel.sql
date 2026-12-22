-- Adaptado da migração Flyway V3 da Aplicação 3 (Java): idempotente.
-- Trilha de alterações: ninguém altera nem apaga (no Financeiro em SQLite eram os gatilhos trilha_sem_alterar e
-- trilha_sem_apagar; a camada PostgreSQL do Python não tinha a trava).
-- Compatibilidade: CREATE OR REPLACE TRIGGER só existe no PostgreSQL 14+ e EXECUTE FUNCTION no 11+;
-- no PostgreSQL antigo do servidor GK2 isso dava "syntax error at or near TRIGGER" e a migração
-- inteira era desfeita. DROP TRIGGER IF EXISTS + CREATE TRIGGER ... EXECUTE PROCEDURE funciona
-- em qualquer versão suportada e mantém a idempotência (rodar de novo recria os mesmos gatilhos).
CREATE OR REPLACE FUNCTION trilha_imutavel() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'A trilha de alterações não pode ser alterada.';
    END IF;
    RAISE EXCEPTION 'A trilha de alterações não pode ser apagada.';
END;
$$;

DROP TRIGGER IF EXISTS trilha_sem_alterar ON trilha;
CREATE TRIGGER trilha_sem_alterar BEFORE UPDATE ON trilha FOR EACH ROW EXECUTE PROCEDURE trilha_imutavel();
DROP TRIGGER IF EXISTS trilha_sem_apagar ON trilha;
CREATE TRIGGER trilha_sem_apagar BEFORE DELETE ON trilha FOR EACH ROW EXECUTE PROCEDURE trilha_imutavel();
DROP TRIGGER IF EXISTS trilha_sem_esvaziar ON trilha;
CREATE TRIGGER trilha_sem_esvaziar BEFORE TRUNCATE ON trilha FOR EACH STATEMENT EXECUTE PROCEDURE trilha_imutavel();
