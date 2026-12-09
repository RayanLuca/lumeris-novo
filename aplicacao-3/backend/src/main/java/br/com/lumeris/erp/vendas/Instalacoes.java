package br.com.lumeris.erp.vendas;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import br.com.lumeris.erp.fin.Tabelas;
import br.com.lumeris.erp.rotina.Agenda;
import br.com.lumeris.erp.web.Pedido;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Set;

/**
 * Instalações (instalacoes.py, 8/12/2026): agenda e desempenho dos serviços de campo, prazos de 15 dias úteis até a
 * execução e 2 dias úteis para o pós-venda; custo da equipe própria pela presença (Tabelas.maoObra).
 */
public final class Instalacoes {
    private Instalacoes() {}

    public static final Map<String, String> TIPOS = new LinkedHashMap<>();
    public static final Map<String, String> STATUS = new LinkedHashMap<>();
    static final Set<String> FECHADOS = Set.of("concluida", "cancelada");
    public static final Map<String, String> EQUIPES = new LinkedHashMap<>();
    static final int PRAZO_DIAS_UTEIS = 15, POSVENDA_DIAS_UTEIS = 2;
    static final List<String> TABS = List.of("instalacao", "manutencao");
    static final List<String> CAMPOS = List.of("vinc_tab", "vinc_ref", "cliente", "tipo", "equipe_tipo", "responsavel", "status", "data_entrada",
            "prazo_limite", "data_prevista", "data_certa", "data_conclusao", "placas", "custo_terceiro", "posvenda_prazo", "posvenda_feito", "obs",
            "conclusao");
    static final Set<String> DATAS = Set.of("data_entrada", "prazo_limite", "data_prevista", "data_conclusao", "posvenda_prazo", "posvenda_feito");

    static {
        String[][] t = {{"instalacao_projeto", "Instalação de projeto"}, {"ampliacao", "Ampliação"}, {"manutencao_preventiva", "Manutenção preventiva"},
                {"manutencao_corretiva", "Manutenção corretiva"}, {"retrabalho", "Retrabalho"}, {"pos_venda", "Pós venda"},
                {"modificacao_sistema", "Modificação de sistema"}, {"projeto", "Projeto"}};
        for (String[] x : t) TIPOS.put(x[0], x[1]);
        String[][] s = {{"sem_programacao", "Sem programação"}, {"aguardando_projeto", "Aguardando projeto"}, {"aguardando_material", "Aguardando material"},
                {"aguardando_cliente", "Aguardando cliente"}, {"aguardando_concessionaria", "Aguardando concessionária"},
                {"aguardando_fabricante", "Aguardando fabricante"}, {"aguardando_instalacao", "Aguardando instalação"},
                {"aguardando_entrega_tecnica", "Aguardando entrega técnica"}, {"programada", "Programada"}, {"em_andamento", "Em andamento"},
                {"concluida", "Concluída"}, {"pendente", "Pendente"}, {"cancelada", "Cancelada"}};
        for (String[] x : s) STATUS.put(x[0], x[1]);
        EQUIPES.put("propria", "Equipe própria");
        EQUIPES.put("terceirizada", "Terceirizada");
        EQUIPES.put("mista", "Mista");
    }

    static String agora() {
        return LocalDateTime.now().withNano(0).toString();
    }

    public static String maisDiasUteis(String data, int n) {
        LocalDate d = LocalDate.parse(data.length() > 10 ? data.substring(0, 10) : data);
        while (n > 0) {
            d = d.plusDays(1);
            if (d.getDayOfWeek().getValue() <= 5) n--;
        }
        return d.toString();
    }

    static Map<String, Object> projeto(Conexao con, Object tab, Object ref) {
        if (!(tab instanceof String t) || !TABS.contains(t) || !Py.truthy(ref)) return null;
        Row r = con.execute(t.equals("instalacao") ? "SELECT id_projeto, cliente, modulos FROM instalacao WHERE id=?"
                : "SELECT id_projeto, cliente, NULL AS modulos FROM " + t + " WHERE id=?", Py.toInt(ref)).fetchone();
        return r != null ? r.dict() : null;
    }

    static Map<String, Object> limpa(Map<String, Object> d, boolean parcial) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (String k : CAMPOS) {
            if (!d.containsKey(k)) continue;
            Object v = d.get(k);
            if (DATAS.contains(k)) out.put(k, Py.iso(v));
            else if (k.equals("vinc_ref")) {
                String s = Py.s(v);
                out.put(k, !s.isEmpty() && s.chars().allMatch(Character::isDigit) ? Long.parseLong(s) : null);
            } else if (k.equals("placas") || k.equals("custo_terceiro")) {
                out.put(k, v != null && !Py.str(v).strip().isEmpty() ? Py.round(Py.num(v), 2) : null);
            } else if (k.equals("data_certa")) {
                out.put(k, Long.valueOf(1).equals(v) || Integer.valueOf(1).equals(v) || Boolean.TRUE.equals(v) || "1".equals(v) || "true".equals(v) ? 1L : 0L);
            } else if (k.equals("obs") || k.equals("conclusao")) {
                String s = Py.s(v).strip();
                out.put(k, s.isEmpty() ? null : s.substring(0, Math.min(3000, s.length())));
            } else {
                String s = String.join(" ", Py.s(v).strip().split("\\s+"));
                out.put(k, s.isEmpty() ? null : s.substring(0, Math.min(200, s.length())));
            }
        }
        Object vt = out.get("vinc_tab");
        if (vt != null && !TABS.contains(vt)) throw new IllegalArgumentException("Projeto inválido.");
        if (out.containsKey("vinc_tab") && !Py.truthy(out.get("vinc_ref"))) out.put("vinc_tab", null);
        if (out.containsKey("tipo") && !TIPOS.containsKey(Py.s(out.get("tipo")))) throw new IllegalArgumentException("Tipo de serviço inválido.");
        if (out.containsKey("status") && !STATUS.containsKey(Py.s(out.get("status")))) throw new IllegalArgumentException("Status inválido.");
        if (out.containsKey("equipe_tipo") && out.get("equipe_tipo") != null && !EQUIPES.containsKey(Py.s(out.get("equipe_tipo")))) {
            throw new IllegalArgumentException("Tipo de equipe inválido.");
        }
        if (!parcial && !Py.truthy(out.get("tipo"))) throw new IllegalArgumentException("Informe o tipo de serviço.");
        return out;
    }

    static boolean antes(Object data, String hoje) {
        return Py.truthy(data) && Py.str(data).compareTo(hoje) < 0;
    }

    public static Map<String, Object> listar(Conexao con) {
        Map<String, Double> mo;
        try {
            mo = Tabelas.maoObra.apply(con);
        } catch (RuntimeException e) {
            mo = Map.of();
        }
        String hoje = LocalDate.now().toString();
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Row r : con.execute("SELECT * FROM servicos ORDER BY COALESCE(data_prevista, data_entrada) DESC, id DESC").fetchall()) {
            Map<String, Object> x = r.dict();
            Map<String, Object> p = projeto(con, x.get("vinc_tab"), x.get("vinc_ref"));
            x.put("projeto", p != null ? p.get("id_projeto") : null);
            x.put("cliente", Py.truthy(x.get("cliente")) ? x.get("cliente") : (p != null ? p.get("cliente") : null));
            boolean aberto = !FECHADOS.contains(Py.s(x.get("status")));
            x.put("atrasado", aberto && antes(x.get("prazo_limite"), hoje));
            boolean pv = "concluida".equals(x.get("status")) && !Py.truthy(x.get("posvenda_feito"));
            x.put("posvenda_pendente", pv);
            x.put("posvenda_atrasado", pv && antes(x.get("posvenda_prazo"), hoje));
            x.put("sem_programacao", aberto && !Py.truthy(x.get("data_prevista")) && !Py.truthy(x.get("responsavel")));
            x.put("custo_proprio", Py.truthy(x.get("vinc_tab"))
                    ? Py.round(mo.getOrDefault(x.get("vinc_tab") + ":" + Py.toInt(x.get("vinc_ref")), 0.0), 2) : 0.0);
            rows.add(x);
        }
        Set<String> com = new HashSet<>();
        for (Map<String, Object> r : rows) if (Py.truthy(r.get("vinc_tab"))) com.add(r.get("vinc_tab") + ":" + Py.toInt(r.get("vinc_ref")));
        List<Map<String, Object>> sem = new ArrayList<>();
        for (Row r : con.execute("SELECT id, id_projeto, cliente, inicio, modulos, status_projeto FROM instalacao ORDER BY id DESC")) {
            String sp = Py.s(r.get("status_projeto")).toUpperCase();
            if (com.contains("instalacao:" + Py.toInt(r.get("id"))) || sp.equals("EXECUTADO") || sp.equals("FINALIZADO")) continue;
            sem.add(Py.map("vinc_tab", "instalacao", "vinc_ref", r.get("id"), "id_projeto", r.get("id_projeto"), "cliente", r.get("cliente"),
                    "inicio", r.get("inicio"), "modulos", r.get("modulos")));
        }
        return Py.map("servicos", rows, "projetos_sem_servico", sem);
    }

    public static Map<String, Object> opcoes(Conexao con) {
        List<Object> projs = new ArrayList<>();
        for (String tab : TABS) {
            for (Row r : con.execute("SELECT id, id_projeto, cliente FROM " + tab + " ORDER BY id DESC LIMIT 800")) {
                projs.add(Py.map("vinc_tab", tab, "vinc_ref", r.get("id"), "codigo", r.get("id_projeto"), "cliente", r.get("cliente")));
            }
        }
        List<Object> resp = new ArrayList<>();
        for (Map<String, Object> p : Agenda.pessoas(con, false)) resp.add(p.get("nome"));
        return Py.map("tipos", TIPOS, "status", STATUS, "equipes", EQUIPES, "projetos", projs, "responsaveis", resp,
                "prazo_dias_uteis", (long) PRAZO_DIAS_UTEIS, "posvenda_dias_uteis", (long) POSVENDA_DIAS_UTEIS);
    }

    public static Map<String, Object> salvar(Conexao con, Map<String, Object> d, Long sid0) {
        Map<String, Object> s = limpa(d, sid0 != null);
        Map<String, Object> antes = null;
        if (sid0 != null) {
            Row r = con.execute("SELECT * FROM servicos WHERE id=?", sid0).fetchone();
            if (r == null) throw new NoSuchElementException("Serviço não encontrado.");
            antes = r.dict();
        }
        Map<String, Object> a = antes == null ? Map.of() : antes;
        Map<String, Object> novo = new LinkedHashMap<>(a);
        novo.putAll(s);
        if (Py.truthy(novo.get("vinc_tab")) && projeto(con, novo.get("vinc_tab"), novo.get("vinc_ref")) == null) {
            throw new IllegalArgumentException("Projeto não encontrado.");
        }
        String hoje = LocalDate.now().toString();
        if (sid0 == null) {
            s.put("data_entrada", Py.truthy(s.get("data_entrada")) ? s.get("data_entrada") : hoje);
            s.putIfAbsent("status", "sem_programacao");
            if ("instalacao".equals(novo.get("vinc_tab")) && s.get("placas") == null) {
                Map<String, Object> p = projeto(con, "instalacao", novo.get("vinc_ref"));
                s.put("placas", p != null ? p.get("modulos") : null);
            }
        }
        if (!(Py.truthy(s.get("prazo_limite")) || Py.truthy(a.get("prazo_limite"))) && (Py.truthy(s.get("data_entrada")) || Py.truthy(a.get("data_entrada")))) {
            s.put("prazo_limite", maisDiasUteis(Py.str(Py.or(s.get("data_entrada"), a.get("data_entrada"))), PRAZO_DIAS_UTEIS));
        }
        Object st = s.containsKey("status") ? s.get("status") : a.get("status");
        if ("concluida".equals(st)) {
            s.put("data_conclusao", Py.or(s.get("data_conclusao"), Py.or(a.get("data_conclusao"), hoje)));
            if (!(Py.truthy(s.get("posvenda_prazo")) || Py.truthy(a.get("posvenda_prazo")))) {
                s.put("posvenda_prazo", maisDiasUteis(Py.str(s.get("data_conclusao")), POSVENDA_DIAS_UTEIS));
            }
        }
        Map<String, Object> antesF = antes;
        long sid = Db.comTrava(() -> {
            long id;
            if (sid0 == null) {
                s.put("criado_por", Trilha.lancador());
                s.put("criado_em", agora());
                s.put("atualizado_em", agora());
                List<String> cols = new ArrayList<>(s.keySet());
                id = con.executeL("INSERT INTO servicos (" + String.join(",", cols) + ") VALUES (" + VendasCrm.marcas(cols.size()) + ")",
                        new ArrayList<>(s.values())).lastrowid;
                Trilha.registrar(con, "criar", "servicos", id, null, s);
            } else {
                id = sid0;
                if (!s.isEmpty()) {
                    s.put("atualizado_em", agora());
                    StringBuilder set = new StringBuilder();
                    for (String c : s.keySet()) set.append(set.length() > 0 ? "," : "").append(c).append("=?");
                    List<Object> args = new ArrayList<>(s.values());
                    args.add(id);
                    con.executeL("UPDATE servicos SET " + set + " WHERE id=?", args);
                    Trilha.registrar(con, "alterar", "servicos", id, antesF, con.execute("SELECT * FROM servicos WHERE id=?", id).fetchone().dict());
                }
            }
            con.commit();
            return id;
        });
        Map<String, Object> fin = con.execute("SELECT * FROM servicos WHERE id=?", sid).fetchone().dict();
        if ("instalacao_projeto".equals(fin.get("tipo")) && "instalacao".equals(fin.get("vinc_tab"))) {
            ProjetoStatus.peloServico(con, fin.get("vinc_ref"), Py.s(fin.get("status")));
        }
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> servs = (List<Map<String, Object>>) listar(con).get("servicos");
        for (Map<String, Object> r : servs) if (Py.toInt(r.get("id")) == sid) return r;
        throw new NoSuchElementException("Serviço não encontrado.");
    }

    public static Map<String, Object> excluir(Conexao con, long sid) {
        Db.comTrava(() -> {
            Row antes = con.execute("SELECT * FROM servicos WHERE id=?", sid).fetchone();
            if (antes == null) throw new NoSuchElementException("Serviço não encontrado.");
            con.execute("DELETE FROM servicos WHERE id=?", sid);
            Trilha.registrar(con, "excluir", "servicos", sid, antes.dict(), null);
            con.commit();
        });
        return Py.map("ok", true);
    }

    public static Object rota(Pedido p) {
        Conexao con = p.con();
        String m = p.method(), p2 = p.parte(2);
        if (p.parte(1).equals("servicos-opcoes") && m.equals("GET")) return opcoes(con);
        Long sid = !p2.isEmpty() && p2.chars().allMatch(Character::isDigit) ? Long.parseLong(p2) : null;
        if (sid == null && m.equals("GET")) return listar(con);
        if (sid == null && m.equals("POST")) return salvar(con, p.corpo(), null);
        if (sid != null && m.equals("PUT")) return salvar(con, p.corpo(), sid);
        if (sid != null && m.equals("DELETE")) return excluir(con, sid);
        throw new NoSuchElementException("Rota não encontrada.");
    }
}
