package br.com.lumeris.erp.vendas;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Json;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import br.com.lumeris.erp.rotina.Agenda;
import br.com.lumeris.erp.web.Pedido;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Objects;
import java.util.Set;

/**
 * Central de Protocolos e Concessionárias (protocolos.py, 8/12/2026): número interno PRT-0001, protocolo na
 * concessionária, condição calculada (em atraso), checklist de documentos, listas editáveis, trilha em tudo.
 * As colunas e listas que o Python criava em garantir() já estão na migration V1.
 */
public final class Protocolos {
    private Protocolos() {}

    public static final List<String> STATUS = List.of("Não se aplica", "Novo", "Em preparação", "Protocolado", "Em análise", "Aguardando documentos",
            "Aguardando cliente", "Aguardando concessionária", "Pendência técnica", "Projeto aprovado", "Projeto reprovado",
            "Instalação liberada", "Concluído", "Cancelado", "Medidor substituído", "Indeferido", "Inversão de fluxo",
            "Projeto cancelado", "Ligação concluída", "Cadastro atualizado");
    public static final Map<String, String> TOM = new LinkedHashMap<>();
    static final Set<String> CANCELADOS = Set.of("Cancelado", "Projeto cancelado", "Indeferido");
    static final Set<String> FECHADOS = Set.of("Não se aplica", "Projeto reprovado", "Instalação liberada", "Concluído", "Medidor substituído",
            "Ligação concluída", "Cadastro atualizado");
    public static final Map<String, String> CONDICOES = new LinkedHashMap<>();
    public static final Map<String, String> PRIORIDADES = new LinkedHashMap<>();
    static final int PARADO_DIAS = 15;
    static final Map<String, String> ANTIGOS = Map.of("ABERTO", "Novo", "EM ANÁLISE", "Em análise", "PENDÊNCIA", "Pendência técnica",
            "APROVADO", "Projeto aprovado", "REPROVADO", "Projeto reprovado", "CANCELADO", "Cancelado");
    static final List<String> TABS = List.of("instalacao", "manutencao", "preventiva", "seguros");
    public static final Map<String, List<String>> CHECKLIST_MODELO = Map.of("homolog", List.of("ART", "Projeto elétrico", "Procuração",
            "Documento do cliente", "Conta de energia", "Memorial descritivo", "Formulários da concessionária"));
    public static final Map<String, String> SITUACOES_DOC = new LinkedHashMap<>();
    static final List<String> CAMPOS = List.of("numero_interno", "numero", "tipo", "concessionaria", "cliente_nome", "cliente_id", "cidade", "uc",
            "vinc_tab", "vinc_ref", "condicao", "status", "responsavel", "prioridade", "abertura", "prazo", "data_prevista", "conclusao", "obs",
            "checklist");

    /** projeto_status.homologado_pelo_protocolo: ligado pelo módulo de status dos projetos. */
    public interface Homologado {
        void marcar(Conexao con, Map<String, Object> protocolo);
    }

    public static volatile Homologado homologado = (con, p) -> {};

    static {
        for (String s : List.of("Protocolado", "Em análise", "Aguardando documentos", "Aguardando cliente", "Aguardando concessionária",
                "Inversão de fluxo")) TOM.put(s, "warn");
        for (String s : List.of("Pendência técnica", "Projeto reprovado", "Cancelado", "Indeferido", "Projeto cancelado")) TOM.put(s, "bad");
        for (String s : List.of("Projeto aprovado", "Instalação liberada", "Concluído", "Medidor substituído", "Ligação concluída",
                "Cadastro atualizado")) TOM.put(s, "ok");
        CONDICOES.put("aberto", "Aberto");
        CONDICOES.put("atrasado", "Em atraso");
        CONDICOES.put("cancelado", "Cancelado");
        CONDICOES.put("fechado", "Fechado");
        PRIORIDADES.put("baixa", "Baixa");
        PRIORIDADES.put("media", "Média");
        PRIORIDADES.put("alta", "Alta");
        SITUACOES_DOC.put("pendente", "Pendente");
        SITUACOES_DOC.put("enviado", "Enviado");
        SITUACOES_DOC.put("aprovado", "Aprovado");
        SITUACOES_DOC.put("rejeitado", "Rejeitado");
    }

    static String agora() {
        return LocalDateTime.now().withNano(0).toString();
    }

    static String txt(Object v, int limite) {
        String s = v != null ? String.join(" ", Py.str(v).strip().split("\\s+")) : "";
        if (s.length() > limite) s = s.substring(0, limite);
        return s.isEmpty() ? null : s;
    }

    public static Map<String, Object> listas(Conexao con) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("tipo", new ArrayList<>());
        out.put("concessionaria", new ArrayList<>());
        for (Row r : con.execute("SELECT id, lista, nome FROM protocolo_listas ORDER BY nome COLLATE NOCASE")) {
            @SuppressWarnings("unchecked")
            List<Object> l = (List<Object>) out.computeIfAbsent(Py.str(r.get("lista")), k -> new ArrayList<>());
            l.add(Py.map("id", r.get("id"), "nome", r.get("nome")));
        }
        return out;
    }

    public static Map<String, Object> salvarLista(Conexao con, Map<String, Object> d) {
        Object lista = d.get("lista");
        String nome = txt(d.get("nome"), 80);
        if (!("tipo".equals(lista) || "concessionaria".equals(lista)) || nome == null) throw new IllegalArgumentException("Informe o nome.");
        Db.comTrava(() -> {
            con.execute("INSERT INTO protocolo_listas (lista, nome) VALUES (?,?) ON CONFLICT DO NOTHING", lista, nome);
            Trilha.registrar(con, "criar", "protocolo_listas", lista + ":" + nome, null, Py.map("lista", lista, "nome", nome));
            con.commit();
        });
        return listas(con);
    }

    public static Map<String, Object> excluirLista(Conexao con, long lid) {
        Db.comTrava(() -> {
            Row antes = con.execute("SELECT * FROM protocolo_listas WHERE id=?", lid).fetchone();
            if (antes != null) {
                con.execute("DELETE FROM protocolo_listas WHERE id=?", lid);
                Trilha.registrar(con, "excluir", "protocolo_listas", lid, antes.dict(), null);
            }
            con.commit();
        });
        return listas(con);
    }

    static String status(Object v) {
        String s = Py.s(v).strip();
        if (ANTIGOS.containsKey(s.toUpperCase())) return ANTIGOS.get(s.toUpperCase());
        for (String st : STATUS) if (st.equalsIgnoreCase(s)) return st;
        throw new IllegalArgumentException("Status inválido.");
    }

    static String checklist(Object v) {
        List<Object> itens;
        if (v instanceof List<?> l) itens = new ArrayList<>(l);
        else if (v instanceof String s) itens = Json.lista(s.isEmpty() ? "[]" : s, "[]");
        else itens = List.of();
        List<Object> out = new ArrayList<>();
        for (Object it0 : itens.subList(0, Math.min(40, itens.size()))) {
            Map<String, Object> it = it0 instanceof Map<?, ?> m ? Py.asMap(m) : Map.of();
            String nome = String.join(" ", Py.s(it.get("nome")).strip().split("\\s+"));
            if (nome.length() > 80) nome = nome.substring(0, 80);
            String sit = Py.truthy(it.get("situacao")) ? Py.str(it.get("situacao")) : "pendente";
            if (!nome.isEmpty()) out.add(Py.map("nome", nome, "situacao", SITUACOES_DOC.containsKey(sit) ? sit : "pendente"));
        }
        return out.isEmpty() ? null : Json.dumps(out);
    }

    public static List<Object> modeloChecklist(Object tipo) {
        String t = Py.s(tipo).toLowerCase();
        List<Object> out = new ArrayList<>();
        for (Map.Entry<String, List<String>> e : CHECKLIST_MODELO.entrySet()) {
            if (t.contains(e.getKey())) {
                for (String n : e.getValue()) out.add(Py.map("nome", n, "situacao", "pendente"));
                return out;
            }
        }
        return out;
    }

    static Map<String, Object> limpa(Map<String, Object> d, boolean parcial) {
        Map<String, Object> out = new LinkedHashMap<>();
        for (String k : CAMPOS) {
            if (!d.containsKey(k)) continue;
            Object v = d.get(k);
            switch (k) {
                case "vinc_ref", "cliente_id" -> {
                    String s = Py.s(v).strip();
                    out.put(k, !s.isEmpty() && s.chars().allMatch(Character::isDigit) ? Long.parseLong(s) : null);
                }
                case "abertura", "prazo", "data_prevista", "conclusao" -> out.put(k, Py.iso(v));
                case "numero" -> out.put(k, txt(v, 15));
                case "obs" -> {
                    String s = Py.s(v).strip();
                    out.put(k, s.isEmpty() ? null : s.substring(0, Math.min(2000, s.length())));
                }
                case "checklist" -> out.put(k, checklist(v));
                default -> out.put(k, txt(v, 200));
            }
        }
        Object vt = out.get("vinc_tab");
        if (vt != null && !TABS.contains(vt)) throw new IllegalArgumentException("Projeto inválido.");
        if (out.containsKey("vinc_tab") && !Py.truthy(out.get("vinc_ref"))) out.put("vinc_tab", null);
        if (out.containsKey("status")) out.put("status", status(Py.truthy(out.get("status")) ? out.get("status") : "Novo"));
        if (out.containsKey("condicao")) {
            String c = (Py.truthy(out.get("condicao")) ? Py.str(out.get("condicao")) : "aberto").toLowerCase();
            if (c.equals("atrasado")) c = "aberto";
            if (!CONDICOES.containsKey(c)) throw new IllegalArgumentException("Condição inválida.");
            out.put("condicao", c);
        }
        if (out.containsKey("prioridade")) {
            String c = (Py.truthy(out.get("prioridade")) ? Py.str(out.get("prioridade")) : "media").toLowerCase();
            if (!PRIORIDADES.containsKey(c)) throw new IllegalArgumentException("Prioridade inválida.");
            out.put("prioridade", c);
        }
        if (!parcial && !Py.truthy(out.get("tipo"))) throw new IllegalArgumentException("Informe o tipo de atividade.");
        return out;
    }

    public static String condicao(Map<String, Object> r, String hoje) {
        if (hoje == null) hoje = LocalDate.now().toString();
        String c = (Py.truthy(r.get("condicao")) ? Py.str(r.get("condicao")) : "aberto").toLowerCase();
        if (c.equals("cancelado") || c.equals("fechado")) return c;
        Object st = r.get("status");
        if (st != null && CANCELADOS.contains(st)) return "cancelado";
        if (st != null && FECHADOS.contains(st)) return "fechado";
        return Py.truthy(r.get("prazo")) && Py.str(r.get("prazo")).compareTo(hoje) < 0 ? "atrasado" : "aberto";
    }

    static Map<String, Object> projeto(Conexao con, Object tab, Object ref) {
        if (!(tab instanceof String t) || !TABS.contains(t) || !Py.truthy(ref)) return null;
        String campo = t.equals("preventiva") ? "id_contrato" : t.equals("seguros") ? "numero" : "id_projeto";
        Row r = con.execute("SELECT " + campo + " AS cod, cliente FROM " + t + " WHERE id=?", Py.toInt(ref)).fetchone();
        return r != null ? r.dict() : null;
    }

    public static List<Map<String, Object>> listar(Conexao con) {
        LocalDate hoje = LocalDate.now();
        List<Map<String, Object>> rows = Row.dicts(con.execute("SELECT * FROM protocolos ORDER BY id DESC").fetchall());
        for (Map<String, Object> r : rows) {
            Object ck = r.get("checklist");
            List<Object> lista = Json.lista(Py.truthy(ck) ? ck : "[]", "[]");
            r.put("checklist", lista);
            long pend = 0;
            for (Object c : lista) {
                Object sit = Py.asMap(c).get("situacao");
                if ("pendente".equals(sit) || "rejeitado".equals(sit)) pend++;
            }
            r.put("docs_pendentes", pend);
            String ca = condicao(r, hoje.toString());
            r.put("condicao_atual", ca);
            r.put("atrasado", ca.equals("atrasado"));
            r.put("coluna", r.get("status"));
            r.put("tom", TOM.getOrDefault(Py.s(r.get("status")), ""));
            Map<String, Object> p = projeto(con, r.get("vinc_tab"), r.get("vinc_ref"));
            r.put("projeto", p != null ? p.get("cod") : null);
            r.put("cliente", Py.truthy(r.get("cliente_nome")) ? r.get("cliente_nome") : (p != null ? p.get("cliente") : null));
            r.put("dias_prazo", Py.truthy(r.get("prazo")) ? ChronoUnit.DAYS.between(hoje, LocalDate.parse(Py.str(r.get("prazo")))) : null);
            String mov = Py.s(Py.or(r.get("ultima_mov"), Py.or(r.get("atualizado_em"), Py.or(r.get("criado_em"), ""))));
            if (mov.length() > 10) mov = mov.substring(0, 10);
            r.put("ultima_mov", mov.isEmpty() ? null : mov);
            r.put("parado", !mov.isEmpty() && (ca.equals("aberto") || ca.equals("atrasado"))
                    && ChronoUnit.DAYS.between(LocalDate.parse(mov), hoje) > PARADO_DIAS);
        }
        return rows;
    }

    static String proximoInterno(Conexao con) {
        long n = 0;
        for (Row r : con.execute("SELECT numero_interno FROM protocolos WHERE numero_interno LIKE 'PRT-%'")) {
            String v = Py.str(r.get(0));
            String tail = v.length() > 4 ? v.substring(4) : "";
            if (!tail.isEmpty() && tail.chars().allMatch(Character::isDigit)) n = Math.max(n, Long.parseLong(tail));
        }
        return String.format("PRT-%04d", n + 1);
    }

    public static Map<String, Object> salvar(Conexao con, Map<String, Object> d, Long pid0) {
        Map<String, Object> p = limpa(d, pid0 != null);
        if (Py.truthy(p.get("vinc_tab")) && Py.truthy(p.get("vinc_ref")) && projeto(con, p.get("vinc_tab"), p.get("vinc_ref")) == null) {
            throw new IllegalArgumentException("Projeto não encontrado.");
        }
        String ag = agora();
        long pid = Db.comTrava(() -> {
            long id;
            if (pid0 == null) {
                p.putIfAbsent("status", "Novo");
                p.putIfAbsent("condicao", "aberto");
                p.putIfAbsent("prioridade", "media");
                p.put("abertura", Py.truthy(p.get("abertura")) ? p.get("abertura") : LocalDate.now().toString());
                if (!Py.truthy(p.get("checklist")) && !modeloChecklist(p.get("tipo")).isEmpty()) p.put("checklist", checklist(modeloChecklist(p.get("tipo"))));
                p.put("numero_interno", proximoInterno(con));
                p.put("criado_por", Trilha.lancador());
                p.put("criado_em", ag);
                p.put("atualizado_em", ag);
                p.put("ultima_mov", ag);
                List<String> cols = new ArrayList<>(p.keySet());
                id = con.executeL("INSERT INTO protocolos (" + String.join(",", cols) + ") VALUES (" + VendasCrm.marcas(cols.size()) + ")",
                        new ArrayList<>(p.values())).lastrowid;
                Trilha.registrar(con, "criar", "protocolos", id, null, p);
            } else {
                id = pid0;
                Row antes = con.execute("SELECT * FROM protocolos WHERE id=?", id).fetchone();
                if (antes == null) throw new NoSuchElementException("Protocolo não encontrado.");
                p.remove("numero_interno");
                if (!p.isEmpty()) {
                    p.put("atualizado_em", ag);
                    for (String k : List.of("status", "condicao")) {
                        if (!Objects.equals(p.get(k), antes.get(k))) {
                            p.put("ultima_mov", ag);
                            break;
                        }
                    }
                    StringBuilder set = new StringBuilder();
                    for (String c : p.keySet()) set.append(set.length() > 0 ? "," : "").append(c).append("=?");
                    List<Object> args = new ArrayList<>(p.values());
                    args.add(id);
                    con.executeL("UPDATE protocolos SET " + set + " WHERE id=?", args);
                    Trilha.registrar(con, "alterar", "protocolos", id, antes.dict(), con.execute("SELECT * FROM protocolos WHERE id=?", id).fetchone().dict());
                }
            }
            con.commit();
            return id;
        });
        Map<String, Object> fin = null;
        for (Map<String, Object> r : listar(con)) {
            if (Py.toInt(r.get("id")) == pid) {
                fin = r;
                break;
            }
        }
        homologado.marcar(con, fin);
        return fin;
    }

    public static Map<String, Object> excluir(Conexao con, long pid) {
        Db.comTrava(() -> {
            Row antes = con.execute("SELECT * FROM protocolos WHERE id=?", pid).fetchone();
            if (antes == null) throw new NoSuchElementException("Protocolo não encontrado.");
            con.execute("DELETE FROM protocolos WHERE id=?", pid);
            Trilha.registrar(con, "excluir", "protocolos", pid, antes.dict(), null);
            con.commit();
        });
        return Py.map("ok", true);
    }

    public static List<Map<String, Object>> historico(Conexao con, long pid) {
        return Row.dicts(con.execute("SELECT quando, papel, acao, antes, depois FROM trilha WHERE tabela='protocolos' AND ref=? ORDER BY id DESC LIMIT 50",
                String.valueOf(pid)).fetchall());
    }

    public static List<Map<String, Object>> projetos(Conexao con) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (String tab : List.of("instalacao", "manutencao")) {
            String cid = con.colunas(tab).contains("cidade") ? "cidade" : "NULL";
            for (Row r : con.execute("SELECT id, id_projeto, cliente, cliente_id, " + cid + " AS cidade FROM " + tab + " ORDER BY id DESC LIMIT 800")) {
                out.add(Py.map("vinc_tab", tab, "vinc_ref", r.get("id"), "codigo", r.get("id_projeto"), "cliente", r.get("cliente"),
                        "cliente_id", r.get("cliente_id"), "cidade", r.get("cidade")));
            }
        }
        return out;
    }

    public static Map<String, Object> opcoes(Conexao con) {
        List<Object> st = new ArrayList<>();
        for (String s : STATUS) st.add(Py.map("nome", s, "tom", TOM.getOrDefault(s, "")));
        List<Object> resp = new ArrayList<>();
        if (Trilha.chefe() || Trilha.gestor()) for (Map<String, Object> p : Agenda.pessoas(con, false)) resp.add(p.get("nome"));
        else if (Trilha.usuario() != null) resp.add(Trilha.usuario().get("nome"));
        List<Object> clientes = new ArrayList<>();
        for (Row r : con.execute("SELECT id, nome FROM fiscal_tomadores ORDER BY nome COLLATE NOCASE LIMIT 3000")) {
            clientes.add(Py.map("id", r.get("id"), "nome", r.get("nome")));
        }
        return Py.map("status", st, "condicoes", CONDICOES, "prioridades", PRIORIDADES, "situacoes_doc", SITUACOES_DOC,
                "modelos_checklist", CHECKLIST_MODELO, "listas", listas(con), "proximo", proximoInterno(con), "projetos", projetos(con),
                "responsaveis", resp, "clientes", clientes);
    }

    public static Object rota(Pedido p) {
        Conexao con = p.con();
        String sub = p.parte(1), m = p.method(), p2 = p.parte(2);
        Long rid = !p2.isEmpty() && p2.chars().allMatch(Character::isDigit) ? Long.parseLong(p2) : null;
        Map<String, Object> body = p.corpo();
        if (sub.equals("protocolos-opcoes") && m.equals("GET")) return opcoes(con);
        if (sub.equals("protocolos-listas")) {
            if (m.equals("POST")) return salvarLista(con, body);
            if (m.equals("DELETE") && rid != null) return excluirLista(con, rid);
            return listas(con);
        }
        if (rid == null) {
            if (m.equals("GET")) return listar(con);
            if (m.equals("POST")) return salvar(con, body, null);
        } else {
            if (p.n() == 4 && p.parte(3).equals("historico") && m.equals("GET")) return historico(con, rid);
            if (m.equals("PUT")) return salvar(con, body, rid);
            if (m.equals("DELETE")) return excluir(con, rid);
        }
        throw new NoSuchElementException("Rota não encontrada.");
    }
}
