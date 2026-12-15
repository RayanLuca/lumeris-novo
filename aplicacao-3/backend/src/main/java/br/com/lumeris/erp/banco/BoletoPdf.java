package br.com.lumeris.erp.banco;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.doc.Pdf;
import br.com.lumeris.erp.doc.PdfRico;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * PDF do boleto Itaú com Pix (banco_boleto_pdf.py): recibo do pagador em cima, ficha de compensação embaixo (FEBRABAN),
 * código de barras Intercalado 2 de 5 e QR Code Pix com o copia e cola. Os números são os que o Itaú devolveu: só desenha.
 */
public final class BoletoPdf {
    private BoletoPdf() {}

    static final String[] I25 = {"00110", "10001", "01001", "11000", "00101", "10100", "01100", "00011", "10010", "01010"};

    /** Barras e espaços alternados (1 = fino, 3 = largo) do Intercalado 2 de 5: início 0000, pares de dígitos, fim 100. */
    public static String largurasI25(String codigo) {
        if (codigo.length() % 2 != 0 || !codigo.matches("\\d+")) throw new IllegalArgumentException("Código de barras inválido.");
        StringBuilder out = new StringBuilder("1111");
        for (int k = 0; k < codigo.length(); k += 2) {
            String a = I25[codigo.charAt(k) - '0'], b = I25[codigo.charAt(k + 1) - '0'];
            for (int i = 0; i < 5; i++) out.append(a.charAt(i) == '1' ? '3' : '1').append(b.charAt(i) == '1' ? '3' : '1');
        }
        return out.append("311").toString();
    }

    static String brl(Object v) {
        return Py.brl(Py.truthy(v) ? Py.toFloat(v) : 0.0);
    }

    static String data(Object iso) {
        String s = Py.s(iso);
        s = s.length() > 10 ? s.substring(0, 10) : s;
        return s.length() == 10 ? s.substring(8, 10) + "/" + s.substring(5, 7) + "/" + s.substring(0, 4) : "";
    }

    static String doc(Object d0) {
        String d = Py.s(d0).replaceAll("\\D", "");
        if (d.length() == 14) return d.substring(0, 2) + "." + d.substring(2, 5) + "." + d.substring(5, 8) + "/" + d.substring(8, 12) + "-" + d.substring(12);
        if (d.length() == 11) return d.substring(0, 3) + "." + d.substring(3, 6) + "." + d.substring(6, 9) + "-" + d.substring(9);
        return d;
    }

    static String linhaFmt(Object ld) {
        String d = Py.s(ld).replaceAll("\\D", "");
        if (d.length() != 47) return Py.s(ld);
        return d.substring(0, 5) + "." + d.substring(5, 10) + " " + d.substring(10, 15) + "." + d.substring(15, 21) + " " + d.substring(21, 26) + "."
                + d.substring(26, 32) + " " + d.charAt(32) + " " + d.substring(33);
    }

    static String pctTxt(Object v) {
        return Py.str(v).replace(".", ",");
    }

    public static byte[] gerar(Conexao con, long bid) {
        Map<String, Object> b = BancoItau.boleto(con, bid);
        Map<String, Object> cfg = BancoItau.cobranca(con, Py.toInt(b.get("conta_id")));
        Row conta = con.execute("SELECT empresa FROM contas_fin WHERE id=?", b.get("conta_id")).fetchone();
        Row raw = con.execute("SELECT dados FROM fiscal_empresas WHERE empresa=?", conta != null ? conta.s("empresa") : "").fetchone();
        Map<String, Object> emp = raw != null && Py.truthy(raw.get("dados")) ? Py.asMap(Json.ler(raw.s("dados"))) : new LinkedHashMap<>();
        String benef = Py.s(Py.or(emp.get("razao"), conta != null ? conta.get("empresa") : "")) + " - CNPJ " + doc(emp.get("cnpj"));
        String agCc = Py.str(cfg.get("agencia")) + " / " + Py.str(cfg.get("conta"));
        Map<String, Object> pag = Py.asMap(b.get("pagador"));
        String nosso = Py.str(cfg.get("carteira")) + "/" + Py.str(b.get("nosso_numero"));
        String ld = linhaFmt(b.get("linha_digitavel"));

        PdfRico.PaginaRica p = new PdfRico.PaginaRica(Pdf.A4);
        double X = 30, W = Pdf.A4[0] - 60;

        Campo campo = (x, y, w, h, rot, val, negrito, alinhar, tam) -> {
            p.ret(x, y, w, h, null, 0.5);
            p.texto(x + 3, y + 7, rot, 5.5, false, "e", 0);
            p.texto("d".equals(alinhar) ? x + w - 3 : x + 3, y + h - 4, val, tam, negrito, alinhar, w - 6);
        };
        java.util.function.BiConsumer<Double, String> cabecalho = (y, tituloDir) -> {
            p.texto(X, y + 16, "Itaú", 16, true, "e", 0);
            p.linha(X + 52, y + 2, X + 52, y + 22, 1.2);
            p.texto(X + 58, y + 17, "341-7", 13, true, "e", 0);
            p.linha(X + 104, y + 2, X + 104, y + 22, 1.2);
            p.texto(X + W, y + 16, tituloDir, tituloDir.equals("Recibo do Pagador") ? 9 : 10.5, true, "d", 0);
            p.linha(X, y + 24, X + W, y + 24, 1.0);
        };

        // ---------------- recibo do pagador
        double y = 30;
        cabecalho.accept(y, "Recibo do Pagador");
        y += 26;
        campo.f(X, y, W * 0.6, 24, "Beneficiário", benef, false, "e", 9);
        campo.f(X + W * 0.6, y, W * 0.2, 24, "Agência / Código do Beneficiário", agCc, false, "e", 9);
        campo.f(X + W * 0.8, y, W * 0.2, 24, "Vencimento", data(b.get("vencimento")), true, "d", 9);
        y += 24;
        campo.f(X, y, W * 0.6, 24, "Pagador", Py.s(pag.getOrDefault("nome", "")) + " - " + doc(pag.get("doc")), false, "e", 9);
        campo.f(X + W * 0.6, y, W * 0.2, 24, "Nosso Número", nosso, false, "e", 9);
        campo.f(X + W * 0.8, y, W * 0.2, 24, "Valor do Documento", brl(b.get("valor")), true, "d", 9);
        y += 24;
        campo.f(X, y, W, 24, "Referente a", Py.s(b.get("descricao")), false, "e", 9);
        y += 30;
        p.texto(X + W, y, "Autenticação mecânica", 6, false, "d", 0);

        // ---------------- Pix
        y += 14;
        if (Py.truthy(b.get("pix_emv"))) {
            double esq;
            try {
                boolean[][] matriz = PdfRico.qr(Py.str(b.get("pix_emv")));
                p.qr(X, y, 92, matriz, "#000000");
                esq = X + 104;
            } catch (RuntimeException e) {
                esq = X;
            }
            p.texto(esq, y + 12, "Pague com Pix: aponte a câmera do app do banco para o QR Code", 9, true, "e", 0);
            p.texto(esq, y + 26, "ou use o Pix Copia e Cola abaixo. O pagamento por Pix quita este boleto.", 7.5, false, "e", 0);
            String emv = Py.str(b.get("pix_emv"));
            double linhaY = y + 42;
            while (!emv.isEmpty() && linhaY < y + 92) {
                int corte = Math.min(82, emv.length());
                p.texto(esq, linhaY, emv.substring(0, corte), 6.5, false, "e", 0);
                emv = emv.substring(corte);
                linhaY += 9;
            }
            y += 100;
        }
        for (int k = 0; k < (int) (W / 6); k++) p.linha(X + k * 6, y, X + k * 6 + 3, y, 0.4);
        p.texto(X + W, y - 3, "Corte na linha pontilhada", 5.5, false, "d", 0);

        // ---------------- ficha de compensação
        y += 14;
        cabecalho.accept(y, ld.isEmpty() ? "Linha digitável indisponível" : ld);
        y += 26;
        double col = W * 0.74;
        campo.f(X, y, col, 24, "Local de pagamento", "Pagável em qualquer banco ou por Pix até o vencimento", false, "e", 9);
        campo.f(X + col, y, W - col, 24, "Vencimento", data(b.get("vencimento")), true, "d", 9);
        y += 24;
        campo.f(X, y, col, 24, "Beneficiário", benef, false, "e", 9);
        campo.f(X + col, y, W - col, 24, "Agência / Código do Beneficiário", agCc, false, "d", 9);
        y += 24;
        double w5 = col / 5;
        String origem = Py.str(b.get("origem"));
        campo.f(X, y, w5, 24, "Data do documento", data(b.get("emissao")), false, "e", 8);
        campo.f(X + w5, y, w5, 24, "Nº do documento", (origem.length() > 3 ? origem.substring(0, 3) : origem).toUpperCase() + Py.str(b.get("ref")) + "-"
                + Py.str(b.get("n")), false, "e", 8);
        String esp = Py.str(cfg.get("especie"));
        campo.f(X + 2 * w5, y, w5, 24, "Espécie doc.", esp.equals("08") ? "DS" : (esp.equals("01") ? "DM" : "DV"), false, "e", 8);
        campo.f(X + 3 * w5, y, w5, 24, "Aceite", "N", false, "e", 8);
        campo.f(X + 4 * w5, y, w5, 24, "Data processamento", data(b.get("emissao")), false, "e", 8);
        campo.f(X + col, y, W - col, 24, "Nosso Número", nosso, false, "d", 9);
        y += 24;
        campo.f(X, y, w5, 24, "Uso do banco", "", false, "e", 8);
        campo.f(X + w5, y, w5, 24, "Carteira", Py.str(cfg.get("carteira")), false, "e", 8);
        campo.f(X + 2 * w5, y, w5, 24, "Espécie", "R$", false, "e", 8);
        campo.f(X + 3 * w5, y, w5, 24, "Quantidade", "", false, "e", 8);
        campo.f(X + 4 * w5, y, w5, 24, "Valor", "", false, "e", 8);
        campo.f(X + col, y, W - col, 24, "(=) Valor do Documento", brl(b.get("valor")), true, "d", 9);
        y += 24;
        List<String> instr = new ArrayList<>();
        if (Py.truthy(cfg.get("multa_pct"))) instr.add("Após o vencimento, multa de " + pctTxt(cfg.get("multa_pct")) + "%.");
        if (Py.truthy(cfg.get("juros_mes_pct"))) instr.add("Juros de " + pctTxt(cfg.get("juros_mes_pct")) + "% ao mês após o vencimento.");
        instr.add("Não receber valor diferente do documento.");
        p.ret(X, y, col, 72, null, 0.5);
        p.texto(X + 3, y + 7, "Instruções (texto de responsabilidade do beneficiário)", 5.5, false, "e", 0);
        for (int k = 0; k < instr.size(); k++) p.texto(X + 3, y + 20 + k * 11, instr.get(k), 8, false, "e", col - 6);
        String[] rots = {"(-) Desconto / Abatimento", "(+) Mora / Multa", "(=) Valor Cobrado"};
        for (int k = 0; k < rots.length; k++) campo.f(X + col, y + k * 24, W - col, 24, rots[k], "", false, "e", 9);
        y += 72;
        p.ret(X, y, W, 40, null, 0.5);
        p.texto(X + 3, y + 7, "Pagador", 5.5, false, "e", 0);
        p.texto(X + 40, y + 9, Py.s(pag.getOrDefault("nome", "")) + " - " + doc(pag.get("doc")), 8.5, true, "e", W - 50);
        p.texto(X + 40, y + 20, Py.s(pag.getOrDefault("logradouro", "")) + " - " + Py.s(pag.getOrDefault("bairro", "")), 8, false, "e", W - 50);
        String cep = Py.s(pag.get("cep"));
        p.texto(X + 40, y + 31, (cep.length() > 5 ? cep.substring(0, 5) + "-" + cep.substring(5) : cep + "-") + " - " + Py.s(pag.getOrDefault("cidade", ""))
                + " - " + Py.s(pag.getOrDefault("uf", "")), 8, false, "e", 0);
        y += 40;
        p.texto(X + W, y + 9, "Ficha de Compensação - Autenticação mecânica", 6, false, "d", 0);
        String cb = Py.s(b.get("codigo_barras"));
        if (cb.length() == 44) p.barras(X, y + 14, 36, largurasI25(cb), 0.72);
        return PdfRico.montar(List.of(p), "Boleto " + Py.str(b.get("nosso_numero")));
    }

    @FunctionalInterface
    interface Campo {
        void f(double x, double y, double w, double h, String rot, String val, boolean negrito, String alinhar, double tam);
    }
}
