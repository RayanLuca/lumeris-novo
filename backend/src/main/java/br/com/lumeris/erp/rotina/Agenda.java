package br.com.lumeris.erp.rotina;

import br.com.lumeris.erp.base.Conexao;
import br.com.lumeris.erp.base.Db;
import br.com.lumeris.erp.base.Py;
import br.com.lumeris.erp.base.Row;
import br.com.lumeris.erp.base.Trilha;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Predicate;

/**
 * Agenda e cronograma semanal (agenda.py): compromissos (uma vez, mensal, anual), rotinas por dia da semana, feito/não
 * feito, agenda de cada login com a trava da agenda de todos e as tarefas do CRM do responsável.
 */
public final class Agenda {
    private Agenda() {}

    public static final List<String> CATEGORIAS = List.of("Bancos", "Contas a pagar", "Contas a receber", "Faturamento", "Folha e RH", "Contabilidade",
            "Impostos", "Projetos", "Estoque", "Gestão", "Outros");
    public static final List<String> RECS = List.of("unica", "mensal", "anual");
    public static final List<String> MODOS = List.of("dia", "dia_util", "ultimo_util");
    public static final List<String> AJUSTES = List.of("antecipar", "adiar", "manter");
    public static final Map<String, String> TELAS = new LinkedHashMap<>();

    static {
        String[][] t = {{"", ""}, {"conciliacao", "Conciliação bancária"}, {"pagar", "Contas a pagar"}, {"receber", "Contas a receber"},
                {"continua", "Manutenção preventiva"}, {"instalacao", "Projetos instalação"}, {"manutencao", "Projetos manutenção"},
                {"projeto360", "Projeto 360°"}, {"estoque", "Estoque de materiais"}, {"presenca", "Controle de presença"}, {"rh", "RH e Pessoas"},
                {"folha", "Folha de pagamento"}, {"relatorio", "Relatório semanal / mensal"}, {"painel", "Painel executivo"}, {"dre", "DRE"},
                {"custos", "Contas fixas / variáveis"}, {"fluxo", "Fluxo de caixa"}, {"extrato", "Extrato de movimentações"},
                {"comercial", "Relatórios › Comercial"}};
        for (String[] x : t) TELAS.put(x[0], x[1]);
    }

    /** vendas_crm.concluir_atividade (tarefa do CRM concluída pela agenda): ligado pelo módulo de vendas. */
    public interface ConcluirCrm {
        Object concluir(Conexao con, long aid, Map<String, Object> d);
    }

    public static volatile ConcluirCrm concluirCrm = (con, a, d) -> {
        throw new IllegalStateException("CRM não ligado");
    };

    static String agora() {
        return LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss"));
    }

    static String txt(Object v) {
        String s = Py.s(v).strip();
        return s.isEmpty() ? null : s;
    }

    public static String hora(Object v, String nome) {
        String s = Py.s(v).strip();
        try {
            String[] p = s.split(":", -1);
            if (p.length != 2) throw new NumberFormatException();
            int h = Integer.parseInt(p[0].strip()), m = Integer.parseInt(p[1].strip());
            if (!(h >= 0 && h <= 23 && m >= 0 && m <= 59)) throw new NumberFormatException();
            return String.format("%02d:%02d", h, m);
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException(nome + " inválido (use HH:MM).");
        }
    }

    static String horaOpc(Object v, String nome) {
        return Py.s(v).strip().isEmpty() ? null : hora(v, nome);
    }

    static Set<String> feriados(Conexao con) {
        Set<String> s = new HashSet<>();
        for (Row r : con.execute("SELECT data FROM feriados")) s.add(Py.str(r.get("data")));
        return s;
    }

    static boolean util(LocalDate d, Set<String> fer) {
        return d.getDayOfWeek().getValue() <= 5 && !fer.contains(d.toString());
    }

    static int weekday(LocalDate d) {
        return d.getDayOfWeek().getValue() - 1;
    }

    // ------------------------------------------------------------------ agenda de cada login
    public static List<Map<String, Object>> pessoas(Conexao con, boolean soEquipe) {
        List<Map<String, Object>> rows = new ArrayList<>();
        try {
            for (Row r : con.execute("SELECT id, nome FROM acesso_usuarios WHERE bloqueado=0 ORDER BY nome COLLATE NOCASE")) {
                rows.add(Py.map("id", r.get("id"), "nome", r.get("nome")));
            }
        } catch (RuntimeException e) {
            return new ArrayList<>();
        }
        if (soEquipe) rows.removeIf(r -> !Trilha.naEquipe(r.get("id")));
        return rows;
    }

    public static List<Map<String, Object>> visiveis(Conexao con) {
        if (Trilha.chefe() || Trilha.funcao("ver_agenda_todos")) return pessoas(con, false);
        return Trilha.gestor() ? pessoas(con, true) : new ArrayList<>();
    }

    static Long eu() {
        Map<String, Object> u = Trilha.usuario();
        return u != null ? Py.toInt(u.get("id")) : null;
    }

    static Long dono(Conexao con, Map<String, Object> d, Object atual) {
        Long eu = eu();
        if (!Trilha.chefe() && !Trilha.gestor()) return eu;
        Object v = d.containsKey("dono_id") ? d.get("dono_id") : (atual != null ? atual : eu);
        if (v == null || "".equals(v)) return eu;
        long id;
        try {
            id = v instanceof Number n ? n.longValue() : Long.parseLong(Py.str(v).strip());
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("Dono da agenda inválido.");
        }
        if (con.execute("SELECT 1 FROM acesso_usuarios WHERE id=?", id).fetchone() == null) {
            throw new IllegalArgumentException("Login não encontrado para esta agenda.");
        }
        if (!Trilha.naEquipe(id)) throw new SecurityException("Esta pessoa não é da sua equipe.");
        return id;
    }

    static void podeMexer(Map<String, Object> row, String acao) {
        if (Trilha.chefe()) return;
        if (Py.truthy(row.get("bloqueio"))) {
            if (Trilha.funcao("travar_agenda")) return;
            throw new SecurityException("Só quem tem acesso total ou a função \"Travar a agenda de todos\" mexe na trava da agenda.");
        }
        if (row.get("dono_id") == null || !Trilha.naEquipe(row.get("dono_id"))) {
            throw new SecurityException("Só o dono deste compromisso (ou o gestor da equipe dele) pode " + acao + ".");
        }
    }

    public static Map<String, Object> conflito(Conexao con, Object data0, String hora, Object ignorar) {
        LocalDate data = Py.parseDate(data0);
        if (data == null) return null;
        for (Row r : con.execute("SELECT * FROM agenda_itens WHERE bloqueio=1 AND ativo=1 AND data<=? AND COALESCE(ate_data, data)>=?",
                data.toString(), data.toString()).fetchall()) {
            if (ignorar != null && Objects.equals(r.get("id"), ignorar)) continue;
            String hi = Py.s(r.get("hora_ini"));
            if (hi.isEmpty() || (hora != null && !hora.isEmpty() && hi.compareTo(hora) <= 0
                    && hora.compareTo(Py.truthy(r.get("hora_fim")) ? Py.str(r.get("hora_fim")) : "24:00") < 0)) {
                return r.dict();
            }
        }
        return null;
    }

    public static void checarTrava(Conexao con, Object data, String hora) {
        Map<String, Object> b = conflito(con, data, hora, null);
        if (b != null) {
            String faixa = Py.truthy(b.get("hora_ini")) ? b.get("hora_ini") + " às " + b.get("hora_fim") : "o dia todo";
            LocalDate dd = Py.parseDate(data);
            throw new IllegalArgumentException("Agenda travada em " + dd.format(DateTimeFormatter.ofPattern("dd/MM/yyyy")) + " (" + faixa + "): "
                    + b.get("titulo") + ". Escolha outro dia ou horário.");
        }
    }

    // ------------------------------------------------------------------ cadastro
    public static List<Map<String, Object>> itens(Conexao con) {
        return Row.dicts(con.execute("SELECT * FROM agenda_itens ORDER BY ativo DESC, rec, COALESCE(dia, 99), data, titulo COLLATE NOCASE").fetchall());
    }

    static boolean sim(Object v) {
        return v instanceof Boolean b ? b : (v instanceof Number n ? n.doubleValue() == 1 : "1".equals(v) || "true".equals(v));
    }

    static boolean desligado(Object v) {
        return v instanceof Boolean b ? !b : (v instanceof Number n ? n.doubleValue() == 0 : "0".equals(v));
    }

    public static long salvarItem(Conexao con, Map<String, Object> d, Long iid0) {
        Map<String, Object> antes = null;
        if (iid0 != null) {
            Row r = con.execute("SELECT * FROM agenda_itens WHERE id=?", iid0).fetchone();
            if (r == null) throw new IllegalArgumentException("Compromisso não encontrado.");
            antes = r.dict();
            podeMexer(antes, "alterar");
        }
        int bloqueio = sim(d.get("bloqueio")) ? 1 : 0;
        if (bloqueio == 1 && !Trilha.funcao("travar_agenda")) {
            throw new SecurityException("Só quem tem acesso total ou a função \"Travar a agenda de todos\" trava a agenda de todos.");
        }
        String titulo = txt(d.get("titulo"));
        if (titulo == null) throw new IllegalArgumentException(bloqueio == 0 ? "Informe o que precisa ser feito." : "Informe o motivo da trava (ex.: reunião geral).");
        String rec = Py.truthy(d.get("rec")) ? Py.str(d.get("rec")) : "unica";
        if (!RECS.contains(rec)) throw new IllegalArgumentException("Repetição inválida.");
        if (bloqueio == 1 && !rec.equals("unica")) throw new IllegalArgumentException("A trava da agenda vale para uma data ou um período (sem repetição).");
        String hi = horaOpc(d.get("hora_ini"), "Horário de início"), hf = horaOpc(d.get("hora_fim"), "Horário de fim");
        if ((hi != null) != (hf != null) && bloqueio == 1) {
            throw new IllegalArgumentException("Informe o horário de início e de fim da trava (ou deixe os dois vazios para o dia todo).");
        }
        if (hi != null && hf != null && hf.compareTo(hi) <= 0) throw new IllegalArgumentException("O horário de fim precisa ser depois do início.");
        LocalDate data = Py.parseDate(d.get("data"));
        String modo = Py.truthy(d.get("modo")) ? Py.str(d.get("modo")) : "dia";
        Long dia = null;
        if (rec.equals("unica") || rec.equals("anual")) {
            if (data == null) throw new IllegalArgumentException("Informe a data.");
            modo = "dia";
        } else {
            if (!MODOS.contains(modo)) throw new IllegalArgumentException("Tipo de dia inválido.");
            if (!modo.equals("ultimo_util")) {
                try {
                    Object x = d.get("dia");
                    dia = x instanceof Number n ? n.longValue() : Long.parseLong(Py.str(x).strip());
                } catch (RuntimeException e) {
                    throw new IllegalArgumentException("Informe o dia do mês.");
                }
                if (dia < 1 || dia > (modo.equals("dia") ? 31 : 23)) {
                    throw new IllegalArgumentException(modo.equals("dia") ? "Dia do mês inválido." : "O dia útil vai de 1 a 23.");
                }
            }
            data = null;
        }
        String ajuste = Py.truthy(d.get("ajuste")) ? Py.str(d.get("ajuste")) : "antecipar";
        if (!AJUSTES.contains(ajuste)) throw new IllegalArgumentException("Ajuste de fim de semana inválido.");
        LocalDate ini = Py.parseDate(d.get("inicio")), fim = Py.parseDate(d.get("fim"));
        if (!rec.equals("unica") && ini == null && iid0 == null) ini = LocalDate.now();
        if (ini != null && fim != null && fim.isBefore(ini)) throw new IllegalArgumentException("O fim da vigência é antes do início.");
        String tela = Py.truthy(d.get("tela")) ? Py.str(d.get("tela")) : "";
        LocalDate ateData = bloqueio == 1 ? Py.parseDate(d.get("ate_data")) : null;
        if (ateData != null && data != null && ateData.isBefore(data)) throw new IllegalArgumentException("O fim da trava é antes do início.");
        Long dono = bloqueio == 1 ? null : dono(con, d, antes != null ? antes.get("dono_id") : null);
        if (bloqueio == 0 && rec.equals("unica") && data != null) checarTrava(con, data, hi);
        String nomeDono = null;
        if (dono != null && dono != 0) {
            Row r = con.execute("SELECT nome FROM acesso_usuarios WHERE id=?", dono).fetchone();
            nomeDono = r != null ? Py.str(r.get("nome")) : null;
        }
        String cat = bloqueio == 1 ? "Gestão" : (txt(d.get("categoria")) != null ? txt(d.get("categoria")) : "Outros");
        Object resp = bloqueio == 1 ? "Todos" : (nomeDono != null ? nomeDono : txt(d.get("responsavel")));
        Object[] vals = {titulo, txt(d.get("descricao")), cat, rec, data != null ? data.toString() : null, dia, modo, ajuste,
                ini != null ? ini.toString() : null, fim != null ? fim.toString() : null, resp, TELAS.containsKey(tela) ? tela : "",
                desligado(d.get("ativo")) && d.get("ativo") != null ? 0 : 1, dono, bloqueio, hi, hf, ateData != null ? ateData.toString() : null};
        Map<String, Object> antesF = antes;
        return Db.comTrava(() -> {
            long iid;
            if (iid0 != null) {
                Object[] v = java.util.Arrays.copyOf(vals, vals.length + 1);
                v[vals.length] = iid0;
                con.execute("UPDATE agenda_itens SET titulo=?, descricao=?, categoria=?, rec=?, data=?, dia=?, modo=?, ajuste=?, inicio=?, fim=?, "
                        + "responsavel=?, tela=?, ativo=?, dono_id=?, bloqueio=?, hora_ini=?, hora_fim=?, ate_data=? WHERE id=?", v);
                iid = iid0;
            } else {
                Object[] v = java.util.Arrays.copyOf(vals, vals.length + 1);
                v[vals.length] = agora();
                iid = con.execute("INSERT INTO agenda_itens (titulo, descricao, categoria, rec, data, dia, modo, ajuste, inicio, fim, responsavel, tela, ativo, "
                        + "dono_id, bloqueio, hora_ini, hora_fim, ate_data, criado_em) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", v).lastrowid;
            }
            if (bloqueio == 1) {
                Trilha.registrar(con, antesF == null ? "travar agenda" : "alterar trava da agenda", "agenda_itens", iid, antesF,
                        Py.map("titulo", titulo, "data", vals[4], "ate", vals[vals.length - 1], "hora_ini", hi, "hora_fim", hf));
            }
            con.commit();
            return iid;
        });
    }

    public static void excluirItem(Conexao con, long iid) {
        Row r = con.execute("SELECT * FROM agenda_itens WHERE id=?", iid).fetchone();
        if (r == null) return;
        podeMexer(r.dict(), "excluir");
        Db.comTrava(() -> {
            con.execute("DELETE FROM agenda_feitos WHERE tipo='cal' AND ref=?", iid);
            con.execute("DELETE FROM agenda_itens WHERE id=?", iid);
            con.commit();
        });
    }

    // ------------------------------------------------------------------ em que dia cai
    static LocalDate diaDoMes(Map<String, Object> it, int ano, int mes, Set<String> fer) {
        int ult = LocalDate.of(ano, mes, 1).lengthOfMonth();
        String modo = Py.s(it.get("modo"));
        if (modo.equals("ultimo_util")) {
            LocalDate d = LocalDate.of(ano, mes, ult);
            while (!util(d, fer)) d = d.minusDays(1);
            return d;
        }
        if (modo.equals("dia_util")) {
            int n = 0;
            LocalDate d = LocalDate.of(ano, mes, 1);
            while (d.getMonthValue() == mes) {
                if (util(d, fer)) {
                    n++;
                    if (n == Py.toInt(it.get("dia"))) return d;
                }
                d = d.plusDays(1);
            }
            return null;
        }
        LocalDate d = LocalDate.of(ano, mes, (int) Math.min(Py.truthy(it.get("dia")) ? Py.toInt(it.get("dia")) : 1, ult));
        int passo = switch (Py.s(it.get("ajuste"))) {
            case "antecipar" -> -1;
            case "adiar" -> 1;
            default -> 0;
        };
        while (passo != 0 && !util(d, fer)) d = d.plusDays(passo);
        return d;
    }

    static List<LocalDate> datasItem(Map<String, Object> it, LocalDate de, LocalDate ate, Set<String> fer) {
        LocalDate ini = Py.parseDate(it.get("inicio")), fim = Py.parseDate(it.get("fim"));
        LocalDate lo = ini != null && ini.isAfter(de) ? ini : de;
        LocalDate hi = fim != null && fim.isBefore(ate) ? fim : ate;
        List<LocalDate> out = new ArrayList<>();
        if (hi.isBefore(lo)) return out;
        String rec = Py.s(it.get("rec"));
        if (rec.equals("unica")) {
            LocalDate d = Py.parseDate(it.get("data"));
            if (d != null) out.add(d);
        } else if (rec.equals("anual")) {
            LocalDate b = Py.parseDate(it.get("data"));
            for (int ano = lo.getYear(); ano <= hi.getYear(); ano++) {
                int ult = LocalDate.of(ano, b.getMonthValue(), 1).lengthOfMonth();
                out.add(LocalDate.of(ano, b.getMonthValue(), Math.min(b.getDayOfMonth(), ult)));
            }
        } else {
            int a = lo.getMonthValue() > 1 ? lo.getYear() : lo.getYear() - 1, m = lo.getMonthValue() > 1 ? lo.getMonthValue() - 1 : 12;
            int fa = hi.getMonthValue() < 12 ? hi.getYear() : hi.getYear() + 1, fm = hi.getMonthValue() < 12 ? hi.getMonthValue() + 1 : 1;
            while (a < fa || (a == fa && m <= fm)) {
                LocalDate d = diaDoMes(it, a, m, fer);
                if (d != null) out.add(d);
                if (m < 12) m++;
                else {
                    a++;
                    m = 1;
                }
            }
        }
        out.removeIf(d -> d.isBefore(lo) || d.isAfter(hi));
        return out;
    }

    // ------------------------------------------------------------------ cronograma semanal
    public static List<Map<String, Object>> rotinas(Conexao con) {
        return Row.dicts(con.execute("SELECT * FROM agenda_rotinas ORDER BY dia_semana, hora_ini, titulo COLLATE NOCASE").fetchall());
    }

    static Map<String, Object> camposRotina(Map<String, Object> d, Map<String, Object> base) {
        Map<String, Object> b = base == null ? Map.of() : base;
        java.util.function.Function<String, Object> g = k -> d.containsKey(k) ? d.get(k) : b.get(k);
        String titulo = txt(g.apply("titulo"));
        if (titulo == null) throw new IllegalArgumentException("Informe a atividade.");
        String hi = hora(g.apply("hora_ini"), "Horário de início"), hf = hora(g.apply("hora_fim"), "Horário de fim");
        if (hf.compareTo(hi) <= 0) throw new IllegalArgumentException("O horário de fim precisa ser depois do início.");
        LocalDate de = Py.parseDate(g.apply("de")), ate = Py.parseDate(g.apply("ate"));
        if (de != null && ate != null && ate.isBefore(de)) throw new IllegalArgumentException("O fim da vigência é antes do início.");
        String tela = Py.truthy(g.apply("tela")) ? Py.str(g.apply("tela")) : "";
        Object at = g.apply("ativo");
        return Py.map("titulo", titulo, "descricao", txt(g.apply("descricao")), "categoria", txt(g.apply("categoria")) != null ? txt(g.apply("categoria")) : "Outros",
                "hora_ini", hi, "hora_fim", hf, "de", de != null ? de.toString() : null, "ate", ate != null ? ate.toString() : null,
                "responsavel", txt(g.apply("responsavel")), "tela", TELAS.containsKey(tela) ? tela : "",
                "ativo", at != null && desligado(at) ? 0L : 1L, "dono_id", b.get("dono_id"));
    }

    static Map<String, Object> comDono(Conexao con, Map<String, Object> c, Map<String, Object> d, Object atual) {
        Long dn = dono(con, d, atual);
        c.put("dono_id", dn);
        if (dn != null && dn != 0) {
            Row r = con.execute("SELECT nome FROM acesso_usuarios WHERE id=?", dn).fetchone();
            if (r != null) c.put("responsavel", r.get("nome"));
        }
        return c;
    }

    static long diaSemana(Object v) {
        long x;
        try {
            x = v instanceof Number n ? n.longValue() : Long.parseLong(Py.str(v).strip());
        } catch (RuntimeException e) {
            throw new IllegalArgumentException("Dia da semana inválido.");
        }
        if (x < 0 || x > 6) throw new IllegalArgumentException("Dia da semana inválido.");
        return x;
    }

    static long inserirRotina(Conexao con, Map<String, Object> c, long dia) {
        return con.execute("INSERT INTO agenda_rotinas (titulo, descricao, categoria, dia_semana, hora_ini, hora_fim, de, ate, responsavel, tela, ativo, "
                + "dono_id, criado_em) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", c.get("titulo"), c.get("descricao"), c.get("categoria"), dia,
                c.get("hora_ini"), c.get("hora_fim"), c.get("de"), c.get("ate"), c.get("responsavel"), c.get("tela"), c.get("ativo"),
                c.get("dono_id"), agora()).lastrowid;
    }

    public static List<Long> criarRotinas(Conexao con, Map<String, Object> d) {
        Map<String, Object> c = comDono(con, camposRotina(d, null), d, null);
        TreeSet<Long> dias = new TreeSet<>();
        for (Object x : Py.asList(Py.or(d.get("dias"), List.of()))) dias.add(diaSemana(x));
        if (dias.isEmpty()) throw new IllegalArgumentException("Escolha pelo menos um dia da semana.");
        return Db.comTrava(() -> {
            List<Long> ids = new ArrayList<>();
            for (Long dia : dias) ids.add(inserirRotina(con, c, dia));
            con.commit();
            return ids;
        });
    }

    public static long salvarRotina(Conexao con, long rid, Map<String, Object> d) {
        Row r0 = con.execute("SELECT * FROM agenda_rotinas WHERE id=?", rid).fetchone();
        if (r0 == null) throw new IllegalArgumentException("Rotina não encontrada.");
        Map<String, Object> r = r0.dict();
        podeMexer(r, "alterar");
        long dia = d.containsKey("dia_semana") ? diaSemana(d.get("dia_semana")) : Py.toInt(r.get("dia_semana"));
        LocalDate corte = Py.parseDate(d.get("a_partir"));
        LocalDate ini = Py.parseDate(r.get("de"));
        if (corte != null && (ini == null || corte.isAfter(ini))) {
            if (Py.truthy(r.get("ate")) && corte.toString().compareTo(Py.str(r.get("ate"))) > 0) {
                throw new IllegalArgumentException("A data de início da mudança é depois do fim da vigência desta rotina.");
            }
            Map<String, Object> d2 = new LinkedHashMap<>(d);
            d2.put("de", corte.toString());
            d2.put("ate", d.containsKey("ate") ? d.get("ate") : r.get("ate"));
            Map<String, Object> c = comDono(con, camposRotina(d2, r), d, r.get("dono_id"));
            return Db.comTrava(() -> {
                con.execute("UPDATE agenda_rotinas SET ate=? WHERE id=?", corte.minusDays(1).toString(), r.get("id"));
                long novo = inserirRotina(con, c, dia);
                con.commit();
                return novo;
            });
        }
        Map<String, Object> c = comDono(con, camposRotina(d, r), d, r.get("dono_id"));
        Db.comTrava(() -> {
            con.execute("UPDATE agenda_rotinas SET titulo=?, descricao=?, categoria=?, dia_semana=?, hora_ini=?, hora_fim=?, de=?, ate=?, responsavel=?, "
                    + "tela=?, ativo=?, dono_id=? WHERE id=?", c.get("titulo"), c.get("descricao"), c.get("categoria"), dia, c.get("hora_ini"),
                    c.get("hora_fim"), c.get("de"), c.get("ate"), c.get("responsavel"), c.get("tela"), c.get("ativo"), c.get("dono_id"), r.get("id"));
            con.commit();
        });
        return Py.toInt(r.get("id"));
    }

    public static void excluirRotina(Conexao con, long rid, Object aPartir) {
        LocalDate corte = Py.parseDate(aPartir);
        Row r = con.execute("SELECT * FROM agenda_rotinas WHERE id=?", rid).fetchone();
        if (r != null) podeMexer(r.dict(), "remover");
        Db.comTrava(() -> {
            if (corte != null) con.execute("UPDATE agenda_rotinas SET ate=? WHERE id=?", corte.minusDays(1).toString(), rid);
            else {
                con.execute("DELETE FROM agenda_feitos WHERE tipo='rot' AND ref=?", rid);
                con.execute("DELETE FROM agenda_rotinas WHERE id=?", rid);
            }
            con.commit();
        });
    }

    // ------------------------------------------------------------------ feito / não feito
    public static void marcar(Conexao con, Map<String, Object> d) {
        Object tipo = d.get("tipo");
        long ref = Py.truthy(d.get("ref")) ? Py.toInt(d.get("ref")) : 0;
        LocalDate data = Py.parseDate(d.get("data"));
        Object feito = d.get("feito");
        boolean desfazer = feito != null && desligado(feito);
        if ("crm".equals(tipo) && ref != 0) {
            Row a = con.execute("SELECT responsavel_id FROM crm_atividades WHERE id=?", ref).fetchone();
            if (a == null) throw new IllegalArgumentException("Tarefa não encontrada.");
            if (!Trilha.naEquipe(a.get("responsavel_id"))) throw new SecurityException("Esta tarefa do CRM é de outra pessoa.");
            concluirCrm.concluir(con, ref, Py.map("reabrir", desfazer));
            return;
        }
        if (!("cal".equals(tipo) || "rot".equals(tipo)) || ref == 0 || data == null) throw new IllegalArgumentException("Marcação inválida.");
        String tab = "cal".equals(tipo) ? "agenda_itens" : "agenda_rotinas";
        Row row0 = con.execute("SELECT * FROM " + tab + " WHERE id=?", ref).fetchone();
        if (row0 == null) throw new IllegalArgumentException("Tarefa não encontrada.");
        Map<String, Object> row = row0.dict();
        if (Py.truthy(row.get("bloqueio"))) throw new IllegalArgumentException("A trava da agenda não é tarefa: não se marca como feita.");
        podeMexer(row, "marcar como feito");
        Db.comTrava(() -> {
            if (desfazer) con.execute("DELETE FROM agenda_feitos WHERE tipo=? AND ref=? AND data=?", tipo, ref, data.toString());
            else {
                con.execute("INSERT INTO agenda_feitos (tipo, ref, data, por, obs, feito_em) VALUES (?,?,?,?,?,?) ON CONFLICT(tipo, ref, data) "
                        + "DO UPDATE SET por=excluded.por, obs=excluded.obs, feito_em=excluded.feito_em",
                        tipo, ref, data.toString(), Trilha.autor(d.get("por")), txt(d.get("obs")), agora());
            }
            con.commit();
        });
    }

    // ------------------------------------------------------------------ de quem é a agenda na tela
    /** alvo: null = todos; Long; ou Set<Long> (equipe). */
    record Alvo(Object alvo, boolean semDono) {}

    static Alvo alvo(Object ver) {
        Long eu = eu();
        boolean todos = Trilha.chefe() || Trilha.funcao("ver_agenda_todos");
        if (!todos && !Trilha.gestor()) return new Alvo(eu, false);
        if ("todos".equals(ver) || (eu == null && !Py.truthy(ver))) return todos ? new Alvo(null, true) : new Alvo(Trilha.equipe(), false);
        String vs = Py.s(ver);
        if (!vs.isEmpty() && vs.chars().allMatch(Character::isDigit)) {
            long v = Long.parseLong(vs);
            if (todos || Trilha.naEquipe(v)) return new Alvo(v, Objects.equals(v, eu) && Trilha.chefe());
        }
        return new Alvo(eu, Trilha.chefe());
    }

    static Predicate<Map<String, Object>> filtro(Object alvo, boolean semDono) {
        return x -> {
            if (Py.truthy(x.get("bloqueio"))) return true;
            if (alvo == null) return true;
            Object dn = x.get("dono_id");
            if (alvo instanceof Set<?> s) return dn != null && s.contains(Py.toInt(dn));
            return (dn != null && Py.toInt(dn) == (Long) alvo) || (semDono && dn == null);
        };
    }

    static List<Map<String, Object>> tarefasCrm(Conexao con, LocalDate de, LocalDate ate, Object alvo, LocalDate hoje) {
        StringBuilder sql = new StringBuilder("SELECT a.*, o.numero, o.cliente_nome FROM crm_atividades a JOIN crm_oportunidades o ON o.id=a.oportunidade_id "
                + "WHERE COALESCE(a.agendada, CASE WHEN a.feito_em IS NULL THEN 1 ELSE 0 END)=1 AND a.data IS NOT NULL "
                + "AND ((a.data BETWEEN ? AND ?) OR (a.feito_em IS NULL AND a.data < ?))");
        List<Object> args = new ArrayList<>(List.of(de.toString(), ate.toString(), hoje.toString()));
        if (alvo instanceof Set<?> s) {
            List<Long> ord = new ArrayList<>();
            for (Object x : s) ord.add(Py.toInt(x));
            ord.sort(null);
            sql.append(" AND a.responsavel_id IN (").append(String.join(",", java.util.Collections.nCopies(ord.size(), "?"))).append(")");
            args.addAll(ord);
        } else if (alvo != null) {
            sql.append(" AND a.responsavel_id=?");
            args.add(alvo);
        }
        List<Map<String, Object>> out = new ArrayList<>();
        List<Row> rows;
        try {
            rows = con.executeL(sql + " ORDER BY a.data, a.hora, a.id", args).fetchall();
        } catch (RuntimeException e) {
            return out;
        }
        for (Row a : rows) {
            boolean feito = Py.truthy(a.get("feito_em"));
            out.add(Py.map("tipo", "crm", "ref", a.get("id"), "data", a.get("data"),
                    "titulo", (Py.truthy(a.get("tipo")) ? Py.str(a.get("tipo")) : "Tarefa") + ": " + Py.str(a.get("descricao")),
                    "descricao", (Py.truthy(a.get("numero")) ? Py.str(a.get("numero")) : "OP") + " · " + Py.str(a.get("cliente_nome")),
                    "categoria", "CRM", "responsavel", a.get("responsavel"), "tela", "crm", "op_id", a.get("oportunidade_id"),
                    "hora_ini", a.get("hora"), "feito", feito, "por", null, "feito_em", a.get("feito_em"), "obs", null,
                    "atrasada", !feito && Py.str(a.get("data")).compareTo(hoje.toString()) < 0));
        }
        return out;
    }

    public static Map<String, Object> periodo(Conexao con, Object de0, Object ate0, LocalDate hoje, int diasAtraso, Object ver) {
        if (hoje == null) hoje = LocalDate.now();
        LocalDate de = Py.parseDate(de0), ate = Py.parseDate(ate0);
        if (de == null || ate == null || ate.isBefore(de) || ChronoUnit.DAYS.between(de, ate) > 800) throw new IllegalArgumentException("Período inválido.");
        Alvo al = alvo(ver);
        Predicate<Map<String, Object>> ok = filtro(al.alvo(), al.semDono());
        Set<String> fer = feriados(con);
        List<Map<String, Object>> cal = new ArrayList<>(), rot = new ArrayList<>();
        for (Map<String, Object> x : itens(con)) if (ok.test(x)) cal.add(x);
        for (Map<String, Object> x : rotinas(con)) if (ok.test(x)) rot.add(x);
        LocalDate lim = hoje.minusDays(diasAtraso);
        LocalDate lo = de.isBefore(lim) ? de : lim;
        Map<String, Map<String, Object>> feitos = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT * FROM agenda_feitos WHERE data BETWEEN ? AND ?", lo.toString(), ate.toString())) {
            feitos.put(r.get("tipo") + "|" + Py.toInt(r.get("ref")) + "|" + r.get("data"), r.dict());
        }
        interface Oc {
            Map<String, Object> oc(String tipo, Map<String, Object> x, LocalDate d, Map<String, Object> extra);
        }
        Oc oc = (tipo, x, d, extra) -> {
            Map<String, Object> f = feitos.get(tipo + "|" + Py.toInt(x.get("id")) + "|" + d);
            Map<String, Object> o = Py.map("tipo", tipo, "ref", x.get("id"), "data", d.toString(), "titulo", x.get("titulo"), "descricao", x.get("descricao"),
                    "categoria", x.get("categoria"), "responsavel", x.get("responsavel"), "tela", x.get("tela"), "feito", f != null,
                    "por", f != null ? f.get("por") : null, "feito_em", f != null ? f.get("feito_em") : null, "obs", f != null ? f.get("obs") : null);
            if (extra != null) o.putAll(extra);
            return o;
        };
        List<Map<String, Object>> ocs = new ArrayList<>(), atrasadas = new ArrayList<>(), travas = new ArrayList<>();
        for (Map<String, Object> it : cal) {
            if (!Py.truthy(it.get("ativo"))) continue;
            if (Py.truthy(it.get("bloqueio"))) {
                LocalDate d0 = Py.parseDate(it.get("data")), d1 = Py.parseDate(Py.or(it.get("ate_data"), it.get("data")));
                LocalDate d = d0 == null ? null : (d0.isAfter(de) ? d0 : de);
                while (d != null && d1 != null && !d.isAfter(d1.isBefore(ate) ? d1 : ate)) {
                    Map<String, Object> o = oc.oc("cal", it, d, Py.map("bloqueio", true, "hora_ini", it.get("hora_ini"), "hora_fim", it.get("hora_fim"),
                            "atrasada", false));
                    ocs.add(o);
                    travas.add(o);
                    d = d.plusDays(1);
                }
                continue;
            }
            for (LocalDate d : datasItem(it, lo, ate, fer)) {
                Map<String, Object> o = oc.oc("cal", it, d, Py.map("rec", it.get("rec")));
                boolean atr = d.isBefore(hoje) && !(Boolean) o.get("feito");
                o.put("atrasada", atr);
                if (!d.isBefore(de) && !d.isAfter(ate)) ocs.add(o);
                if (atr && !d.isBefore(lim)) atrasadas.add(o);
            }
        }
        for (LocalDate d = de; !d.isAfter(ate); d = d.plusDays(1)) {
            if (fer.contains(d.toString())) continue;
            for (Map<String, Object> r : rot) {
                String ds = d.toString();
                if (Py.truthy(r.get("ativo")) && Py.toInt(r.get("dia_semana")) == weekday(d)
                        && (!Py.truthy(r.get("de")) || Py.str(r.get("de")).compareTo(ds) <= 0) && (!Py.truthy(r.get("ate")) || ds.compareTo(Py.str(r.get("ate"))) <= 0)) {
                    Map<String, Object> o = oc.oc("rot", r, d, Py.map("hora_ini", r.get("hora_ini"), "hora_fim", r.get("hora_fim")));
                    boolean travada = false;
                    for (Map<String, Object> t : travas) {
                        if (t.get("data").equals(o.get("data")) && (!Py.truthy(t.get("hora_ini"))
                                || (Py.str(t.get("hora_ini")).compareTo(Py.str(r.get("hora_fim"))) < 0
                                && Py.str(r.get("hora_ini")).compareTo(Py.truthy(t.get("hora_fim")) ? Py.str(t.get("hora_fim")) : "24:00") < 0))) {
                            travada = true;
                            break;
                        }
                    }
                    o.put("travada", travada);
                    ocs.add(o);
                }
            }
        }
        for (Map<String, Object> t : tarefasCrm(con, de, ate, al.alvo(), hoje)) {
            String td = Py.str(t.get("data"));
            if (de.toString().compareTo(td) <= 0 && td.compareTo(ate.toString()) <= 0) ocs.add(t);
            if ((Boolean) t.get("atrasada") && td.compareTo(lim.toString()) >= 0) atrasadas.add(t);
        }
        ocs.sort(Comparator.comparing((Map<String, Object> o) -> Py.str(o.get("data"))).thenComparing(o -> Py.s(o.get("hora_ini")))
                .thenComparing(o -> Py.s(o.get("titulo"))));
        atrasadas.sort(Comparator.comparing(o -> Py.str(o.get("data"))));
        Map<String, Object> fers = new LinkedHashMap<>();
        for (Row r : con.execute("SELECT data, nome FROM feriados WHERE data BETWEEN ? AND ?", de.toString(), ate.toString())) fers.put(Py.str(r.get("data")), r.get("nome"));
        Map<String, Object> u = Trilha.usuario();
        Object a = al.alvo();
        return Py.map("hoje", hoje.toString(), "de", de.toString(), "ate", ate.toString(), "itens", cal, "rotinas", rot, "ocorrencias", ocs,
                "atrasadas", atrasadas, "feriados", fers, "categorias", CATEGORIAS, "telas", TELAS, "chefe", Trilha.chefe(),
                "eu", u != null ? u.get("id") : null, "ver", a == null || a instanceof Set<?> ? "todos" : a, "pessoas", visiveis(con),
                "pode_travar", Trilha.funcao("travar_agenda"), "gestor", Trilha.gestor(),
                "dono_opcoes", Trilha.chefe() || Trilha.gestor() ? pessoas(con, true) : new ArrayList<>());
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> avisos(Conexao con) {
        LocalDate hoje = LocalDate.now();
        Map<String, Object> p = periodo(con, hoje, hoje.plusDays(7), hoje, 45, "");
        List<Map<String, Object>> pend = new ArrayList<>(), atras = new ArrayList<>(), travas = new ArrayList<>();
        for (Map<String, Object> o : (List<Map<String, Object>>) p.get("ocorrencias")) {
            if (("cal".equals(o.get("tipo")) || "crm".equals(o.get("tipo"))) && !Py.truthy(o.get("bloqueio")) && !(Boolean) o.get("feito")
                    && p.get("hoje").equals(o.get("data"))) pend.add(o);
        }
        for (Map<String, Object> o : (List<Map<String, Object>>) p.get("atrasadas")) if (Py.str(o.get("data")).compareTo(Py.str(p.get("hoje"))) < 0) atras.add(o);
        Set<Object> vistos = new HashSet<>();
        for (Map<String, Object> o : (List<Map<String, Object>>) p.get("ocorrencias")) {
            if (Py.truthy(o.get("bloqueio")) && vistos.add(o.get("ref"))) travas.add(o);
        }
        return Py.map("hoje", p.get("hoje"), "agora", LocalDateTime.now().format(DateTimeFormatter.ofPattern("HH:mm")), "tarefas", pend,
                "atrasadas", atras, "travas", travas, "total", (long) (pend.size() + atras.size()));
    }

    // ------------------------------------------------------------------ modelo inicial
    static final Object[][] MODELO_AGENDA = {
            {"Gerar boletos e NFs das manutenções contínuas", "Faturamento", "dia_util", 1L, "continua",
                    "Conferir os contratos ativos em Manutenção contínua, emitir a NF de cada um e gerar o boleto com o vencimento do contrato."},
            {"Pedir os documentos do mês à contabilidade", "Contabilidade", "dia", 25L, "",
                    "Solicitar guias, folha e demais documentos do mês. Ao receber, lançar os valores em RH › Folha (campos da contabilidade)."},
            {"Enviar o pagamento do cartão Flash", "Folha e RH", "ultimo_util", null, "folha",
                    "Carga do cartão Flash dos cooperados referente ao mês seguinte, faturada a partir do fechamento do dia 25."},
            {"Fechar o cartão Flash do mês seguinte e pedir o faturamento", "Folha e RH", "dia", 25L, "folha",
                    "Conferir os valores em Folha de pagamento › Flash · dia 25 e pedir o faturamento. O pagamento sai no último dia útil."},
            {"Fechar a folha dos cooperados e enviar à cooperativa", "Folha e RH", "dia", 1L, "folha",
                    "Folha de pagamento › Cooperados · fechamento dia 01: conferir a presença do mês, copiar o total e enviar à cooperativa (pagamento dia 5)."},
            {"Fechamento do mês: presença, folha e relatório mensal", "Gestão", "dia_util", 3L, "folha",
                    "Seguir os 5 passos de Folha de pagamento › Resumo e contas a pagar e depois salvar o Relatório mensal com os saldos dos bancos."}};
    static final Object[][] MODELO_ROTINAS = {
            {"Conciliação bancária", "Bancos", List.of(0, 1, 2, 3, 4), "08:00", "09:00", "conciliacao", "Importar o extrato de cada conta e conciliar todas as linhas pendentes."},
            {"Contas a pagar", "Contas a pagar", List.of(0, 1, 2, 3, 4), "09:00", "10:00", "pagar", "Conferir o que vence hoje e nos próximos dias, programar e dar baixa nos pagamentos."},
            {"Contas a receber", "Contas a receber", List.of(0, 1, 2, 3, 4), "10:00", "11:00", "receber", "Conferir recebimentos do dia, cobrar os vencidos e atualizar previsões."},
            {"Emissão de notas fiscais", "Faturamento", List.of(1, 3), "11:00", "12:00", "projeto360", "Emitir as NFs dos projetos concluídos e atualizar a situação da nota no cadastro."},
            {"Estoque", "Estoque", List.of(0, 2), "14:00", "15:00", "estoque", "Lançar retiradas e notas de compra, conferir a aba Reposição e os saldos negativos."},
            {"Manutenção dos projetos", "Projetos", List.of(1, 3), "14:00", "15:30", "projeto360", "Atualizar status, custos e a lista “o que falta” de cada projeto em aberto."},
            {"Manutenção das pastas de projetos", "Projetos", List.of(2), "15:00", "16:00", "", "Organizar contratos, NFs e comprovantes nas pastas de cada projeto."},
            {"Melhorias de processos", "Gestão", List.of(4), "14:00", "15:30", "", "Revisar o que travou na semana e ajustar rotinas, modelos e cadastros."},
            {"Fechamento semanal", "Gestão", List.of(4), "15:30", "17:00", "relatorio", "Salvar o Relatório semanal com os saldos dos bancos e conferir o Painel executivo."}};

    public static Map<String, Object> carregarModelo(Conexao con, String qual) {
        if (!Trilha.chefe()) throw new SecurityException("O modelo sugerido (rotina do financeiro) só é carregado pelo administrador ou pelo master.");
        long ag = 0, ro = 0;
        if ((qual.equals("tudo") || qual.equals("agenda")) && con.execute("SELECT 1 FROM agenda_itens LIMIT 1").fetchone() == null) {
            for (Object[] m : MODELO_AGENDA) {
                salvarItem(con, Py.map("titulo", m[0], "categoria", m[1], "rec", "mensal", "modo", m[2], "dia", m[3], "tela", m[4], "descricao", m[5]), null);
                ag++;
            }
        }
        if ((qual.equals("tudo") || qual.equals("rotinas")) && con.execute("SELECT 1 FROM agenda_rotinas LIMIT 1").fetchone() == null) {
            for (Object[] m : MODELO_ROTINAS) {
                ro += criarRotinas(con, Py.map("titulo", m[0], "categoria", m[1], "dias", m[2], "hora_ini", m[3], "hora_fim", m[4], "tela", m[5],
                        "descricao", m[6])).size();
            }
        }
        return Py.map("agenda", ag, "rotinas", ro);
    }

    /** Rotas /api/agenda/* (server_rotas._rota_agenda). */
    public static Object rota(br.com.lumeris.erp.web.Pedido p) {
        Conexao con = p.con();
        String sub = p.parte(1), m = p.method();
        String p2 = p.parte(2);
        Long rid = !p2.isEmpty() && p2.chars().allMatch(Character::isDigit) ? Long.parseLong(p2) : null;
        Map<String, Object> body = p.corpo();
        if (sub.equals("itens")) {
            if (m.equals("POST")) return Py.map("id", salvarItem(con, body, null));
            if (m.equals("PUT") && rid != null && rid != 0) salvarItem(con, body, rid);
            else if (m.equals("DELETE") && rid != null && rid != 0) excluirItem(con, rid);
            return Py.map("ok", true);
        }
        if (sub.equals("rotinas")) {
            if (m.equals("POST")) return Py.map("ids", criarRotinas(con, body));
            if (m.equals("PUT") && rid != null && rid != 0) return Py.map("id", salvarRotina(con, rid, body));
            if (m.equals("DELETE") && rid != null && rid != 0) excluirRotina(con, rid, p.q().get("a_partir"));
            return Py.map("ok", true);
        }
        if (sub.equals("feito") && m.equals("POST")) {
            marcar(con, body);
            return Py.map("ok", true);
        }
        if (sub.equals("modelo") && m.equals("POST")) return carregarModelo(con, Py.truthy(body.get("qual")) ? Py.str(body.get("qual")) : "tudo");
        if (sub.equals("avisos") && m.equals("GET")) return avisos(con);
        if (sub.isEmpty() && m.equals("GET")) return periodo(con, p.q().get("de"), p.q().get("ate"), null, 45, p.q().get("ver"));
        throw new br.com.lumeris.erp.base.ApiError("Rota da Agenda não encontrada.", 404);
    }
}
