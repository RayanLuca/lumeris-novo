-- Adaptado da migração Flyway V3 da Aplicação 3 (Java): idempotente.
-- Trilha de alterações: ninguém altera nem apaga (no Financeiro em SQLite eram os gatilhos trilha_sem_alterar e
-- trilha_sem_apagar; a camada PostgreSQL do Python não tinha a trava).
CREATE OR REPLACE FUNCTION trilha_imutavel() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        RAISE EXCEPTION 'A trilha de alterações não pode ser alterada.';
    END IF;
    RAISE EXCEPTION 'A trilha de alterações não pode ser apagada.';
END;
$$;

CREATE OR REPLACE TRIGGER trilha_sem_alterar BEFORE UPDATE ON trilha FOR EACH ROW EXECUTE FUNCTION trilha_imutavel();
CREATE OR REPLACE TRIGGER trilha_sem_apagar BEFORE DELETE ON trilha FOR EACH ROW EXECUTE FUNCTION trilha_imutavel();
CREATE OR REPLACE TRIGGER trilha_sem_esvaziar BEFORE TRUNCATE ON trilha FOR EACH STATEMENT EXECUTE FUNCTION trilha_imutavel();
