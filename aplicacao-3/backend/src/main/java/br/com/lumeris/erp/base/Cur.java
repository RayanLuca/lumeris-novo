package br.com.lumeris.erp.base;

import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;

/** Resultado de um comando, com fetchone/fetchall/rowcount/lastrowid como o cursor do Python. */
public final class Cur implements Iterable<Row> {
    List<Row> linhas = new ArrayList<>();
    int pos;
    public long rowcount = -1;
    public Long lastrowid;

    public Row fetchone() {
        if (pos < linhas.size()) return linhas.get(pos++);
        return null;
    }

    public List<Row> fetchall() {
        List<Row> r = new ArrayList<>(linhas.subList(pos, linhas.size()));
        pos = linhas.size();
        return r;
    }

    /** Primeiro valor da primeira linha (o "fetchone()[0]" do Python); null se não houver linha. */
    public Object escalar() {
        Row r = fetchone();
        return r == null ? null : r.get(0);
    }

    @Override
    public Iterator<Row> iterator() {
        return fetchall().iterator();
    }
}
