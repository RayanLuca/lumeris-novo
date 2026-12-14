package br.com.lumeris.erp.fin;

import java.util.Collection;

/** Ajudantes do bloco Financeiro. */
final class Fin {
    private Fin() {}

    /** x in lista do Python, sem a NullPointerException do List.of/Set.of com None. */
    static boolean em(Collection<?> c, Object x) {
        return x != null && c.contains(x);
    }
}
