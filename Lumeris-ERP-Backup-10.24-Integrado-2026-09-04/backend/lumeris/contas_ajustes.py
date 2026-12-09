"""Contas a pagar e a receber – ajustes de valor: editar uma parcela a receber de projeto (vencimento, forma, conta,
desconto/juros/multa/tarifa) e ajustar o valor de qualquer lançamento na conciliação. Os dois conferem o valor que a
tela mostrava antes de gravar (o mesmo desconto nunca entra duas vezes) e registram tudo em contas_ajustes.
Separado do contas.py em 16/11/2026 sem mudar comportamento; o contas.py continua oferecendo todos estes nomes."""
from __future__ import annotations

import datetime as dt

from . import db
from .util import num
from .contas_base import ORIGENS, _brl_txt, _data_ok
from .contas_titulos import itens


# ------------------------------------------------------------------ edição / exclusão / lote (telas Contas a pagar e a receber)
def _conferir_atual(tit, d):
    """A tela manda o valor que estava mostrando (valor_atual). Se o lançamento já mudou (outra requisição igual chegou
    antes, ou outra pessoa ajustou), não aplica de novo: desconto em dobro nunca."""
    va = d.get("valor_atual")
    if va not in (None, "") and abs(num(tit["valor"]) - num(va)) > 0.005:
        raise ValueError(f"Este lançamento mudou desde que a tela foi aberta (agora está em {_brl_txt(num(tit['valor']))}). "
                         "Atualize a tela e confira antes de ajustar de novo.")


def _titulo(con, origem, ref, n):
    return next((t for t in itens(con)["itens"] if t["origem"] == origem and str(t["ref"]) == str(ref) and int(t["n"] or 0) == n), None)


def editar_parcela(con, origem, ref, n, d: dict):
    """Edita UMA parcela a receber de projeto (como a 'Nova previsão de vencimento' do Conta Azul):
    vencimento, forma, conta e desconto/juros/multa/tarifa. O desconto também reduz a venda do projeto
    (Projetos passa a mostrar o valor novo) e tudo fica registrado em contas_ajustes."""
    if origem not in ("instalacao", "manutencao", "seguros"):
        raise ValueError("Só parcelas de projetos (instalação, manutenção, ISS/IMS) podem ser editadas aqui.")
    n = int(n or 0)
    desc = num(d.get("desconto"))
    juros, multa, tarifa = num(d.get("juros")), num(d.get("multa")), num(d.get("tarifa"))
    if min(desc, juros, multa, tarifa) < 0:
        raise ValueError("Desconto, juros, multa e tarifa não podem ser negativos.")
    prev = _data_ok(d.get("data_prevista"), "Vencimento previsto")
    forma = (d.get("forma") or "").strip() or None
    cid = d.get("conta_id")
    cid = int(cid) if cid not in (None, "") else None
    tabela, campo = (origem, "venda_valor") if origem != "seguros" else ("seguros", "valor")
    # ler a parcela, conferir o valor que a tela mostrou e gravar: uma transação só (2 envios iguais não descontam 2 vezes)
    with db.transacao_imediata(con):
        tit = _titulo(con, origem, ref, n)
        if not tit:
            raise ValueError("Parcela não encontrada (talvez já tenha sido alterada). Atualize a tela.")
        if tit["status"] == "Baixado":
            raise ValueError("Parcela já recebida: desfaça o recebimento para editar.")
        _conferir_atual(tit, d)
        row = con.execute("SELECT * FROM contas_parcelas WHERE origem=? AND ref=? AND n=?", (origem, str(ref), n)).fetchone() if n else None
        if not row:                                  # saldo ainda não programado vira uma parcela de verdade
            mx = con.execute("SELECT COALESCE(MAX(n),0) FROM contas_parcelas WHERE origem=? AND ref=?", (origem, str(ref))).fetchone()[0]
            n = mx + 1
            con.execute("INSERT INTO contas_parcelas (origem, ref, n, data_prevista, valor) VALUES (?,?,?,?,?)",
                        (origem, str(ref), n, tit["data_efetiva"], tit["valor"]))
            row = con.execute("SELECT * FROM contas_parcelas WHERE origem=? AND ref=? AND n=?", (origem, str(ref), n)).fetchone()
        principal = num(row["valor"])
        if desc >= principal - 0.004:
            raise ValueError("O desconto não pode ser igual ou maior que o valor da parcela.")
        novo = round(principal - desc, 2)
        con.execute("UPDATE contas_parcelas SET valor=?, data_prevista=COALESCE(?, data_prevista), forma=?, conta_id=?, "
                    "desconto=COALESCE(desconto,0)+?, juros=?, multa=?, tarifa=?, obs=? WHERE origem=? AND ref=? AND n=?",
                    (novo, prev, forma, cid, desc, juros, multa, tarifa, (d.get("observacao") or "").strip() or row["obs"],
                     origem, str(ref), n))
        antes = depois = None
        if desc > 0:
            pr = con.execute(f"SELECT {campo} AS v, observacao FROM {tabela} WHERE id=?", (ref,)).fetchone()
            antes = num(pr["v"])
            depois = round(antes - desc, 2)
            nota = f'Desconto de R$ {desc:,.2f} na parcela {n} em {dt.date.today():%d/%m/%Y}'.replace(",", "X").replace(".", ",").replace("X", ".")
            obs = ((pr["observacao"] or "").strip() + " | " + nota).strip(" |")
            con.execute(f"UPDATE {tabela} SET {campo}=?, observacao=? WHERE id=?", (depois, obs, ref))
        con.execute("INSERT INTO contas_ajustes (origem, ref, n, data, desconto, juros, multa, tarifa, venda_antes, venda_depois, observacao, criado_em) "
                    "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                    (origem, str(ref), n, dt.date.today().isoformat(), desc, juros, multa, tarifa, antes, depois, (d.get("observacao") or "").strip() or None,
                     db.agora_txt()))
    return {"n": n, "valor": novo, "venda_antes": antes, "venda_depois": depois}


def ajustar_titulo(con, origem, ref, n, d: dict):
    """Ajuste de valor feito na Conciliação bancária, em qualquer lançamento (a receber ou a pagar, em aberto ou
    já baixado): desconto, juros e multa somam ao que já existia; ou `valor_final` (a diferença vira desconto ou juros).
    Projetos/ISS: o desconto reduz a venda do projeto (como em Contas a receber) e juros/multa ficam na parcela.
    Custos, lançamentos avulsos e contínua: o próprio valor do lançamento passa a ser o novo valor.
    Tudo fica registrado em contas_ajustes e na observação."""
    if origem not in ORIGENS:
        raise ValueError("Lançamento inválido.")
    n = int(n or 0)
    with db.transacao_imediata(con):          # ler, conferir e gravar juntos: o mesmo ajuste enviado 2 vezes vale uma vez
        tit = _titulo(con, origem, ref, n)
        if not tit:
            raise ValueError("Lançamento não encontrado (talvez já tenha sido alterado). Atualize a tela.")
        _conferir_atual(tit, d)
        return _ajustar_titulo(con, origem, ref, n, d, tit)


def _ajustar_titulo(con, origem, ref, n, d, tit):
    """Grava o ajuste. Roda dentro da transação de ajustar_titulo (sem commit aqui)."""
    if tit.get("link_mov") is not None:
        raise ValueError("Este lançamento já está conciliado: desvincule na conciliação antes de ajustar.")
    atual = round(num(tit["valor"]), 2)
    desc, juros, multa = num(d.get("desconto")), num(d.get("juros")), num(d.get("multa"))
    if d.get("valor_final") not in (None, ""):
        final = round(num(d.get("valor_final")), 2)
        dif = round(final - atual, 2)
        desc, juros, multa = (round(-dif, 2), 0.0, 0.0) if dif < 0 else (0.0, dif, 0.0)
    if min(desc, juros, multa) < 0:
        raise ValueError("Desconto, juros e multa não podem ser negativos.")
    novo = round(atual - desc + juros + multa, 2)
    if novo <= 0:
        raise ValueError("O valor final precisa ser maior que zero.")
    if abs(novo - atual) < 0.005:
        raise ValueError("Nada para ajustar: o valor continua o mesmo.")
    obs_user = (d.get("observacao") or "").strip()
    partes = [f"desconto {_brl_txt(desc)}" if desc else "", f"juros {_brl_txt(juros)}" if juros else "", f"multa {_brl_txt(multa)}" if multa else ""]
    nota = (f'Ajuste na conciliação em {dt.date.today():%d/%m/%Y}: {", ".join(p for p in partes if p)} '
            f'({_brl_txt(atual)} → {_brl_txt(novo)})' + (f" - {obs_user}" if obs_user else ""))
    antes = depois = None
    if origem in ("instalacao", "manutencao", "seguros"):
        tabela, campo = (origem, "venda_valor") if origem != "seguros" else ("seguros", "valor")
        row = con.execute("SELECT * FROM contas_parcelas WHERE origem=? AND ref=? AND n=?", (origem, str(ref), n)).fetchone() if n else None
        if not row:                              # saldo ainda não programado vira uma parcela de verdade
            n = con.execute("SELECT COALESCE(MAX(n),0) FROM contas_parcelas WHERE origem=? AND ref=?", (origem, str(ref))).fetchone()[0] + 1
            con.execute("INSERT INTO contas_parcelas (origem, ref, n, data_prevista, valor) VALUES (?,?,?,?,?)",
                        (origem, str(ref), n, tit["data_efetiva"], atual))
            row = con.execute("SELECT * FROM contas_parcelas WHERE origem=? AND ref=? AND n=?", (origem, str(ref), n)).fetchone()
        baixada = bool(row["baixa_data"])
        principal = num(row["baixa_valor"] if baixada and row["baixa_valor"] is not None else row["valor"])
        if desc >= principal - 0.004:
            raise ValueError("O desconto não pode ser igual ou maior que o valor da parcela.")
        p_novo = round(principal - desc, 2)
        con.execute("UPDATE contas_parcelas SET valor=?, baixa_valor=CASE WHEN baixa_data IS NOT NULL THEN ? ELSE baixa_valor END, "
                    "desconto=COALESCE(desconto,0)+?, juros=COALESCE(juros,0)+?, multa=COALESCE(multa,0)+?, "
                    "obs=TRIM(COALESCE(obs,'') || ' | ' || ?, ' |') WHERE origem=? AND ref=? AND n=?",
                    (p_novo, p_novo, desc, juros, multa, nota, origem, str(ref), n))
        if desc > 0:
            pr = con.execute(f"SELECT {campo} AS v, observacao FROM {tabela} WHERE id=?", (ref,)).fetchone()
            antes = num(pr["v"])
            depois = round(antes - desc, 2)
            obs = ((pr["observacao"] or "").strip() + " | " + nota).strip(" |")
            con.execute(f"UPDATE {tabela} SET {campo}=?, observacao=? WHERE id=?", (depois, obs, ref))
    else:
        tab, campo = {"custo": ("custos", "valor"), "lancamento": ("lancamentos", "valor"), "continua": ("continua", "venda_valor")}[origem]
        pr = con.execute(f"SELECT observacao FROM {tab} WHERE id=?", (ref,)).fetchone()
        antes, depois = atual, novo
    if origem in ("custo", "lancamento", "continua"):
        # só em Custos a observação recebe a nota (nos avulsos e na contínua a observação vira a descrição do lançamento)
        obs = ((pr["observacao"] or "").strip() + " | " + nota).strip(" |") if origem == "custo" else None
        campos = {campo: novo}
        if obs is not None:
            campos["observacao"] = obs
        con.execute(f"UPDATE {tab} SET {', '.join(k + '=?' for k in campos)} WHERE id=?", (*campos.values(), int(ref)))
    con.execute("INSERT INTO contas_ajustes (origem, ref, n, data, desconto, juros, multa, tarifa, venda_antes, venda_depois, observacao, criado_em) "
                "VALUES (?,?,?,?,?,?,?,0,?,?,?,?)",
                (origem, str(ref), n, dt.date.today().isoformat(), desc, juros, multa, antes, depois, nota, db.agora_txt()))
    return {"n": n, "valor_antes": atual, "valor": novo, "desconto": desc, "juros": juros, "multa": multa}
