package br.com.lumeris.erp.fiscal;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Params;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.fin.Projetos;
import br.com.lumeris.erp.fin.Tabelas;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;

import static br.com.lumeris.erp.base.Py.map;
import static br.com.lumeris.erp.base.Py.num;
import static br.com.lumeris.erp.fiscal.FiscalRegras.ABERTAS;
import static br.com.lumeris.erp.fiscal.FiscalRegras.EMITIDAS;
import static br.com.lumeris.erp.fiscal.FiscalRegras.EMPRESAS;
import static br.com.lumeris.erp.fiscal.FiscalRegras.STATUS;
import static br.com.lumeris.erp.fiscal.FiscalRegras.soDigitos;

/** fiscal.py: notas emitidas (validar, salvar, emitir, registrar, cancelar), estoque e projetos, painel, opções e planilhas. */
public final class Fiscal {
    private Fiscal() {}

    static final DateTimeFormatter DMY = DateTimeFormatter.ofPattern("dd/MM/yyyy");

    static List<String> mais(List<String> a, String... b) {
        List<String> l = new ArrayList<>(a);
        l.addAll(List.of(b));
        return l;
    }

    static String brl(Object x) {
        return "R$ " + Danfe.num(num(x), 2);
    }

    static Object centroVenda(Conexao con, String emp) {
        String nome = "ILUMINAR".equals(emp) ? FiscalRegras.CENTRO_VENDA : FiscalRegras.CENTRO_VENDA + " – " + F.title(emp);
        Row r = con.execute("SELECT id FROM estoque_centros WHERE nome=?", nome).fetchone();
        if (r != null) return r.get("id");
        return Db.comTrava(() -> {
            Object cid = con.execute("INSERT INTO estoque_centros (nome, codigo_dre, empresa) VALUES (?,?,?)", nome, 15L, emp).lastrowid;
            con.commit();
            return cid;
        });
    }

    static List<Object> baixarEstoque(Conexao con, Map<String, Object> n, Object numero, LocalDate data) {
        String alvo = Ganchos.estoqueProjTabs.contains(n.get("vinc_tab")) && Py.truthy(n.get("vinc_ref"))
                ? n.get("vinc_tab") + ":" + n.get("vinc_ref") : "centro:" + centroVenda(con, Py.str(n.get("empresa")));
        List<Object> ids = new ArrayList<>();
        for (Map<String, Object> i : F.lm(n.get("itens"))) {
            String iid = Py.s(i.get("item_id"));
            if (!iid.isEmpty() && iid.chars().allMatch(Character::isDigit) && num(i.get("qtd")) > 0) {
                Object id = Ganchos.estoqueSalvarSaida.apply(con, map("item_id", Long.parseLong(iid), "qtd", i.get("qtd"), "data", data.toString(),
                        "destino", alvo, "destino_texto", ("Venda NF-e " + Py.str(numero) + " · " + Py.s(F.m(n, "tomador").get("nome"))).strip(),
                        "obs", "NF-e " + Py.str(numero), "quem", "Fiscal"));
                if (id != null) ids.add(id);          // sem o Estoque ligado (gancho padrão) não há saída
            }
        }
        if (!ids.isEmpty()) {
            Db.comTrava(() -> {
                con.execute("UPDATE fiscal_notas SET servico=? WHERE id=?", F.js(F.junta(F.m(n, "servico"), map("saidas_estoque", ids))), n.get("id"));
                con.commit();
            });
            FiscalCadastros.evento(con, n.get("id"), null, "estoque", "Baixa no estoque: " + ids.size() + " produto(s).");
        }
        return ids;
    }

    // ------------------------------------------------------------------ validar
    public static Map<String, Object> validar(Conexao con, Map<String, Object> nota) {
        List<String> erros = new ArrayList<>(), avisos = new ArrayList<>();
        String emp = Py.normEmpresa(nota.get("empresa"), "ILUMINAR");
        Map<String, Object> cfg = FiscalCadastros.empresaCfg(con, emp);
        Object tipo = nota.get("tipo");
        String serv = "NFE".equals(tipo) ? "nfe" : "nfse";
        for (String f : FiscalRegras.pendenciasEmpresa(cfg, serv)) erros.add("Configuração fiscal da " + F.title(emp) + ": falta " + f + ".");
        Map<String, Object> t = F.m(nota, "tomador");
        String doc = soDigitos(t.get("cpf_cnpj"));
        if (Py.s(t.get("nome")).strip().isEmpty()) erros.add("Tomador/destinatário: informe o nome.");
        if (doc.isEmpty()) erros.add("Tomador/destinatário: informe o CPF ou CNPJ.");
        else if (!FiscalRegras.docOk(doc)) erros.add("Tomador/destinatário: CPF/CNPJ inválido (confira os dígitos).");
        if (Py.truthy(t.get("email")) && !Py.str(t.get("email")).matches("[^@\\s]+@[^@\\s]+\\.[^@\\s]+"))
            avisos.add("E-mail do tomador parece inválido: a nota não chegará por e-mail.");
        boolean precisaEnd = "NFE".equals(tipo) || doc.length() == 14;
        if (precisaEnd) {
            String[][] ks = {{"logradouro", "endereço"}, {"numero", "número"}, {"bairro", "bairro"}, {"cep", "CEP"},
                    {"cod_municipio", "código IBGE do município"}, {"uf", "UF"}};
            for (String[] k : ks) if (Py.s(t.get(k[0])).strip().isEmpty()) ("NFE".equals(tipo) ? erros : avisos).add("Tomador: falta " + k[1] + ".");
        }
        if (Py.truthy(t.get("cep")) && soDigitos(t.get("cep")).length() != 8) erros.add("Tomador: CEP deve ter 8 dígitos.");
        if (Py.truthy(t.get("cod_municipio")) && soDigitos(t.get("cod_municipio")).length() != 7)
            erros.add("Tomador: código IBGE do município deve ter 7 dígitos.");
        Map<String, Object> v = FiscalRegras.calcular(nota, cfg, null);
        avisosReforma(cfg, v, avisos, erros);
        if ("NFE".equals(tipo)) {
            List<Map<String, Object>> itens = F.lm(nota.get("itens"));
            if (itens.isEmpty()) erros.add("Inclua pelo menos um produto.");
            boolean simples = "1".equals(cfg.get("crt"));
            boolean mesmaUf = Py.s(Py.or(t.get("uf"), cfg.get("uf"))).toUpperCase().equals(Py.s(cfg.get("uf")).toUpperCase());
            Map<String, Object> op = FiscalRegras.operacaoDaNota(nota, cfg);
            long tp = Py.toInt(op.get("tp"));
            String indIe = Py.s(Py.or(t.get("ind_ie"), "9"));
            if (Py.truthy(op.get("ref")) && soDigitos(F.m(nota, "servico").get("ref_chave")).length() != 44)
                erros.add(op.get("nome") + ": informe a chave de acesso (44 dígitos) da nota referenciada.");
            if ("1".equals(t.get("ind_ie")) && Py.s(t.get("ie")).strip().isEmpty()) erros.add("Destinatário contribuinte de ICMS: informe a inscrição estadual.");
            if (!mesmaUf && indIe.equals("9") && tp == 1 && !simples) {
                String uf = Py.s(t.get("uf")).toUpperCase();
                Map<String, Object> du = FiscalRegras.difalUf(cfg, uf);
                if (!Py.truthy(du.get("confirmada")))
                    erros.add("Venda a consumidor final de " + uf + ": há DIFAL do ICMS para " + uf + " (EC 87/2015). Confirme a alíquota interna "
                            + "de " + uf + " (sugestão " + F.g(num(du.get("interna"))) + "% + FCP " + F.g(num(du.get("fcp"))) + "%) em Configuração fiscal › NF-e › DIFAL.");
                else if (Py.truthy(v.get("difal")) || Py.truthy(v.get("difal_fcp")))
                    avisos.add("DIFAL para " + uf + ": ICMS " + brl(v.get("difal")) + " + FCP " + brl(v.get("difal_fcp")) + " — pague a GNRE "
                            + "(a mercadoria deve circular com a guia paga, salvo inscrição no estado de destino).");
            } else if (simples && !mesmaUf && indIe.equals("9") && tp == 1) {
                avisos.add("Simples Nacional vendendo a consumidor de " + Py.s(t.get("uf")).toUpperCase() + ": confira com a contabilidade o "
                        + "DIFAL do destino (o sistema não calcula para o Simples).");
            }
            int k = 0;
            for (Map<String, Object> i : itens) {
                k++;
                String p = "Produto " + k;
                if (Py.s(i.get("descricao")).strip().isEmpty()) erros.add(p + ": informe a descrição.");
                if (soDigitos(i.get("ncm")).length() != 8) erros.add(p + ": NCM deve ter 8 dígitos.");
                String cf = soDigitos(i.get("cfop"));
                if (cf.length() != 4) erros.add(p + ": CFOP deve ter 4 dígitos.");
                else if (tp == 1 && "123".indexOf(cf.charAt(0)) >= 0)
                    erros.add(p + ": CFOP " + cf + " é de entrada, mas a operação " + op.get("nome") + " é de saída.");
                else if (tp == 0 && "567".indexOf(cf.charAt(0)) >= 0)
                    erros.add(p + ": CFOP " + cf + " é de saída, mas a operação " + op.get("nome") + " é de entrada.");
                else if ("1256".indexOf(cf.charAt(0)) >= 0 && ("15".indexOf(cf.charAt(0)) >= 0) != mesmaUf)
                    erros.add(p + ": CFOP " + cf + " é de operação " + ("15".indexOf(cf.charAt(0)) >= 0 ? "dentro" : "fora") + " do estado, mas o destino é "
                            + (mesmaUf ? "o mesmo" : "outro") + " estado.");
                String cst = soDigitos(i.get("cst"));
                if (simples && cst.length() != 3) erros.add(p + ": empresa do Simples usa CSOSN (3 dígitos, ex.: 102).");
                if (F.lista("60", "500").contains(cst) && !indIe.equals("9")) {
                    Object[] st = FiscalProdutos.comStRetido(con, i);
                    if (st[1] == null) avisos.add(p + ": ICMS-ST retido vai zerado — a nota de compra deste produto não informa o ST retido.");
                }
                if (simples && cst.equals("101") && indIe.equals("9"))
                    avisos.add(p + ": cliente não contribuinte do ICMS — sai como CSOSN 102, sem crédito (a SEFAZ não aceita 101 nesse caso).");
                else if (simples && cst.equals("101") && num(i.get("p_cred_sn")) <= 0 && num(cfg.get("nfe_p_cred_sn")) <= 0)
                    erros.add(p + ": CSOSN 101 precisa do % de crédito do Simples — preencha em Configuração fiscal > NF-e da " + F.title(emp) + ".");
                if (!simples && cst.length() != 2) erros.add(p + ": empresa do regime normal usa CST do ICMS (2 dígitos, ex.: 00).");
                if (num(i.get("qtd")) <= 0 || num(i.get("v_unit")) <= 0) erros.add(p + ": quantidade e valor unitário devem ser maiores que zero.");
                if (!simples && FiscalProdutos.CST_COM_ALIQ.contains(cst) && !mesmaUf && tp == 1) {
                    double esperada = FiscalProdutos.aliqIcmsOperacao(18L, cfg.get("uf"), t.get("uf"), i.get("origem"));
                    if (Math.abs(num(i.get("aliq_icms")) - esperada) > 0.001)
                        erros.add(p + ": venda de " + Py.s(Py.or(cfg.get("uf"), "SP")).toUpperCase() + " para " + Py.s(t.get("uf")).toUpperCase() + " usa ICMS de "
                                + F.g(esperada) + "% (alíquota interestadual" + (esperada == 4 ? ", mercadoria importada" : "") + "), não "
                                + F.g(num(i.get("aliq_icms"))) + "%.");
                }
                Map<String, Object> rr = FiscalProdutos.regraDoItem(con, i.get("item_id"), emp, cfg);
                if (rr != null && !Py.asList(rr.get("pendencias")).isEmpty()) {
                    List<String> pend = new ArrayList<>();
                    for (Object x : Py.asList(rr.get("pendencias"))) pend.add(Py.str(x));
                    erros.add(p + " (" + F.corta(Py.s(i.get("descricao")).strip(), 40) + "): sem regra fiscal completa da " + F.title(emp) + " — falta "
                            + String.join(", ", pend) + ". Complete no cadastro do produto.");
                } else if (rr != null && !rr.isEmpty()) {
                    Map<String, Object> rv = F.m(rr, "valores");
                    List<String> dif = new ArrayList<>();
                    String[][] cmp = {{"ncm", "NCM"}, {"cst", "CST/CSOSN"}, {"cest", "CEST"}};
                    for (String[] c : cmp)
                        if (!soDigitos(rv.get(c[0])).isEmpty() && !soDigitos(i.get(c[0])).equals(soDigitos(rv.get(c[0])))) dif.add(c[1]);
                    if (!dif.isEmpty()) avisos.add(p + ": " + String.join(", ", dif) + " desta nota diferente do cadastro do produto. Confira.");
                }
                if (soDigitos(i.get("ncm")).startsWith("854143") && !F.lista("40", "41", "300", "400").contains(cst))
                    avisos.add(p + ": módulo fotovoltaico (NCM 8541.43) costuma ter isenção de ICMS (Conv. ICMS 101/97). Confira o CST com a contabilidade.");
            }
            List<Map<String, Object>> parc = F.lm(F.m(nota, "servico").get("parcelas"));
            if (!parc.isEmpty()) {
                boolean ruim = false;
                for (Map<String, Object> x : parc) if (Py.parseDate(x.get("vencimento")) == null || num(x.get("valor")) <= 0) ruim = true;
                if (ruim) erros.add("Parcelas: informe o vencimento e o valor de cada uma.");
                else if (Math.abs(num(v.get("parcelas")) - num(v.get("total"))) > 0.009)
                    erros.add("Parcelas somam R$ " + Py.fmt(num(v.get("parcelas")), 2) + ", diferente do total da nota (R$ " + Py.fmt(num(v.get("total")), 2) + ").");
            }
        } else {
            Map<String, Object> s = F.m(nota, "servico");
            if (Py.s(s.get("descricao")).strip().isEmpty()) erros.add("Descreva o serviço prestado.");
            if (num(s.get("valor")) <= 0) erros.add("Informe o valor do serviço.");
            boolean temRet = false;
            for (Object x : F.m(s, "retencoes").values()) if (!F.vazio(x) && num(x) != 0) temRet = true;
            if ("1".equals(cfg.get("crt")) && temRet)
                avisos.add("Empresa do Simples Nacional normalmente não sofre retenção de PIS/COFINS/CSLL/IR. Confira antes de emitir.");
            if ("1".equals(cfg.get("crt")) && num(v.get("aliq_iss")) <= 0)
                avisos.add("Simples Nacional: informe a alíquota efetiva de ISS do mês (faixa do DAS), se a prefeitura pedir.");
            if ("1".equals(cfg.get("crt")) && "nacional".equals(Py.or(nota.get("padrao"), cfg.get("nfse_padrao"))) && num(cfg.get("nfse_p_tot_trib_sn")) <= 0)
                erros.add("Simples Nacional: preencha o “% total de tributos do Simples” (alíquota efetiva do DAS) em "
                        + "Configuração fiscal › NFS-e da " + F.title(emp) + " — a NFS-e Nacional exige.");
            if (!"1".equals(cfg.get("crt")) && F.m(cfg, "retencoes").isEmpty() && temRet)
                avisos.add("Esta nota tem retenção federal, mas a empresa está configurada sem retenção. Confira antes de emitir.");
        }
        conferirTabelasOficiais(nota, cfg, v, avisos);
        Map<String, Object> integ = FiscalCadastros.integracao(con, emp, serv);
        Map<String, Object> cert = FiscalCadastros.certificado(con, emp);
        if (integ != null && Py.truthy(integ.get("ativo"))
                && Py.asList(F.m(FiscalRegras.PROVEDORES, Py.str(integ.get("provedor"))).get("precisa")).contains("certificado")) {
            if (cert == null || cert.isEmpty()) erros.add("Falta o certificado A1 da empresa.");
            else if ("vencido".equals(cert.get("situacao"))) erros.add("O certificado A1 da empresa está vencido.");
        }
        boolean ligada = integ != null && Py.truthy(integ.get("ativo")) && !F.lista("manual", "xml").contains(integ.get("provedor"));
        if (ligada && "homologacao".equals(integ.get("ambiente"))) avisos.add("Ambiente de HOMOLOGAÇÃO (teste): a nota não tem valor fiscal.");
        List<String> confirmar = conferirRepeticao(con, nota, emp, doc, v, erros);
        if ("NFE".equals(tipo) && !Py.truthy(nota.get("vinc_tab"))) {
            String proj = projetoDoCliente(con, doc, t.get("nome"));
            if (proj != null)
                confirmar.add("Este cliente tem o projeto " + proj + ". Se a venda é desse projeto, ESCOLHA O PROJETO na nota: sem ele, "
                        + "a venda entra na DRE como venda de mercadorias (linha 64) e soma de novo com a receita do projeto.");
        }
        avisos.addAll(confirmar);
        Map<String, Object> envio = map("ligada", ligada, "ambiente", ligada ? integ.get("ambiente") : null,
                "destino", ligada ? F.m(FiscalRegras.PROVEDORES, Py.str(integ.get("provedor"))).get("nome") : null);
        return map("erros", erros, "avisos", avisos, "valores", v, "pode_emitir", erros.isEmpty(), "confirmar", confirmar, "envio", envio);
    }

    static void conferirTabelasOficiais(Map<String, Object> nota, Map<String, Object> cfg, Map<String, Object> v, List<String> avisos) {
        Map<String, Object> fz = F.m(F.m(nota, "servico"), "fiscal");
        java.util.Set<String> vistos = new java.util.HashSet<>();
        if ("NFE".equals(nota.get("tipo"))) {
            int n = 0;
            for (Map<String, Object> i : F.lm(nota.get("itens"))) {
                n++;
                for (String p : FiscalTabelas.problemas(Py.or(i.get("ibs_cst"), fz.get("ibs_cst")), Py.or(i.get("cclasstrib"), fz.get("cclasstrib")),
                        null, i.get("ncm"), null, "NF-e"))
                    if (vistos.add(p)) avisos.add("Produto " + n + ": " + p);
            }
        } else {
            for (String p : FiscalTabelas.problemas(fz.get("ibs_cst"), fz.get("cclasstrib"), null, null, fz.get("nbs"), "NFS-e")) avisos.add("Serviço: " + p);
        }
        try {
            avisos.addAll(FiscalTabelas.conferir(nota, cfg, v, null));
        } catch (Exception e) {
            avisos.add("Calculadora oficial da Receita: não consegui conferir (" + F.corta(String.valueOf(e.getMessage()), 120) + ").");
        }
    }

    static void avisosReforma(Map<String, Object> cfg, Map<String, Object> v, List<String> avisos, List<String> erros) {
        Map<String, Object> a = FiscalRegras.aliquotasIbsCbs(cfg, null);
        if (Py.truthy(a.get("teste"))) return;
        if (Py.truthy(a.get("futuro")))
            avisos.add(a.get("ano") + ": o IBS sobe a partir de 2029 e o sistema ainda usa as alíquotas de 2027–2028. Confira com a "
                    + "contabilidade antes de emitir.");
        if (Py.truthy(a.get("cobrado"))) {
            if (Py.truthy(a.get("provisoria")))
                avisos.add("CBS de " + F.g(num(a.get("cbs"))) + "% é PROVISÓRIA (o Senado fixa a alíquota de 2027 até 15/12/2026). Quando sair a "
                        + "resolução, informe em Configuração fiscal › Reforma tributária.");
            avisos.add("Imposto por fora: o cliente paga " + brl(v.get("total")) + " = valor " + brl(v.containsKey("vnf") ? v.get("vnf") : v.get("valor_servicos"))
                    + " + CBS " + brl(v.get("cbs")) + " + IBS " + brl(v.get("ibs")) + ".");
        } else if (Py.truthy(a.get("simples_das")) && num(a.get("sn_cbs")) <= 0) {
            boolean nfe = v.get("total_produtos") != null;
            (nfe ? erros : avisos).add("Simples Nacional em 2027: preencha as alíquotas efetivas de CBS e IBS do DAS (informadas pela contabilidade) em "
                    + "Configuração fiscal › Reforma tributária" + (nfe ? " — a NF-e leva a composição do DAS (NT 2026.005)." : "."));
        }
    }

    static String projetoDoCliente(Conexao con, String doc, Object nome) {
        Map<String, List<Map<String, Object>>> data = new LinkedHashMap<>();
        for (String t : F.lista("instalacao", "manutencao")) {
            List<Map<String, Object>> l = new ArrayList<>();
            for (Row r : con.execute("SELECT id_projeto, cliente FROM " + t)) l.add(new LinkedHashMap<>(r));
            data.put(t, l);
        }
        return Ganchos.dreProjetoDoCliente.achar(data, doc, nome);
    }

    public static final int DIAS_DUPLICIDADE = 60;
    public static final Map<String, String> TIPOS_NOTA = Map.of("NFSE", "NFS-e", "NFE", "NF-e");
    static final List<String> TABS_PROJETO = F.lista("instalacao", "manutencao", "continua", "seguros");

    static boolean digitos(Object x) {
        String s = Py.s(x);
        return !s.isEmpty() && s.chars().allMatch(Character::isDigit);
    }

    static List<String> conferirRepeticao(Conexao con, Map<String, Object> nota, String emp, String doc, Map<String, Object> v, List<String> erros) {
        List<String> out = new ArrayList<>();
        long nid = digitos(nota.get("id")) ? Long.parseLong(Py.s(nota.get("id"))) : 0;
        double total = Py.round(num(v.get("total")), 2);
        String corte = LocalDate.now().minusDays(DIAS_DUPLICIDADE).toString();
        if (!doc.isEmpty() && total > 0) {
            for (Row r : con.execute("SELECT * FROM fiscal_notas WHERE empresa=? AND id<>? AND status IN ('pronta','enviada','autorizada','emitida_fora') "
                    + "AND substr(COALESCE(data_emissao, criado_em),1,10)>=?", emp, nid, corte)) {
                Map<String, Object> o = notaRow(r);
                if (soDigitos(F.m(o, "tomador").get("cpf_cnpj")).equals(doc) && Math.abs(Py.round(num(F.m(o, "valores").get("total")), 2) - total) < 0.005) {
                    LocalDate quando = Py.parseDate(Py.or(o.get("data_emissao"), o.get("criado_em")));
                    String rs = Danfe.num(total, 2);
                    out.add("Possível duplicidade: já existe a " + TIPOS_NOTA.getOrDefault(Py.str(o.get("tipo")), Py.str(o.get("tipo"))) + " "
                            + (Py.truthy(o.get("numero")) ? "nº " + o.get("numero") : "(sem número)") + " de " + (quando == null ? "None" : quando.format(DMY))
                            + " (" + Py.str(Py.or(STATUS.get(Py.str(o.get("status"))), o.get("status"))).toLowerCase() + ") para este cliente com o mesmo valor (R$ " + rs + ").");
                }
            }
        }
        Object tab = nota.get("vinc_tab"), ref = nota.get("vinc_ref");
        if (TABS_PROJETO.contains(tab) && digitos(ref)) {
            long rid = Long.parseLong(Py.s(ref));
            Row r0 = con.execute("SELECT * FROM " + tab + " WHERE id=?", rid).fetchone();
            if (r0 != null) {
                Map<String, Object> r = new LinkedHashMap<>(r0);
                String empProj = Py.normEmpresa(r.get("empresa"), "ILUMINAR");
                if (!empProj.equals(emp))
                    erros.add("O projeto escolhido é da " + F.title(empProj) + ", mas a nota está saindo pela " + F.title(emp) + ". Troque o modelo ou o projeto.");
                List<Row> outras = con.execute("SELECT numero, status FROM fiscal_notas WHERE vinc_tab=? AND vinc_ref=? AND id<>? "
                        + "AND status IN ('pronta','enviada','autorizada','emitida_fora')", tab, rid, nid).fetchall();
                if (!outras.isEmpty()) {
                    List<String> l = new ArrayList<>();
                    for (Row x : outras) l.add(Py.truthy(x.get("numero")) ? "nº " + x.get("numero")
                            : Py.str(Py.or(STATUS.get(Py.str(x.get("status"))), x.get("status"))).toLowerCase());
                    out.add("Este projeto já tem nota no sistema (" + String.join(", ", l) + "). Confira se não é a mesma.");
                } else if (!"seguros".equals(tab) && Projetos.nfEmitida(Py.str(tab), r)) {
                    out.add("Este projeto já está marcado com NF emitida no cadastro. Confira se não é a mesma nota.");
                }
            }
        }
        return out;
    }

    // ------------------------------------------------------------------ notas emitidas
    static Map<String, Object> notaRow(Row r) {
        Map<String, Object> d = new LinkedHashMap<>(r);
        for (String k : F.lista("tomador", "servico", "itens", "valores"))
            d.put(k, F.jl(d.get(k), k.equals("itens") ? new ArrayList<>() : new LinkedHashMap<>()));
        d.put("status_rotulo", Py.or(STATUS.get(Py.str(d.get("status"))), d.get("status")));
        return d;
    }

    public static List<Map<String, Object>> notas(Conexao con, Map<String, ?> filtros) {
        Map<String, ?> f = filtros == null ? Map.of() : filtros;
        StringBuilder sql = new StringBuilder("SELECT * FROM fiscal_notas WHERE 1=1");
        List<Object> a = new ArrayList<>();
        for (String k : F.lista("empresa", "tipo", "status"))
            if (Py.truthy(f.get(k))) {
                sql.append(" AND ").append(k).append("=?");
                a.add(f.get(k));
            }
        if (Py.truthy(f.get("mes"))) {
            sql.append(" AND substr(COALESCE(data_emissao, criado_em),1,7)=?");
            a.add(f.get("mes"));
        }
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.executeL(sql + " ORDER BY COALESCE(data_emissao, criado_em) DESC, id DESC", a)) out.add(notaRow(r));
        return out;
    }

    public static Map<String, Object> nota(Conexao con, Object nid) {
        Row r = con.execute("SELECT * FROM fiscal_notas WHERE id=?", nid).fetchone();
        if (r == null) throw new NoSuchElementException("Nota não encontrada.");
        Map<String, Object> d = notaRow(r);
        List<Map<String, Object>> ev = new ArrayList<>();
        for (Row e : con.execute("SELECT * FROM fiscal_eventos WHERE nota_id=? ORDER BY id DESC", nid)) ev.add(new LinkedHashMap<>(e));
        d.put("eventos", ev);
        return d;
    }

    /** {bytes, nome} */
    public static Object[] pdfEmitida(Conexao con, Object nid) {
        Map<String, Object> n = nota(con, nid);
        String nome = FiscalRecebidas.nomeArquivo(n.get("data_emissao"), n.get("numero"), F.m(n, "tomador").get("nome"), "pdf");
        if (F.existe(n.get("xml_path"))) {
            String xml = F.lerTexto(Path.of(Py.str(n.get("xml_path"))));
            boolean canc = "cancelada".equals(n.get("status"));
            byte[] pdf = "NFSE".equals(n.get("tipo")) ? Danfse.gerar(xml, canc, n.get("empresa")) : Danfe.gerar(xml, canc, n.get("empresa"));
            return new Object[]{pdf, nome};
        }
        if (F.existe(n.get("pdf_path"))) {
            try {
                return new Object[]{Files.readAllBytes(Path.of(Py.str(n.get("pdf_path")))), nome};
            } catch (java.io.IOException e) {
                throw new java.io.UncheckedIOException(e);
            }
        }
        throw new IllegalArgumentException("Esta nota não tem XML nem PDF no sistema. Anexe o PDF em “Registrar emitida” ou baixe no site da nota.");
    }

    public static Object salvarNota(Conexao con, Map<String, Object> d0, Object nid) {
        Map<String, Object> d = d0 == null ? map() : d0;
        String emp = Py.normEmpresa(d.get("empresa"), "ILUMINAR");
        String tipo = "NFE".equals(d.get("tipo")) ? "NFE" : "NFSE";
        Map<String, Object> cfg = FiscalCadastros.empresaCfg(con, emp);
        if (nid != null) {
            Map<String, Object> atual = nota(con, nid);
            if (mais(EMITIDAS, "enviada", "cancelada").contains(atual.get("status")))
                throw new IllegalArgumentException("Nota já emitida/enviada não pode ser alterada. Para corrigir, cancele e emita outra (ou carta de correção na NF-e).");
        }
        String padrao = tipo.equals("NFE") ? "sefaz" : Py.s(Py.or(cfg.get("nfse_padrao"), "municipal"));
        if (tipo.equals("NFE")) {
            Map<String, Object> s0 = F.m(d, "servico");
            Map<String, Object> s = F.copia(s0);
            s.put("frete", d.containsKey("frete") ? d.get("frete") : s0.get("frete"));
            s.put("desconto_nfe", d.containsKey("desconto") ? d.get("desconto") : s0.get("desconto_nfe"));
            s.put("natureza", d.containsKey("natureza") ? d.get("natureza") : s0.get("natureza"));
            d = F.junta(d, map("servico", s));
        }
        Map<String, Object> v = FiscalRegras.calcular(F.junta(d, map("tipo", tipo)), cfg, null);
        LocalDate comp = Py.parseDate(d.get("competencia"));
        String info = Py.s(d.get("info_adicional")).strip();
        Object[] vals = {emp, tipo, padrao, F.js(Py.or(d.get("tomador"), map())), F.js(Py.or(d.get("servico"), map())), F.js(Py.or(d.get("itens"), new ArrayList<>())),
                F.js(v), Py.truthy(d.get("vinc_tab")) ? d.get("vinc_tab") : null, digitos(d.get("vinc_ref")) ? Long.parseLong(Py.s(d.get("vinc_ref"))) : null,
                info.isEmpty() ? null : info, comp != null ? comp.toString() : null};
        final Map<String, Object> dF = d;
        Object id = Db.comTrava(() -> {
            Object nidF = nid;
            if (nid != null) {
                List<Object> a = new ArrayList<>(java.util.Arrays.asList(vals));
                a.add(F.agora());
                a.add(nid);
                a.addAll(ABERTAS);
                if (con.executeL("UPDATE fiscal_notas SET empresa=?, tipo=?, padrao=?, tomador=?, servico=?, itens=?, valores=?, vinc_tab=?, vinc_ref=?, "
                        + "info_adicional=?, competencia=?, status='rascunho', atualizado_em=? WHERE id=? AND status IN (?,?,?)", a).rowcount != 1) {
                    con.rollback();
                    throw new IllegalArgumentException("Nota já emitida/enviada não pode ser alterada. Para corrigir, cancele e emita outra (ou carta de correção na NF-e).");
                }
            } else {
                List<Object> a = new ArrayList<>(java.util.Arrays.asList(vals));
                a.add(F.agora());
                a.add(F.agora());
                nidF = con.executeL("INSERT INTO fiscal_notas (empresa, tipo, padrao, tomador, servico, itens, valores, vinc_tab, vinc_ref, info_adicional, "
                        + "competencia, status, criado_em, atualizado_em) VALUES (?,?,?,?,?,?,?,?,?,?,?, 'rascunho', ?, ?)", a).lastrowid;
            }
            con.commit();
            return nidF;
        });
        FiscalCadastros.guardarTomador(con, F.m(dF, "tomador"));
        if (tipo.equals("NFE")) FiscalCadastros.lembrarProdutos(con, F.lm(dF.get("itens")), emp);
        return id;
    }

    static long mudarStatus(Conexao con, Object nid, String status, List<String> de, Map<String, Object> campos) {
        Map<String, Object> c = campos == null ? Map.of() : campos;
        StringBuilder sets = new StringBuilder();
        List<Object> args = new ArrayList<>();
        args.add(status);
        for (Map.Entry<String, Object> e : c.entrySet()) {
            sets.append(", ").append(e.getKey()).append("=?");
            args.add(e.getValue());
        }
        args.add(F.agora());
        args.add(nid);
        String filtro = "";
        if (de != null && !de.isEmpty()) {
            filtro = " AND status IN (" + String.join(",", java.util.Collections.nCopies(de.size(), "?")) + ")";
            args.addAll(de);
        }
        String sql = "UPDATE fiscal_notas SET status=?" + sets + ", atualizado_em=? WHERE id=?" + filtro;
        return Db.comTrava(() -> {
            long n = con.executeL(sql, args).rowcount;
            con.commit();
            return n;
        });
    }

    static Map<String, Object> so(Map<String, Object> r, String... ks) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (String k : ks) if (r.containsKey(k)) m.put(k, r.get(k));
        return m;
    }

    public static Map<String, Object> emitir(Conexao con, Object nid, boolean confirmado) {
        Map<String, Object> n = nota(con, nid);
        if (EMITIDAS.contains(n.get("status"))) throw new IllegalArgumentException("Esta nota já foi emitida.");
        Map<String, Object> val = validar(con, n);
        @SuppressWarnings("unchecked") List<String> erros = (List<String>) val.get("erros");
        @SuppressWarnings("unchecked") List<String> conf = (List<String>) val.get("confirmar");
        if (!Py.truthy(val.get("pode_emitir"))) throw new IllegalArgumentException("Corrija antes de emitir: " + String.join(" ", erros.subList(0, Math.min(4, erros.size()))));
        if (!conf.isEmpty() && !confirmado)
            throw new IllegalArgumentException("Confira antes de emitir: " + String.join(" ", conf) + " Se for outra nota, confirme na tela de conferência.");
        String serv = "NFE".equals(n.get("tipo")) ? "nfe" : "nfse";
        if (!val.get("valores").equals(F.m(n, "valores"))) {
            Db.comTrava(() -> {
                List<Object> a = new ArrayList<>(F.lista(F.js(val.get("valores")), nid));
                a.addAll(ABERTAS);
                con.executeL("UPDATE fiscal_notas SET valores=? WHERE id=? AND status IN (?,?,?)", a);
                con.commit();
            });
            n.put("valores", val.get("valores"));
        }
        FiscalProvedores.Adaptador ad = FiscalProvedores.adaptador(con, Py.str(n.get("empresa")), serv);
        if (ad == null) {
            if (mudarStatus(con, nid, "pronta", ABERTAS, null) == 0) throw new IllegalArgumentException("Esta nota já foi emitida ou enviada.");
            FiscalCadastros.evento(con, nid, null, "validada", "Nota conferida e pronta. Sem integração ativa: emita no site e registre como emitida.");
            return map("status", "pronta", "mensagem", "Nota pronta e conferida. Como ainda não há integração ativa, emita no site "
                    + (serv.equals("nfe") ? "da SEFAZ / emissor de NF-e" : "municipal".equals(n.get("padrao")) ? "da Prefeitura de Sorocaba" : "do Emissor Nacional")
                    + " e depois use “Registrar emitida”.");
        }
        if (mudarStatus(con, nid, "enviada", ABERTAS, null) == 0) throw new IllegalArgumentException("Esta nota já está sendo enviada ou já foi emitida.");
        Map<String, Object> r;
        try {
            r = ad.emitir(n);
        } catch (RuntimeException e) {
            mudarStatus(con, nid, Py.str(n.get("status")), F.lista("enviada"), null);
            throw e;
        }
        r = new LinkedHashMap<>(r);
        mudarStatus(con, nid, Py.s(Py.or(r.get("status"), "enviada")), null,
                so(r, "numero", "chave", "protocolo", "retorno", "xml_path", "pdf_path", "data_emissao", "codigo_verificacao", "link"));
        FiscalCadastros.evento(con, nid, null, "enviada", Py.s(Py.or(r.get("retorno"), "Enviada ao provedor.")));
        if ("autorizada".equals(r.get("status"))) posAutorizacao(con, nid);
        if ("autorizada".equals(r.get("status")) && !Py.truthy(r.get("mensagem")))
            r.put("mensagem", "Autorizada: nº " + Py.str(r.get("numero")) + (Py.truthy(r.get("protocolo")) ? ", protocolo " + r.get("protocolo") : "")
                    + ". Baixe o PDF na nota para enviar ao cliente.");
        else if ("rejeitada".equals(r.get("status"))) {
            boolean den = Py.s(r.get("retorno")).startsWith("DENEGADA");
            r.put("mensagem", "A nota NÃO foi autorizada. " + Py.s(r.get("retorno"))
                    + (den ? " O nº " + Py.str(r.get("numero")) + " fica registrado como denegado na SEFAZ." : " Corrija e emita de novo — o mesmo número é reaproveitado."));
        }
        return r;
    }

    public static Map<String, Object> consultar(Conexao con, Object nid) {
        Map<String, Object> n = nota(con, nid);
        String serv = "NFE".equals(n.get("tipo")) ? "nfe" : "nfse";
        FiscalProvedores.Adaptador ad = FiscalProvedores.adaptador(con, Py.str(n.get("empresa")), serv);
        if (ad == null) throw new IllegalArgumentException("Esta empresa não tem a emissão ligada: confira a nota no site onde ela foi emitida.");
        if (mais(ABERTAS, "enviada").contains(n.get("status"))) {
            if (!Py.truthy(F.m(n, "servico").get("tentativa"))) return map("mensagem", "Esta nota não tem envio pendente: pode conferir e emitir normalmente.");
            Map<String, Object> r = ad.recuperar(n);
            if (r == null || r.isEmpty())
                return map("mensagem", "A nota anterior NÃO chegou à " + (serv.equals("nfe") ? "SEFAZ" : "prefeitura/Sistema Nacional") + ": pode emitir de novo com segurança.");
            mudarStatus(con, nid, "autorizada", null, so(r, "numero", "chave", "protocolo", "retorno", "xml_path", "data_emissao", "link"));
            FiscalCadastros.evento(con, nid, null, "enviada", Py.str(r.get("retorno")));
            posAutorizacao(con, nid);
            return map("mensagem", "A nota já estava autorizada: nº " + Py.str(r.get("numero")) + ". Registrada no sistema — não emita de novo.", "status", "autorizada");
        }
        if ("autorizada".equals(n.get("status")) && Py.truthy(n.get("chave"))) {
            Map<String, Object> r = ad.consultar(n);
            if (serv.equals("nfe")) {
                String txt = switch (Py.str(r.get("cStat"))) {
                    case "100", "150" -> "autorizada";
                    case "101" -> "CANCELADA";
                    case "110" -> "DENEGADA";
                    default -> "";
                };
                return map("mensagem", "SEFAZ: " + Py.str(r.get("cStat")) + " – " + Py.str(r.get("motivo")) + (txt.isEmpty() ? "" : " (nota " + txt + " lá)."));
            }
            return map("mensagem", "Sistema Nacional: " + Py.s(r.get("retorno")));
        }
        return map("mensagem", "Nota " + Py.str(n.get("status_rotulo")).toLowerCase() + ": nada a consultar.");
    }

    public static Map<String, Object> registrarEmitida(Conexao con, Object nid, Map<String, Object> d) {
        Map<String, Object> n = nota(con, nid);
        String numero = Py.s(d.get("numero")).strip();
        LocalDate data = Py.parseDate(d.get("data_emissao"));
        if (numero.isEmpty() || data == null) throw new IllegalArgumentException("Informe o número e a data de emissão da nota.");
        Map<String, Object> campos = new LinkedHashMap<>();
        campos.put("numero", numero);
        campos.put("data_emissao", data.toString());
        String cv = Py.s(d.get("codigo_verificacao")).strip(), lk = Py.s(d.get("link")).strip(), ch = soDigitos(d.get("chave"));
        campos.put("codigo_verificacao", cv.isEmpty() ? null : cv);
        campos.put("chave", ch.isEmpty() ? null : ch);
        campos.put("link", lk.isEmpty() ? null : lk);
        if (data.getYear() != LocalDate.now().getYear() || data.getYear() >= 2027)
            campos.put("valores", F.js(FiscalRegras.calcular(n, FiscalCadastros.empresaCfg(con, n.get("empresa")), data)));
        for (String k : F.lista("pdf", "xml")) {
            if (Py.truthy(d.get(k + "_base64"))) {
                Path p = FiscalCadastros.dir("emitidas", Py.str(n.get("empresa")).toLowerCase())
                        .resolve(data.toString().substring(0, 7) + "_" + Py.str(n.get("tipo")).toLowerCase() + "_" + numero.replaceAll("[^0-9A-Za-z]", "") + "." + k);
                F.gravar(p, Base64.getMimeDecoder().decode(Py.str(d.get(k + "_base64"))));
                campos.put(k + "_path", p.toString());
            }
        }
        if (mudarStatus(con, nid, "emitida_fora", mais(ABERTAS, "enviada"), campos) == 0)
            throw new IllegalArgumentException("Esta nota já foi registrada como emitida (ou foi cancelada).");
        FiscalCadastros.evento(con, nid, null, "emitida_fora", "Registrada como emitida no site: nº " + numero + " de " + data.format(DMY) + ".");
        boolean atualizar = !d.containsKey("atualizar_projeto") || Py.truthy(d.get("atualizar_projeto"));
        if (atualizar && Py.truthy(n.get("vinc_tab")) && Py.truthy(n.get("vinc_ref"))) marcarProjeto(con, n, numero);
        if (Py.truthy(d.get("baixa_estoque")) && "NFE".equals(n.get("tipo"))
                && Py.toInt(FiscalRegras.operacaoDaNota(n, FiscalCadastros.empresaCfg(con, n.get("empresa"))).get("tp")) == 1)
            baixarEstoque(con, n, numero, data);
        return nota(con, nid);
    }

    static void posAutorizacao(Conexao con, Object nid) {
        Map<String, Object> n = nota(con, nid);
        if (Py.truthy(n.get("vinc_tab")) && Py.truthy(n.get("vinc_ref"))) marcarProjeto(con, n, n.get("numero"));
        else if ("NFE".equals(n.get("tipo")) && !Py.truthy(F.m(n, "servico").get("saidas_estoque"))
                && Py.toInt(FiscalRegras.operacaoDaNota(n, FiscalCadastros.empresaCfg(con, n.get("empresa"))).get("tp")) == 1) {
            try {
                LocalDate dt = Py.parseDate(n.get("data_emissao"));
                baixarEstoque(con, n, n.get("numero"), dt != null ? dt : LocalDate.now());
            } catch (IllegalArgumentException e) {
                FiscalCadastros.evento(con, nid, null, "estoque", "Baixa no estoque NÃO feita: " + e.getMessage() + " Faça a saída manualmente.");
            }
        }
    }

    static void marcarProjeto(Conexao con, Map<String, Object> n, Object numero) {
        String t = Py.str(n.get("vinc_tab"));
        long ref = Py.toInt(n.get("vinc_ref"));
        if (F.lista("instalacao", "manutencao").contains(t)) {
            Map<String, Object> upd = map("status_nf", "EMITIDA");
            if ("NFSE".equals(n.get("tipo"))) {
                double s = 0;
                for (Map<String, Object> x : notas(con, map("tipo", "NFSE")))
                    if (EMITIDAS.contains(x.get("status")) && t.equals(x.get("vinc_tab")) && Py.str(x.get("vinc_ref")).equals(String.valueOf(ref)))
                        s += num(F.m(x, "valores").get("total"));
                double v = Py.round(s, 2);
                upd.put("valor_nf", v != 0 ? v : null);
            }
            Tabelas.update(con, t, ref, upd);
        } else if (t.equals("continua")) {
            Tabelas.update(con, t, ref, map("status_nf", "EMITIDA", "nf", numero));
        }
        FiscalCadastros.evento(con, n.get("id"), null, "projeto", "Projeto marcado com NF emitida (" + t + " #" + n.get("vinc_ref") + ").");
    }

    public static Map<String, Object> cancelar(Conexao con, Object nid, Object motivo0, boolean desmarcarProjeto) {
        Map<String, Object> n = nota(con, nid);
        String motivo = Py.s(motivo0);
        if (motivo.strip().length() < 15) throw new IllegalArgumentException("Escreva o motivo do cancelamento (mínimo 15 caracteres, exigência da SEFAZ/prefeitura).");
        if (ABERTAS.contains(n.get("status"))) {
            long apagou = Db.comTrava(() -> {
                List<Object> a = new ArrayList<>(F.lista(nid));
                a.addAll(ABERTAS);
                long x = con.executeL("DELETE FROM fiscal_notas WHERE id=? AND status IN (?,?,?)", a).rowcount;
                con.commit();
                return x;
            });
            if (apagou == 0) throw new IllegalArgumentException("Esta nota já foi excluída ou mudou de situação. Atualize a tela.");
            return map("excluida", true);
        }
        if (mudarStatus(con, nid, "cancelada", mais(EMITIDAS, "enviada"), map("retorno", motivo.strip())) == 0)
            throw new IllegalArgumentException("Esta nota já foi cancelada.");
        FiscalProvedores.Adaptador ad = FiscalProvedores.adaptador(con, Py.str(n.get("empresa")), "NFE".equals(n.get("tipo")) ? "nfe" : "nfse");
        if (ad != null && "autorizada".equals(n.get("status"))) {
            try {
                ad.cancelar(F.junta(n, map("motivo", motivo.strip())));
            } catch (RuntimeException e) {
                mudarStatus(con, nid, Py.str(n.get("status")), F.lista("cancelada"), map("retorno", n.get("retorno")));
                throw e;
            }
        }
        FiscalCadastros.evento(con, nid, null, "cancelada", "Cancelamento registrado: " + motivo.strip());
        List<Object> saidas = Py.asList(F.m(n, "servico").get("saidas_estoque"));
        if (!saidas.isEmpty()) {
            for (Object sid : saidas) Ganchos.estoqueExcluirSaida.apply(con, sid);
            FiscalCadastros.evento(con, nid, null, "estoque", "Estorno no estoque: " + saidas.size() + " produto(s) voltaram.");
        }
        if (desmarcarProjeto && F.lista("instalacao", "manutencao", "continua").contains(n.get("vinc_tab")) && Py.truthy(n.get("vinc_ref")))
            Tabelas.update(con, Py.str(n.get("vinc_tab")), Py.toInt(n.get("vinc_ref")), map("status_nf", "NÃO EMITIDA"));
        return nota(con, nid);
    }

    public static Map<String, Object> cartaCorrecao(Conexao con, Object nid, Object texto) {
        Map<String, Object> n = nota(con, nid);
        if (!"NFE".equals(n.get("tipo")) || !"autorizada".equals(n.get("status")))
            throw new IllegalArgumentException("Carta de correção só para NF-e autorizada pelo sistema (NFS-e: cancele e emita outra).");
        if (FiscalProvedores.adaptador(con, Py.str(n.get("empresa")), "nfe") == null)
            throw new IllegalArgumentException("A emissão de NF-e desta empresa não está ligada: faça a carta de correção no site da SEFAZ.");
        List<Object> cces = new ArrayList<>(Py.asList(F.m(n, "servico").get("cce")));
        Map<String, Object> r = NfeEmissao.cartaCorrecao(con, n, texto, cces.size() + 1, null);
        cces.add(map("seq", (long) cces.size() + 1, "texto", r.get("texto"), "protocolo", r.get("protocolo"), "data", F.agora(), "xml_path", r.get("xml_path")));
        Db.comTrava(() -> {
            Map<String, Object> srv = F.junta(F.m(nota(con, nid), "servico"), map("cce", cces));
            con.execute("UPDATE fiscal_notas SET servico=? WHERE id=?", F.js(srv), nid);
            con.commit();
        });
        FiscalCadastros.evento(con, nid, null, "cce", "Carta de correção nº " + cces.size() + " registrada (protocolo " + Py.str(r.get("protocolo")) + "): " + r.get("texto"));
        return nota(con, nid);
    }

    public static final List<String> UF_SEM_INUTILIZACAO = F.lista("AC", "BA", "SP");
    public static final String SEM_INUTILIZACAO = "Em São Paulo não existe mais inutilização de NF-e desde 11/11/2026 (Ajuste SINIEF 40/2026, NT 2023.002): "
            + "número pulado não precisa ser inutilizado — basta seguir a numeração.";

    public static Map<String, Object> inutilizar(Conexao con, Object emp0, Map<String, Object> d) {
        String emp = Py.normEmpresa(emp0, "ILUMINAR");
        if (UF_SEM_INUTILIZACAO.contains(Py.s(Py.or(FiscalCadastros.empresaCfg(con, emp).get("uf"), "SP")).toUpperCase()))
            throw new IllegalArgumentException(SEM_INUTILIZACAO);
        if (FiscalProvedores.adaptador(con, emp, "nfe") == null)
            throw new IllegalArgumentException("A emissão de NF-e desta empresa não está ligada: inutilize no site da SEFAZ.");
        long ini = (long) num(d.get("inicio")), fim = (long) num(Py.or(d.get("fim"), d.get("inicio")));
        List<String> usados = new ArrayList<>();
        for (Row r : con.execute("SELECT numero FROM fiscal_notas WHERE empresa=? AND tipo='NFE' AND status IN (?,?,?)", emp, "autorizada", "emitida_fora", "cancelada"))
            if (digitos(r.get(0)) && ini <= Long.parseLong(Py.s(r.get(0))) && Long.parseLong(Py.s(r.get(0))) <= fim) usados.add(Py.s(r.get(0)));
        if (!usados.isEmpty()) throw new IllegalArgumentException("Os números " + String.join(", ", usados) + " já foram usados em notas: não dá para inutilizar.");
        Map<String, Object> cfg = FiscalCadastros.empresaCfg(con, emp);
        Object serie = Py.or(Py.or(d.get("serie"), cfg.get("nfe_serie")), 1L);
        Map<String, Object> r = NfeEmissao.inutilizar(con, emp, serie, ini, fim, Py.s(d.get("motivo")), null, null);
        FiscalCadastros.evento(con, null, null, "inutilizacao", emp + ": NF-e série " + Py.str(serie) + " nº " + ini
                + (fim != ini ? " a " + fim : "") + " inutilizado(s) (protocolo " + Py.str(r.get("protocolo")) + ").");
        return r;
    }

    public static Object duplicar(Conexao con, Object nid) {
        Map<String, Object> n = nota(con, nid);
        return salvarNota(con, so(n, "empresa", "tipo", "tomador", "servico", "itens", "info_adicional"), null);
    }

    public static List<Map<String, Object>> projetosParaNota(Conexao con) {
        List<Map<String, Object>> out = new ArrayList<>();
        String[][] tabs = {{"instalacao", "id_projeto", "Instalação"}, {"manutencao", "id_projeto", "Manutenção"},
                {"continua", "id_contrato", "Preventiva"}, {"seguros", "numero", "Seguro/Monitoramento"}};
        for (String[] t : tabs) {
            for (Row r0 : con.execute("SELECT * FROM " + t[0] + " ORDER BY id DESC")) {
                Map<String, Object> r = new LinkedHashMap<>(r0);
                if (t[0].equals("continua") && Py.s(r.get("status")).toUpperCase().equals("PAGO") && Py.truthy(r.get("nf"))) continue;
                out.add(map("valor", t[0] + ":" + r.get("id"), "tab", t[0], "id", r.get("id"), "tipo", t[2],
                        "rotulo", (Py.s(r.get(t[1])) + " " + Py.s(r.get("cliente"))).strip(), "cliente", r.get("cliente"),
                        "codigo", Py.s(r.get(t[1])).strip(), "empresa", Py.normEmpresa(r.get("empresa"), "ILUMINAR"), "status_nf", r.get("status_nf"),
                        "valor_nf", Py.round(Projetos.baseNf(t[0], r), 2), "nf_emitida", !t[0].equals("seguros") && Projetos.nfEmitida(t[0], r)));
            }
        }
        return out;
    }

    // ------------------------------------------------------------------ planilhas (sem hiperlinks: o Xlsx da Aplicação 3 não grava links)
    public static final List<Object[]> PLANILHA_COLUNAS = List.of(new Object[]{"Nº NF", 9}, new Object[]{"DATA", 12}, new Object[]{"FORNECEDOR", 42},
            new Object[]{"CIDADE", 18}, new Object[]{"ESTADO", 8}, new Object[]{"TIPO NF", 11}, new Object[]{"CNPJ/CPF CLIENTE", 22}, new Object[]{"VALOR", 16},
            new Object[]{"IE / MN", 20}, new Object[]{"STATUS", 11}, new Object[]{"PDF", 30}, new Object[]{"NF", 30});
    public static final Map<String, String> TIPO_NF = Map.of("NFSE", "Serviço", "NFE", "Produto");

    static Path pdfEmitidaAoLado(Conexao con, Map<String, Object> n) {
        if (F.existe(n.get("xml_path"))) {
            Path xml = Path.of(Py.str(n.get("xml_path")));
            String stem = xml.getFileName().toString().replaceFirst("\\.[^.]*$", "");
            Path pdf = xml.resolveSibling(stem + ("cancelada".equals(n.get("status")) ? "_CANCELADA" : "") + ".pdf");
            try {
                if (!Files.exists(pdf) || Files.getLastModifiedTime(pdf).compareTo(Files.getLastModifiedTime(xml)) < 0) {
                    byte[] dados = (byte[]) pdfEmitida(con, n.get("id"))[0];
                    Path tmp = pdf.resolveSibling(pdf.getFileName() + ".gerando");
                    Files.write(tmp, dados);
                    Files.move(tmp, pdf, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
                }
            } catch (java.io.IOException e) {
                throw new java.io.UncheckedIOException(e);
            }
            return pdf;
        }
        if (F.existe(n.get("pdf_path"))) return Path.of(Py.str(n.get("pdf_path")));
        return null;
    }

    static Object numeroPlanilha(Object numero) {
        String d = soDigitos(numero);
        long v = d.isEmpty() ? 0 : Long.parseLong(d);
        return v != 0 ? (Object) v : numero;
    }

    static String dataBr(String d) {
        return d.isEmpty() ? "" : F.fatia(d, 8, 10) + "/" + F.fatia(d, 5, 7) + "/" + F.corta(d, 4);
    }

    static void cabecalhoPlanilha(Xlsx.Aba ws, List<Object[]> cols) {
        List<Object> c = new ArrayList<>();
        for (Object[] x : cols) c.add(x[0]);
        ws.append(c);
        ws.cabecalho(Xlsx.CABECALHO);
        for (int k = 0; k < cols.size(); k++) ws.largura(k + 1, ((Number) cols.get(k)[1]).doubleValue());
        ws.congelar = "A2";
        ws.filtro = true;
    }

    public static byte[] planilhaNotas(Conexao con, String mes, boolean linksLocais) {
        Map<String, Object> projs = new HashMap<>();
        for (Map<String, Object> p : projetosParaNota(con)) projs.put(Py.str(p.get("valor")), p.get("codigo"));
        Xlsx wb = new Xlsx();
        for (String emp : EMPRESAS) {
            Xlsx.Aba ws = wb.aba(F.title(emp));
            cabecalhoPlanilha(ws, PLANILHA_COLUNAS);
            List<Map<String, Object>> ns = new ArrayList<>();
            for (Map<String, Object> n : notas(con, map("empresa", emp)))
                if (mais(EMITIDAS, "cancelada").contains(n.get("status")) && F.corta(Py.s(n.get("data_emissao")), 7).equals(mes)) ns.add(n);
            ns.sort(Comparator.comparing((Map<String, Object> n) -> Py.s(n.get("data_emissao")))
                    .thenComparingLong(n -> soDigitos(n.get("numero")).isEmpty() ? 0 : Long.parseLong(soDigitos(n.get("numero")))));
            double total = 0;
            for (Map<String, Object> n : ns) {
                Map<String, Object> t = F.m(n, "tomador");
                double valor = num(F.m(n, "valores").get("total"));
                boolean emitida = EMITIDAS.contains(n.get("status"));
                total += emitida ? valor : 0;
                Object cc = Py.truthy(n.get("vinc_tab")) ? Py.or(projs.get(n.get("vinc_tab") + ":" + n.get("vinc_ref")), "") : "";
                String pdfNome = "";
                try {
                    Path pdf = pdfEmitidaAoLado(con, n);
                    if (pdf != null) pdfNome = pdf.getFileName().toString();
                } catch (RuntimeException e) {
                    pdfNome = "PDF não gerado";
                }
                Path local = F.existe(n.get("xml_path")) ? Path.of(Py.str(n.get("xml_path"))) : null;
                String nf = Py.truthy(n.get("link")) ? "Abrir nota" : local != null ? local.getFileName().toString() : "";
                ws.append(F.lista(numeroPlanilha(n.get("numero")), dataBr(Py.s(n.get("data_emissao"))), Py.s(t.get("nome")), Py.s(t.get("municipio")),
                        Py.s(t.get("uf")).toUpperCase(), TIPO_NF.getOrDefault(Py.str(n.get("tipo")), ""), Danfe.doc(t.get("cpf_cnpj")), valor, cc,
                        emitida ? "Emitida" : "Cancelada", pdfNome, nf));
                ws.estilo(ws.maxRow(), 8, Xlsx.MOEDA);
            }
            if (ns.isEmpty()) ws.append(F.lista("", "", "Nenhuma nota da " + F.title(emp) + " em " + F.fatia(mes, 5, 7) + "/" + F.corta(mes, 4) + "."));
            ws.append(new ArrayList<>());
            List<Object> tot = new ArrayList<>(java.util.Collections.nCopies(6, ""));
            tot.add("TOTAL EMITIDO");
            tot.add(Py.round(total, 2));
            ws.append(tot);
            ws.estilo(ws.maxRow(), 7, Xlsx.NEGRITO);
            ws.estilo(ws.maxRow(), 8, Xlsx.MOEDA);
        }
        return wb.salvar();
    }

    public static final List<Object[]> RECEBIDAS_COLUNAS = List.of(new Object[]{"Nº NF", 9}, new Object[]{"DATA", 12}, new Object[]{"FORNECEDOR", 42},
            new Object[]{"CNPJ", 20}, new Object[]{"TIPO NF", 11}, new Object[]{"CIDADE", 18}, new Object[]{"ESTADO", 8}, new Object[]{"VALOR", 16},
            new Object[]{"STATUS", 11}, new Object[]{"PDF", 30}, new Object[]{"XML", 30});

    static Path pdfAoLado(Conexao con, Map<String, Object> r) {
        Path xml = Path.of(Py.str(r.get("xml_path")));
        String stem = xml.getFileName().toString().replaceFirst("\\.[^.]*$", "");
        Path pdf = xml.resolveSibling(stem + ("cancelada".equals(r.get("situacao")) ? "_CANCELADA" : "") + ".pdf");
        try {
            if (!Files.exists(pdf) || Files.getLastModifiedTime(pdf).compareTo(Files.getLastModifiedTime(xml)) < 0) {
                byte[] dados = (byte[]) FiscalRecebidas.pdfRecebida(con, r.get("id"))[0];
                Path tmp = pdf.resolveSibling(pdf.getFileName() + ".gerando");
                Files.write(tmp, dados);
                Files.move(tmp, pdf, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (java.io.IOException e) {
            throw new java.io.UncheckedIOException(e);
        }
        return pdf;
    }

    static String[] cidadeEmitente(Object xmlPath) {
        try {
            Xml.El raiz = Nfe.xmlSeguro(Files.readAllBytes(Path.of(Py.str(xmlPath))));
            Xml.El e = raiz.find(".//emit/enderEmit");
            if (e == null) return new String[]{"", ""};
            return new String[]{F.title(Py.s(e.findtext("xMun")).strip()), Py.s(e.findtext("UF")).strip().toUpperCase()};
        } catch (java.io.IOException | IllegalArgumentException e) {
            return new String[]{"", ""};
        }
    }

    public static byte[] planilhaRecebidas(Conexao con, String mes) {
        List<Map<String, Object>> todas = new ArrayList<>();
        for (Map<String, Object> r : FiscalRecebidas.recebidas(con, null)) if (F.corta(Py.s(r.get("emissao")), 7).equals(mes)) todas.add(r);
        Xlsx wb = new Xlsx();
        List<Object[]> grupos = new ArrayList<>();
        for (String emp : EMPRESAS) {
            List<Map<String, Object>> l = new ArrayList<>();
            for (Map<String, Object> r : todas) if (emp.equals(Py.s(r.get("empresa")))) l.add(r);
            grupos.add(new Object[]{emp, l});
        }
        List<Map<String, Object>> outros = new ArrayList<>();
        for (Map<String, Object> r : todas) if (!EMPRESAS.contains(Py.s(r.get("empresa")))) outros.add(r);
        if (!outros.isEmpty()) grupos.add(new Object[]{"OUTRO CNPJ", outros});
        for (Object[] g : grupos) {
            String emp = (String) g[0];
            @SuppressWarnings("unchecked") List<Map<String, Object>> ns = (List<Map<String, Object>>) g[1];
            Xlsx.Aba ws = wb.aba(F.title(emp));
            cabecalhoPlanilha(ws, RECEBIDAS_COLUNAS);
            ns.sort(Comparator.comparing((Map<String, Object> r) -> Py.s(r.get("emissao")))
                    .thenComparingLong(r -> soDigitos(r.get("numero")).isEmpty() ? 0 : Long.parseLong(soDigitos(r.get("numero")))));
            double total = 0;
            for (Map<String, Object> r : ns) {
                boolean valida = !"cancelada".equals(r.get("situacao"));
                total += valida ? num(r.get("valor")) : 0;
                String[] cid = Py.truthy(r.get("xml_path")) ? cidadeEmitente(r.get("xml_path")) : new String[]{"", ""};
                String pdfNome = "", xmlNome = "";
                if (F.existe(r.get("xml_path"))) {
                    xmlNome = Path.of(Py.str(r.get("xml_path"))).getFileName().toString();
                    try {
                        pdfNome = pdfAoLado(con, r).getFileName().toString();
                    } catch (RuntimeException e) {
                        pdfNome = "PDF não gerado";
                        System.out.println("  Aviso: PDF da nota recebida " + Py.str(r.get("numero")) + " não gerado (" + e.getMessage() + ").");
                    }
                }
                ws.append(F.lista(numeroPlanilha(r.get("numero")), dataBr(Py.s(r.get("emissao"))), Py.s(r.get("emitente")), Danfe.doc(r.get("emitente_cnpj")),
                        "NFSE".equals(r.get("tipo")) ? "Serviço" : "Produto", cid[0], cid[1], num(r.get("valor")), valida ? "Válida" : "Cancelada", pdfNome, xmlNome));
                ws.estilo(ws.maxRow(), 8, Xlsx.MOEDA);
            }
            if (ns.isEmpty()) ws.append(F.lista("", "", "Nenhuma nota recebida da " + F.title(emp) + " em " + F.fatia(mes, 5, 7) + "/" + F.corta(mes, 4) + "."));
            ws.append(new ArrayList<>());
            List<Object> tot = new ArrayList<>(java.util.Collections.nCopies(6, ""));
            tot.add("TOTAL");
            tot.add(Py.round(total, 2));
            ws.append(tot);
            ws.estilo(ws.maxRow(), 7, Xlsx.NEGRITO);
            ws.estilo(ws.maxRow(), 8, Xlsx.MOEDA);
        }
        return wb.salvar();
    }

    // ------------------------------------------------------------------ DRE e projetos
    public static final List<String> PROJETOS_NOTA = F.lista("instalacao", "manutencao", "continua", "seguros");

    /** {"tab:id": {...}} (a chave de Params._notas; no Python a chave era a tupla (tab, id)). */
    public static Map<String, Object> impostosPorProjeto(Conexao con) {
        Map<String, Object> out = new LinkedHashMap<>();
        Map<String, Map<String, Object>> cfgs = new HashMap<>();
        for (Map<String, Object> n : notas(con, null)) {
            if (!EMITIDAS.contains(n.get("status")) || !PROJETOS_NOTA.contains(n.get("vinc_tab")) || !Py.truthy(n.get("vinc_ref"))) continue;
            Map<String, Object> v = F.m(n, "valores");
            if ("NFE".equals(n.get("tipo"))) {
                Map<String, Object> cfg = cfgs.computeIfAbsent(Py.str(n.get("empresa")), e -> FiscalCadastros.empresaCfg(con, e));
                Map<String, Object> op = FiscalRegras.operacaoDaNota(n, cfg);
                if (!(Py.truthy(op.get("receita")) && Py.toInt(op.get("tp")) == 1)) continue;
            }
            String chave = Projetos.chaveNotas(Py.str(n.get("vinc_tab")), Py.toInt(n.get("vinc_ref")));
            @SuppressWarnings("unchecked") Map<String, Object> x = (Map<String, Object>) out.computeIfAbsent(chave, k -> map("nfse", 0.0, "nfe", 0.0, "base", 0.0,
                    "iss", 0.0, "icms", 0.0, "ibs", 0.0, "cbs", 0.0, "notas", new ArrayList<>()));
            double total = num(v.get("total"));
            if ("NFSE".equals(n.get("tipo"))) {
                x.put("nfse", num(x.get("nfse")) + total);
                x.put("iss", num(x.get("iss")) + num(v.get("iss")));
            } else {
                x.put("nfe", num(x.get("nfe")) + total);
                x.put("icms", num(x.get("icms")) + num(v.get("icms")));
            }
            x.put("base", num(x.get("base")) + total);
            x.put("ibs", num(x.get("ibs")) + num(v.get("ibs")));
            x.put("cbs", num(x.get("cbs")) + num(v.get("cbs")));
            Py.asList(x.get("notas")).add(n.get("id"));
        }
        for (Object o : out.values()) {
            Map<String, Object> x = Py.asMap(o);
            for (String k : F.lista("nfse", "nfe", "base", "iss", "icms", "ibs", "cbs")) x.put(k, Py.round(num(x.get(k)), 2));
        }
        return out;
    }

    public static List<Map<String, Object>> vendasParaDre(Conexao con) {
        Map<String, Map<String, Object>> cfgs = new HashMap<>();
        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> n : notas(con, map("tipo", "NFE"))) {
            if (!EMITIDAS.contains(n.get("status")) || !Py.truthy(n.get("data_emissao"))) continue;
            Map<String, Object> cfg = cfgs.computeIfAbsent(Py.str(n.get("empresa")), e -> FiscalCadastros.empresaCfg(con, e));
            Map<String, Object> op = FiscalRegras.operacaoDaNota(n, cfg);
            Map<String, Object> v = F.m(n, "valores");
            double total = num(v.get("total")), icms = num(v.get("icms"));
            List<Object[]> linhas;
            double base;
            if (Py.truthy(op.get("receita")) && Py.toInt(op.get("tp")) == 1 && !Py.truthy(n.get("vinc_tab"))) {
                linhas = F.lista(new Object[]{64L, total}, new Object[]{7L, icms});
                base = total;
            } else if ("devolucao_venda".equals(op.get("chave"))) {
                linhas = F.lista(new Object[]{11L, total}, new Object[]{7L, -icms});
                base = -total;
            } else continue;
            List<Object> ls = new ArrayList<>();
            for (Object[] x : linhas) if ((double) x[1] != 0) ls.add(F.lista(x[0], x[1]));
            Map<String, Object> tom = F.m(n, "tomador");
            out.add(map("id", n.get("id"), "numero", n.get("numero"), "empresa", n.get("empresa"), "data", n.get("data_emissao"),
                    "linhas", ls, "base_pis", base, "projeto", n.get("vinc_tab"),
                    "ibs", num(v.get("ibs")) * (base >= 0 ? 1 : -1), "cbs", num(v.get("cbs")) * (base >= 0 ? 1 : -1),
                    "tomador", tom.get("cpf_cnpj"), "cliente", tom.get("nome")));
        }
        return out;
    }

    // ------------------------------------------------------------------ painel
    public static Map<String, Object> painel(Conexao con, String mes0) {
        String mes = mes0 == null || mes0.isEmpty() ? F.corta(LocalDate.now().toString(), 7) : mes0;
        List<Map<String, Object>> ns = notas(con, null);
        List<Map<String, Object>> empresas = new ArrayList<>();
        List<Map<String, Object>> integs = FiscalCadastros.integracoes(con);
        for (String emp : EMPRESAS) {
            Map<String, Object> cfg = FiscalCadastros.empresaCfg(con, emp);
            Map<String, Object> cert = FiscalCadastros.certificado(con, emp);
            double emitido = 0;
            long qtd = 0;
            for (Map<String, Object> n : ns)
                if (emp.equals(n.get("empresa")) && EMITIDAS.contains(n.get("status")) && F.corta(Py.s(n.get("data_emissao")), 7).equals(mes)) {
                    emitido += num(F.m(n, "valores").get("total"));
                    qtd++;
                }
            Map<String, Object> integ = new LinkedHashMap<>();
            for (Map<String, Object> i : integs) if (emp.equals(i.get("empresa"))) integ.put(Py.str(i.get("servico")), i);
            List<Map<String, Object>> emissao = new ArrayList<>();
            for (Map.Entry<String, Object> e : integ.entrySet()) {
                Map<String, Object> i = Py.asMap(e.getValue());
                if (F.lista("nfe", "nfse").contains(e.getKey()) && Py.truthy(i.get("ativo")) && !"manual".equals(i.get("provedor"))) emissao.add(i);
            }
            boolean hom = false;
            for (Map<String, Object> i : emissao) if ("homologacao".equals(i.get("ambiente"))) hom = true;
            empresas.add(map("empresa", emp, "regime", cfg.get("regime"), "nfse_padrao", cfg.get("nfse_padrao"),
                    "ambiente", hom ? "homologacao" : (!emissao.isEmpty() ? "producao" : null),
                    "pendencias", map("nfse", FiscalRegras.pendenciasEmpresa(cfg, "nfse"), "nfe", FiscalRegras.pendenciasEmpresa(cfg, "nfe")),
                    "certificado", cert, "integracoes", integ, "emitido_mes", Py.round(emitido, 2), "qtd_mes", qtd));
        }
        List<Map<String, Object>> rec = FiscalRecebidas.recebidas(con, null);
        Map<String, Object> contagem = new LinkedHashMap<>();
        for (String s : STATUS.keySet()) {
            long c = 0;
            for (Map<String, Object> n : ns) if (s.equals(n.get("status"))) c++;
            contagem.put(s, c);
        }
        long pend = 0, semConta = 0, semNf = 0;
        for (Map<String, Object> r : rec) {
            if ("pendente".equals(r.get("manifestacao"))) pend++;
            if (!Py.truthy(r.get("custo_ids")) && !"nao_realizada".equals(r.get("manifestacao"))) semConta++;
        }
        for (Map<String, Object> p : projetosParaNota(con))
            if (F.lista("instalacao", "manutencao").contains(p.get("tab")) && !Py.truthy(p.get("nf_emitida"))) semNf++;
        return map("mes", mes, "empresas", empresas, "contagem", contagem, "recebidas_pendentes", pend, "recebidas_sem_conta", semConta,
                "projetos_sem_nf", semNf, "ultimas", ns.subList(0, Math.min(8, ns.size())));
    }

    public static Map<String, Object> opcoes(Conexao con) {
        Map<String, Object> emps = new LinkedHashMap<>(), ops = new LinkedHashMap<>();
        for (String e : EMPRESAS) {
            Map<String, Object> cfg = FiscalCadastros.empresaCfg(con, e);
            emps.put(e, cfg);
            ops.put(e, FiscalRegras.operacoesNfe(cfg));
        }
        Map<String, Object> difal = new LinkedHashMap<>();
        for (Map.Entry<String, Object[]> e : FiscalRegras.DIFAL_SUGERIDO.entrySet()) difal.put(e.getKey(), F.lista(e.getValue()[0], e.getValue()[1]));
        return map("provedores", FiscalRegras.PROVEDORES, "status", STATUS, "manifestacoes", FiscalRegras.MANIFESTACOES, "empresas", emps,
                "projetos", projetosParaNota(con), "modelos", FiscalCadastros.modelos(con, false), "produtos", FiscalCadastros.produtosVenda(con),
                "operacoes", ops, "finalidades", FiscalRegras.FINALIDADES, "difal_sugerido", difal);
    }

    /** Registro dos adaptadores (fim do fiscal.py). */
    public static void registrarAdaptadores() {
        FiscalProvedores.ADAPTADORES.put("sefaz", Sefaz.Adaptador::new);
        FiscalProvedores.ADAPTADORES.put("nacional", NfseNacional.Adaptador::new);
        FiscalProvedores.ADAPTADORES.put("sorocaba", NfseNacional.Adaptador::new);
    }

    static Map<String, Object> paramsDb(Conexao con) {
        return Params.get(con);
    }
}
