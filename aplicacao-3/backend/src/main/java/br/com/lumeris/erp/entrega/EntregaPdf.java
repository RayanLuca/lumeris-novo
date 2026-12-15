package br.com.lumeris.erp.entrega;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.doc.Pdf;
import br.com.lumeris.erp.doc.PdfRico;
import br.com.lumeris.erp.doc.PdfRico.Imagem;
import br.com.lumeris.erp.doc.PdfRico.PaginaRica;
import br.com.lumeris.erp.doc.PptxDoc;
import br.com.lumeris.erp.doc.PptxDoc.PaginaPPT;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Function;

/**
 * Desenho do PDF da entrega técnica (entrega_pdf.py, design 3): A4 paisagem, preto e amarelo da marca, logos transparentes
 * de cada empresa (resources/marca), capa, resumo, seções com fotos, materiais, garantias, manutenção, documentos fiscais,
 * conclusão, aceite e a página final com o QR Code do WhatsApp.
 */
public final class EntregaPdf {
    private EntregaPdf() {}

    static final double W = PdfRico.PAISAGEM[0], H = PdfRico.PAISAGEM[1];
    static final String AM = "#FBBF07", AM_TXT = "#9A7000", PRETO = "#0D0C0A", CINZA = "#76766D", CLARO = "#F3F4F0", BRANCO = "#FFFFFF";
    static final String LINHA = "#E2E0D8", TEXTO = "#2B2B2B";
    static final String[] MESES = {"janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"};
    static final double X0 = 48, X1 = W - 48, Y0 = 112, Y1 = H - 72;
    public static final int DESIGN = 3;
    /** empresa -> {claro, escuro, capa escura?} */
    static final Map<String, Object[]> MARCAS = Map.of(
            "LUMERIS", new Object[]{"lumeris-claro.png", "lumeris-escuro.png", true},
            "ILUMINAR", new Object[]{"iluminar-claro.png", "iluminar-escuro.png", false});
    static final Map<String, Object> LOGO = new ConcurrentHashMap<>();
    static final Object SEM = new Object();

    public interface Pptx {
        byte[] monta(Conexao con, Map<String, Object> tudo, Function<Object, Path> fotoFn);
    }

    /** pptxdoc + entrega_pdf.montar(..., "pptx") (30/11/2026): o mesmo relatório em PowerPoint, para ajustes. */
    public static volatile Pptx montarPptx = (con, tudo, f) -> montar(con, tudo, f, "pptx");

    public interface PaginasNota {
        List<? extends Pdf.Pagina> paginas(String tipo, String xml);
    }

    /** danfe.paginas(xml) / danfse.paginas(xml) (Fiscal). Padrão: ValueError -> a nota fica de fora, como no Python. */
    public static volatile PaginasNota paginasNota = (tipo, xml) -> {
        throw new IllegalArgumentException("DANFE/DANFSe ainda não passado para a Aplicação 3.");
    };

    static Imagem logo(Object empresa, String fundo) {
        Object[] m = MARCAS.get(Py.s(empresa).toUpperCase());
        if (m == null) return null;
        String arq = (String) (fundo.equals("claro") ? m[0] : m[1]);
        Object v = LOGO.computeIfAbsent(arq, a -> {
            try (InputStream in = EntregaPdf.class.getResourceAsStream("/marca/" + a)) {
                return in != null ? new Imagem(in.readAllBytes()) : SEM;
            } catch (IOException | RuntimeException e) {
                return SEM;
            }
        });
        return v instanceof Imagem i ? i : null;
    }

    static String br(Object v, int casas) {
        return Py.fmtMilhar(Py.num(v), casas).replace(",", "X").replace(".", ",").replace("X", ".");
    }

    static String br(Object v) {
        return br(v, 2);
    }

    static String dataExt(Object iso) {
        String s = Py.str(iso);
        try {
            LocalDate d = LocalDate.parse(s.substring(0, Math.min(10, s.length())));
            return d.getDayOfMonth() + " de " + MESES[d.getMonthValue() - 1] + " de " + d.getYear();
        } catch (RuntimeException e) {
            return "";
        }
    }

    static LocalDate somarMeses(LocalDate d, int m) {
        int t = d.getMonthValue() - 1 + m;
        return LocalDate.of(d.getYear() + Math.floorDiv(t, 12), Math.floorMod(t, 12) + 1, Math.min(d.getDayOfMonth(), 28));
    }

    static String nomeEmpresa(Map<String, Object> contato) {
        String n = Py.s(contato.get("nome")).replaceAll("(?i)\\b(LTDA|ME|EPP|EIRELI|S/?A)\\b\\.?", "").replaceAll("^[ \\-.]+|[ \\-.]+$", "");
        boolean upper = n.equals(n.toUpperCase()) && !n.equals(n.toLowerCase());
        return upper ? EntregaTecnica.titulo(n) : n;
    }

    static double larg(Object t, double tam, boolean negrito) {
        return Pdf.largura(t, tam, negrito);
    }

    static String cap(String s) {
        return s.isEmpty() ? s : s.substring(0, 1).toUpperCase() + s.substring(1).toLowerCase();
    }

    /** Contexto do desenho. */
    static final class Ctx {
        String codigo, cliente, empresa, empresaNome;
        Object data, placas, pot;
        double hsp, pr;
        List<String> checklist;
        int n = 0;
        /** formato "pptx": PaginaPPT no lugar da PaginaRica (ctx["pagina"] do Python). */
        boolean ppt;

        PaginaRica nova() {
            return ppt ? new PaginaPPT() : new PaginaRica();
        }

        PaginaRica nova(double[] tamanho) {
            return ppt ? new PaginaPPT(tamanho) : new PaginaRica(tamanho);
        }
    }

    // ------------------------------------------------------------------ peças comuns
    static void marca(PaginaRica p, double x, double y, double wmax, double hmax, Object empresa, String fundo, String alinhar, String nome) {
        Imagem img = logo(empresa, fundo);
        String cor = fundo.equals("escuro") ? BRANCO : PRETO;
        if (img != null) {
            double h = Math.min(hmax, wmax / img.proporcao());
            double w = h * img.proporcao();
            double xx = alinhar.equals("e") ? x : x + wmax - w;
            p.imagem(img, xx, y + (hmax - h) / 2, w, h, false, null);
            return;
        }
        double xx = alinhar.equals("e") ? x : x + wmax;
        p.escrever(xx, y + hmax * 0.6, (Py.truthy(nome) ? nome : Py.s(empresa)).toUpperCase(), Math.min(hmax * 0.4, 20), true, cor, alinhar, wmax);
    }

    static PaginaRica pagina(String titulo, Ctx ctx, String sub) {
        PaginaRica p = ctx.nova();
        p.caixa(X0, 0, 64, 5, AM);
        marca(p, X1 - 120, 40, 120, 30, ctx.empresa, "claro", "d", ctx.empresaNome);
        p.caixa(X0, 47, 5, 27, AM);
        p.escrever(X0 + 16, 68, titulo, 23, true, PRETO, "e", W - 300);
        p.escrever(X0 + 16, 88, sub != null ? sub : "Entrega técnica · " + ctx.codigo + " · " + ctx.cliente, 9.5, false, CINZA, "e", W - 300);
        p.traco(X0, 99, X1, 99, LINHA, 0.6);
        ctx.n++;
        p.traco(X0, H - 40, X1, H - 40, LINHA, 0.6);
        p.caixa(X0, H - 27, 18, 2.5, AM);
        p.escrever(X0 + 26, H - 23.5, ctx.empresaNome + " · Entrega técnica · " + ctx.codigo + " · " + ctx.cliente, 8, false, CINZA, "e", X1 - X0 - 80);
        p.escrever(X1, H - 23.5, String.format("%02d", ctx.n), 9, true, PRETO, "d", 0);
        return p;
    }

    static void foto(PaginaRica p, Imagem img, double x, double y, double w, double h, String legenda) {
        p.caixa(x, y, w, h, CLARO);
        if (img != null) p.imagem(img, x, y, w, h, true, null);
        else p.escrever(x + w / 2, y + h / 2, "foto não encontrada", 9, false, CINZA, "c", 0);
        if (legenda != null && !legenda.isEmpty()) {
            p.caixa(x, y + h + 7, 10, 2, AM);
            p.escrever(x + 15, y + h + 12, legenda, 9, true, TEXTO, "e", w - 15);
        }
    }

    static double destaque(PaginaRica p, double x, double y, double w, List<String[]> linhas, double tam) {
        if (linhas.isEmpty()) return y;
        double h = 16 + linhas.size() * tam * 1.55;
        p.caixa(x, y, 4, h, AM);
        p.caixa(x + 4, y, w - 4, h, CLARO);
        for (int k = 0; k < linhas.size(); k++) {
            String rot = linhas.get(k)[0], val = linhas.get(k)[1];
            double yy = y + 12 + tam + k * tam * 1.55;
            if (!rot.isEmpty()) {
                p.escrever(x + 14, yy, rot, tam, true, PRETO, "e", 0);
                p.escrever(x + 18 + larg(rot, tam, true), yy, val, tam, false, PRETO, "e", w - 30 - larg(rot, tam, true));
            } else {
                double t = tam;
                while (t > 8 && larg(val, t, true) > w - 26) t -= 0.5;
                p.escrever(x + 14, yy, val, t, true, PRETO, "e", w - 26);
            }
        }
        return y + h;
    }

    // ------------------------------------------------------------------ páginas
    static PaginaRica capa(Ctx ctx, Map<String, Object> res) {
        Object[] m = MARCAS.get(Py.s(ctx.empresa).toUpperCase());
        boolean escura = m == null || (Boolean) m[2];
        String fundo = escura ? PRETO : BRANCO, txt = escura ? BRANCO : PRETO, dest = escura ? AM : AM_TXT, rotulo = escura ? "#9A9A92" : CINZA,
                orbita2 = escura ? "#3A3A36" : LINHA;
        PaginaRica p = ctx.nova();
        p.caixa(0, 0, W, H, fundo);
        p.curva(new double[]{500, 40, 930, 0, 960, 600, 540, 560}, AM, 16);
        p.curva(new double[]{560, 90, 870, 70, 880, 520, 590, 500}, orbita2, 3);
        marca(p, 60, 50, 260, escura ? 90 : 100, ctx.empresa, escura ? "escuro" : "claro", "e", ctx.empresaNome);
        p.escrever(60, 300, "ENTREGA", 46, true, txt, "e", 0);
        p.escrever(60, 350, "TÉCNICA", 46, true, dest, "e", 0);
        if (Py.num(res.get("kwp")) != 0) p.escrever(60, 385, "Sistema fotovoltaico de " + br(res.get("kwp")) + " kWp", 17, false, txt, "e", 0);
        String[][] cs = {{"CLIENTE", ctx.cliente}, {"PROPOSTA", ctx.codigo}, {"CONCLUSÃO", dataExt(ctx.data)}};
        for (int k = 0; k < cs.length; k++) {
            double x = 60 + k * 215;
            p.caixa(x, 432, 3, 38, AM);
            p.escrever(x + 12, 446, cs[k][0], 8.5, true, rotulo, "e", 0);
            p.escrever(x + 12, 466, cs[k][1] == null || cs[k][1].isEmpty() ? "—" : cs[k][1], 13.5, true, txt, "e", 195);
        }
        p.caixa(0, H - 8, W, 8, AM);
        return p;
    }

    static List<PaginaRica> resumo(Ctx ctx, Map<String, Object> d, Map<String, Object> res) {
        Map<String, Object> r = Py.asMap(d.get("resumo"));
        PaginaRica p = pagina("Seu sistema em números", ctx, null);
        List<String[]> cards = new ArrayList<>();
        if (Py.num(res.get("kwp")) != 0) cards.add(new String[]{br(res.get("kwp")), "kWp", "potência instalada"});
        if (Py.num(r.get("placas")) != 0) {
            cards.add(new String[]{String.valueOf((long) Py.num(r.get("placas"))), "módulos",
                    Py.num(r.get("potencia_modulo")) != 0 ? "de " + (long) Py.num(r.get("potencia_modulo")) + " W" : "fotovoltaicos"});
        }
        if (Py.num(res.get("geracao_mensal")) != 0) cards.add(new String[]{br(res.get("geracao_mensal"), 0), "kWh/mês", "geração estimada"});
        if (Py.num(res.get("economia_mensal")) != 0) cards.add(new String[]{"R$ " + br(res.get("economia_mensal"), 0), "por mês", "economia estimada"});
        int nc = Math.max(cards.size(), 1);
        double cw = (X1 - X0 - 18 * (nc - 1)) / nc;
        for (int k = 0; k < cards.size(); k++) {
            String[] c = cards.get(k);
            double x = X0 + k * (cw + 18);
            p.caixa(x, 125, cw, 150, PRETO);
            p.caixa(x, 125, cw, 6, AM);
            p.escrever(x + cw / 2, 205, c[0], c[0].length() < 8 ? 34 : 26, true, AM, "c", cw - 16);
            p.escrever(x + cw / 2, 230, c[1], 13, true, BRANCO, "c", 0);
            p.escrever(x + cw / 2, 254, c[2], 10, false, "#BDBDBD", "c", 0);
        }
        List<String[]> linhas = new ArrayList<>();
        if (Py.truthy(r.get("modulo"))) linhas.add(new String[]{"Módulos: ", Py.str(r.get("modulo"))});
        if (Py.truthy(r.get("inversor"))) linhas.add(new String[]{"Inversor: ", Py.str(r.get("inversor"))});
        if (Py.num(res.get("economia_anual")) != 0) linhas.add(new String[]{"Economia estimada no ano: ", "R$ " + br(res.get("economia_anual"), 0)});
        double y = destaque(p, X0, 300, X1 - X0, linhas, 12);
        p.paragrafo(X0, y + 18, "Valores de geração e economia são estimativas, calculadas com a irradiação solar média da região "
                + "(" + br(ctx.hsp, 1) + " kWh/kWp por dia), rendimento de " + (int) (ctx.pr * 100) + "% e a tarifa de R$ " + br(Py.num(r.get("tarifa")), 2) + "/kWh. "
                + "A geração real varia com o clima e a estação do ano.", 9.5, X1 - X0, CINZA, 1.45, false, 0);
        return List.of(p);
    }

    record Foto(Imagem img, String legenda) {}

    static boolean emPe(Imagem img) {
        return img != null && img.h > img.w * 1.05;
    }

    static List<PaginaRica> secao(Ctx ctx, Map<String, Object> s, List<Foto> fotos, Map<String, Object> resumo) {
        List<PaginaRica> paginas = new ArrayList<>();
        List<List<Foto>> grupos = new ArrayList<>();
        for (int i = 0; i < fotos.size(); i += 4) grupos.add(fotos.subList(i, Math.min(i + 4, fotos.size())));
        if (grupos.isEmpty()) grupos.add(List.of());
        String texto = Py.s(s.get("texto"));
        Map<String, Object> extra = Py.asMap(s.get("extra"));
        for (int gi = 0; gi < grupos.size(); gi++) {
            List<Foto> grupo = grupos.get(gi);
            PaginaRica p = pagina(Py.s(s.get("titulo")) + (gi > 0 ? " (continuação)" : ""), ctx, null);
            int n = grupo.size();
            if (gi > 0) {
                double cw = (X1 - X0 - 20) / 2, ch = 172;
                for (int k = 0; k < n; k++) foto(p, grupo.get(k).img(), X0 + (k % 2) * (cw + 20), Y0 + 6 + (k / 2) * (ch + 32), cw, ch, grupo.get(k).legenda());
                paginas.add(p);
                continue;
            }
            if (n == 0) {
                p.caixa(X0, Y0 + 6, 5, 120, AM);
                double y = p.paragrafo(X0 + 24, Y0 + 4, texto, 16, 560, "#2B2B2B", 1.5, false, 14);
                List<String[]> linhas = new ArrayList<>();
                if ("monitoramento".equals(s.get("chave"))) {
                    if (Py.truthy(extra.get("app"))) linhas.add(new String[]{"Aplicativo: ", Py.str(extra.get("app"))});
                    if (Py.truthy(extra.get("acesso"))) linhas.add(new String[]{"Acesso: ", Py.str(extra.get("acesso"))});
                }
                destaque(p, X0 + 24, y + 22, 560, linhas, 13);
                paginas.add(p);
                continue;
            }
            double tx, tw;
            if (n == 1) {
                double fw = emPe(grupo.get(0).img()) ? 290 : 440;
                foto(p, grupo.get(0).img(), X0, Y0 + 6, fw, 370, grupo.get(0).legenda());
                tx = X0 + fw + 32;
                tw = X1 - X0 - fw - 32;
            } else if (n == 2 && !emPe(grupo.get(0).img()) && !emPe(grupo.get(1).img())) {
                for (int k = 0; k < 2; k++) foto(p, grupo.get(k).img(), X0, Y0 + 6 + k * 196, 400, 168, grupo.get(k).legenda());
                tx = X0 + 432;
                tw = X1 - X0 - 432;
            } else if (n == 2) {
                for (int k = 0; k < 2; k++) foto(p, grupo.get(k).img(), X0 + k * 262, Y0 + 6, 246, 370, grupo.get(k).legenda());
                tx = X0 + 540;
                tw = X1 - X0 - 540;
            } else {
                for (int k = 0; k < n; k++) foto(p, grupo.get(k).img(), X0 + (k % 2) * 228, Y0 + 6 + (k / 2) * 200, 212, 168, grupo.get(k).legenda());
                tx = X0 + 474;
                tw = X1 - X0 - 474;
            }
            p.caixa(tx, Y0 + 8, 3, 22, AM);
            tx += 14;
            tw -= 14;
            double y = p.paragrafo(tx, Y0 + 4, texto, 12.5, tw, "#2B2B2B", 1.45, false, 16);
            List<String[]> linhas = new ArrayList<>();
            if ("paineis".equals(s.get("chave")) && Py.num(resumo.get("kwp")) != 0) {
                linhas.add(new String[]{"", (long) Py.num(ctx.placas) + " módulos de " + (long) Py.num(ctx.pot) + " W = " + br(resumo.get("kwp")) + " kWp"});
            }
            if ("monitoramento".equals(s.get("chave"))) {
                if (Py.truthy(extra.get("app"))) linhas.add(new String[]{"Aplicativo: ", Py.str(extra.get("app"))});
                if (Py.truthy(extra.get("acesso"))) linhas.add(new String[]{"Acesso: ", Py.str(extra.get("acesso"))});
            }
            destaque(p, tx, y + 16, tw, linhas, 11.5);
            paginas.add(p);
        }
        return paginas;
    }

    static List<PaginaRica> materiais(Ctx ctx, List<Map<String, Object>> itens) {
        List<PaginaRica> paginas = new ArrayList<>();
        int porCol = 17;
        double largCol = (X1 - X0 - 24) / 2;
        for (int i = 0; i < Math.max(itens.size(), 1); i += porCol * 2) {
            PaginaRica p = pagina("Materiais utilizados", ctx, null);
            List<Map<String, Object>> bloco = itens.subList(Math.min(i, itens.size()), Math.min(i + porCol * 2, itens.size()));
            for (int c = 0; c < 2; c++) {
                List<Map<String, Object>> col = bloco.subList(Math.min(c * porCol, bloco.size()), Math.min((c + 1) * porCol, bloco.size()));
                if (col.isEmpty()) continue;
                double x = X0 + c * (largCol + 24);
                p.caixa(x, Y0, largCol, 24, PRETO);
                p.escrever(x + 12, Y0 + 16, "ITEM", 9.5, true, AM, "e", 0);
                p.escrever(x + largCol - 12, Y0 + 16, "QUANTIDADE", 9.5, true, AM, "d", 0);
                for (int k = 0; k < col.size(); k++) {
                    Map<String, Object> it = col.get(k);
                    double y = Y0 + 24 + k * 21;
                    if (k % 2 == 1) p.caixa(x, y, largCol, 21, CLARO);
                    p.escrever(x + 12, y + 14.5, it.get("nome"), 10, false, PRETO, "e", largCol - 130);
                    double q = Py.num(it.get("qtd"));
                    String qt = (q == (long) q ? br(q, 0) : br(q, 2)) + (Py.truthy(it.get("un")) ? " " + it.get("un") : "");
                    p.escrever(x + largCol - 12, y + 14.5, qt, 10, true, PRETO, "d", 0);
                }
            }
            if (itens.isEmpty()) p.escrever(X0, Y0 + 20, "Nenhum material registrado para este projeto.", 11, false, CINZA, "e", 0);
            paginas.add(p);
        }
        return paginas;
    }

    static List<PaginaRica> garantias(Ctx ctx, Map<String, Object> d) {
        List<Map<String, Object>> gs = new ArrayList<>();
        for (Object o : Py.asList(d.get("garantias"))) if (!Py.s(Py.asMap(o).get("item")).strip().isEmpty()) gs.add(Py.asMap(o));
        if (gs.isEmpty()) return List.of();
        PaginaRica p = pagina("Garantias", ctx, "Prazos de garantia e números de série dos equipamentos do seu sistema");
        double lg = X1 - X0;
        double[][] cols = {{X0, 300}, {X0 + 300, 130}, {X0 + 430, lg - 430}};
        String[] rots = {"EQUIPAMENTO", "GARANTIA", "NÚMERO DE SÉRIE"};
        p.caixa(X0, Y0, lg, 26, PRETO);
        for (int k = 0; k < 3; k++) p.escrever(cols[k][0] + 12, Y0 + 17, rots[k], 9.5, true, AM, "e", 0);
        double y = Y0 + 26;
        for (int k = 0; k < Math.min(12, gs.size()); k++) {
            Map<String, Object> g = gs.get(k);
            double h = 30;
            if (k % 2 == 1) p.caixa(X0, y, lg, h, CLARO);
            p.escrever(cols[0][0] + 12, y + 19, g.get("item"), 11, true, PRETO, "e", cols[0][1] - 20);
            p.escrever(cols[1][0] + 12, y + 19, Py.or(g.get("prazo"), "—"), 11, false, PRETO, "e", cols[1][1] - 20);
            p.escrever(cols[2][0] + 12, y + 19, Py.or(g.get("serie"), "—"), 9.5, false, CINZA, "e", cols[2][1] - 20);
            y += h;
        }
        p.paragrafo(X0, y + 22, "A garantia dos equipamentos é do fabricante, contada a partir da instalação. Guarde este documento e "
                + "as notas fiscais: são pedidos para acionar a garantia. A garantia da instalação cobre a mão de obra e os "
                + "serviços executados pela nossa equipe.", 10, lg, CINZA, 1.45, false, 0);
        return List.of(p);
    }

    static List<PaginaRica> manutencao(Ctx ctx, Map<String, Object> d) {
        PaginaRica p = pagina("Calendário de manutenção", ctx, "Sugestão de manutenção preventiva para o seu sistema render sempre o máximo");
        LocalDate base;
        try {
            String s = Py.str(d.get("data"));
            base = LocalDate.parse(s.substring(0, Math.min(10, s.length())));
        } catch (RuntimeException e) {
            base = LocalDate.now();
        }
        int meses = Py.num(d.get("manutencao_meses")) != 0 ? (int) Py.num(d.get("manutencao_meses")) : 6;
        double y = 190;
        p.traco(X0 + 40, y, X1 - 40, y, "#D6D6D6", 3);
        double passo = (X1 - X0 - 80) / 3;
        for (int k = 0; k < 4; k++) {
            LocalDate dd = somarMeses(base, meses * (k + 1));
            double cx = X0 + 40 + k * passo;
            p.circulo(cx, y, 20, k == 0 ? AM : PRETO, null, 2.0);
            p.escrever(cx, y + 5, (k + 1) + "ª", 12, true, k == 0 ? PRETO : AM, "c", 0);
            p.escrever(cx, y + 44, cap(MESES[dd.getMonthValue() - 1]) + " de " + dd.getYear(), 12, true, PRETO, "c", 0);
            p.escrever(cx, y + 60, "revisão e limpeza", 9.5, false, CINZA, "c", 0);
        }
        p.escrever(X0, 300, "O que é feito em cada visita", 14, true, PRETO, "e", 0);
        for (int k = 0; k < ctx.checklist.size(); k++) {
            int col = k % 2, lin = k / 2;
            double x = X0 + col * 360, yy = 324 + lin * 30;
            p.caixa(x, yy, 16, 16, AM);
            p.traco(x + 4, yy + 8, x + 7, yy + 12, PRETO, 1.8);
            p.traco(x + 7, yy + 12, x + 13, yy + 4, PRETO, 1.8);
            p.escrever(x + 26, yy + 12.5, ctx.checklist.get(k), 11.5, false, PRETO, "e", 320);
        }
        p.paragrafo(X0, 440, "Datas sugeridas a partir da conclusão da obra (" + dataExt(d.get("data")) + "), a cada " + meses + " meses. "
                + "Sistemas limpos e revisados geram mais e duram mais. Fale com a nossa equipe para agendar.", 10, X1 - X0, CINZA, 1.45, false, 0);
        return List.of(p);
    }

    static List<Pdf.Pagina> fiscais(Ctx ctx, List<Map<String, Object>> notas, List<Object> anexas, Function<Object, Path> fotoFn, Map<?, ?> xmls) {
        List<Pdf.Pagina> paginas = new ArrayList<>();
        List<String> lista = new ArrayList<>();
        boolean soNoPdf = false;
        for (Map<String, Object> n : notas) {
            Object xp = xmls.get(n.get("id"));
            if (Boolean.TRUE.equals(n.get("tem_xml")) && Py.truthy(xp)) {
                if (ctx.ppt) {                          // DANFE/DANFSe é desenho de PDF: no PPT a nota só aparece na lista
                    if (arquivoExiste(Py.str(xp))) {
                        lista.add(Py.str(n.get("rotulo")));
                        soNoPdf = true;
                    }
                    continue;
                }
                try {
                    String xml = Files.readString(Path.of(Py.str(xp)));
                    List<? extends Pdf.Pagina> pgs = paginasNota.paginas(Py.str(n.get("tipo")), xml);
                    lista.add(Py.str(n.get("rotulo")));
                    paginas.addAll(pgs);
                } catch (IOException | RuntimeException e) {
                    // como o Python: nota que não desenha fica de fora
                }
            }
        }
        for (Object o : anexas) {
            Map<String, Object> a = Py.asMap(o);
            List<Path> imgs = new ArrayList<>();
            for (Object f : Py.asList(a.get("paginas"))) {
                try {
                    imgs.add(fotoFn.apply(f));
                } catch (IllegalArgumentException e) {
                    // só imagens da própria entrega
                }
            }
            if (imgs.isEmpty()) continue;
            lista.add(Py.truthy(a.get("titulo")) ? Py.str(a.get("titulo")) : "Nota fiscal");
            for (Path f : imgs) {
                Imagem img;
                try {
                    img = new Imagem(Files.readAllBytes(f));
                } catch (IOException e) {
                    throw new java.io.UncheckedIOException(e);
                }
                boolean retrato = img.h >= img.w;
                // no PPT todos os slides têm o mesmo tamanho (paisagem): a nota em pé fica inteira, centralizada
                PaginaRica pg = ctx.nova(retrato && !ctx.ppt ? new double[]{PdfRico.PAISAGEM[1], PdfRico.PAISAGEM[0]} : PdfRico.PAISAGEM);
                pg.imagem(img, 18, 18, pg.tamanho[0] - 36, pg.tamanho[1] - 36, false, null);
                paginas.add(pg);
            }
        }
        if (paginas.isEmpty() && lista.isEmpty()) return List.of();
        PaginaRica capa = pagina("Documentos fiscais", ctx, soNoPdf ? "As notas fiscais do seu projeto, na versão em PDF desta entrega"
                : "As notas fiscais do seu projeto, nas próximas páginas");
        for (int k = 0; k < lista.size(); k++) {
            double y = Y0 + 10 + k * 46;
            capa.caixa(X0, y, 360, 36, CLARO);
            capa.caixa(X0, y, 5, 36, AM);
            capa.escrever(X0 + 18, y + 23, lista.get(k), 13, true, PRETO, "e", 330);
        }
        List<Pdf.Pagina> out = new ArrayList<>();
        out.add(capa);
        out.addAll(paginas);
        return out;
    }

    /** Path(x).is_file() do Python: caminho inválido conta como inexistente. */
    static boolean arquivoExiste(String caminho) {
        try {
            return Files.isRegularFile(Path.of(caminho));
        } catch (RuntimeException e) {
            return false;
        }
    }

    static Imagem imagemArquivo(Function<Object, Path> fotoFn, Object nome) {
        try {
            return Py.truthy(nome) ? new Imagem(Files.readAllBytes(fotoFn.apply(nome))) : null;
        } catch (IOException | IllegalArgumentException e) {
            return null;
        }
    }

    static List<PaginaRica> conclusao(Ctx ctx, Map<String, Object> d, Function<Object, Path> fotoFn) {
        PaginaRica p = pagina("Conclusão", ctx, null);
        double y = p.paragrafo(X0, Y0, Py.s(d.get("conclusao")), 13, X1 - X0, "#2B2B2B", 1.45, false, 0);
        List<String> recs = new ArrayList<>();
        for (Object r : Py.asList(d.get("recomendacoes"))) if (!Py.str(r).strip().isEmpty()) recs.add(Py.str(r));
        if (!recs.isEmpty()) {
            p.escrever(X0, y + 30, "Recomendações", 14, true, PRETO, "e", 0);
            y += 44;
            for (int k = 0; k < Math.min(5, recs.size()); k++) {
                p.circulo(X0 + 11, y + 11, 11, AM, null, 2.0);
                p.escrever(X0 + 11, y + 15, String.valueOf(k + 1), 10, true, PRETO, "c", 0);
                y = Math.max(p.paragrafo(X0 + 32, y + 1, recs.get(k), 11.5, X1 - X0 - 40, "#2B2B2B", 1.45, false, 0), y + 24) + 8;
            }
        }
        double yy = Math.max(y + 20, 400);
        p.escrever(X0, yy + 40, "Sorocaba, " + dataExt(d.get("data")), 12, false, PRETO, "e", 0);
        double xs = X1 - 300;
        Imagem assin = imagemArquivo(fotoFn, d.get("assinatura"));
        if (assin != null) p.imagem(assin, xs + 40, yy - 20, 220, 56, false, null);
        p.traco(xs, yy + 40, X1, yy + 40, PRETO, 0.8);
        p.escrever(xs + 150, yy + 54, ctx.empresaNome, 10, true, PRETO, "c", 0);
        if (Py.truthy(d.get("engenheiro"))) {
            p.escrever(xs + 150, yy + 67, Py.str(d.get("engenheiro")) + (Py.truthy(d.get("crea")) ? " · CREA " + d.get("crea") : ""), 9.5, false, CINZA, "c", 0);
        }
        return List.of(p);
    }

    static List<PaginaRica> aceite(Ctx ctx, Map<String, Object> d, Function<Object, Path> fotoFn) {
        Map<String, Object> a = Py.asMap(d.get("aceite"));
        if (a.isEmpty() || !Py.truthy(a.get("assinatura_tecnico"))) return List.of();
        PaginaRica p = pagina("Aceite do cliente", ctx, null);
        double y = Y0;
        p.caixa(X0, y, 4, 70, AM);
        p.caixa(X0 + 4, y, X1 - X0 - 4, 70, CLARO);
        p.paragrafo(X0 + 20, y + 18, Py.s(a.get("declaracao")), 13, X1 - X0 - 40, PRETO, 1.45, false, 0);
        String em = Py.s(a.get("em"));
        String quando = em.length() >= 16 ? dataExt(em) + ", às " + em.substring(11, 16) : dataExt(em);
        p.escrever(X0, y + 100, !quando.isEmpty() ? "Entrega feita em " + quando + "." : "", 11, false, CINZA, "e", 0);
        double xe = X0 + 20, xd = X1 - 350;
        if (Py.truthy(a.get("ausente"))) {
            p.caixa(xe, 250, 330, 120, CLARO);
            p.caixa(xe, 250, 4, 120, AM);
            p.escrever(xe + 18, 280, "Cliente ausente no momento da entrega", 12, true, PRETO, "e", 300);
            p.paragrafo(xe + 18, 296, "Motivo: " + (Py.truthy(a.get("motivo")) ? Py.str(a.get("motivo")) : "-"), 10.5, 300, TEXTO, 1.45, false, 0);
        } else {
            assinatura(p, fotoFn, xe, a.get("assinatura_cliente"), Py.truthy(a.get("cliente_nome")) ? Py.str(a.get("cliente_nome")) : ctx.cliente, "Cliente");
        }
        assinatura(p, fotoFn, xd, a.get("assinatura_tecnico"), Py.s(a.get("tecnico_nome")), "Responsável pela entrega · " + ctx.empresaNome);
        return List.of(p);
    }

    static void assinatura(PaginaRica p, Function<Object, Path> fotoFn, double x, Object nomeArq, String linha1, String linha2) {
        double lg = 330, alt = 120, ya = 250;
        Imagem img = imagemArquivo(fotoFn, nomeArq);
        if (img != null) {
            double h = Math.min(alt, lg / img.proporcao());
            double w = h * img.proporcao();
            p.imagem(img, x + (lg - w) / 2, ya + alt - h, w, h, false, null);
        }
        p.traco(x, ya + alt + 6, x + lg, ya + alt + 6, PRETO, 0.8);
        p.escrever(x + lg / 2, ya + alt + 24, linha1, 11.5, true, PRETO, "c", lg);
        p.escrever(x + lg / 2, ya + alt + 40, linha2, 9.5, false, CINZA, "c", lg);
    }

    static String fone(Object v) {
        String d = Py.s(v).replaceAll("\\D", "");
        if (d.length() == 11) return "(" + d.substring(0, 2) + ") " + d.substring(2, 7) + "-" + d.substring(7);
        if (d.length() == 10) return "(" + d.substring(0, 2) + ") " + d.substring(2, 6) + "-" + d.substring(6);
        return Py.s(v);
    }

    static PaginaRica obrigado(Ctx ctx, Map<String, Object> contato) {
        PaginaRica p = ctx.nova();
        p.caixa(0, 0, W, H, PRETO);
        p.curva(new double[]{480, 30, 900, -10, 930, 620, 520, 580}, AM, 12);
        p.curva(new double[]{540, 80, 850, 60, 870, 540, 570, 520}, "#3A3A36", 3);
        p.escrever(60, 150, "Obrigado por escolher a", 30, true, BRANCO, "e", 0);
        p.escrever(60, 190, ctx.empresaNome + "!", 30, true, AM, "e", 470);
        p.paragrafo(60, 220, "Parabéns por investir em energia limpa e em economia. Conte com a gente para manter o seu sistema "
                + "gerando sempre o máximo.", 14, 420, "#D9D7CF", 1.45, false, 0);
        double y = 330;
        Object[][] cs = {{"Telefone", fone(contato.get("telefone"))}, {"E-mail", contato.get("email")}, {"Site", contato.get("site")},
                {"Instagram", contato.get("instagram")}};
        for (Object[] c : cs) {
            if (Py.truthy(c[1])) {
                p.caixa(60, y - 8, 3, 30, AM);
                p.escrever(72, y, Py.str(c[0]).toUpperCase(), 8.5, true, "#9A9A92", "e", 0);
                p.escrever(72, y + 17, c[1], 13, true, BRANCO, "e", 400);
                y += 40;
            }
        }
        String wpp = Py.s(contato.get("whatsapp")).replaceAll("\\D", "");
        if (!wpp.isEmpty()) {
            if (!wpp.startsWith("55")) wpp = "55" + wpp;
            String url = "https://wa.me/" + wpp;
            double lado = 190, x = W - lado - 110, yq = 150;
            p.caixa(x - 18, yq - 18, lado + 36, lado + 80, BRANCO);
            p.caixa(x - 18, yq - 18, lado + 36, 4, AM);
            p.qr(x, yq, lado, PdfRico.qr(url), PRETO);
            p.link(x, yq, lado, lado, url);
            p.escrever(x + lado / 2, yq + lado + 26, "Fale com a gente no WhatsApp", 11.5, true, PRETO, "c", 0);
            p.escrever(x + lado / 2, yq + lado + 44, fone(wpp.substring(2)), 11, false, CINZA, "c", 0);
        }
        double topo = Math.max(y + 6, H - 140);
        marca(p, 60, topo, 220, Math.min(100, H - 30 - topo), ctx.empresa, "escuro", "e", ctx.empresaNome);
        p.caixa(0, H - 8, W, 8, AM);
        return p;
    }

    // ------------------------------------------------------------------ montagem
    public static byte[] montar(Conexao con, Map<String, Object> tudo, Function<Object, Path> fotoFn) {
        return montar(con, tudo, fotoFn, "pdf");
    }

    /** formato "pdf" ou "pptx" (30/11/2026): o mesmo desenho; no PPT os textos ficam editáveis e as notas do XML só na lista. */
    public static byte[] montar(Conexao con, Map<String, Object> tudo, Function<Object, Path> fotoFn, String formato) {
        boolean ppt = "pptx".equals(formato);
        Map<String, Object> d = Py.asMap(tudo.get("dados")), proj = Py.asMap(tudo.get("projeto")), contato = Py.asMap(tudo.get("contato"));
        Map<String, Object> resumoD = Py.asMap(d.get("resumo"));
        Map<String, Object> res = EntregaTecnica.resumoCalculado(resumoD);
        Map<String, Object> est = Py.asMap(tudo.get("estimativa"));
        Ctx ctx = new Ctx();
        ctx.ppt = ppt;
        ctx.codigo = Py.s(proj.get("codigo"));
        ctx.cliente = Py.s(proj.get("cliente"));
        ctx.empresa = Py.s(proj.get("empresa"));
        ctx.data = d.get("data");
        String ne = nomeEmpresa(contato);
        ctx.empresaNome = !ne.isEmpty() ? ne : EntregaTecnica.titulo(ctx.empresa);
        ctx.hsp = Py.num(est.get("hsp"));
        ctx.pr = Py.num(est.get("pr"));
        ctx.checklist = new ArrayList<>();
        for (Object x : Py.asList(tudo.get("checklist"))) ctx.checklist.add(Py.str(x));
        ctx.placas = resumoD.get("placas");
        ctx.pot = resumoD.get("potencia_modulo");
        List<Pdf.Pagina> paginas = new ArrayList<>();
        paginas.add(capa(ctx, res));
        if (Py.num(res.get("kwp")) != 0 || Py.truthy(resumoD.get("inversor"))) paginas.addAll(resumo(ctx, d, res));
        Map<Object, Imagem> cache = new HashMap<>();
        for (Object o : Py.asList(d.get("secoes"))) {
            Map<String, Object> s = Py.asMap(o);
            if (Py.truthy(s.get("oculta"))) continue;
            List<Foto> fotos = new ArrayList<>();
            for (Object fo : Py.asList(s.get("fotos"))) {
                Map<String, Object> f = Py.asMap(fo);
                if (!Py.truthy(f.get("arquivo"))) continue;
                Object nome = f.get("arquivo");
                if (!cache.containsKey(nome)) cache.put(nome, imagemArquivo(fotoFn, nome));
                fotos.add(new Foto(cache.get(nome), Py.s(f.get("legenda"))));
            }
            if (fotos.isEmpty() && Py.s(s.get("texto")).strip().isEmpty()) continue;
            paginas.addAll(secao(ctx, s, fotos, res));
        }
        Set<String> ocultos = new HashSet<>();
        for (Object x : Py.asList(d.get("materiais_ocultos"))) ocultos.add(Py.str(x));
        List<Map<String, Object>> itens = new ArrayList<>();
        for (Object o : Py.asList(tudo.get("materiais_estoque"))) if (!ocultos.contains(Py.str(Py.asMap(o).get("item_id")))) itens.add(Py.asMap(o));
        for (Object o : Py.asList(d.get("materiais_extra"))) {
            Map<String, Object> m = Py.asMap(o);
            if (!Py.s(m.get("nome")).strip().isEmpty() && Py.num(m.get("qtd")) > 0) itens.add(m);
        }
        paginas.addAll(materiais(ctx, itens));
        paginas.addAll(garantias(ctx, d));
        paginas.addAll(manutencao(ctx, d));
        Set<String> ocultas = new HashSet<>();
        for (Object x : Py.asList(d.get("nfs_ocultas"))) ocultas.add(Py.str(x));
        List<Map<String, Object>> notas = new ArrayList<>();
        for (Object o : Py.asList(tudo.get("notas"))) if (!ocultas.contains(Py.str(Py.asMap(o).get("id")))) notas.add(Py.asMap(o));
        Object xmls = tudo.get("notas_xml");
        paginas.addAll(fiscais(ctx, notas, Py.asList(d.get("nfs_anexas")), fotoFn, xmls instanceof Map<?, ?> m ? m : new LinkedHashMap<>()));
        paginas.addAll(conclusao(ctx, d, fotoFn));
        paginas.addAll(aceite(ctx, d, fotoFn));
        paginas.add(obrigado(ctx, contato));
        String titulo = "Entrega Técnica " + proj.get("codigo") + " - " + proj.get("cliente");
        return ppt ? PptxDoc.montar(paginas, titulo) : PdfRico.montar(paginas, titulo);
    }
}
