"""Bloco Banco – migrações que rodam uma única vez ao abrir o sistema (chamadas pelo db.init_db como banco.migrar_*):
extrato antigo -> extrato permanente (v3) e aplicações/resgates conciliados como conta -> transferência entre contas.
Cada uma grava uma marca em params e não roda de novo. Nunca impedem o sistema de abrir.
Separado do banco.py em 16/11/2026 sem mudar comportamento; o banco.py continua oferecendo estes nomes."""
from __future__ import annotations

import datetime as dt

from . import conciliacao, contas, db, tables
from .util import num
from .banco_base import _mov, agora
from .banco_conciliacao import _gravar_vinculo, desvincular, transf_sugerida


def migrar_investimentos(con):
    """Uma única vez: (1) transferências já feitas para contas de Aplicação sem a linha do outro lado ganham o espelho;
    (2) resgates/aplicações que tinham sido conciliados com conta a receber/pagar "INVESTIMENTO" viram transferência
    (o lançamento é apagado, então sai de Contas a receber e dos relatórios). Faz backup antes."""
    from .banco import _criar_espelho, transferencia      # aqui dentro: o banco.py importa este arquivo
    if con.execute("SELECT 1 FROM params WHERE chave='schema_invest_transf'").fetchone():
        return {"ja_feito": True}
    apl = {r["id"]: dict(r) for r in con.execute("SELECT * FROM contas_fin WHERE tipo='Aplicação'")}
    pend = [dict(r) for r in con.execute("SELECT * FROM conc_link WHERE origem='transferencia' AND ref LIKE 'conta:%'")]
    pend = [l for l in pend if str(l["ref"]).split(":")[-1].isdigit() and int(str(l["ref"]).split(":")[-1]) in apl]
    lans = []
    for l in con.execute("SELECT k.mov_id, k.ref, k.origem FROM conc_link k JOIN lancamentos x ON k.origem='lancamento' AND x.id=CAST(k.ref AS INTEGER) "
                         "WHERE UPPER(x.categoria) LIKE '%INVESTIMENTO%'"):
        lans.append(dict(l))
    for l in con.execute("SELECT k.mov_id, k.ref, k.origem FROM conc_link k JOIN custos x ON k.origem='custo' AND x.id=CAST(k.ref AS INTEGER) "
                         "WHERE UPPER(x.categoria) LIKE '%INVESTIMENTO%'"):
        lans.append(dict(l))
    feitos = {"espelhos": 0, "convertidos": 0}
    try:
        if pend or lans:
            con.commit()
            try:
                db.make_backup(con, "antes_investimento_transferencia")
            except Exception:
                pass
        for l in pend:
            m = _mov(con, l["mov_id"])
            with db.WRITE_LOCK:
                eid = _criar_espelho(con, m, apl[int(str(l["ref"]).split(":")[-1])])
                con.execute("UPDATE conc_link SET ref=? WHERE id=?", (str(eid), l["id"]))
                con.execute("INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) VALUES (?,?,?,?,?,0,?)",
                            (eid, "transferencia", str(l["mov_id"]), 0, abs(m["valor"]), agora()))
                con.commit()
            feitos["espelhos"] += 1
        for l in lans:
            m = _mov(con, l["mov_id"])
            dest = transf_sugerida(con, m)
            if not dest:
                continue
            desvincular(con, l["mov_id"])
            tables.delete(con, "lancamentos" if l["origem"] == "lancamento" else "custos", int(l["ref"]))
            transferencia(con, l["mov_id"], dest)
            feitos["convertidos"] += 1
        with db.WRITE_LOCK:
            con.execute("INSERT INTO params (chave, valor) VALUES ('schema_invest_transf','1') ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor")
            con.commit()
    except Exception:                                    # nunca impedir o sistema de abrir
        import traceback
        traceback.print_exc()
        con.rollback()
    return feitos


# ====================================================================== migração (extrato antigo -> permanente)
def migrar_v3(con):
    """Uma única vez: leva as grades de extrato antigas para o extrato permanente (sem perder nada), traz o saldo inicial dos
    Parâmetros e converte as conciliações que já existiam (manuais e automáticas inequívocas) em vínculos gravados."""
    if con.execute("SELECT 1 FROM params WHERE chave='schema_v3'").fetchone():
        return
    try:
        if con.execute("SELECT COUNT(*) FROM extrato_mov").fetchone()[0] > 0:
            raise RuntimeError("extrato já migrado")
        hoje = dt.date.today()
        legado = conciliacao.extrato_unificado_legado(con)
        conta_por_emp = {}
        for emp, nome in (("ILUMINAR", "Banco Inter Iluminar"), ("LUMERIS", "Banco Inter Lumeris")):
            r = con.execute("SELECT id FROM contas_fin WHERE nome=?", (nome,)).fetchone()
            conta_por_emp[emp] = r["id"] if r else None
        p = db.get_params(con)
        for emp, chave_p in (("ILUMINAR", "saldo_inicial_iluminar"), ("LUMERIS", "saldo_inicial_lumeris")):
            if conta_por_emp.get(emp) and num(p.get(chave_p)):
                con.execute("UPDATE contas_fin SET saldo_inicial=? WHERE id=?", (num(p.get(chave_p)), conta_por_emp[emp]))
        if not legado:
            con.execute("INSERT INTO params (chave, valor) VALUES ('schema_v3','1') ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor")
            con.commit()
            return
        con.commit()                      # backup do mesmo banco não pode ter gravação pendente
        try:
            db.make_backup(con, "antes_banco_v3")
        except Exception:
            pass
        mapa = {}
        for e in legado:
            cid = conta_por_emp.get(e["banco"])
            if not cid or not e["data"] or not isinstance(e["valor"], (int, float)) or abs(e["valor"]) < 0.005:
                continue
            cur = con.execute("INSERT INTO extrato_mov (conta_id, data, descricao, valor, arquivado, manual, criado_em) VALUES (?,?,?,?,0,0,?)",
                              (cid, e["data"], e["descricao"], e["valor"], agora()))
            mapa[e["n"]] = cur.lastrowid
        con.commit()
        # conciliações antigas -> vínculos
        tits, _, _ = contas._montar(con, hoje)
        for t in tits:
            if t["origem"] in ("custo", "lancamento"):
                tab = "custos" if t["origem"] == "custo" else "lancamentos"
                r = con.execute(f"SELECT conciliar_manual FROM {tab} WHERE id=?", (t["ref"],)).fetchone()
                t["conciliar_manual"] = r[0] if r and r[0] is not None else None
        tol = int(p.get("tolerancia_dias") or 0)
        conciliacao.conciliar(tits, legado, hoje, tol, auto=True)
        for t in tits:
            n = t.get("n_extrato")
            if not isinstance(n, int) or not t["conciliado"] or t["ambiguo"] or n not in mapa:
                continue
            m = dict(con.execute("SELECT * FROM extrato_mov WHERE id=?", (mapa[n],)).fetchone())
            t2 = dict(t)
            # no modelo antigo, pagar/avulso "conciliado" valia como pago só no cruzamento: aqui a baixa passa a ser gravada
            t2["status"] = "Baixado" if t["baixado_manual"] else "Em aberto"
            previa, n2 = _gravar_vinculo(con, m, t2)
            with db.WRITE_LOCK:
                con.execute("INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) VALUES (?,?,?,?,?,?,?)",
                            (m["id"], t2["origem"], str(t2["ref"]), n2, t2["valor"], previa, agora()))
                con.commit()
        con.execute("INSERT INTO params (chave, valor) VALUES ('schema_v3','1') ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor")
        con.commit()
    except RuntimeError:
        con.execute("INSERT INTO params (chave, valor) VALUES ('schema_v3','1') ON CONFLICT(chave) DO UPDATE SET valor=excluded.valor")
        con.commit()
    except Exception:                                    # nunca impedir o sistema de abrir; tenta de novo na próxima vez
        import traceback
        traceback.print_exc()
        con.rollback()
