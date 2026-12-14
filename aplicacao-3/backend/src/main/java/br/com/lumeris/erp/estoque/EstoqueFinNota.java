package br.com.lumeris.erp.estoque;

import static br.com.lumeris.erp.estoque.EstoqueBase.agora;
import static br.com.lumeris.erp.estoque.EstoqueBase.norm;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.DbErro;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Controle financeiro do estoque – nota de compra (estoque_fin_nota.py): ler o PDF/XML (a leitura em si é do Fiscal, pelos
 * ganchos nfeLerXml/nfeLerTexto/nfeSugerir), contas a pagar candidatas, registrar a nota numa transação só (nota repetida e
 * teto) e lembrar o item escolhido para cada código do fornecedor.
 */
public final class EstoqueFinNota {
    private EstoqueFinNota() {}

    static final Set<Long> CODIGOS_FORA = Set.of(1L, 2L, 3L, 4L, 5L, 6L, 64L, 49L, 52L, 53L, 54L, 55L, 68L);

    static List<Long> custoIds(Map<String, Object> nf) {
        try {
            List<Long> out = new ArrayList<>();
            for (Object x : Py.asList(Json.lerEstrito(Py.truthy(nf.get("custo_ids")) ? Py.str(nf.get("custo_ids")) : "[]"))) out.add(Py.toInt(x));
            return out;
        } catch (RuntimeException e) {
            return new ArrayList<>();
        }
    }

    static Set<Long> custosUsados(Conexao con) {
        Set<Long> out = new HashSet<>();
        for (Row r : con.execute("SELECT custo_ids FROM estoque_nf WHERE custo_ids IS NOT NULL")) out.addAll(custoIds(r));
        return out;
    }

    static LocalDate dataCusto(Map<String, Object> c) {
        LocalDate d = Py.parseDate(c.get("vencimento"));
        if (d == null) d = Py.parseDate(c.get("data_pagamento"));
        if (d != null) return d;
        try {
            return LocalDate.of((int) Py.toInt(c.get("ano")), (int) Py.toInt(c.get("mes")), 1);
        } catch (RuntimeException e) {
            return null;
        }
    }

    /** Contas a pagar (Custos) que podem ser desta nota: nº da NF no texto, mesmo valor, mesmo fornecedor. */
    public static List<Map<String, Object>> contasCandidatas(Conexao con, Object fornecedor, Object numero, Object total0, Object data, int limite) {
        LocalDate base = Py.parseDate(data);
        if (base == null) base = LocalDate.now();
        String fk = Ganchos.nfeFornChave.apply(fornecedor);
        String nf = Py.s(numero).replaceAll("\\D", "").replaceAll("^0+", "");
        double total = Py.num(total0);
        Set<Long> usados = custosUsados(con);
        Pattern pnf = nf.length() >= 3 ? Pattern.compile("(?<!\\d)0*" + nf + "(?!\\d)") : null;
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row c : con.execute("SELECT * FROM custos WHERE valor > 0")) {
            if (usados.contains(c.lng("id")) || (c.get("codigo") != null && CODIGOS_FORA.contains(Py.toInt(c.get("codigo"))))) continue;
            LocalDate d = dataCusto(c);
            if (d == null) continue;
            long dif = ChronoUnit.DAYS.between(base, d);
            if (!(-45 <= dif && dif <= 150)) continue;
            String txt = norm(Py.s(c.get("descricao")) + " " + Py.s(c.get("observacao")) + " " + Py.s(c.get("fornecedor")));
            int pts = 0;
            if (pnf != null && pnf.matcher(txt).find()) pts += 3;
            if (Py.truthy(total0) && total != 0 && Math.abs(c.num("valor") - total) <= 0.05) pts += 2;
            if (!fk.isEmpty() && txt.contains(fk)) pts += 1;
            if (pts >= 2) {
                out.add(Py.map("id", c.get("id"), "descricao", c.get("descricao"), "fornecedor", c.get("fornecedor"), "valor", Py.round(c.num("valor"), 2),
                        "vencimento", d.toString(), "status", c.get("status"), "so_pagamento", c.get("so_pagamento"), "pontos", pts, "forte", pts >= 3));
            }
        }
        out.sort(Comparator.<Map<String, Object>>comparingInt(x -> -(Integer) x.get("pontos")).thenComparing(x -> (String) x.get("vencimento")));
        return new ArrayList<>(out.subList(0, Math.min(limite, out.size())));
    }

    /** Nome já usado no sistema para este fornecedor (pelo CNPJ das notas anteriores ou pela primeira palavra). */
    static Object nomeFornecedor(Conexao con, Map<String, Object> nota) {
        String cnpj = Py.s(nota.get("cnpj")).replaceAll("\\D", "");
        if (!cnpj.isEmpty()) {
            Row r = con.execute("SELECT fornecedor FROM estoque_nf WHERE cnpj=? AND fornecedor IS NOT NULL ORDER BY id DESC LIMIT 1", cnpj).fetchone();
            if (r != null) return r.get("fornecedor");
        }
        String fk = Ganchos.nfeFornChave.apply(nota.get("fornecedor"));
        if (!fk.isEmpty()) {
            Map<Object, Long> cont = new LinkedHashMap<>();
            for (Row r : con.execute("SELECT fornecedor, COUNT(*) n FROM estoque_entradas WHERE fornecedor IS NOT NULL GROUP BY fornecedor")) {
                if (Ganchos.nfeFornChave.apply(r.get("fornecedor")).equals(fk)) cont.put(r.get("fornecedor"), r.lng("n"));
            }
            Object melhor = null;
            long mx = Long.MIN_VALUE;
            for (Map.Entry<Object, Long> e : cont.entrySet()) {
                if (e.getValue() > mx) {
                    mx = e.getValue();
                    melhor = e.getKey();
                }
            }
            if (melhor != null) return melhor;
        }
        return null;
    }

    static Map<String, Object> jaLancada(Conexao con, Map<String, Object> nota) {
        String cnpj = Py.s(nota.get("cnpj")).replaceAll("\\D", ""), numero = Py.s(nota.get("numero")).replaceAll("^0+", "");
        Row r = null;
        if (Py.truthy(nota.get("chave"))) r = con.execute("SELECT * FROM estoque_nf WHERE chave=?", nota.get("chave")).fetchone();
        if (r == null && !cnpj.isEmpty() && !numero.isEmpty()) r = con.execute("SELECT * FROM estoque_nf WHERE cnpj=? AND ltrim(numero,'0')=?", cnpj, numero).fetchone();
        return r != null ? r.dict() : null;
    }

    static String titulo(String s) {
        StringBuilder b = new StringBuilder();
        boolean ini = true;
        for (char c : s.toCharArray()) {
            b.append(ini ? Character.toUpperCase(c) : Character.toLowerCase(c));
            ini = !Character.isLetter(c);
        }
        return b.toString();
    }

    /** Interpreta o PDF (texto) ou o XML e devolve a nota pronta para conferência. */
    @SuppressWarnings("unchecked")
    public static Map<String, Object> lerNota(Conexao con, Map<String, Object> d, LocalDate hoje) {
        Map<String, Object> nota;
        if (Py.truthy(d.get("xml"))) {
            nota = Ganchos.nfeLerXml.apply(Py.str(d.get("xml")));
        } else if (Py.truthy(d.get("paginas"))) {
            nota = Ganchos.nfeLerTexto.apply(d.get("paginas"));
            nota.put("origem", Py.truthy(d.get("ocr")) ? "ocr" : "pdf");
            if (Py.truthy(d.get("ocr"))) {
                Py.asList(nota.computeIfAbsent("avisos", k -> new ArrayList<>())).add(0,
                        "Esta nota é uma imagem: o texto foi reconhecido automaticamente. Confira quantidades e valores antes de lançar.");
            }
        } else {
            throw new IllegalArgumentException("Envie o PDF ou o XML da nota.");
        }
        String arq = Py.s(d.get("arquivo"));
        nota.put("arquivo", arq.isEmpty() ? null : arq.substring(0, Math.min(200, arq.length())));
        nota.put("fornecedor_nota", nota.get("fornecedor"));
        Object nf = nomeFornecedor(con, nota);
        if (!Py.truthy(nf)) {
            String t = titulo(Py.s(nota.get("fornecedor")));
            nf = t.isEmpty() ? null : t;
        }
        nota.put("fornecedor", nf);
        List<Map<String, Object>> its = EstoqueBase.itens(con);
        Map<Object, Map<String, Object>> sug = new LinkedHashMap<>();
        for (Map<String, Object> s : Ganchos.nfeSugerir.sugerir(con, nota, its)) sug.put(Py.str(s.get("n")), s);
        for (Object o : Py.asList(nota.get("itens"))) {
            Map<String, Object> ln = Py.asMap(o);
            Map<String, Object> s = sug.get(Py.str(ln.get("n")));
            if (s != null) for (Map.Entry<String, Object> e : s.entrySet()) if (!e.getKey().equals("n")) ln.put(e.getKey(), e.getValue());
        }
        Map<String, Object> ja = jaLancada(con, nota);
        nota.put("ja_lancada", ja != null ? Py.map("id", ja.get("id"), "data", ja.get("data"), "criado_em", ja.get("criado_em")) : null);
        String numNf = Py.s(nota.get("numero")).replaceAll("^0+", "");
        String fk = Ganchos.nfeFornChave.apply(nota.get("fornecedor"));
        if (ja == null && !numNf.isEmpty()) {
            List<Row> ant = new ArrayList<>();
            for (Row r : con.execute("SELECT fornecedor, data, COUNT(*) n FROM estoque_entradas WHERE ltrim(trim(nf),'0')=? GROUP BY fornecedor, data", numNf)) {
                if (fk.isEmpty() || Ganchos.nfeFornChave.apply(r.get("fornecedor")).equals(fk)) ant.add(r);
            }
            if (!ant.isEmpty()) {
                long n = 0;
                for (Row r : ant) n += r.lng("n");
                Py.asList(nota.computeIfAbsent("avisos", k -> new ArrayList<>())).add(0, "Atenção: já existem " + n + " entrada(s) no estoque com a NF " + numNf + " de "
                        + Py.or(ant.get(0).get("fornecedor"), "fornecedor não informado") + " (em " + EstoqueBase.br(ant.get(0).str("data"))
                        + "). Se for a mesma nota, não lance de novo.");
                nota.put("entradas_existentes", n);
            }
        }
        List<Map<String, Object>> contas = contasCandidatas(con, Py.or(nota.get("fornecedor_nota"), nota.get("fornecedor")), nota.get("numero"),
                nota.get("total_nota"), nota.get("emissao"), 5);
        if (Py.truthy(nota.get("fornecedor")) && !nota.get("fornecedor").equals(nota.get("fornecedor_nota"))) {
            Set<Object> vistos = new HashSet<>();
            for (Map<String, Object> c : contas) vistos.add(c.get("id"));
            for (Map<String, Object> c : contasCandidatas(con, nota.get("fornecedor"), nota.get("numero"), nota.get("total_nota"), nota.get("emissao"), 5)) {
                if (!vistos.contains(c.get("id"))) contas.add(c);
            }
            contas.sort(Comparator.comparingInt(x -> -(Integer) x.get("pontos")));
        }
        nota.put("contas", contas);
        nota.put("teto", EstoqueFinTeto.teto(con, (hoje != null ? hoje : LocalDate.now()).toString().substring(0, 7), 0.0, hoje));
        nota.put("motivos", EstoqueFinTeto.MOTIVOS);
        return nota;
    }

    static Row recebida(Conexao con, long rid) {
        Row r = con.execute("SELECT * FROM fiscal_recebidas WHERE id=?", rid).fetchone();
        if (r == null) throw new IllegalArgumentException("Nota recebida não encontrada.");
        return r;
    }

    /** Nota que veio de Notas recebidas: liga às contas já geradas lá ou cria pelas parcelas do XML (nunca as duas). */
    static Map<String, Object> contaAuto(Conexao con, Row r, Map<String, Object> nota) {
        List<Long> ids = new ArrayList<>();
        for (String x : Py.s(r.get("custo_ids")).split(",")) {
            if (x.strip().matches("[0-9]+") && con.execute("SELECT 1 FROM custos WHERE id=?", Long.valueOf(x.strip())).fetchone() != null) ids.add(Long.valueOf(x.strip()));
        }
        if (!ids.isEmpty()) {
            return Py.map("modo", "vincular", "custo_ids", ids, "texto", "Liga à(s) " + ids.size() + " conta(s) a pagar já gerada(s) em Notas recebidas.");
        }
        List<Map<String, Object>> dups = new ArrayList<>();
        for (Object o : Py.asList(nota.get("duplicatas"))) {
            Map<String, Object> x = Py.asMap(o);
            if (Py.num(x.get("valor")) > 0) dups.add(Py.map("vencimento", x.get("vencimento"), "valor", x.get("valor")));
        }
        if (dups.isEmpty()) dups.add(Py.map("vencimento", Py.or(nota.get("emissao"), LocalDate.now().toString()), "valor", nota.get("total_nota")));
        return Py.map("modo", "criar", "parcelas", dups, "texto", dups.size() > 1 ? "Cria a conta a pagar pelas " + dups.size() + " parcela(s) da nota."
                : "Cria a conta a pagar pela parcela da nota.");
    }

    static String lerArquivo(Object caminho) {
        try {
            return Files.readString(Path.of(Py.str(caminho)));
        } catch (Exception e) {
            throw new IllegalArgumentException("XML da nota não encontrado.");
        }
    }

    /** Nota da fila "Aguardando conferência": lida do XML guardado em Notas recebidas. */
    public static Map<String, Object> lerRecebida(Conexao con, long rid, LocalDate hoje) {
        Row r = recebida(con, rid);
        if (!"aguardando".equals(r.get("estoque_status"))) throw new IllegalArgumentException("Esta nota não está aguardando conferência no estoque.");
        if (!Py.truthy(r.get("xml_path")) || !Files.exists(Path.of(Py.str(r.get("xml_path"))))) throw new IllegalArgumentException("XML da nota não encontrado.");
        Map<String, Object> nota = lerNota(con, Py.map("xml", lerArquivo(r.get("xml_path")), "arquivo", "NF " + Py.s(r.get("numero")) + " (Notas recebidas)"), hoje);
        nota.put("recebida_id", r.get("id"));
        nota.put("empresa", Py.or(r.get("empresa"), nota.get("empresa")));
        nota.put("conta_auto", contaAuto(con, r, nota));
        return nota;
    }

    /** Linhas em que chegou quantidade diferente da nota. Exige o motivo. */
    static List<Map<String, Object>> divergencias(Map<String, Object> d) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (Object o : Py.asList(d.get("linhas"))) {
            Map<String, Object> ln = Py.asMap(o);
            Object qr = ln.get("qtd_recebida"), qn = ln.get("qtd_nf");
            if (qr == null || "".equals(qr) || qn == null || "".equals(qn)) continue;
            double rec = Py.num(qr), nf = Py.num(qn);
            if (Math.abs(rec - nf) > 1e-6) {
                String desc = Py.s(ln.get("descricao"));
                out.add(Py.map("descricao", desc.substring(0, Math.min(120, desc.length())), "qtd_nf", nf, "qtd_recebida", rec));
            }
        }
        if (!out.isEmpty() && Py.s(d.get("motivo_divergencia")).strip().isEmpty()) {
            throw new IllegalArgumentException("Chegou quantidade diferente da nota: escreva o motivo (falta, avaria, troca…) para o financeiro cobrar o fornecedor.");
        }
        return out;
    }

    static final class NotaRepetida extends RuntimeException {
        NotaRepetida() {
            super("nota repetida");
        }
    }

    static String corta(String s, int n) {
        return s.substring(0, Math.min(n, s.length()));
    }

    /** Lança a nota: itens novos, entradas, conta a pagar (liga ou cria), mapa de códigos e liberação acima do teto. */
    public static Map<String, Object> registrarNf(Conexao con, Map<String, Object> d0, LocalDate hoje0) {
        LocalDate hoje = hoje0 != null ? hoje0 : LocalDate.now();
        Map<String, Object> d = new LinkedHashMap<>(d0);
        Row receb = null;
        List<Map<String, Object>> diverg = new ArrayList<>();
        if (Py.truthy(d.get("recebida_id"))) {
            receb = recebida(con, (long) Py.num(d.get("recebida_id")));
            if (!"aguardando".equals(receb.get("estoque_status"))) throw new IllegalArgumentException("Esta nota não está aguardando conferência no estoque.");
            Map<String, Object> notaXml = Py.truthy(receb.get("xml_path")) ? Ganchos.nfeLerXml.apply(lerArquivo(receb.get("xml_path"))) : new LinkedHashMap<>();
            Map<String, Object> auto = contaAuto(con, receb, notaXml);
            List<Object> itensXml = Py.asList(notaXml.get("itens"));
            List<Object> linhas = new ArrayList<>(Py.asList(d.get("linhas")));
            if (!itensXml.isEmpty()) {
                if (linhas.size() != itensXml.size()) throw new IllegalArgumentException("As linhas não batem com os itens da nota. Abra a nota de novo pela fila.");
                List<Object> nl = new ArrayList<>();
                for (int i = 0; i < linhas.size(); i++) {
                    Map<String, Object> ln = new LinkedHashMap<>(Py.asMap(linhas.get(i)));
                    ln.remove("preco_unit");
                    Map<String, Object> it = Py.asMap(itensXml.get(i));
                    ln.put("custo_total", it.get("custo_total"));
                    ln.put("qtd_nf", it.get("qtd"));
                    nl.add(ln);
                }
                linhas = nl;
            }
            Map<String, Object> conta = new LinkedHashMap<>(auto);
            conta.remove("texto");
            d.put("linhas", linhas);
            d.put("total_nota", Py.or(notaXml.get("total_nota"), d0.get("total_nota")));
            d.put("chave", receb.get("chave"));
            d.put("cnpj", receb.get("emitente_cnpj"));
            d.put("numero", Py.or(d0.get("numero"), receb.get("numero")));
            d.put("origem", "xml");
            d.put("conta", conta);
            diverg = divergencias(d);
        }
        String data = EstoqueBase.data(Py.or(d.get("data"), hoje.toString()));
        String forn = Py.s(d.get("fornecedor")).strip();
        String numero = Py.s(Py.or(d.get("numero"), d.get("nf"))).strip();
        String cnpj = Py.s(d.get("cnpj")).replaceAll("\\D", "");
        Map<Long, Map<String, Object>> porId = EstoqueBase.porId(EstoqueBase.itens(con));
        Map<String, Long> porNome = new LinkedHashMap<>();
        for (Map<String, Object> i : porId.values()) porNome.put(norm(i.get("nome")), Py.toInt(i.get("id")));
        List<Map<String, Object>> entram = new ArrayList<>(), fora = new ArrayList<>();
        Map<String, Map<String, Object>> novos = new LinkedHashMap<>();
        int k = 0;
        for (Object o : Py.asList(d.get("linhas"))) {
            k++;
            Map<String, Object> ln = Py.asMap(o);
            Object acao = ln.get("acao");
            String rot = corta(Py.truthy(ln.get("descricao")) ? Py.str(ln.get("descricao")) : "Linha " + k, 60);
            if ("fora".equals(acao)) {
                fora.add(ln);
                continue;
            }
            if (!"item".equals(acao) && !"novo".equals(acao)) {
                throw new IllegalArgumentException("\"" + rot + "\": escolha o item do estoque, crie um novo ou marque como fora do estoque.");
            }
            double qtd = Py.num(ln.get("qtd"));
            if (qtd <= 0) throw new IllegalArgumentException("\"" + rot + "\": informe a quantidade.");
            Object pu = ln.get("preco_unit"), ctv = ln.get("custo_total");
            boolean semPu = pu == null || "".equals(pu);
            double preco, ct;
            if (!semPu) {
                preco = Py.num(pu);
                ct = Py.round(qtd * preco, 2);
            } else {
                ct = Py.round(Py.num(ctv), 2);
                preco = Py.round(ct / qtd, 6);
            }
            if (preco < 0 || (semPu && (ctv == null || "".equals(ctv)))) throw new IllegalArgumentException("\"" + rot + "\": informe o valor.");
            Object item;
            if ("item".equals(acao)) {
                long iid = EstoqueBase.inteiro(ln.get("item_id"));
                if (!porId.containsKey(iid)) throw new IllegalArgumentException("\"" + rot + "\": escolha o item do estoque.");
                item = iid;
            } else {
                Map<String, Object> nv = Py.asMap(ln.get("novo"));
                String nome = Py.s(nv.get("nome")).strip();
                if (nome.isEmpty()) throw new IllegalArgumentException("\"" + rot + "\": informe o nome do item novo.");
                Long ex = porNome.get(norm(nome));
                if (ex != null && ex != 0) item = ex;
                else {
                    novos.putIfAbsent(norm(nome), Py.map("nome", nome, "categoria", Py.or(nv.get("categoria"), "SEM CADASTRO")));
                    item = "novo:" + norm(nome);
                }
            }
            entram.add(Py.map("ln", ln, "item", item, "qtd", qtd, "preco", preco, "ct", ct));
        }
        if (entram.isEmpty()) {
            throw new IllegalArgumentException(!fora.isEmpty() ? "Nenhuma linha entra no estoque: escolha o item de pelo menos uma." : "Adicione pelo menos um item.");
        }
        double se = 0, sf = 0;
        for (Map<String, Object> e : entram) se += (Double) e.get("ct");
        for (Map<String, Object> x : fora) sf += Py.num(x.get("custo_total"));
        double totalEst = Py.round(se, 2), totalFora = Py.round(sf, 2);
        double tn = Py.round(Py.num(d.get("total_nota")), 2);
        double totalNota = tn != 0 ? tn : Py.round(totalEst + totalFora, 2);
        Map<String, Object> chaveNota = Py.map("chave", d.get("chave"), "cnpj", cnpj, "numero", numero);
        boolean temChave = Py.truthy(d.get("chave")) || (!cnpj.isEmpty() && !numero.isEmpty());
        if (temChave) {
            Map<String, Object> ja = jaLancada(con, chaveNota);
            if (ja != null) {
                throw new IllegalArgumentException("Esta nota já foi lançada em " + EstoqueBase.br(Py.str(ja.get("data"))) + ". Para lançar de novo, exclua as entradas dela antes.");
            }
        }
        Map<String, Object> conta = Py.asMap(d.get("conta"));
        String modo = Py.truthy(conta.get("modo")) ? Py.str(conta.get("modo")) : "nenhuma";
        if (!List.of("vincular", "criar", "nenhuma", "sem_conta").contains(modo)) throw new IllegalArgumentException("Opção de conta a pagar inválida.");
        List<Long> ligar = new ArrayList<>();
        List<Object[]> parcelas = new ArrayList<>();
        if (modo.equals("vincular")) {
            for (Object x : Py.asList(conta.get("custo_ids"))) ligar.add(Py.toInt(x));
            boolean falta = ligar.isEmpty();
            for (Long i : ligar) if (con.execute("SELECT 1 FROM custos WHERE id=?", i).fetchone() == null) falta = true;
            if (falta) throw new IllegalArgumentException("Escolha a conta a pagar já lançada para vincular.");
        } else if (modo.equals("criar")) {
            if (forn.isEmpty()) throw new IllegalArgumentException("Informe o fornecedor para criar a conta a pagar.");
            for (Object o : Py.asList(conta.get("parcelas"))) {
                Map<String, Object> p = Py.asMap(o);
                parcelas.add(new Object[]{EstoqueBase.data(p.get("vencimento"), "Vencimento"), Py.round(Py.num(p.get("valor")), 2)});
            }
            if (parcelas.isEmpty()) parcelas.add(new Object[]{EstoqueBase.data(Py.or(conta.get("vencimento"), data), "Vencimento"), totalNota});
            for (Object[] p : parcelas) if ((Double) p[1] <= 0) throw new IllegalArgumentException("Parcela da conta a pagar com valor inválido.");
        }
        String mes = data.substring(0, 7);
        EstoqueFinTeto.config(con, hoje);
        String empresa = Py.normEmpresa(d.get("empresa"), "ILUMINAR");
        List<String> rf = new ArrayList<>();
        for (Map<String, Object> x : fora) rf.add(corta(Py.s(x.get("descricao")), 50) + " (" + Py.fmt(Py.num(x.get("custo_total")), 2) + ")");
        String resumoFora0 = corta(String.join("; ", rf), 900);
        String resumoFora = resumoFora0.isEmpty() ? null : resumoFora0;
        Map<String, Object> lib = Py.asMap(d.get("liberacao"));
        Map<String, Long> idsNovos = new LinkedHashMap<>();
        List<Long> eids = new ArrayList<>();
        Long[] lid = {null};
        long nid;
        final Row rb = receb;
        final List<Map<String, Object>> dv = diverg;
        String divJson = !dv.isEmpty() ? Json.dumps(Py.map("linhas", dv, "motivo", Py.s(d.get("motivo_divergencia")).strip(),
                "por", Py.s(d.get("conferido_por")).strip())) : null;
        try {
            nid = Db.transacaoImediata(con, () -> {
                if (temChave && jaLancada(con, chaveNota) != null) throw new NotaRepetida();
                Map<String, Object> sit = EstoqueFinTeto.teto(con, mes, totalEst, hoje);
                double precisa = (Double) sit.get("precisa");
                if (precisa > 0.005 && Py.s(lib.get("motivo")).strip().isEmpty()) {
                    throw new IllegalArgumentException("Esta compra passa do teto de compras do mês em R$ " + Py.brl(precisa)
                            + ". Informe o motivo para abrir o pedido de liberação.");
                }
                LocalDate em = Py.parseDate(d.get("emissao"));
                long n = con.execute(
                        "INSERT INTO estoque_nf (chave, numero, serie, cnpj, fornecedor, emissao, data, total_produtos, total_nota, total_estoque, empresa, origem, "
                                + "arquivo, custo_ids, sem_conta, fora, criado_em, recebida_id, divergencia) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                        Py.truthy(d.get("chave")) ? d.get("chave") : null, numero.isEmpty() ? null : numero,
                        Py.s(d.get("serie")).isEmpty() ? null : Py.s(d.get("serie")), cnpj.isEmpty() ? null : cnpj, forn.isEmpty() ? null : forn,
                        (em != null ? em : EstoqueBase.isoDate(data)).toString(), data, Py.num(d.get("total_produtos")) != 0 ? (Object) Py.num(d.get("total_produtos")) : null,
                        totalNota, totalEst, empresa, Py.or(d.get("origem"), "manual"), Py.truthy(d.get("arquivo")) ? d.get("arquivo") : null,
                        !ligar.isEmpty() ? Json.dumps(ligar) : null, modo.equals("sem_conta") ? 1 : 0, resumoFora, agora(), rb != null ? rb.get("id") : null,
                        divJson).lastrowid;
                if (rb != null) {
                    String dj = !dv.isEmpty() ? Json.dumps(Py.map("linhas", dv, "motivo", Py.s(d.get("motivo_divergencia")).strip(),
                            "por", Py.s(d.get("conferido_por")).strip(), "data", data)) : null;
                    if (con.execute("UPDATE fiscal_recebidas SET estoque_status='lancada', estoque_nf_id=?, estoque_divergencia=? "
                            + "WHERE id=? AND estoque_status='aguardando'", n, dj, rb.get("id")).rowcount != 1) throw new NotaRepetida();
                }
                for (Map.Entry<String, Map<String, Object>> e : novos.entrySet()) {
                    Map<String, Object> nv = e.getValue();
                    Row ex = con.execute("SELECT id FROM estoque_itens WHERE UPPER(TRIM(nome))=UPPER(TRIM(?))", nv.get("nome")).fetchone();
                    String cat = Py.s(nv.get("categoria")).strip().toUpperCase();
                    idsNovos.put(e.getKey(), ex != null ? ex.lng("id") : con.execute(
                            "INSERT INTO estoque_itens (codigo, nome, categoria, minimo, maximo, saldo_inicial, custo_inicial, ativo) VALUES (NULL,?,?,0,0,0,0,1)",
                            Py.str(nv.get("nome")).strip(), cat.isEmpty() ? null : cat).lastrowid);
                }
                for (Map<String, Object> e : entram) {
                    Object it = e.get("item");
                    long iid = it instanceof String s ? idsNovos.get(s.substring(5)) : (Long) it;
                    e.put("item", iid);
                    String tp = Py.s(Py.asMap(e.get("ln")).get("tipo")).strip().toUpperCase();
                    if (EstoqueBase.TIPOS.contains(tp)) con.execute("UPDATE estoque_itens SET tipo=? WHERE id=?", tp, iid);
                    eids.add(con.execute("INSERT INTO estoque_entradas (data, fornecedor, nf, item_id, qtd, preco_unit, criado_em, nf_id) VALUES (?,?,?,?,?,?,?,?)",
                            data, forn.isEmpty() ? null : forn, numero.isEmpty() ? null : numero, iid, e.get("qtd"), e.get("preco"), agora(), n).lastrowid);
                }
                if (!cnpj.isEmpty()) {
                    for (Map<String, Object> e : entram) lembrar(con, cnpj, Py.asMap(e.get("ln")), (Long) e.get("item"), (Double) e.get("qtd"));
                    for (Map<String, Object> x : fora) lembrar(con, cnpj, x, null, null);
                }
                if (precisa > 0.005) {
                    lid[0] = con.execute("INSERT INTO estoque_liberacoes (mes, valor, origem, fornecedor, nf_id, motivo, pedido_por, pedido_em) VALUES (?,?,?,?,?,?,?,?)",
                            mes, Py.round(precisa, 2), "nota", forn.isEmpty() ? null : forn, n, Py.str(lib.get("motivo")).strip(),
                            EstoqueBase.txtOuNulo(lib.get("por")), agora()).lastrowid;
                }
                return n;
            });
        } catch (NotaRepetida e) {
            throw new IllegalArgumentException(msgRepetida(con, chaveNota));
        } catch (DbErro.Integridade e) {
            if (String.valueOf(e.getMessage()).contains("estoque_nf")) throw new IllegalArgumentException(msgRepetida(con, chaveNota));
            throw new IllegalArgumentException("Já existe um item do estoque com esse nome: escolha o item existente na linha da nota.");
        }

        List<Long> contaIds = new ArrayList<>();
        if (modo.equals("criar")) {
            double partEst = (totalEst + totalFora) > 0 ? totalEst / (totalEst + totalFora) : 1.0;
            int n = parcelas.size();
            int kk = 0;
            for (Object[] p : parcelas) {
                kk++;
                String venc = (String) p[0];
                double valor = (Double) p[1];
                double vEst = Py.round(valor * partEst, 2);
                List<Object[]> partes = new ArrayList<>();
                partes.add(new Object[]{vEst, 1, "Compra de estoque"});
                if (Py.round(valor - vEst, 2) > 0.004) partes.add(new Object[]{Py.round(valor - vEst, 2), null, "Material fora do estoque"});
                for (Object[] pt : partes) {
                    double v = (Double) pt[0];
                    if (v <= 0) continue;
                    contaIds.addAll(Ganchos.criarConta.apply(con, Py.map("tipo", "Pagar", "vencimento", venc, "valor", v, "fornecedor_cliente", forn,
                            "categoria", EstoqueFinTeto.CATEGORIA, "codigo", 15, "so_pagamento", pt[1], "empresa", empresa, "parcelas", 1,
                            "descricao", pt[2] + (numero.isEmpty() ? "" : " · NF " + numero) + " · " + forn + (n > 1 ? " (" + kk + "/" + n + ")" : ""),
                            "observacao", "Gerada pela entrada de estoque de " + EstoqueBase.br(data) + " (" + entram.size() + " itens)"
                                    + (pt[1] == null && resumoFora != null ? ". Fora do estoque: " + resumoFora : ""))));
                }
            }
            Db.comTrava(() -> {
                con.execute("UPDATE estoque_nf SET custo_ids=? WHERE id=?", Json.dumps(contaIds), nid);
                if (rb != null) {
                    List<String> ss = new ArrayList<>();
                    for (Long x : contaIds) ss.add(String.valueOf(x));
                    con.execute("UPDATE fiscal_recebidas SET custo_ids=? WHERE id=? AND COALESCE(custo_ids, '')=''", String.join(",", ss), rb.get("id"));
                }
                con.commit();
            });
        }
        if (rb != null) {
            Ganchos.eventoFiscal.registrar(con, null, rb.get("id"), "estoque", ("Entrada no estoque: " + eids.size() + " item(ns), " + Py.fmt(totalEst, 2)).replace(".", ",")
                    + (!dv.isEmpty() ? ". DIVERGÊNCIA: " + dv.size() + " linha(s) chegaram diferente da nota — " + Py.s(d.get("motivo_divergencia")).strip() : "."));
        }
        return Py.map("nf_id", nid, "lancadas", eids.size(), "total", totalEst, "fora", fora.size(), "novos", idsNovos.size(),
                "conta_ids", !contaIds.isEmpty() ? contaIds : ligar, "conta_id", !contaIds.isEmpty() ? contaIds.get(0) : null, "liberacao_id", lid[0]);
    }

    static String msgRepetida(Conexao con, Map<String, Object> chaveNota) {
        Map<String, Object> ja = jaLancada(con, chaveNota);
        String quando = ja != null ? " em " + EstoqueBase.br(Py.str(ja.get("data"))) : "";
        return "Esta nota já foi lançada" + quando + ". Para lançar de novo, exclua as entradas dela antes.";
    }

    /** Guarda a escolha feita para o código do fornecedor para a próxima nota. Sem commit. */
    static void lembrar(Conexao con, String cnpj, Map<String, Object> ln, Long itemId, Double qtd) {
        if (Boolean.FALSE.equals(ln.get("lembrar"))) return;
        String desc = norm(ln.get("descricao"));
        String cod = Py.s(ln.get("codigo")).strip();
        if (cod.isEmpty()) cod = !desc.isEmpty() ? "~" + corta(desc, 80) : "";
        if (cod.isEmpty()) return;
        double qn = Py.num(ln.get("qtd_nf"));
        double fator = (qtd != null && qtd != 0 && qn > 0) ? Py.round(qtd / qn, 6) : 1.0;
        con.execute("INSERT INTO estoque_nf_mapa (cnpj, cod_forn, descricao, item_id, fator, atualizado_em) VALUES (?,?,?,?,?,?) "
                + "ON CONFLICT(cnpj, cod_forn) DO UPDATE SET descricao=excluded.descricao, item_id=excluded.item_id, fator=excluded.fator, "
                + "atualizado_em=excluded.atualizado_em", cnpj, cod, corta(desc, 200), itemId, fator, agora());
    }
}
