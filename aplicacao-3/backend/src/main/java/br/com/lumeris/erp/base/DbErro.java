package br.com.lumeris.erp.base;

/** Erros do banco com os mesmos nomes do Financeiro (db.Error, db.IntegrityError, db.OperationalError). */
public class DbErro extends RuntimeException {
    public DbErro(String msg) { super(msg); }

    public DbErro(String msg, Throwable causa) { super(msg, causa); }

    /** Registro duplicado / índice único / campo obrigatório (SQLSTATE classe 23). */
    public static class Integridade extends DbErro {
        public Integridade(String msg, Throwable causa) { super(msg, causa); }
    }

    /** Coluna ou tabela inexistente, conexão etc. */
    public static class Operacional extends DbErro {
        public Operacional(String msg) { super(msg); }

        public Operacional(String msg, Throwable causa) { super(msg, causa); }
    }
}
