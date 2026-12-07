"""Controle financeiro do estoque: o que o financeiro precisa enxergar e fiscalizar, sem movimentar o almoxarifado.

- nota de compra (estoque_nf): liga as entradas do estoque à conta a pagar; leitura do PDF/XML em nfe.py;
- teto mensal de compras e pedido de liberação quando a compra passa do teto;
- perdas com motivo (entram na DRE pelo centro "Perdas de estoque"); erro de contagem continua fora da DRE;
- painel: dinheiro no estoque, compras do mês, giro e cobertura, parado, perdas e divergências;
- pendências: o que não fecha entre estoque e financeiro, cada uma com a ação que resolve.

Organização (desde 16/11/2026), sempre usada como estoque_fin.<nome> pelo resto do sistema:
  estoque_fin_teto.py        configuração, teto mensal, liberações, constantes e ajudantes
  estoque_fin_nota.py        ler e registrar a nota de compra (a trava contra lançar a mesma nota 2 vezes fica aqui)
  estoque_fin_pendencias.py  pendências entre estoque e financeiro e a ação que resolve cada uma
  estoque_fin_painel.py      painel (só leitura)
  estoque_fin.py (este)      registrar perda
"""
from __future__ import annotations

import datetime as dt

from . import db, estoque
# teto, liberações, constantes e ajudantes: ficam em estoque_fin_teto.py; continuam disponíveis como estoque_fin.<nome>
from .estoque_fin_teto import (  # noqa: F401
    CATEGORIA, MOTIVOS, PERDAS, _agora, _fora, _mes, compras_mes, config, decidir_liberacao, liberacoes, pedir_liberacao,
    salvar_config, teto)
# nota de compra (ler e registrar): fica em estoque_fin_nota.py
from .estoque_fin_nota import (  # noqa: F401
    _NotaRepetida, _custo_ids, _custos_usados, _data_custo, _ja_lancada, _lembrar, _msg_repetida, _nome_fornecedor,
    contas_candidatas, ler_nota, ler_recebida, registrar_nf)
# pendências entre estoque e financeiro, e a ação que resolve: fica em estoque_fin_pendencias.py
from .estoque_fin_pendencias import ACOES_RESOLVER, _grupos_entradas, _nf_da_chave, pendencias, resolver  # noqa: F401
# painel do controle financeiro do estoque: fica em estoque_fin_painel.py
from .estoque_fin_painel import _fim_mes, _meses, painel  # noqa: F401


# ------------------------------------------------------------------ perdas
def registrar_perda(con, d) -> int:
    motivo = (d.get("motivo") or "").strip()
    if motivo not in MOTIVOS:
        raise ValueError("Escolha o motivo da perda.")
    cid = estoque._centro_perdas(con, criar=True)
    obs = (d.get("obs") or "").strip()
    sid = estoque.salvar_saida(con, {"data": d.get("data") or dt.date.today().isoformat(), "quem": d.get("quem"), "destino": f"centro:{cid}",
                                     "item_id": d.get("item_id"), "qtd": d.get("qtd"), "obs": f"Perda: {motivo}" + (f" — {obs}" if obs else "")})
    with db.WRITE_LOCK:
        con.execute("UPDATE estoque_saidas SET motivo=? WHERE id=?", (motivo, sid))
        con.commit()
    return sid


