"""Rotas dos relatórios de entrega mensal (26/11/2026): /api/planejamento, /api/comercial e /api/dre-contabil.
Só leitura. A DRE Financeiro clicável fica em /api/dre/origem (dre.origem)."""
from __future__ import annotations

from . import db


def _visao(q):
    v = (q.get("visao") or "TOTAL").upper()
    if v not in ("TOTAL", "ILUMINAR", "LUMERIS"):
        raise ValueError("Empresa inválida.")
    return v


def rota(head, q, con):
    if head == "planejamento":
        from . import planejamento
        res = q.get("reserva")
        # 1º/12/2026: data de referência (o relatório como estava naquele dia) e "mês atual" (horizonte 0)
        return planejamento.relatorio(con, _visao(q), int(q.get("horizonte") if q.get("horizonte") not in (None, "") else 1),
                                      int(res) if res else None, data=q.get("data") or None, mes_base=q.get("mes") or None)
    if head == "comercial":
        from . import comercial
        p = db.get_params(con)
        if q.get("vendedores"):                  # lista do campo Vendedor dos projetos (RH + fora do RH)
            return comercial.lista_vendedores(con, p)
        return comercial.relatorio(con, int(q.get("ano") or p["ano"]), int(q.get("mes") or 0), _visao(q))
    if head == "dre-contabil":
        from . import dre_contabil
        p = db.get_params(con)
        if q.get("simular"):                     # simulador do trimestre da Iluminar (Lucro Real)
            from .util import num
            return dre_contabil.simular_trimestre(con, None, faturar=num(q.get("faturar")), gasto=num(q.get("gasto")),
                                                  tipo_gasto=q.get("tipo") or "despesa", vida_anos=num(q.get("vida")) or 5.0)
        return dre_contabil.calcular(con, int(q.get("ano") or p["ano"]), _visao(q))
    raise ValueError("Relatório inexistente.")
