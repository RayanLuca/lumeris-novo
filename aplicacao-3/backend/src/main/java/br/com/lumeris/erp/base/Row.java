package br.com.lumeris.erp.base;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Linha do banco: aceita r.get("coluna") e r.get(0), como o sqlite3.Row do Python. É um mapa na ordem das colunas, então
 * vira JSON igual ao dict(r) do Python.
 */
public final class Row extends LinkedHashMap<String, Object> {
    private final List<String> nomes;

    public Row(List<String> nomes, List<Object> valores) {
        super(nomes.size() * 2);
        this.nomes = nomes;
        for (int i = 0; i < nomes.size(); i++) put(nomes.get(i), valores.get(i));
    }

    public Object get(int i) {
        return super.get(nomes.get(i));
    }

    @Override
    public Object get(Object k) {
        if (k instanceof Integer i) return get(i.intValue());
        if (super.containsKey(k)) return super.get(k);
        String lk = String.valueOf(k).toLowerCase();
        if (super.containsKey(lk)) return super.get(lk);
        throw new IndexOutOfBoundsException("Coluna inexistente: " + k);
    }

    public boolean tem(String k) {
        return super.containsKey(k) || super.containsKey(k.toLowerCase());
    }

    public List<String> keysList() {
        return nomes;
    }

    public String str(String k) {
        Object v = get(k);
        return v == null ? null : Py.str(v);
    }

    /** str(r[k] or "") */
    public String s(String k) {
        return Py.s(get(k));
    }

    public double num(String k) {
        return Py.num(get(k));
    }

    public long lng(String k) {
        Object v = get(k);
        return v == null ? 0 : Py.toInt(v);
    }

    public Long lngOrNull(String k) {
        Object v = get(k);
        return v == null ? null : Py.toInt(v);
    }

    /** dict(r): cópia em mapa comum, que pode receber chaves novas. */
    public Map<String, Object> dict() {
        return new LinkedHashMap<>(this);
    }

    public static List<Map<String, Object>> dicts(List<Row> rows) {
        List<Map<String, Object>> out = new ArrayList<>(rows.size());
        for (Row r : rows) out.add(r.dict());
        return out;
    }
}
