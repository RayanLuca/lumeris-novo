package br.com.lumeris.erp.vendas;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import br.com.lumeris.erp.fin.Tabelas;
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
 * Status dos projetos (projeto_status.py, 8/12/2026): esteira única kit → instalação → homologação de cada projeto de
 * instalação, com os efeitos no Financeiro (compra do kit, homologado/data para a bonificação, status do projeto).
 * A conversão única dos três quadros antigos (garantir) não entra: o banco migrado já vem com a etapa única.
 */
public final class ProjetoStatus {
    private ProjetoStatus() {}

    public static final List<String> ETAPAS = List.of("AGUARDANDO COMPRA DO KIT", "KIT COMPRADO", "KIT ENTREGUE", "INSTALAÇÃO AGENDADA", "EM INSTALAÇÃO",
            "INSTALAÇÃO CONCLUÍDA", "EM HOMOLOGAÇÃO", "HOMOLOGADO");
    public static final Map<String, String> GRUPO = new LinkedHashMap<>();
    static final String SETOR = "projeto";
    static final List<String> STATUS_FIN = List.of("A INICIAR", "EM ANDAMENTO", "EXECUTADO", "FINALIZADO");
    static final Set<String> FIM_PROTOCOLO = Set.of("Concluído", "Medidor substituído", "Ligação concluída");
    static final List<String> CAMPOS = List.of("kit_fornecedor", "kit_fornecedor_id", "kit_nf", "kit_data_compra", "kit_previsao", "kit_entrega",
            "inst_agendada", "inst_equipe", "inst_inicio", "inst_fim", "homol_protocolo", "homol_pedido", "obs");
    static final Set<String> DATAS = Set.of("kit_data_compra", "kit_previsao", "kit_entrega", "inst_agendada", "inst_inicio", "inst_fim", "homol_pedido");

    static {
        for (int i = 0; i < ETAPAS.size(); i++) GRUPO.put(ETAPAS.get(i), i < 3 ? "kit" : i < 6 ? "instalacao" : "homologacao");
        Protocolos.homologado = ProjetoStatus::homologadoPeloProtocolo;
    }

    /** Força o bloco static (liga o gancho do protocolo) no início do servidor. */
    public static void ligar() {}

    static String agora() {
        return LocalDateTime.now().withNano(0).toString();
    }

    static String etapa(Conexao con, long ref) {
        Row r = con.execute("SELECT etapa FROM obra_status WHERE vinc_tab='instalacao' AND vinc_ref=? AND setor=?", ref, SETOR).fetchone();
        return r != null ? Py.str(r.get("etapa")) : ETAPAS.get(0);
    }

    static Map<String, Object> projeto(Conexao con, long ref) {
        Row r = con.execute("SELECT * FROM instalacao WHERE id=?", ref).fetchone();
        if (r == null) throw new NoSuchElementException("Projeto não encontrado.");
        return r.dict();
    }

    static Map<String, Object> detalhes(Conexao con, long ref) {
        Row r = con.execute("SELECT * FROM projeto_detalhes WHERE vinc_ref=?", ref).fetchone();
        return r != null ? r.dict() : new LinkedHashMap<>();
    }

    // ===================================================================== efeitos no Financeiro
    static void sincronizarFin(Conexao con, long ref, String etapa, String dataHomol) {
        Map<String, Object> p = projeto(con, ref);
        Map<String, Object> pay = new LinkedHashMap<>();
        int n = ETAPAS.indexOf(etapa);
        if (etapa.equals("HOMOLOGADO")) {
            if (!"Sim".equals(p.get("homologado")) || (dataHomol != null && !dataHomol.equals(p.get("data_homologacao")))) {
                pay.put("homologado", "Sim");
                pay.put("data_homologacao", dataHomol != null ? dataHomol
                        : Py.truthy(p.get("data_homologacao")) ? p.get("data_homologacao") : LocalDate.now().toString());
            }
        } else if ("Sim".equals(p.get("homologado"))) {
            pay.put("homologado", "Não");
            pay.put("data_homologacao", null);
        }
        String atual = Py.s(p.get("status_projeto")).strip().toUpperCase();
        int pos = Math.max(STATUS_FIN.indexOf(atual), 0);
        Integer alvo = null;
        if (n >= ETAPAS.indexOf("INSTALAÇÃO CONCLUÍDA")) alvo = 2;
        else if (n >= ETAPAS.indexOf("EM INSTALAÇÃO")) alvo = 1;
        if (alvo != null && pos < alvo) pay.put("status_projeto", STATUS_FIN.get(alvo));
        if (!pay.isEmpty()) Tabelas.update(con, "instalacao", ref, pay);
    }

    public static String mudarEtapa(Conexao con, long ref, Object etapa0, String dataHomol, boolean soAvancar, String origem) {
        String et = Py.s(etapa0).toUpperCase();
        if (!ETAPAS.contains(et)) throw new IllegalArgumentException("Etapa inválida.");
        projeto(con, ref);
        String antes = etapa(con, ref);
        if (soAvancar && ETAPAS.indexOf(et) <= ETAPAS.indexOf(antes)) return antes;
        Db.comTrava(() -> {
            if (!et.equals(antes)) {
                con.execute("INSERT INTO obra_status (vinc_tab, vinc_ref, setor, etapa, por, atualizado_em) VALUES ('instalacao',?,?,?,?,?) "
                        + "ON CONFLICT (vinc_tab, vinc_ref, setor) DO UPDATE SET etapa=excluded.etapa, por=excluded.por, "
                        + "atualizado_em=excluded.atualizado_em", ref, SETOR, et, Trilha.lancador(), agora());
                Map<String, Object> depois = Py.map("etapa", et);
                if (origem != null) depois.put("origem", origem);
                Trilha.registrar(con, "status", "obra_status", "instalacao#" + ref + "#" + SETOR, Py.map("etapa", antes), depois);
                con.commit();
            }
            sincronizarFin(con, ref, et, dataHomol);
        });
        return et;
    }

    public static void homologadoPeloProtocolo(Conexao con, Map<String, Object> prot) {
        if (prot == null || !"instalacao".equals(prot.get("vinc_tab")) || !Py.truthy(prot.get("vinc_ref"))) return;
        if (!Py.s(prot.get("tipo")).toLowerCase().contains("homolog") || !FIM_PROTOCOLO.contains(Py.s(prot.get("status")))) return;
        String data = Py.truthy(prot.get("conclusao")) ? Py.str(prot.get("conclusao")) : LocalDate.now().toString();
        mudarEtapa(con, Py.toInt(prot.get("vinc_ref")), "HOMOLOGADO", data, true, "protocolo " + prot.get("numero_interno"));
    }

    public static void peloServico(Conexao con, Object ref, String status) {
        String alvo = switch (status) {
            case "programada" -> "INSTALAÇÃO AGENDADA";
            case "em_andamento" -> "EM INSTALAÇÃO";
            case "concluida" -> "INSTALAÇÃO CONCLUÍDA";
            default -> null;
        };
        if (alvo != null && Py.truthy(ref)) mudarEtapa(con, Py.toInt(ref), alvo, null, true, "Instalações");
    }

    // ===================================================================== leitura
    public static List<Map<String, Object>> listar(Conexao con, Map<String, String> q) {
        Map<Long, Map<String, Object>> st = new LinkedHashMap<>(), det = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT * FROM obra_status WHERE vinc_tab='instalacao' AND setor=?", SETOR)) st.put(Py.toInt(r.get("vinc_ref")), r.dict());
        for (Row r : con.execute("SELECT * FROM projeto_detalhes")) det.put(Py.toInt(r.get("vinc_ref")), r.dict());
        Map<Long, List<Object>> prots = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT vinc_ref, numero_interno, status FROM protocolos WHERE vinc_tab='instalacao' AND vinc_ref IS NOT NULL ORDER BY id")) {
            prots.computeIfAbsent(Py.toInt(r.get("vinc_ref")), k -> new ArrayList<>()).add(r.get("numero_interno") + " · " + r.get("status"));
        }
        LocalDate hoje = LocalDate.now();
        List<Map<String, Object>> out = new ArrayList<>();
        for (Row r : con.execute("SELECT id, id_projeto, cliente, empresa, vendedor, inicio, modulos, compra_kit, status_projeto, homologado, "
                + "data_homologacao, data_conclusao, equipe FROM instalacao ORDER BY id DESC").fetchall()) {
            long id = Py.toInt(r.get("id"));
            Map<String, Object> s = st.get(id);
            Map<String, Object> d = det.getOrDefault(id, Map.of());
            String et = s != null ? Py.str(s.get("etapa")) : ETAPAS.get(0);
            if (q != null && Py.truthy(q.get("ocultar_finalizados")) && et.equals("HOMOLOGADO")
                    && Py.s(r.get("status_projeto")).toUpperCase().equals("FINALIZADO")) continue;
            Object desde = s != null && Py.truthy(s.get("atualizado_em")) ? s.get("atualizado_em") : r.get("inicio");
            Object dias = null;
            if (Py.truthy(desde)) {
                String ds = Py.str(desde);
                try {
                    dias = ChronoUnit.DAYS.between(LocalDate.parse(ds.length() > 10 ? ds.substring(0, 10) : ds), hoje);
                } catch (RuntimeException e) {
                    dias = null;
                }
            }
            out.add(Py.map("vinc_tab", "instalacao", "vinc_ref", r.get("id"), "id_projeto", r.get("id_projeto"), "cliente", r.get("cliente"),
                    "empresa", r.get("empresa"), "vendedor", r.get("vendedor"), "data", r.get("inicio"), "modulos", r.get("modulos"),
                    "compra_kit", r.get("compra_kit"), "status_projeto", r.get("status_projeto"), "homologado", r.get("homologado"),
                    "data_homologacao", r.get("data_homologacao"), "entrega_tecnica", r.get("data_conclusao"), "equipe", r.get("equipe"),
                    "coluna", et, "grupo", GRUPO.get(et), "dias_etapa", dias, "por", s != null ? s.get("por") : null,
                    "kit_fornecedor", d.get("kit_fornecedor"), "kit_previsao", d.get("kit_previsao"), "inst_agendada", d.get("inst_agendada"),
                    "protocolos", prots.getOrDefault(id, new ArrayList<>())));
        }
        return out;
    }

    public static Map<String, Object> ficha(Conexao con, long ref) {
        Map<String, Object> p = projeto(con, ref);
        List<Map<String, Object>> prots = Row.dicts(con.execute("SELECT id, numero_interno, numero, tipo, concessionaria, status, prazo FROM protocolos "
                + "WHERE vinc_tab='instalacao' AND vinc_ref=? ORDER BY id DESC", ref).fetchall());
        List<Map<String, Object>> servs;
        try {
            servs = Row.dicts(con.execute("SELECT id, tipo, status, data_prevista, data_conclusao, responsavel FROM servicos "
                    + "WHERE vinc_tab='instalacao' AND vinc_ref=? ORDER BY id DESC", ref).fetchall());
        } catch (RuntimeException e) {
            servs = new ArrayList<>();
        }
        List<Map<String, Object>> hist = Row.dicts(con.execute("SELECT quando, papel, antes, depois FROM trilha WHERE tabela='obra_status' AND ref=? "
                + "ORDER BY id DESC LIMIT 30", "instalacao#" + ref + "#" + SETOR).fetchall());
        List<Object> forn = new ArrayList<>();
        for (Row r : con.execute("SELECT id, nome, fantasia FROM estoque_fornecedores WHERE COALESCE(ativo,1)=1 ORDER BY COALESCE(fantasia, nome) COLLATE NOCASE")) {
            forn.add(Py.map("id", r.get("id"), "nome", Py.truthy(r.get("fantasia")) ? r.get("fantasia") : r.get("nome")));
        }
        Map<String, Object> proj = new LinkedHashMap<>();
        for (String k : List.of("id", "id_projeto", "cliente", "empresa", "vendedor", "inicio", "modulos", "compra_kit", "status_projeto", "homologado",
                "data_homologacao", "data_conclusao", "equipe")) proj.put(k, p.get(k));
        return Py.map("projeto", proj, "etapa", etapa(con, ref), "detalhes", detalhes(con, ref), "protocolos", prots, "servicos", servs,
                "historico", hist, "fornecedores", forn, "etapas", ETAPAS);
    }

    // ===================================================================== gravação da ficha
    public static Map<String, Object> salvar(Conexao con, long ref, Map<String, Object> d) {
        Map<String, Object> p = projeto(con, ref);
        Map<String, Object> det = new LinkedHashMap<>();
        for (String k : CAMPOS) {
            if (!d.containsKey(k)) continue;
            Object v = d.get(k);
            if (DATAS.contains(k)) det.put(k, Py.iso(v));
            else if (k.equals("kit_fornecedor_id")) {
                String s = Py.s(v);
                det.put(k, !s.isEmpty() && s.chars().allMatch(Character::isDigit) ? Long.parseLong(s) : null);
            } else if (v == null) det.put(k, null);
            else {
                String s = String.join(" ", Py.str(v).strip().split("\\s+"));
                det.put(k, s.isEmpty() ? null : s.substring(0, Math.min(500, s.length())));
            }
        }
        if (Py.truthy(det.get("kit_fornecedor_id"))) {
            Row f = con.execute("SELECT nome, fantasia FROM estoque_fornecedores WHERE id=?", det.get("kit_fornecedor_id")).fetchone();
            if (f == null) throw new IllegalArgumentException("Fornecedor não encontrado.");
            det.put("kit_fornecedor", Py.truthy(f.get("fantasia")) ? f.get("fantasia") : f.get("nome"));
        }
        Db.comTrava(() -> {
            if (!det.isEmpty()) {
                Map<String, Object> antes = detalhes(con, ref);
                det.put("atualizado_por", Trilha.lancador());
                det.put("atualizado_em", agora());
                List<String> cols = new ArrayList<>(det.keySet());
                StringBuilder upd = new StringBuilder();
                for (String c : cols) upd.append(upd.length() > 0 ? "," : "").append(c).append("=excluded.").append(c);
                List<Object> args = new ArrayList<>();
                args.add(ref);
                args.addAll(det.values());
                con.executeL("INSERT INTO projeto_detalhes (vinc_ref, " + String.join(",", cols) + ") VALUES (?, " + VendasCrm.marcas(cols.size()) + ") "
                        + "ON CONFLICT (vinc_ref) DO UPDATE SET " + upd, args);
                Trilha.registrar(con, "alterar", "projeto_detalhes", ref, antes.isEmpty() ? null : antes, det);
                con.commit();
            }
            if (d.containsKey("compra_kit")) {
                Double v = !Py.s(d.get("compra_kit")).strip().isEmpty() ? Py.round(Py.num(d.get("compra_kit")), 2) : null;
                if (v != null && v < 0) throw new IllegalArgumentException("O valor do kit não pode ser negativo.");
                Object atual = p.get("compra_kit");
                Double atualD = atual == null ? null : Py.num(atual);
                if (!Objects.equals(v, atualD)) Tabelas.update(con, "instalacao", ref, Py.map("compra_kit", v));
            }
            if (Py.truthy(d.get("etapa"))) mudarEtapa(con, ref, d.get("etapa"), Py.iso(d.get("data_homologacao")), false, null);
            else if (d.containsKey("data_homologacao") && etapa(con, ref).equals("HOMOLOGADO") && Py.iso(d.get("data_homologacao")) != null) {
                sincronizarFin(con, ref, "HOMOLOGADO", Py.iso(d.get("data_homologacao")));
            }
        });
        return ficha(con, ref);
    }

    public static Object rota(Pedido p) {
        Conexao con = p.con();
        String m = p.method(), p2 = p.parte(2);
        Long rid = !p2.isEmpty() && p2.chars().allMatch(Character::isDigit) ? Long.parseLong(p2) : null;
        if (rid == null && m.equals("GET")) return Py.map("etapas", ETAPAS, "grupos", GRUPO, "projetos", listar(con, p.q()));
        if (rid != null && m.equals("GET")) return ficha(con, rid);
        if (rid != null && m.equals("PUT")) return salvar(con, rid, p.corpo());
        throw new NoSuchElementException("Rota não encontrada.");
    }
}
