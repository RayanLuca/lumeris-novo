package br.com.lumeris.erp.estoque;

import static br.com.lumeris.erp.estoque.EstoqueBase.g;
import static br.com.lumeris.erp.estoque.EstoqueBase.norm;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.DbErro;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.doc.Pdf;
import br.com.lumeris.erp.doc.PdfRico;
import br.com.lumeris.erp.doc.PdfRico.PaginaRica;
import br.com.lumeris.erp.web.Arquivo;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

/**
 * Bloco Estoque – Requisições Obras (estoque_requisicao.py): quem pode retirar, devolução de vários produtos de um
 * projeto de uma vez (das retiradas mais recentes para as mais antigas) e o PDF da retirada para assinar.
 */
public final class EstoqueRequisicao {
    private EstoqueRequisicao() {}

    static String titulo(Object s) {
        List<String> out = new ArrayList<>();
        for (String p : Py.s(s).split("\\s+")) {
            if (p.isEmpty()) continue;
            out.add(p.substring(0, 1).toUpperCase() + p.substring(1).toLowerCase());
        }
        return String.join(" ", out);
    }

    public static List<String> pessoasAtivas(Conexao con, LocalDate hoje0) {
        String hoje = (hoje0 != null ? hoje0 : LocalDate.now()).toString();
        List<Object> nomes = new ArrayList<>();
        for (Row r : con.execute("SELECT nome, desligamento FROM funcionarios WHERE COALESCE(ativo, 1)<>0")) {
            if (!Py.truthy(r.get("desligamento")) || Py.str(r.get("desligamento")).compareTo(hoje) > 0) nomes.add(r.get("nome"));
        }
        for (String[] tc : new String[][]{{"terceiros", "COALESCE(ativo, 1)<>0"}, {"bonus_participantes", "COALESCE(ativo, 1)<>0 AND papel='terceiro'"}}) {
            try {
                for (Row r : con.execute("SELECT nome FROM " + tc[0] + " WHERE " + tc[1])) nomes.add(r.get("nome"));
            } catch (DbErro e) {
                // banco antigo sem a tabela
            }
        }
        Map<String, String[]> partes = new LinkedHashMap<>();
        for (Object n : nomes) {
            String t = titulo(n);
            if (t.isEmpty()) continue;
            String[] p = t.split(" ");
            partes.putIfAbsent(norm(String.join(" ", p)), p);
        }
        Map<String, Integer> contagem = new HashMap<>();
        for (String[] p : partes.values()) contagem.merge(norm(p[0]), 1, Integer::sum);
        Set<String> out = new HashSet<>();
        for (String[] p : partes.values()) out.add(contagem.get(norm(p[0])) == 1 || p.length == 1 ? p[0] : p[0] + " " + p[1]);
        List<String> l = new ArrayList<>(out);
        l.sort(Comparator.comparing(EstoqueBase::norm));
        return l;
    }

    public static Map<String, Object> devolverLote(Conexao con, Map<String, Object> d) {
        String destino = Py.s(d.get("destino"));
        int k = destino.indexOf(':');
        String ref = k >= 0 ? destino.substring(k + 1) : "";
        if (ref.isEmpty()) throw new IllegalArgumentException("Escolha o projeto.");
        String data = EstoqueBase.data(Py.or(d.get("data"), LocalDate.now().toString()), "Data da devolução");
        Set<Long> nfe = Estoque.saidasNfe(con);
        List<Map<String, Object>> todas = new ArrayList<>();
        for (Map<String, Object> s : Estoque.saidas(con, null)) {
            if (destino.equals(s.get("destino")) && !nfe.contains(Py.toInt(s.get("id")))) todas.add(s);
        }
        todas.sort(Comparator.<Map<String, Object>, String>comparing(s -> Py.str(s.get("data"))).thenComparingLong(s -> Py.toInt(s.get("id"))).reversed());
        List<Object[]> plano = new ArrayList<>();
        for (Object o : Py.asList(d.get("itens"))) {
            Map<String, Object> x = Py.asMap(o);
            long iid = (long) Py.num(x.get("item_id"));
            double qtd = Py.round(Py.num(x.get("qtd")), 4);
            if (qtd <= 0) continue;
            List<Map<String, Object>> lst = new ArrayList<>();
            double soma = 0;
            for (Map<String, Object> s : todas) {
                if (Py.toInt(s.get("item_id")) == iid && Py.str(s.get("data")).compareTo(data) <= 0 && Py.num(s.get("qtd")) - Py.num(s.get("devolvido")) > 1e-9) {
                    lst.add(s);
                    soma += Py.num(s.get("qtd")) - Py.num(s.get("devolvido"));
                }
            }
            double disp = Py.round(soma, 4);
            if (lst.isEmpty() || qtd > disp + 1e-9) {
                Object nome = "produto";
                if (!lst.isEmpty()) nome = lst.get(0).get("item");
                else for (Map<String, Object> s : todas) if (Py.toInt(s.get("item_id")) == iid) {
                    nome = s.get("item");
                    break;
                }
                throw new IllegalArgumentException("\"" + nome + "\": só " + g(disp) + " podem voltar deste projeto até " + EstoqueBase.br(data) + ".");
            }
            double falta = qtd;
            for (Map<String, Object> s : lst) {
                double q = Py.round(Math.min(falta, Py.num(s.get("qtd")) - Py.num(s.get("devolvido"))), 4);
                if (q > 0) {
                    plano.add(new Object[]{Py.toInt(s.get("id")), q});
                    falta = Py.round(falta - q, 4);
                }
                if (falta <= 1e-9) break;
            }
        }
        if (plano.isEmpty()) throw new IllegalArgumentException("Informe a quantidade de pelo menos um produto.");
        List<Long> feitos = new ArrayList<>();
        try {
            for (Object[] pq : plano) {
                feitos.add(Estoque.devolver(con, Py.map("saida_id", pq[0], "qtd", pq[1], "data", data, "quem", d.get("quem"), "obs", d.get("obs"))));
            }
        } catch (IllegalArgumentException e) {
            for (long did : feitos) Estoque.excluirDevolucao(con, did);
            throw e;
        }
        double valor = 0;
        for (Object[] pq : plano) {
            for (Map<String, Object> s : todas) {
                if (Py.toInt(s.get("id")) == (Long) pq[0]) {
                    valor += (Double) pq[1] * Py.num(s.get("custo_unit"));
                    break;
                }
            }
        }
        return Py.map("devolucoes", feitos.size(), "valor", Py.round(valor, 2));
    }

    /** Requisição de material para imprimir e assinar: as retiradas escolhidas. */
    public static Arquivo retiradaPdf(Conexao con, List<String> ids0) {
        Set<Long> ids = new HashSet<>();
        for (String x : ids0) if (x.strip().matches("[0-9]+")) ids.add(Long.valueOf(x.strip()));
        List<Map<String, Object>> linhas = new ArrayList<>();
        for (Map<String, Object> s : Estoque.saidas(con, null)) if (ids.contains(Py.toInt(s.get("id")))) linhas.add(s);
        if (linhas.isEmpty()) throw new IllegalArgumentException("Retirada não encontrada.");
        linhas.sort(Comparator.comparing(s -> Py.s(s.get("item")).toUpperCase()));
        Map<Long, Object> un = new HashMap<>();
        for (Row r : con.execute("SELECT id, unidade FROM estoque_itens")) un.put(r.lng("id"), r.get("unidade"));
        Map<String, Object> e = EstoquePedidos.empresaDados(con, "ILUMINAR");
        Map<String, Object> s0 = linhas.get(0);
        TreeSet<String> datas = new TreeSet<>();
        TreeSet<String> quems = new TreeSet<>();
        TreeSet<String> obss = new TreeSet<>();
        for (Map<String, Object> s : linhas) {
            datas.add(Py.str(s.get("data")));
            if (Py.truthy(s.get("quem"))) quems.add(Py.str(s.get("quem")));
            if (Py.truthy(s.get("obs"))) obss.add(Py.str(s.get("obs")));
        }
        List<String> dl = new ArrayList<>(datas);
        String quem = String.join(", ", quems);
        Object destino = Py.or(Py.or(s0.get("destino_rotulo"), s0.get("destino_texto")), "sem projeto");
        double W = Pdf.A4[0], H = Pdf.A4[1], M = 40;
        List<PaginaRica> paginas = new ArrayList<>();
        PaginaRica[] pg = new PaginaRica[1];
        double[] y = {0};
        Runnable nova = () -> {
            pg[0] = new PaginaRica(Pdf.A4);
            paginas.add(pg[0]);
            y[0] = M;
        };
        Runnable cab = () -> {
            pg[0].caixa(M, y[0], W - 2 * M, 18, "#1E1E1E");
            Object[][] cols = {{M + 6, "Código", "e"}, {M + 80, "Produto", "e"}, {W - M - 120, "Un.", "e"}, {W - M - 60, "Qtd", "d"}, {W - M - 6, "Conferido", "d"}};
            for (Object[] c : cols) pg[0].escrever((Double) c[0], y[0] + 12.5, c[1], 8.5, true, "#FFFFFF", (String) c[2], 0);
            y[0] += 22;
        };
        nova.run();
        pg[0].caixa(M, y[0], W - 2 * M, 4, "#F2B705");
        y[0] += 18;
        pg[0].escrever(M, y[0] + 12, Py.or(e.get("razao"), "ILUMINAR"), 13, true, "#1E1E1E", "e", 0);
        pg[0].escrever(W - M, y[0] + 12, "REQUISIÇÃO DE MATERIAL", 13, true, "#1E1E1E", "d", 0);
        y[0] += 20;
        pg[0].escrever(M, y[0] + 9, "Almoxarifado · saída de material para obra", 8.5, false, "#444444", "e", 0);
        String txtData;
        if (dl.size() > 1) {
            List<String> ps = new ArrayList<>();
            for (String x : List.of(dl.get(0), dl.get(dl.size() - 1))) if (!x.isEmpty()) ps.add(EstoqueBase.br(x));
            txtData = "Data " + String.join(" a ", ps);
        } else {
            txtData = "Data " + EstoqueBase.br(dl.get(0));
        }
        pg[0].escrever(W - M, y[0] + 9, txtData, 8.5, false, "#444444", "d", 0);
        y[0] += 22;
        pg[0].caixa(M, y[0], W - 2 * M, 50, "#F5F5F5", "#DDDDDD", 0.8);
        pg[0].escrever(M + 10, y[0] + 15, "PROJETO / CENTRO DE CUSTO", 7.5, true, "#777777", "e", 0);
        pg[0].escrever(M + 10, y[0] + 32, destino, 11, true, "#1E1E1E", "e", W - 2 * M - 180);
        pg[0].escrever(W - M - 160, y[0] + 15, "RETIRADO POR", 7.5, true, "#777777", "e", 0);
        pg[0].escrever(W - M - 160, y[0] + 32, quem.isEmpty() ? "—" : quem, 11, true, "#1E1E1E", "e", 150);
        y[0] += 64;
        cab.run();
        for (int k = 0; k < linhas.size(); k++) {
            Map<String, Object> s = linhas.get(k);
            if (y[0] > H - 130) {
                nova.run();
                cab.run();
            }
            if (k % 2 == 1) pg[0].caixa(M, y[0] - 4, W - 2 * M, 16, "#FAFAFA");
            pg[0].escrever(M + 6, y[0] + 8, Py.s(s.get("item_codigo")), 8.5, false, "#1E1E1E", "e", 70);
            pg[0].escrever(M + 80, y[0] + 8, s.get("item"), 8.5, false, "#1E1E1E", "e", W - 2 * M - 220);
            pg[0].escrever(W - M - 120, y[0] + 8, Py.or(un.get(Py.toInt(s.get("item_id"))), "UN"), 8.5, false, "#1E1E1E", "e", 0);
            pg[0].escrever(W - M - 60, y[0] + 8, EstoquePedidos.qtd(s.get("qtd")), 8.5, false, "#1E1E1E", "d", 0);
            pg[0].caixa(W - M - 20, y[0] - 1, 10, 10, "#FFFFFF", "#888888", 0.8);
            y[0] += 16;
        }
        pg[0].traco(M, y[0], W - M, y[0], "#1E1E1E", 0.8);
        y[0] += 16;
        pg[0].escrever(M, y[0], linhas.size() + " produto(s). Confira o material na entrega; o que voltar da obra é lançado como devolução.", 8, false, "#666666", "e", 0);
        String obs = String.join("; ", obss);
        if (!obs.isEmpty()) y[0] = pg[0].paragrafo(M, y[0] + 6, "Observação: " + obs, 9, W - 2 * M);
        double yb = H - 90;
        Object[][] ass = {{M, "Retirado por" + (quem.isEmpty() ? "" : ": " + quem)}, {W / 2 + 10, "Entregue por (almoxarifado)"}};
        for (Object[] a : ass) {
            double x0 = (Double) a[0];
            pg[0].traco(x0, yb, x0 + (W / 2 - M - 10), yb, "#999999", 0.6);
            pg[0].escrever(x0, yb + 12, a[1], 8.5, false, "#444444", "e", W / 2 - M - 10);
        }
        String rot = Py.truthy(s0.get("destino_rotulo")) ? Py.str(s0.get("destino_rotulo")) : "material";
        String nome = "requisicao_" + dl.get(0) + "_" + rot.substring(0, Math.min(20, rot.length())).strip().replace(" ", "_").replace("/", "-") + ".pdf";
        return new Arquivo(PdfRico.montar(paginas, "Requisição de material"), "application/pdf", nome);
    }
}
