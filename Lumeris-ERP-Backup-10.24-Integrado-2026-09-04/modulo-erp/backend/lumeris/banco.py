"""Bloco Banco (modelo Conta Azul): contas financeiras, extrato permanente, conciliação gravada, extrato de
movimentações e fluxo de caixa. (O mês dos custos fixos/variáveis é aberto pelo Modelo do mês: modelo_mes.py.)

Regras principais
- O extrato é acumulativo: cada envio só acrescenta o que ainda não existe na conta (comparação por data + valor,
  contando repetições). Nada é apagado; reenviar o mesmo período não duplica.
- A conciliação é gravada (conc_link): ligar uma linha do banco a um ou mais lançamentos dá a baixa no lançamento
  (data e valor do extrato) e fica registrada. Desvincular desfaz a baixa que a conciliação deu.
- A sugestão automática (mesmo valor, data próxima) só aparece como sugestão; vira vínculo quando o usuário confirma.

Organização (desde 16/11/2026), sempre usada como banco.<nome> pelo resto do sistema:
  banco_base.py         peças comuns (constantes, conta, linha do extrato, chave de título, baixas sem extrato)
  banco_importacao.py   leitura e importação do extrato, histórico e desfazer envio
  banco_conciliacao.py  sugestões, conciliar/desvincular, conciliação em lote, busca de títulos, tela de conciliação
  banco_relatorios.py   extrato de movimentações e fluxo de caixa (só leitura)
  banco_migracoes.py    migrações de uma vez só (chamadas pelo db.init_db)
  banco.py (este)       contas financeiras, movimentos (manual, depósito/retirada, ajuste, transferência, novo
                        lançamento a partir do extrato) e opções da tela
  (o antigo banco.preparar_mes, que copiava os custos do mês anterior com valor zerado, foi removido em 16/11/2026:
   a tela usa o Modelo do mês, em modelo_mes.py)
"""
from __future__ import annotations

import datetime as dt
import json

from . import centros, conciliacao, contas, db, tables
from .util import num, parse_date
# peças comuns: ficam em banco_base.py; continuam disponíveis como banco.<nome>
from .banco_base import (  # noqa: F401
    ESPELHO, SITUACOES, TIPOS_CONTA, _chave, _conta, _links_por_mov, _mov, _norm, agora, baixas_sem_extrato, ids_expostas, saldo_exposto)
# importação do extrato: fica em banco_importacao.py
from .banco_importacao import (  # noqa: F401
    _HEAD_DESC, desfazer_importacao, detectar_config, importacoes, importar, normalizar)
# conciliação: fica em banco_conciliacao.py
from .banco_conciliacao import (  # noqa: F401
    INVEST_PALAVRAS, _brl, _gravar_vinculo, _reservar_vinculos, _resumo_titulo, _sugestoes, _titulos_por_chave, _tolerancia,
    _vinculos_desc, buscar_titulos, conciliar, conciliar_sugestoes, desvincular, tela_conciliacao, transf_sugerida)
# relatórios (extrato de movimentações e fluxo): ficam em banco_relatorios.py
from .banco_relatorios import _f_emp, _ids, _linhas, _saldo_antes, _saldos, extrato, fluxo  # noqa: F401
# migrações de uma vez só (o db.init_db chama banco.migrar_v3 e banco.migrar_investimentos): ficam em banco_migracoes.py
from .banco_migracoes import migrar_investimentos, migrar_v3  # noqa: F401


def salvar_conta(con, d: dict, cid=None):
    nome = (d.get("nome") or "").strip()
    if cid is None and not nome:
        raise ValueError("Informe o nome da conta.")
    empresa = (d.get("empresa") or "").strip().upper() or None
    if empresa and empresa not in conciliacao.BANCOS:
        raise ValueError("Empresa inválida (Iluminar ou Lumeris).")
    tipo = (d.get("tipo") or "").strip()
    if tipo and tipo not in TIPOS_CONTA:
        raise ValueError("Tipo de conta inválido. Use: " + ", ".join(TIPOS_CONTA) + ".")
    campos = {}
    for k in ("nome", "tipo", "banco"):
        if k in d:
            campos[k] = (d[k] or "").strip() or None
    if "empresa" in d:
        campos["empresa"] = empresa
    if "saldo_inicial" in d:
        campos["saldo_inicial"] = num(d["saldo_inicial"])
    if "ativa" in d:
        campos["ativa"] = 1 if d["ativa"] else 0
    if "config" in d:
        campos["config"] = json.dumps(d["config"]) if d["config"] else None
    with db.WRITE_LOCK:
        if cid is None:
            campos.setdefault("tipo", "Conta corrente")
            campos.setdefault("empresa", "ILUMINAR")
            mx = con.execute("SELECT COALESCE(MAX(ordem),0) FROM contas_fin").fetchone()[0]
            campos["ordem"] = mx + 1
            cols = list(campos)
            cur = con.execute(f"INSERT INTO contas_fin ({','.join(cols)}) VALUES ({','.join('?' * len(cols))})",
                              [campos[c] for c in cols])
            cid = cur.lastrowid
        elif campos:
            con.execute(f"UPDATE contas_fin SET {','.join(c + '=?' for c in campos)} WHERE id=?", [*campos.values(), cid])
        con.commit()
    return cid


def excluir_conta_fin(con, cid):
    _conta(con, cid)
    if con.execute("SELECT 1 FROM extrato_mov WHERE conta_id=?", (cid,)).fetchone():
        raise ValueError("Esta conta tem movimentações do extrato e não pode ser excluída (o histórico é preservado). "
                         "Use a opção de inativar.")
    with db.WRITE_LOCK:
        con.execute("DELETE FROM contas_fin WHERE id=?", (cid,))
        con.commit()


def listar_contas(con, hoje=None):
    hoje = hoje or dt.date.today()
    tits = contas.itens(con, hoje)["itens"]
    sug = _sugestoes(con, hoje, tits)
    baixas = baixas_sem_extrato(con, hoje, tits)
    links = _links_por_mov(con)
    out = []
    for c in con.execute("SELECT * FROM contas_fin ORDER BY ordem, id").fetchall():
        c = dict(c)
        try:
            c["config"] = json.loads(c["config"]) if c.get("config") else None
        except ValueError:
            c["config"] = None
        movs = con.execute("SELECT id, data, valor, arquivado FROM extrato_mov WHERE conta_id=?", (c["id"],)).fetchall()
        c["saldo_baixas"] = round(sum(b["valor"] for b in baixas if b["conta_id"] == c["id"]), 2)
        c["saldo"] = round(num(c["saldo_inicial"]) + sum(m["valor"] or 0 for m in movs) + c["saldo_baixas"], 2)
        c["exposto"] = saldo_exposto(c["tipo"])     # 1º/12/2026: fora da conta corrente, o saldo só aparece dentro dela
        pend = [m for m in movs if not m["arquivado"] and m["id"] not in links]
        c["pendentes"] = len(pend)
        c["sugeridas"] = sum(1 for m in pend if sug.get(m["id"]) and sug[m["id"]]["auto"])
        c["movimentacoes"] = len(movs)
        c["ultima_data"] = max((m["data"] for m in movs if m["data"]), default=None)
        imp = con.execute("SELECT criado_em, arquivo, novas, repetidas FROM extrato_import WHERE conta_id=? ORDER BY id DESC LIMIT 1",
                          (c["id"],)).fetchone()
        c["ultima_importacao"] = dict(imp) if imp else None
        # conferência com o banco (18/11/2026): saldo do extrato no sistema x último saldo que o banco informou pela API
        c["saldo_extrato"] = round(num(c["saldo_inicial"]) + sum(m["valor"] or 0 for m in movs), 2)
        sb = con.execute("SELECT data, saldo, consultado_em FROM banco_saldo WHERE conta_id=? ORDER BY data DESC LIMIT 1", (c["id"],)).fetchone()
        c["saldo_banco"] = dict(sb) if sb else None
        api = con.execute("SELECT ativo, ultimo_sync, ultimo_erro FROM banco_api WHERE conta_id=?", (c["id"],)).fetchone()
        c["api"] = dict(api) if api else None
        out.append(c)
    return out


def mov_manual(con, conta_id, d):
    _conta(con, conta_id)
    data = parse_date(d.get("data"))
    val = num(d.get("valor"))
    if data is None or abs(val) < 0.005:
        raise ValueError("Informe data e valor (negativo para saída).")
    with db.WRITE_LOCK:
        cur = con.execute("INSERT INTO extrato_mov (conta_id, data, descricao, valor, arquivado, manual, criado_em) VALUES (?,?,?,?,0,1,?)",
                          (conta_id, data.isoformat(), (d.get("descricao") or "").strip(), val, agora()))
        con.commit()
        return cur.lastrowid


def deposito_retirada(con, conta_id, tipo, d):
    """Depósito (+) ou retirada (−) lançado à mão: entra no saldo e no extrato da conta, sem precisar de conciliação."""
    conta = _conta(con, conta_id)
    v = abs(num(d.get("valor")))
    if v < 0.005:
        raise ValueError("Informe o valor.")
    data = parse_date(d.get("data")) or dt.date.today()
    dep = tipo == "deposito"
    desc = (d.get("descricao") or "").strip() or ("Depósito" if dep else "Retirada")
    with db.WRITE_LOCK:
        cur = con.execute("INSERT INTO extrato_mov (conta_id, data, descricao, valor, arquivado, manual, criado_em) VALUES (?,?,?,?,0,1,?)",
                          (conta_id, data.isoformat(), desc, v if dep else -v, agora()))
        con.execute("INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) VALUES (?,?,?,?,?,1,?)",
                    (cur.lastrowid, "ajuste", "deposito" if dep else "retirada", 0, v if dep else -v, agora()))
        con.commit()
    return {"id": cur.lastrowid, "saldo": next(c["saldo"] for c in listar_contas(con) if c["id"] == conta["id"])}


def ajustar_saldo(con, conta_id, novo_saldo):
    """Define o saldo atual da conta: a diferença vai para o saldo inicial (não cria movimentação)."""
    c = next((x for x in listar_contas(con) if x["id"] == int(conta_id)), None)
    if not c:
        raise ValueError("Conta financeira não encontrada.")
    novo = num(novo_saldo)
    from . import trilha
    with db.WRITE_LOCK:
        con.execute("UPDATE contas_fin SET saldo_inicial=? WHERE id=?", (round(num(c["saldo_inicial"]) + novo - c["saldo"], 2), conta_id))
        trilha.registrar(con, "ajustar saldo", "contas_fin", conta_id, {"saldo": c["saldo"]}, {"saldo": round(novo, 2)})   # A1
        con.commit()
    return {"saldo": round(novo, 2)}


def excluir_mov(con, mov_id):
    from . import trilha
    m = _mov(con, mov_id)
    aj = con.execute("SELECT 1 FROM conc_link WHERE mov_id=? AND origem='ajuste'", (mov_id,)).fetchone()
    if aj and m["manual"]:
        with db.WRITE_LOCK:
            con.execute("DELETE FROM conc_link WHERE mov_id=?", (mov_id,))
            con.execute("DELETE FROM extrato_mov WHERE id=?", (mov_id,))
            trilha.registrar(con, "excluir", "extrato_mov", mov_id, dict(m), None)      # A1
            con.commit()
        return
    if not m["manual"]:
        raise ValueError("Só movimentações lançadas à mão podem ser excluídas. Linhas do extrato podem ser arquivadas.")
    if con.execute("SELECT 1 FROM conc_link WHERE mov_id=?", (mov_id,)).fetchone():
        raise ValueError("Movimentação conciliada: desvincule antes.")
    with db.WRITE_LOCK:
        con.execute("DELETE FROM extrato_mov WHERE id=?", (mov_id,))
        trilha.registrar(con, "excluir", "extrato_mov", mov_id, dict(m), None)          # A1
        con.commit()


def arquivar(con, mov_id, flag=True):
    _mov(con, mov_id)
    if flag and con.execute("SELECT 1 FROM conc_link WHERE mov_id=?", (mov_id,)).fetchone():
        raise ValueError("Linha conciliada: desvincule antes de arquivar.")
    with db.WRITE_LOCK:
        con.execute("UPDATE extrato_mov SET arquivado=? WHERE id=?", (1 if flag else 0, mov_id))
        con.commit()


def novo_lancamento(con, mov_id, d, hoje=None):
    """Cria o lançamento que falta (conta a pagar em Custos ou conta a receber) a partir da linha do banco e já concilia."""
    m = _mov(con, mov_id)
    if con.execute("SELECT 1 FROM conc_link WHERE mov_id=?", (mov_id,)).fetchone():
        raise ValueError("Esta linha já está conciliada.")
    conta = _conta(con, m["conta_id"])
    pagar = m["valor"] < 0
    nome = (d.get("fornecedor_cliente") or "").strip() or (d.get("descricao") or "").strip() or (m["descricao"] or "Movimentação")[:60]
    ids = contas.criar_conta(con, {
        "tipo": "Pagar" if pagar else "Receber", "vencimento": m["data"], "valor": abs(m["valor"]), "fornecedor_cliente": nome,
        "descricao": (d.get("descricao") or "").strip() or nome, "categoria": d.get("categoria"),
        "centro_custos": d.get("centro_custos"), "empresa": d.get("empresa") or conta["empresa"],
        "conta_id": m["conta_id"], "forma": d.get("forma"), "codigo": d.get("codigo"), "so_pagamento": d.get("so_pagamento"),
        "parcelas": 1, "observacao": d.get("observacao")})
    origem = "custo" if pagar else "lancamento"
    try:
        return conciliar(con, mov_id, [{"origem": origem, "ref": ids[0], "n": 0}], hoje=hoje)
    except ValueError:
        # outra requisição conciliou esta linha no mesmo instante: some só o lançamento criado agora por esta
        tables.delete(con, "custos" if pagar else "lancamentos", int(ids[0]))
        raise


def _criar_espelho(con, m, dest):
    """Cria na outra conta o lado oposto da transferência, para o saldo das DUAS contas andar na hora (25/11/2026).
    Conta de aplicação não tem extrato: o espelho fica. Conta com extrato: quando o extrato dela chegar, a linha do banco
    toma o lugar do espelho (banco_importacao.gravar_linhas), sem duplicar."""
    origem = con.execute("SELECT nome FROM contas_fin WHERE id=?", (m["conta_id"],)).fetchone()
    nome = origem[0] if origem else "outra conta"
    if dest.get("tipo") == "Aplicação":
        desc = (f"Aplicação vinda de {nome}" if -m["valor"] > 0 else f"Resgate para {nome}") + f" {ESPELHO}"
    else:
        desc = (f"Transferência recebida de {nome}" if -m["valor"] > 0 else f"Transferência enviada para {nome}") + f" {ESPELHO}"
    cur = con.execute("INSERT INTO extrato_mov (conta_id, data, descricao, valor, arquivado, manual, criado_em) VALUES (?,?,?,?,0,1,?)",
                      (dest["id"], m["data"], desc, round(-m["valor"], 2), agora()))
    return cur.lastrowid


def transferencia(con, mov_id, conta_destino_id):
    """Transferência entre contas: não é receita nem despesa (não gera conta a pagar/receber nem entra em relatórios);
    só move os saldos. Liga com a linha da outra conta; se a outra conta for de Aplicação e não tiver a linha, cria o espelho."""
    m = _mov(con, mov_id)
    dest = _conta(con, conta_destino_id)
    if conta_destino_id == m["conta_id"]:
        raise ValueError("Escolha uma conta diferente da conta desta linha.")
    d0 = parse_date(m["data"])
    # a linha estar livre, a escolha do par e a gravação são uma transação só (duas transferências iguais ao mesmo tempo
    # não ligam a linha duas vezes nem usam o mesmo par)
    with db.transacao_imediata(con):
        if con.execute("SELECT 1 FROM conc_link WHERE mov_id=?", (mov_id,)).fetchone():
            raise ValueError("Esta linha já está conciliada.")
        par = _achar_par(con, m, conta_destino_id)
        espelho = None
        if not par:                              # o outro lado ainda não está no extrato: espelho, para o saldo andar
            espelho = _criar_espelho(con, m, dest)
            par = (0, espelho, False)
        con.execute("INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) VALUES (?,?,?,?,?,0,?)",
                    (mov_id, "transferencia", str(par[1]), 0, abs(m["valor"]), agora()))
        if par[2]:                               # o outro lado já tinha sido ligado só "à conta": passa a apontar para esta linha
            con.execute("UPDATE conc_link SET ref=? WHERE mov_id=? AND origem='transferencia'", (str(mov_id), par[1]))
        else:
            con.execute("INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) VALUES (?,?,?,?,?,0,?)",
                        (par[1], "transferencia", str(mov_id), 0, abs(m["valor"]), agora()))
    return {"ok": True, "par_encontrado": not espelho, "espelho": bool(espelho)}


def _achar_par(con, m, conta_destino_id):
    """Linha da outra conta com o valor oposto, até 5 dias de distância: livre, ou ligada só "à conta" desta linha (o outro
    lado foi conciliado antes de este extrato chegar). Devolve (dias, id, ja_ligada) ou None."""
    d0 = parse_date(m["data"])
    par = None
    for o in con.execute("SELECT * FROM extrato_mov WHERE conta_id=? AND arquivado=0 AND ABS(valor + ?) < 0.005", (conta_destino_id, m["valor"])).fetchall():
        links = con.execute("SELECT origem, ref FROM conc_link WHERE mov_id=?", (o["id"],)).fetchall()
        orfa = len(links) == 1 and links[0]["origem"] == "transferencia" and links[0]["ref"] == f"conta:{m['conta_id']}"
        if links and not orfa:
            continue
        gap = abs((parse_date(o["data"]) - d0).days)
        if gap <= 5 and (par is None or gap < par[0]):
            par = (gap, o["id"], orfa)
    return par


def ligar_transferencias_orfas(con) -> dict:
    """Uma vez (25/11/2026): transferências conciliadas antes desta versão ficavam ligadas só "à conta" quando o outro lado
    não tinha linha — e o saldo da outra conta não andava. Liga os pares que já existem e cria o espelho onde o extrato da
    outra conta ainda não chegou até aquela data. Não mexe em nada se o extrato da outra conta já cobre a data e não tem a
    linha (fica para conferir à mão)."""
    feitos = {"pares": 0, "espelhos": 0, "conferir": []}
    with db.transacao_imediata(con):
        orfas = con.execute("SELECT l.mov_id, l.ref FROM conc_link l WHERE l.origem='transferencia' AND l.ref LIKE 'conta:%' "
                            "ORDER BY l.id").fetchall()
        for o in orfas:
            ainda = con.execute("SELECT ref FROM conc_link WHERE mov_id=? AND origem='transferencia'", (o["mov_id"],)).fetchone()
            if not ainda or not str(ainda["ref"]).startswith("conta:"):
                continue                         # já resolvida como par de outra órfã
            m = _mov(con, o["mov_id"])
            try:
                dest = _conta(con, int(str(o["ref"])[6:]))
            except (ValueError, TypeError):
                continue
            par = _achar_par(con, m, dest["id"])
            if par:
                con.execute("UPDATE conc_link SET ref=? WHERE mov_id=? AND origem='transferencia'", (str(par[1]), m["id"]))
                if par[2]:
                    con.execute("UPDATE conc_link SET ref=? WHERE mov_id=? AND origem='transferencia'", (str(m["id"]), par[1]))
                else:
                    con.execute("INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) VALUES (?,?,?,?,?,0,?)",
                                (par[1], "transferencia", str(m["id"]), 0, abs(m["valor"]), agora()))
                feitos["pares"] += 1
                continue
            ult = con.execute("SELECT MAX(data) FROM extrato_mov WHERE conta_id=? AND manual=0", (dest["id"],)).fetchone()[0]
            if dest.get("tipo") != "Aplicação" and ult and ult >= m["data"]:
                feitos["conferir"].append({"mov_id": m["id"], "data": m["data"], "valor": m["valor"], "conta": dest["nome"]})
                continue
            esp = _criar_espelho(con, m, dest)
            con.execute("UPDATE conc_link SET ref=? WHERE mov_id=? AND origem='transferencia'", (str(esp), m["id"]))
            con.execute("INSERT INTO conc_link (mov_id, origem, ref, n, valor, baixa_previa, criado_em) VALUES (?,?,?,?,?,0,?)",
                        (esp, "transferencia", str(m["id"]), 0, abs(m["valor"]), agora()))
            feitos["espelhos"] += 1
    return feitos


def opcoes(con):
    cats = [r[0] for r in con.execute("SELECT nome FROM categorias ORDER BY nome")]
    centros.sincronizar(con)
    cc = {r[0] for r in con.execute("SELECT nome FROM centros_custo")}
    for tab in ("custos", "lancamentos"):
        cc |= {r[0] for r in con.execute(f"SELECT DISTINCT centro_custos FROM {tab} WHERE centro_custos IS NOT NULL AND centro_custos<>''")}
    return {"categorias": cats, "centros_custo": sorted(cc), "formas": contas.FORMAS, "tipos_conta": list(TIPOS_CONTA),
            "contas": [dict(r) for r in con.execute("SELECT id, nome, tipo, banco, empresa, ativa FROM contas_fin ORDER BY ordem, id")]}


