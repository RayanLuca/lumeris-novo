package br.com.lumeris.erp.base;

import java.sql.SQLException;
import java.util.concurrent.locks.ReentrantLock;
import java.util.function.Supplier;
import javax.sql.DataSource;

/**
 * Acesso ao banco (equivalente a db.connect, db.WRITE_LOCK e db.transacao_imediata do Financeiro).
 * A fonte de conexões é ligada pelo Spring na subida (Aplicacao), para que as rotinas automáticas também abram conexão.
 */
public final class Db {
    private Db() {}

    /** Trava de gravação do processo (db.WRITE_LOCK): mesma ordem de travas do Python. */
    public static final ReentrantLock WRITE_LOCK = new ReentrantLock();

    private static volatile DataSource fonte;

    public static void ligar(DataSource ds) {
        fonte = ds;
    }

    public static Conexao connect() {
        if (fonte == null) throw new DbErro.Operacional("Banco não configurado.");
        try {
            return new Conexao(fonte.getConnection());
        } catch (SQLException e) {
            throw new DbErro.Operacional(e.getMessage(), e);
        }
    }

    /** db.transacao_imediata: ler, decidir e gravar como uma coisa só (trava exclusiva de gravação no banco). */
    public static <T> T transacaoImediata(Conexao con, Supplier<T> corpo) {
        WRITE_LOCK.lock();
        try {
            if (con.inTransaction()) con.commit();
            con.execute("BEGIN IMMEDIATE");
            T r;
            try {
                r = corpo.get();
            } catch (RuntimeException | Error e) {
                con.rollback();
                throw e;
            }
            con.commit();
            return r;
        } finally {
            WRITE_LOCK.unlock();
        }
    }

    public static void transacaoImediata(Conexao con, Runnable corpo) {
        transacaoImediata(con, () -> {
            corpo.run();
            return null;
        });
    }

    /** with db.WRITE_LOCK: ... */
    public static <T> T comTrava(Supplier<T> corpo) {
        WRITE_LOCK.lock();
        try {
            return corpo.get();
        } finally {
            WRITE_LOCK.unlock();
        }
    }

    public static void comTrava(Runnable corpo) {
        WRITE_LOCK.lock();
        try {
            corpo.run();
        } finally {
            WRITE_LOCK.unlock();
        }
    }

    public static boolean ehSimples(Object regime) {
        return Py.s(regime).strip().toLowerCase().startsWith("simples");
    }
}
