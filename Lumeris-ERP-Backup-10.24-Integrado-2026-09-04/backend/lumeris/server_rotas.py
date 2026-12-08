"""Servidor – o que cada endereço /api/<assunto>/... faz: uma função por assunto (_rota_config, _rota_contas,
_rota_banco, _rota_fiscal, _rota_estoque…), chamadas pela server.route(), que decide qual usar.
Separado do server.py em 16/11/2026 sem mudar nada; continuam disponíveis como server._rota_*.
A mensagem de erro (ApiError), a versão, o tipo do Excel, o tradutor de id do endereço e o estado do acesso pela rede
vêm do server.py, importados no FIM deste arquivo: assim `import server` e `import server_rotas` funcionam em qualquer
ordem."""
from __future__ import annotations

import base64
import datetime as dt
import sqlite3
import tempfile
from pathlib import Path

from .util import num, num_or_none
from . import fiscal, segredo, acesso, agenda, banco, composicao, conciliacao, config, contas, db, dre as dre_mod, dre_projeto, estoque, estoque_fin, estoque_fornecedores, estoque_pedidos, estoque_patrimonio, estoque_produtos, estoque_requisicao, exporters, pessoas, importers, kpis, modelo_mes, relatorio, tables, trilha


def _ano_visao(q, con):
    p = db.get_params(con)
    visao = (q.get("visao") or "TOTAL").upper()
    if visao not in dre_mod.VISOES:
        raise ApiError("Visão inválida.")
    ano = int(q.get("ano") or p["ano"])
    return visao, ano


def _params_tela(con):
    """Parâmetros para a tela: sem os impostos internos por projeto (_notas, chaves que não viram JSON)."""
    return {k: v for k, v in db.get_params(con).items() if k != "_notas"}


def _cat_codigo(con):
    from . import banco_config
    return banco_config.categoria_codigo(con)


def _rota_config(method, head, q, body, con):
    """Rotas /api/ping, /api/params, /api/dados-mensais e /api/meta: versão, parâmetros e dados gerais do sistema."""
    if head == "ping":
        return {"ok": True, "app": "lumeris-financeiro", "versao": VERSION}

    if head == "params":
        if method == "PUT":
            db.set_params(con, {k: v for k, v in body.items() if k in db.PARAMS_PADRAO})
        return _params_tela(con)

    if head == "dados-mensais":
        ano = int(q.get("ano") or db.get_params(con)["ano"])
        if method == "PUT":
            ano = int(body.get("ano") or ano)
            db.set_dados_mensais(con, ano, body.get("dados") or {})
        return {"ano": ano, "dados": db.get_dados_mensais(con, ano),
                "indicadores": [{"chave": k, "nome": n, "unidade": u} for k, n, u in db.INDICADORES_MENSAIS]}

    # meta
    return {
        "plano": [dict(r) for r in con.execute("SELECT * FROM plano_contas ORDER BY codigo")],
        "empresas": [dict(r) for r in con.execute("SELECT * FROM empresas")],
        "categorias": [r["nome"] for r in con.execute("SELECT nome FROM categorias ORDER BY nome COLLATE NOCASE")],
        # subcategorias: ligadas a uma linha da DRE, aparecem na escolha da categoria das contas a pagar
        "subcategorias": [dict(r) for r in con.execute("SELECT nome, codigo FROM categorias WHERE codigo IS NOT NULL "
                                                         "ORDER BY nome COLLATE NOCASE")],
        "params": _params_tela(con), "versao": VERSION, "categoria_codigo": _cat_codigo(con),
        "banco": str(config.db_path()), "pasta_backup": str(config.backup_dir()),
    }


def _rota_indicadores(method, head, parts, q, body, con):
    """Rotas de indicadores: /api/resumo, /api/dre, /api/kpis (e metas), /api/painel/composicao, /api/projeto-dre,
    e /api/fluxo. (A análise preditiva, /api/preditivo, foi retirada em 23/11/2026.)"""
    if head == "resumo":
        v, a = _ano_visao(q, con)
        return kpis.resumo(con, v, a)

    if head == "dre":
        v, a = _ano_visao(q, con)
        if len(parts) > 1 and parts[1] == "origem":          # DRE clicável (26/11/2026): o que formou o valor
            try:
                return dre_mod.origem(con, v, a, int(q.get("codigo") or 0), int(q.get("mes") or 0))
            except (ValueError, TypeError) as e:
                raise ApiError(str(e) or "Linha inválida.")
        d = dre_mod.compute(con, v, a)
        d["series"] = None
        return d

    if head == "kpis":
        if len(parts) > 1 and parts[1] == "metas" and method == "PUT":
            novas = []                        # confere todas antes de gravar: uma meta inválida não grava nenhuma
            for chave, m in body.items():
                meta = m.get("meta")
                if meta in (None, ""):
                    meta = None
                else:
                    meta = num_or_none(meta)
                    if meta is None:                 # texto, "inf" ou "nan" (M1)
                        raise ApiError(f"Meta inválida em “{chave}”: use só números (ex.: 1500.50).")
                novas.append((meta, m.get("direcao") if m.get("direcao") in ("maior", "menor") else "maior", chave))
            with db.WRITE_LOCK:
                for n in novas:
                    con.execute("UPDATE kpi_metas SET meta=?, direcao=? WHERE chave=?", n)
                con.commit()
            return {"ok": True}
        v, a = _ano_visao(q, con)
        return kpis.compute_kpis(con, v, a)

    if head == "painel":                      # só /painel/composicao chega aqui
        v, a = _ano_visao(q, con)
        try:
            return composicao.composicao(con, v, a, int(q.get("mes") or 0))
        except ValueError as e:
            raise ApiError(str(e))

    if head == "projeto-dre":
        try:
            return dre_projeto.dre_projeto(con, q.get("tab") or "", int(q.get("id") or 0))
        except ValueError as e:
            raise ApiError(str(e))

    # fluxo
    visao = (q.get("visao") or "TOTAL").upper()
    if visao not in dre_mod.VISOES:
        raise ApiError("Visão inválida.")
    return kpis.fluxo_caixa(con, int(q.get("dias") or 90), visao)


def _rota_relatorio(method, q, body, con):
    """Rota /api/relatorio: relatório gerencial do período (PUT grava o grupo de uma categoria ou os saldos manuais)."""
    if method == "PUT":
        if body.get("grupo_categoria") is not None:
            relatorio.salvar_grupo(con, body["grupo_categoria"], body.get("grupo"))
        else:
            relatorio.salvar_manual(con, body.get("inicio"), body.get("fim"), body.get("saldos") or {},
                                    body.get("saldo_anterior"))
        q = {"inicio": body.get("inicio") or q.get("inicio"), "fim": body.get("fim") or q.get("fim"),
             "visao": body.get("visao") or q.get("visao")}
    modo = q.get("modo") or "semana"
    if not q.get("inicio"):
        import datetime as _dt
        a, b = relatorio.periodo(modo, _dt.date.today())
        q["inicio"], q["fim"] = a.isoformat(), b.isoformat()
    try:
        return relatorio.relatorio(con, q["inicio"], q["fim"], q.get("visao") or "TOTAL")
    except ValueError as e:
        raise ApiError(str(e))


def _rota_contas(method, head, parts, body, con):
    """Rotas /api/contas/* (contas a pagar e a receber) e /api/forma-pagamento/<origem>/<id>."""
    if head == "forma-pagamento":             # só chega aqui com origem e id (3 partes)
        ref = _id_da_rota(parts[2], "Cadastro não encontrado.")
        try:
            if method == "PUT":
                return contas.salvar_forma_pagamento(con, parts[1], ref, body)
            return contas.forma_pagamento(con, parts[1], ref)
        except ValueError as e:
            raise ApiError(str(e))

    if len(parts) > 1 and parts[1] == "boleto":   # boleto Itaú com Pix (7/12/2026)
        return _rota_boleto(method, parts, body, con)
    if method == "GET" and len(parts) > 1:   # leitura é só /contas
        raise ApiError("Rota não encontrada.", 404)
    if method in ("PUT", "POST"):
        try:
            sub = parts[1] if len(parts) > 1 else ""
            if sub == "baixar":
                contas.baixar(con, body.get("origem"), body.get("ref"), body.get("n"), body.get("data"), body.get("valor"))
            elif sub == "editar-parcela":
                contas.editar_parcela(con, body.get("origem"), body.get("ref"), body.get("n"), body)
            elif sub == "nova":
                contas.criar_conta(con, body)
            elif sub == "editar":
                contas.editar_conta(con, body.get("origem"), body.get("ref"), body)
            elif sub == "excluir":
                for it in (body.get("itens") or [body]):
                    contas.excluir_conta(con, it.get("origem"), it.get("ref"))
            elif sub == "baixar-lote":
                contas.baixar_lote(con, body.get("itens") or [], body.get("data"))
            elif sub == "contrato-continuo":
                contas.gerar_contrato_continuo(con, body)
            else:
                contas.salvar_plano(con, body.get("origem"), body.get("ref"), body)
        except ValueError as e:
            raise ApiError(str(e))
    return contas.itens(con)


def _rota_boleto(method, parts, body, con):
    """GET /api/contas/boleto/<id>.pdf — o PDF; POST /api/contas/boleto {origem, ref, n, vencimento} — emite;
    POST /api/contas/boleto/<id>/consultar | cancelar {origem, ref} — o título do corpo tem de ser o do boleto
    (o acesso do operacional é conferido pelo título)."""
    from . import banco_boleto_pdf, banco_itau
    try:
        if method == "GET" and len(parts) == 3 and parts[2].endswith(".pdf"):
            bid = _id_da_rota(parts[2][:-4], "Boleto não encontrado.")
            b = banco_itau.boleto(con, bid)
            return (banco_boleto_pdf.gerar(con, bid), "application/pdf", f'boleto_{b["nosso_numero"]}.pdf')
        if method != "POST":
            raise ApiError("Rota não encontrada.", 404)
        if len(parts) == 2:
            return banco_itau.emitir(con, body.get("origem"), body.get("ref"), body.get("n") or 0, body.get("vencimento") or None)
        bid = _id_da_rota(parts[2], "Boleto não encontrado.")
        b = banco_itau.boleto(con, bid)
        if (b["origem"], str(b["ref"])) != (body.get("origem"), str(body.get("ref"))):
            raise ApiError("Boleto não pertence a esta conta a receber.", 403)
        acao = parts[3] if len(parts) > 3 else ""
        if acao == "consultar":
            return banco_itau.consultar(con, bid)
        if acao == "cancelar":
            return banco_itau.cancelar(con, bid)
        raise ApiError("Rota não encontrada.", 404)
    except ValueError as e:
        raise ApiError(str(e))


def _rota_acesso(method, body, con):
    """Rota /api/acesso: configuração do acesso pela rede (senhas do operador e do master)."""
    if method == "PUT":
        try:
            acesso.salvar_config(bool(body.get("ativo")), body.get("senha") or None,
                                 body.get("senha_master") or None, bool(body.get("remover_master")))
        except ValueError as e:
            raise ApiError(str(e))
        if body.get("senha") or body.get("senha_master") or body.get("remover_master"):
            acesso.encerrar_todas(con)       # trocou a senha: quem estava conectado entra de novo
    from . import tls
    return acesso.info(porta_rede(), EM_REDE["ativo"], (tls.estado() or {}).get("digital"))


def _rota_cadastros(method, head, parts, body, con):
    """Cadastros simples: PUT /api/plano/<código> (natureza), PUT /api/empresas (regime e alíquotas),
    /api/categorias e /api/depara (palavra do extrato -> categoria)."""
    if head == "plano":                       # só PUT /plano/<código> chega aqui
        nat = body.get("natureza")
        with db.WRITE_LOCK:
            con.execute("UPDATE plano_contas SET natureza=? WHERE codigo=?", (nat, _id_da_rota(parts[1])))
            con.commit()
        return {"ok": True}

    if head == "empresas":                    # só PUT chega aqui
        with db.WRITE_LOCK:
            for e in body.get("empresas", []):
                con.execute("UPDATE empresas SET regime=?, estimar_pis_cofins=?, aliq_pis_cofins=?, aliq_simples=? WHERE nome=?",
                            (e.get("regime"), 1 if e.get("estimar_pis_cofins") else 0,
                             num(e.get("aliq_pis_cofins")), num(e.get("aliq_simples")), e.get("nome")))
            con.commit()
        return {"ok": True}

    if head == "categorias":                  # subcategorias da DRE (Banco › Configurações, 2/12/2026)
        from . import banco_config
        try:
            if method == "POST":
                banco_config.criar_sub(con, body.get("nome"), body.get("codigo"))
            elif method == "PUT" and len(parts) > 1:
                banco_config.editar_sub(con, parts[1], body or {})
            elif method == "DELETE" and len(parts) > 1:
                banco_config.excluir_sub(con, parts[1])
        except ValueError as e:
            raise ApiError(str(e))
        return banco_config.listar_sub(con)

    # depara
    if method == "POST":
        with db.WRITE_LOCK:
            con.execute("INSERT INTO depara_extrato (palavra, categoria) VALUES (?,?)",
                        ((body.get("palavra") or "").strip(), body.get("categoria")))
            con.commit()
    elif method == "DELETE" and len(parts) > 1:
        with db.WRITE_LOCK:
            con.execute("DELETE FROM depara_extrato WHERE id=?", (_id_da_rota(parts[1]),))
            con.commit()
    return [dict(r) for r in con.execute("SELECT * FROM depara_extrato ORDER BY id")]


def _rota_conciliacao(method, parts, con):
    """Rotas antigas /api/conciliacao/* (a tela atual usa Banco > Conciliação bancária)."""
    sub = parts[1] if len(parts) > 1 else ""
    if sub == "painel":
        return conciliacao.painel(con)
    if sub == "lancamentos":
        return conciliacao.lancamentos_com_status(con)
    if sub == "extrato" and len(parts) == 2:
        return conciliacao.extrato_com_status(con)
    if sub == "aplicar" and method == "POST":
        return banco.conciliar_sugestoes(con)
    raise ApiError("Esta rota foi substituída: use Banco > Conciliação bancária.", 404)


def _rota_preparar_mes(method, q, body, con):
    """/api/custos/preparar-mes: abre o mês com o modelo fixo (Banco > Configurações > Modelo do mês); GET só simula.
    Também roda sozinho na virada do mês."""
    try:
        if method == "GET":
            return modelo_mes.gerar_mes(con, int(q.get("ano")), int(q.get("mes")), simular=True)
        db.make_backup(con, "antes_abrir_mes")
        return modelo_mes.gerar_mes(con, int(body.get("ano")), int(body.get("mes")))
    except (TypeError, ValueError):
        raise ApiError("Informe ano e mês.")


def _rota_arquivos(method, head, parts, q, body, con):
    """Arquivos: /api/export/<planilha>.xlsx, POST /api/importar/<tipo> e /api/backup (criar, listar, restaurar)."""
    if head == "export":
        v, a = _ano_visao(q, con)
        what = parts[1] if len(parts) > 1 else ""
        if what == "relatorio.xlsx":
            return (exporters.relatorio_gerencial(con, v, a), XLSX, f"Lumeris_Relatorio_{v.title()}_{a}.xlsx")
        if what == "projeto-dre.xlsx":
            try:
                return (exporters.projeto_dre_xlsx(con, q.get("tab") or "", int(q.get("id") or 0)), XLSX, f"DRE_Projeto_{q.get('id')}.xlsx")
            except ValueError as e:
                raise ApiError(str(e))
        if what == "dados.xlsx":
            return (exporters.dados_completos(con), XLSX, "Lumeris_Dados_Completos.xlsx")
        if what == "conciliacao.xlsx":
            return (exporters.conciliacao_xlsx(con), XLSX, "Lumeris_Conciliacao.xlsx")
        if what == "funcionarios.xlsx":
            return (exporters.funcionarios_ativos_xlsx(con), XLSX, "Funcionarios_ativos.xlsx")
        raise ApiError("Exportação inválida.", 404)

    if head == "importar":                    # só POST chega aqui
        kind = parts[1] if len(parts) > 1 else ""
        raw = base64.b64decode(body.get("base64") or "")
        if not raw:
            raise ApiError("Selecione um arquivo.")
        suffix = ".xlsm" if (body.get("nome") or "").lower().endswith(".xlsm") else ".xlsx"
        with tempfile.TemporaryDirectory() as tmp:
            fp = Path(tmp) / ("entrada" + suffix)
            fp.write_bytes(raw)
            db.make_backup(con, "antes_importar")
            try:
                if kind == "dre":
                    return importers.import_dre(con, fp, body.get("modo") or "substituir", body.get("ano"))
                if kind == "custos":
                    return importers.import_custos(con, fp, body.get("modo") or "substituir", body.get("ano"))
                if kind == "estoque":
                    return estoque.importar_planilha(con, fp)
                if kind == "conciliacao":
                    return importers.import_conciliacao(con, fp, body.get("modo") or "substituir")
            except Exception as e:
                raise ApiError(f"Não foi possível ler a planilha: {e}")
        raise ApiError("Tipo de importação inválido.", 404)

    # backup
    if method == "POST" and len(parts) == 1:
        f = db.make_backup(con, "manual")
        return {"arquivo": f.name, "pasta": str(f.parent)}
    if method == "POST" and parts[1:2] == ["restaurar"]:
        nome = Path(body.get("arquivo") or "").name
        src = config.backup_dir() / nome
        if not src.is_file():
            raise ApiError("Backup não encontrado.", 404)
        db.make_backup(con, "antes_restaurar")
        if db.eh_postgres(con):              # no PostgreSQL: copia o arquivo de backup para lá (mesma rotina da migração)
            from . import pg_copia
            with db.WRITE_LOCK:
                pg_copia.restaurar_de_sqlite(src, con, log=lambda *_: None)
            return {"ok": True}
        with db.WRITE_LOCK:
            s = sqlite3.connect(str(src))
            try:
                s.backup(con)
            finally:
                s.close()
        db.init_db(con)          # backup de versão antiga: cria as tabelas novas e migra o extrato
        from . import trilha     # a trilha agora é a do backup: a restauração fica registrada nela (A1)
        with db.WRITE_LOCK:
            trilha.registrar(con, "restaurar backup", "banco", None, None, {"arquivo": nome})
            con.commit()
        return {"ok": True}
    if method == "GET" and len(parts) == 1:
        return db.list_backups()
    raise ApiError("Rota não encontrada.", 404)


def _rota_trilha(method, q, con):
    """GET /api/trilha: as últimas alterações (quem, quando, antes e depois). Só leitura; operador não chega aqui."""
    if method != "GET":
        raise ApiError("A trilha de alterações só pode ser consultada.", 405)
    from . import trilha
    try:
        return trilha.listar(con, q.get("limite") or 500, q.get("tabela") or None, q.get("ref"))
    except ValueError:
        raise ApiError("Parâmetros inválidos.")


def _rota_tabelas(method, head, parts, body, con):
    """Tabelas editáveis (tables.TABLES): listar, incluir, alterar e excluir linhas."""
    if method == "GET" and len(parts) == 1:
        if head == "lancamentos":
            return [l for l in conciliacao.lancamentos_com_status(con) if l["origem"] == "lancamento"]
        return tables.list_rows(con, head)
    if method == "POST" and len(parts) == 1:
        if head == "operacional":
            d = tables.clean(head, body)
            ex = con.execute("SELECT id FROM operacional WHERE ano=? AND mes=?", (d.get("ano"), d.get("mes"))).fetchone()
            if ex:
                tables.update(con, head, ex["id"], body)
                return {"id": ex["id"]}
        return {"id": tables.insert(con, head, body)}
    origem = {"custos": "custo", "lancamentos": "lancamento"}.get(head)
    if method == "PUT" and len(parts) == 2:
        rid = _id_da_rota(parts[1])
        if origem:                               # conta paga/conciliada: valor travado (auditoria 19/11/2026, A1)
            try:
                contas.travar_valor_pago(con, origem, rid, tables.clean(head, body))
            except ValueError as e:
                raise ApiError(str(e), 409)
        tables.update(con, head, rid, body)
        return {"ok": True}
    if method == "DELETE" and len(parts) == 2:
        rid = _id_da_rota(parts[1])
        if origem and con.execute("SELECT 1 FROM conc_link WHERE origem=? AND ref=?", (origem, str(rid))).fetchone():
            raise ApiError("Este lançamento está conciliado com o extrato. Desvincule na Conciliação antes de excluir.", 409)
        try:
            tables.delete(con, head, rid)
        except ValueError as e:                  # contrato da Preventiva com boleto recebido/conciliado
            raise ApiError(str(e), 409)
        return {"ok": True}
    if method == "POST" and len(parts) == 3 and parts[2] == "renovar":
        from . import vigencia                   # /api/<seguros|preventiva>/<id>/renovar
        try:
            return vigencia.renovar(con, head, _id_da_rota(parts[1]), body)
        except ValueError as e:
            raise ApiError(str(e))
    raise ApiError("Rota não encontrada.", 404)


def _rota_banco(method, parts, sub, q, body, con):
    """Rotas /api/banco/*. ValueError vira mensagem para a tela."""
    def i(x):
        return int(x) if x not in (None, "") else None

    if sub == "opcoes":
        return banco.opcoes(con)
    if sub == "centros-custo":
        from . import banco_config, centros
        # excluir, movendo os lançamentos para outro centro. É POST: o servidor só lê o corpo de POST e PUT (2/12/2026,
        # com DELETE o nome chegava vazio e dava "não encontrado")
        if method == "POST" and parts[2:] == ["excluir"]:
            return banco_config.excluir_centro(con, body.get("nome"), body.get("destino"))
        if method == "POST":
            return {"nome": centros.criar(con, body.get("nome")), "centros_custo": banco.opcoes(con)["centros_custo"]}
        if method == "PUT" and len(parts) == 2:          # Banco › Configurações: renomear (vale nos lançamentos antigos)
            return banco_config.renomear_centro(con, body.get("nome"), body.get("novo"))
        return {"centros": banco_config.listar_centros(con)}
    if sub == "contas":
        if len(parts) == 2:
            if method == "POST":
                return {"id": banco.salvar_conta(con, body)}
            return banco.listar_contas(con)
        cid = int(parts[2])
        acao = parts[3] if len(parts) > 3 else ""
        if acao == "api":                       # extrato e saldo pela API do banco (18/11/2026)
            from . import banco_api
            if len(parts) > 4 and parts[4] == "buscar" and method == "POST":
                return banco_api.sincronizar(con, cid)
            if method == "PUT":
                return banco_api.salvar(con, cid, body)
            return banco_api.integracao(con, cid)
        if acao == "":
            if method == "PUT":
                banco.salvar_conta(con, body, cid)
                return {"ok": True}
            if method == "DELETE":
                banco.excluir_conta_fin(con, cid)
                return {"ok": True}
            return banco._conta(con, cid)
        if acao == "importar" and method == "POST":
            if body.get("texto") is not None:
                grid, sug = conciliacao.grid_from_text(body["texto"]), None
            else:
                try:
                    grid, sug = conciliacao.parse_extrato_arquivo(body.get("nome") or "", base64.b64decode(body.get("base64") or ""))
                except ValueError as e:
                    raise ApiError(str(e))
            if not grid:
                raise ApiError("Nenhuma linha encontrada no arquivo.")
            db.make_backup(con, "antes_extrato")
            return banco.importar(con, cid, body.get("nome") or "colado", grid, cfg=body.get("config"), cfg_sugerida=sug)
        if acao == "importacoes":
            return banco.importacoes(con, cid)
        if acao == "conciliacao":
            return banco.tela_conciliacao(con, cid, q.get("tab") or "pendentes", q.get("tipo") or "todos", q.get("q") or "",
                                          q.get("de") or None, q.get("ate") or None, q.get("arquivados") in ("1", "true"))
        if acao in ("deposito", "retirada") and method == "POST":
            return banco.deposito_retirada(con, cid, acao, body)
        if acao == "ajustar-saldo" and method == "POST":
            return banco.ajustar_saldo(con, cid, body.get("saldo"))
        if acao == "movimentacao" and method == "POST":
            return {"id": banco.mov_manual(con, cid, body)}
    if sub == "importacao" and method == "DELETE":
        banco.desfazer_importacao(con, int(parts[2]))
        return {"ok": True}
    if sub == "mov" and len(parts) == 3 and method == "DELETE":
        banco.excluir_mov(con, int(parts[2]))
        return {"ok": True}
    if sub == "conciliar" and method == "POST":
        try:
            return banco.conciliar(con, int(body.get("mov_id")), body.get("itens") or [], bool(body.get("forcar")))
        except ValueError as e:
            dif = getattr(e, "diferenca", None)
            if dif is not None:
                raise ApiError(str(e) + " Se for juros, multa ou desconto, confirme para ajustar o valor do lançamento.", 409)
            raise
    if sub == "ajustar" and method == "POST":
        return contas.ajustar_titulo(con, body.get("origem"), body.get("ref"), body.get("n"), body)
    if sub == "conciliar-sugestoes" and method == "POST":
        return banco.conciliar_sugestoes(con, body.get("conta_id"))
    if sub == "desvincular" and method == "POST":
        banco.desvincular(con, int(body.get("mov_id")))
        return {"ok": True}
    if sub == "arquivar" and method == "POST":
        banco.arquivar(con, int(body.get("mov_id")), body.get("arquivar", True))
        return {"ok": True}
    if sub == "novo-lancamento" and method == "POST":
        return banco.novo_lancamento(con, int(body.get("mov_id")), body)
    if sub == "transferencia" and method == "POST":
        return banco.transferencia(con, int(body.get("mov_id")), int(body.get("conta_destino_id")))
    if sub == "buscar":
        return banco.buscar_titulos(con, i(q.get("mov_id")), q.get("q") or "", q.get("tipo") or None, q.get("de") or None,
                                    q.get("ate") or None, q.get("valor") or None, q.get("abertos", "1") != "0")
    if sub == "extrato":
        return banco.extrato(con, q)
    if sub == "fluxo":
        return banco.fluxo(con, q)
    raise ApiError("Rota do Banco não encontrada.", 404)


def _rota_fiscal(method, parts, q, body, con, papel="admin"):
    """Rotas /api/fiscal/*: painel, opções, notas emitidas, notas recebidas, configuração (empresas, certificado A1,
    integrações) e webhook dos provedores."""
    sub = parts[1] if len(parts) > 1 else "painel"
    a2 = parts[2] if len(parts) > 2 else None
    a3 = parts[3] if len(parts) > 3 else None
    nid = int(a2) if a2 and a2.isdigit() else None
    if sub == "painel":
        return fiscal.painel(con, q.get("mes"))
    if sub == "opcoes":
        return fiscal.opcoes(con)
    if sub == "tomadores":                  # cadastro de clientes (26/11/2026): listar, gravar e excluir
        from . import fiscal_cadastros
        if a2 == "sem-vinculo":             # projetos que ainda não têm cliente do cadastro
            return fiscal_cadastros.projetos_sem_cliente(con)
        if a2 == "vincular" and method == "POST":
            b = body or {}
            return fiscal_cadastros.vincular_projeto(con, b.get("tab"), int(b.get("ref") or 0), b.get("cliente_id"))
        if nid and a3 == "projetos":        # histórico de projetos e serviços do cliente
            return fiscal_cadastros.projetos_do_cliente(con, nid)
        if method == "POST":
            return fiscal_cadastros.salvar_cliente(con, body or {})
        if method == "DELETE" and nid:
            return fiscal_cadastros.excluir_cliente(con, nid)
        return fiscal_cadastros.tomadores(con, q.get("q") or "", 2000 if q.get("todos") else 40)
    if sub == "sefaz-status":               # botão "Testar SEFAZ": 2 empresas x homologação/produção (não emite nada)
        return fiscal._sefaz.status_geral(con)
    if sub == "tabelas-rtc":                # tabelas oficiais da Receita (cClassTrib, CST, NBS, NCM) e estado da calculadora
        from . import fiscal_tabelas
        if q.get("tipo"):
            return fiscal_tabelas.buscar(q.get("tipo"), q.get("q") or "")
        return {**fiscal_tabelas.info(), "calculadora": {"configurada": fiscal_tabelas.ativa(), "no_ar": fiscal_tabelas.no_ar()}}
    if sub == "conferir-claude":            # botão "Conferir com o Claude" (agente fiscal-lumeris; só no computador principal)
        from . import fiscal_claude
        if method == "POST":
            return fiscal_claude.iniciar(con, body)
        return fiscal_claude.situacao(q.get("job")) if q.get("job") else fiscal_claude.disponivel()
    if sub == "cliente-projeto":            # destinatário automático ao escolher o projeto (gancho do ERP em fiscal_cadastros)
        return fiscal.cliente_do_projeto(con, q.get("tab"), q.get("ref"))
    if sub == "validar" and method == "POST":
        return fiscal.validar(con, body)
    if sub == "inutilizar" and method == "POST":     # números de NF-e pulados (19/11/2026)
        return fiscal.inutilizar(con, body.get("empresa"), body)
    if sub == "apuracao":                            # IBS/CBS do mês por empresa (19/11/2026)
        if method == "PUT":
            fiscal.salvar_apuracao(con, body)
        return fiscal.apuracao_ibs_cbs(con, q.get("mes"))
    if sub == "simular" and method == "POST":        # simulador por projeto: Lumeris x Iluminar separado x empreitada
        return fiscal.simular_projeto(con, body)
    if sub == "agenda":                              # prazos da reforma tributária
        return fiscal.agenda_reforma(con)
    if sub == "planilha-notas":              # relação das notas do mês em Excel, uma aba por empresa e tipo (17/11/2026)
        mes = q.get("mes") or __import__("datetime").date.today().strftime("%Y-%m")
        # link file:/// para o XML/PDF só abre no computador do sistema: quem baixa pela rede recebe só o nome do arquivo
        # (auditoria 02/12/2026, 2ª rodada, R2 — o link revelava o caminho do disco)
        return (fiscal.planilha_notas(con, mes, links_locais=papel in ("admin", "master")), XLSX, f"Notas_fiscais_{mes}.xlsx")
    if sub == "notas" and a2 == "importar" and method == "POST":     # XML de notas emitidas fora do sistema (25/11/2026)
        from . import fiscal_emitidas_import
        return fiscal_emitidas_import.importar_lote(con, body.get("arquivos"))
    if sub == "notas":
        if nid is None:
            if method == "POST":
                return {"id": fiscal.salvar_nota(con, body)}
            return fiscal.notas(con, q)
        if a3 is None:
            if method == "PUT":
                fiscal.salvar_nota(con, body, nid)
            return fiscal.nota(con, nid)
        if method == "POST" and a3 == "emitir":
            return fiscal.emitir(con, nid, bool(body.get("confirmado")))
        if method == "POST" and a3 == "registrar":
            return fiscal.registrar_emitida(con, nid, body)
        if method == "POST" and a3 == "cancelar":
            return fiscal.cancelar(con, nid, body.get("motivo"), bool(body.get("desmarcar_projeto")))
        if method == "POST" and a3 == "consultar":
            return fiscal.consultar(con, nid)
        if method == "POST" and a3 == "duplicar":
            return {"id": fiscal.duplicar(con, nid)}
        if method == "POST" and a3 == "cce":            # carta de correção da NF-e (19/11/2026)
            return fiscal.carta_correcao(con, nid, body.get("texto"))
        if a3 == "pdf":                                  # um botão: PDF anexado ou DANFE/DANFSe do XML (23/11/2026)
            try:
                pdf, nome = fiscal.pdf_emitida(con, nid)
            except ValueError as e:
                raise ApiError(str(e), 404)
            return (pdf, "application/pdf", nome)
        if a3 == "arquivo" and len(parts) > 4:
            n = fiscal.nota(con, nid)
            if parts[4] == "danfe":            # NF-e emitida pelo sistema: DANFE gerado do XML autorizado (17/11/2026)
                if not n.get("xml_path") or not Path(n["xml_path"]).exists():
                    raise ApiError("XML autorizado não encontrado.", 404)
                from . import danfe, danfse
                gerador = danfse if n.get("tipo") == "NFSE" else danfe     # NFS-e Nacional: DANFSe do XML (17/11/2026)
                pdf = gerador.gerar(Path(n["xml_path"]).read_text(encoding="utf-8"), n.get("status") == "cancelada")
                return (pdf, "application/pdf", Path(n["xml_path"]).with_suffix(".pdf").name)
            caminho = n.get(f"{parts[4]}_path")
            if not caminho or not Path(caminho).exists():
                raise ApiError("Arquivo não encontrado.", 404)
            ctype = "application/pdf" if parts[4] == "pdf" else "application/xml"
            return (Path(caminho).read_bytes(), ctype, Path(caminho).name)
    if sub == "recebidas":
        if a2 == "importar" and method == "POST":
            return fiscal.importar_lote(con, body.get("arquivos"))
        if a2 == "distribuir" and method == "POST":
            return fiscal.distribuir(con, body.get("empresa"))
        if nid is not None and a3 == "manifestar" and method == "POST":
            fiscal.manifestar(con, nid, body.get("tipo"), body.get("justificativa"))
        elif nid is not None and a3 == "contas" and method == "POST":
            return fiscal.gerar_contas(con, nid, body.get("codigo"))
        elif nid is not None and a3 == "credito" and method == "POST":     # compra sem direito a crédito (art. 57) — 19/11/2026
            return fiscal.marcar_credito(con, nid, bool(body.get("vedado")), body.get("motivo"))
        elif nid is not None and a3 == "estoque" and method == "POST":     # enviar / tirar da fila do estoque (18/11/2026)
            return fiscal.enviar_estoque(con, nid, body.get("enviar", True) is not False)
        elif a2 == "planilha" and method == "GET":                          # Excel das notas recebidas do mês (18/11/2026)
            mes = q.get("mes") or __import__("datetime").date.today().strftime("%Y-%m")
            return (fiscal.planilha_recebidas(con, mes), XLSX, f"Notas_recebidas_{mes}.xlsx")
        elif nid is not None and a3 == "xml":
            return (fiscal.xml_recebida(con, nid).encode("utf-8"), "application/xml", f"nfe_{nid}.xml")
        elif nid is not None and a3 == "pdf":
            pdf, nome = fiscal.pdf_recebida(con, nid)
            return (pdf, "application/pdf", nome)
        return fiscal.recebidas(con, q)
    if sub == "config" and a2 in ("produtos", "regra", "planilha"):
        # produtos da NF-e e regras fiscais por NCM (17/11/2026); escrita só no computador do sistema (acesso.py: fiscal/config)
        fp = fiscal._fprod
        if a2 == "produtos" and method == "PUT":
            if a3:
                fp.salvar_produto(con, [_id_da_rota(a3, "Produto não encontrado.")], body, parcial=False)
            else:
                fp.salvar_produto(con, body.get("ids") or [], body, parcial=True)
        elif a2 == "produtos" and method == "POST" and body.get("acao") == "sugestoes":
            n = fp.aplicar_sugestoes(con)
            return {**fp.produtos(con), "aplicadas": n}
        elif a2 == "regra" and method in ("POST", "PUT"):
            fp.salvar_regra(con, body, _id_da_rota(a3, "Regra não encontrada.") if a3 else None)
        elif a2 == "regra" and a3 and method == "DELETE":
            fp.excluir_regra(con, _id_da_rota(a3, "Regra não encontrada."))
        elif a2 == "planilha" and method == "GET":
            return (fp.planilha(con), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "produtos_regras_fiscais.xlsx")
        elif a2 == "planilha" and method == "POST":
            r = fp.importar_planilha(con, body.get("base64"))
            return {**fp.produtos(con), "importacao": r}
        return fp.produtos(con)
    if sub == "config":
        if a2 == "empresa" and a3 and method == "PUT":
            fiscal.salvar_empresa(con, a3, body)
        elif a2 == "certificado" and a3 and method == "POST":
            fiscal.salvar_certificado(con, a3, body.get("nome"), body.get("base64"), body.get("senha"))
        elif a2 == "certificado" and a3 and method == "DELETE":
            fiscal.remover_certificado(con, a3)
        elif a2 == "integracao" and method == "PUT":
            fiscal.salvar_integracao(con, body)
        elif a2 == "testar" and a3 and method == "POST":
            return fiscal._sefaz.testar(con, a3.upper())
        elif a2 == "produto" and a3 and a3.isdigit() and method == "PUT":
            fiscal.salvar_produto_fiscal(con, int(a3), body, body.get("empresa") or "ILUMINAR")
        elif a2 == "operacoes" and a3 and method == "PUT":
            fiscal.salvar_empresa(con, a3, {"nfe_operacoes": body.get("nfe_operacoes") or {}})
        elif a2 == "modelo" and method in ("POST", "PUT"):
            fiscal.salvar_modelo(con, body, int(a3) if a3 and a3.isdigit() else None)
        elif a2 == "modelo" and a3 and a3.isdigit() and method == "DELETE":
            fiscal.excluir_modelo(con, int(a3))
        return {"modelos": fiscal.modelos(con), "produtos": fiscal.produtos_venda(con),
                "operacoes": {e: fiscal.operacoes_nfe(fiscal.empresa_cfg(con, e)) for e in fiscal.EMPRESAS}, "empresas": {e: fiscal.empresa_cfg(con, e) for e in fiscal.EMPRESAS},
                "certificados": {e: fiscal.certificado(con, e) for e in fiscal.EMPRESAS},
                "integracoes": fiscal.integracoes(con), "provedores": fiscal.PROVEDORES,
                "webhook_base": "/api/fiscal/webhook/", "segredo_disponivel": segredo.disponivel(),
                "distribuicao": {e: fiscal._sefaz.estado(con, e) for e in fiscal.EMPRESAS}}
    raise ApiError("Rota fiscal não encontrada.", 404)


def _rota_pessoas(method, parts, q, body, con):
    """Rotas /api/pessoas/*: funcionarios, feriados, presenca, folha, rateio."""
    sub = parts[1] if len(parts) > 1 else ""
    rid = parts[2] if len(parts) > 2 else None
    ano, mes = q.get("ano") or body.get("ano"), q.get("mes") or body.get("mes")
    if sub == "funcionarios":
        if method == "POST":
            return {"id": pessoas.salvar_funcionario(con, body)}
        if method == "PUT" and rid:
            pessoas.salvar_funcionario(con, body, _id_da_rota(rid, "Funcionário não encontrado."))
        elif method == "DELETE" and rid:
            pessoas.excluir_funcionario(con, _id_da_rota(rid, "Funcionário não encontrado."))
        return pessoas.funcionarios(con)
    if sub == "feriados":
        if method == "POST":
            pessoas.salvar_feriado(con, body)
        elif method == "DELETE" and rid:
            pessoas.excluir_feriado(con, rid)
        return pessoas.feriados(con, q.get("ano"))
    if sub == "presenca":
        if method == "PUT":
            pessoas.marcar(con, body.get("marcacoes") or [])
        return pessoas.grade(con, ano, mes)
    if sub == "folha":
        if rid == "ajuste" and method == "PUT":
            pessoas.salvar_ajuste(con, ano, mes, body.get("func_id"), body.get("campo"), body.get("valor"))
        elif rid == "ferias" and method == "PUT":     # recibo de férias: valor trocado à mão (4/12/2026)
            from .pessoas_ferias import salvar_ajuste as aj_ferias
            aj_ferias(con, body.get("id"), body.get("campo"), body.get("valor"))
            return {"ok": True}                 # a tela recarrega a folha do mês que está aberto
        elif rid == "gerar" and method == "POST":
            return pessoas.gerar_contas(con, ano, mes, body.get("refs"), bool(body.get("simular")))
        return pessoas.folha_publica(con, ano, mes)
    if sub == "rateio":
        return pessoas.rateio(con, ano, mes)
    if sub == "bonus":                           # bonificação operacional (4/12/2026)
        from . import bonus_operacional as bo
        a3 = parts[3] if len(parts) > 3 else None
        acoes = {"participante": bo.salvar_participante, "valor": bo.salvar_valor, "obra": bo.marcar_obra,
                 "desconto": bo.salvar_desconto, "projeto": bo.salvar_projeto}
        if method == "PUT" and rid in acoes:
            acoes[rid](con, body)
        elif method == "DELETE" and rid == "participante" and a3:
            bo.excluir_participante(con, _id_da_rota(a3, "Participante não encontrado."))
        elif method == "DELETE" and rid == "valor" and a3:
            bo.excluir_valor(con, _id_da_rota(a3, "Valor não encontrado."))
        elif method != "GET":
            raise ApiError("Rota de bonificação não encontrada.", 404)
        if not (ano and mes):
            hoje = dt.date.today()
            ano, mes = (hoje.year, hoje.month - 1) if hoje.month > 1 else (hoje.year - 1, 12)
        return bo.calcular(con, ano, mes)
    if sub in ("contabil", "holerite"):          # folha da contabilidade (Extrato Mensal) e recibo fiel (18/11/2026)
        from . import folha_contabil as fc
        if sub == "holerite":
            return fc.holerite(con, _id_da_rota(q.get("func_id"), "Funcionário não encontrado."), ano, mes, q.get("calculo") or "mensal")
        if rid == "importar" and method == "POST":
            return fc.importar(con, body.get("paginas"), body.get("arquivo"), body.get("vinculos"))
        if method == "DELETE":
            fc.excluir(con, q.get("empresa"), q.get("competencia"), q.get("calculo"))
        return fc.importados(con)
    if sub == "alocar" and method == "POST":
        return pessoas.alocar(con, body)
    if sub == "escala":
        if method == "POST":
            pessoas.salvar_escala(con, body)
        elif method == "DELETE" and rid:
            pessoas.excluir_escala(con, _id_da_rota(rid, "Escala não encontrada."))
        return pessoas.escala_lista(con)
    if sub == "confirmar" and method == "POST":
        return pessoas.confirmar_previstos(con, body.get("de"), body.get("ate"))
    if sub in ("terceiros", "prestadoras"):      # cadastro de terceiros (2/12/2026)
        from . import terceiros
        return terceiros.rota(method, parts, body, con)
    if sub == "rescisoes":
        try:
            return _rota_rescisoes(method, parts, body, con)
        except pessoas.RescisaoNaoEncontrada as e:
            raise ApiError(str(e), 404)
    raise ApiError("Rota de Pessoas não encontrada.", 404)


def _rota_rh(method, parts, q, body, con):
    """Rotas /api/rh/* (18/11/2026): documentos e vencimentos, férias, EPI, indicadores, admissão, banco de horas,
    avaliações, clima (NR-1) e o resumo de alertas. Só financeiro (operador não tem acesso: acesso.operador_pode)."""
    from . import rh
    sub = parts[1] if len(parts) > 1 else "alertas"
    a2 = parts[2] if len(parts) > 2 else None
    a3 = parts[3] if len(parts) > 3 else None
    rid = _id_da_rota(a2, "Registro não encontrado.") if a2 and a2.isdigit() else None
    if sub == "alertas":
        return rh.alertas(con)
    if sub == "documentos":
        if rid and a3 == "arquivo":
            return rh.arquivo_documento(con, rid)
        if method == "POST":
            return {"id": rh.salvar_documento(con, body)}
        if method == "PUT" and rid:
            rh.salvar_documento(con, body, rid)
        elif method == "DELETE" and rid:
            rh.excluir_documento(con, rid)
        return rh.documentos(con, q.get("func_id"))
    if sub == "vencimentos":
        return rh.vencimentos(con)
    if sub == "ferias":
        if method == "POST":
            return rh.salvar_ferias(con, body)
        if method == "PUT" and rid:
            return rh.salvar_ferias(con, body, rid)
        if method == "DELETE" and rid:
            rh.excluir_ferias(con, rid)
        return rh.ferias(con)
    if sub == "epi":
        if a2 == "itens":
            if method == "PUT" and a3 and a3.isdigit():
                rh.salvar_ca_item(con, int(a3), body)
            return rh.epi_itens(con)
        if a2 == "alertas":
            return rh.epi_alertas(con)
        if method == "POST":
            return rh.salvar_epi(con, body)
        if method == "PUT" and rid:
            return rh.salvar_epi(con, body, rid)
        if method == "DELETE" and rid:
            rh.excluir_epi(con, rid)
            return {"ok": True}
        return rh.epi_ficha(con, q.get("func_id"))
    if sub == "indicadores":
        hoje = __import__("datetime").date.today()
        return rh.indicadores(con, q.get("ano") or hoje.year, q.get("mes") or hoje.month)
    if sub == "checklist":
        if method == "PUT":
            rh.marcar_checklist(con, body)
        return rh.checklist(con, q.get("func_id"))
    if sub == "ficha-admissao":
        return rh.ficha_admissao(con, q.get("func_id"), q.get("tipo"), q.get("empresa"))
    if sub == "banco-horas":
        if method == "POST":
            return {"id": rh.lancar_banco(con, body)}
        if method == "DELETE" and rid:
            rh.excluir_banco(con, rid)
        return rh.banco_horas(con)
    if sub == "avaliacoes":
        if method == "POST":
            return rh.salvar_avaliacao(con, body)
        if method == "PUT" and rid:
            return rh.salvar_avaliacao(con, body, rid)
        if method == "DELETE" and rid:
            rh.excluir_avaliacao(con, rid)
        return rh.avaliacoes(con, q.get("func_id"))
    if sub == "clima":
        if rid and a3 == "responder" and method == "POST":
            rh.responder(con, rid, body)
            return {"ok": True}
        if method == "POST":
            return {"id": rh.salvar_pesquisa(con, body)}
        if method == "PUT" and rid:
            rh.salvar_pesquisa(con, body, rid)
        elif method == "DELETE" and rid:
            rh.excluir_pesquisa(con, rid)
        return rh.clima(con)
    raise ApiError("Rota do RH não encontrada.", 404)


def _rota_rescisoes(method, parts, body, con):
    """Rotas /api/pessoas/rescisoes[/calcular | /<id>[/confirmar | /desfazer]]."""
    rid = parts[2] if len(parts) > 2 else None
    acao = parts[3] if len(parts) > 3 else None
    if len(parts) > 4:
        raise ApiError("Rota não encontrada.", 404)
    if rid is None:
        if method == "GET":
            return pessoas.rescisoes(con)
        if method == "POST":
            return pessoas.salvar_rescisao(con, body)
    elif rid == "calcular" and acao is None and method == "POST":
        return pessoas.calcular_rescisao(con, body)
    elif rid.isdigit():
        if acao is None and method == "GET":
            return pessoas.detalhe_rescisao(con, rid)
        if acao is None and method == "PUT":
            return pessoas.salvar_rescisao(con, body, int(rid))
        if acao is None and method == "DELETE":
            pessoas.excluir_rescisao(con, rid)
            return {"ok": True}
        if acao == "confirmar" and method == "POST":
            return pessoas.confirmar_rescisao(con, rid)
        if acao == "desfazer" and method == "POST":
            return pessoas.desfazer_rescisao(con, rid)
    raise ApiError("Rota não encontrada.", 404)


def _rota_entrega(method, parts, q, body, con, papel="admin"):
    """Rotas /api/entrega/*: entrega técnica do projeto (no bloco Estoque, 19/11/2026; regras de segurança em
    entrega_tecnica.py). O papel (admin/master/operador) decide o que cada um vê da pasta do projeto.
    entrega/projetos                     GET lista (sem valores)
    entrega/contato/<EMP>                GET · PUT só financeiro
    entrega/<tab>/<ref>                  GET dados · PUT salva
    entrega/<tab>/<ref>/foto             POST foto JPEG · /foto/<nome> GET
    entrega/<tab>/<ref>/pastas           GET pastas sugeridas do Drive (?busca= só financeiro)
    entrega/<tab>/<ref>/pasta            PUT escolhe a pasta · GET arquivo da pasta (?caminho=)
    entrega/<tab>/<ref>/planilha         POST lê a planilha de solicitação de materiais da pasta
    entrega/<tab>/<ref>/pdf              POST gera PDF + PPT (grava no Drive) · GET baixa o último PDF
    entrega/<tab>/<ref>/ppt              GET baixa o último PowerPoint
    entrega/<tab>/<ref>/reabrir          POST desfaz a entrega gerada (só financeiro, com motivo)"""
    from . import entrega_tecnica as et
    if len(parts) == 2 and parts[1] == "projetos":
        return et.lista_projetos(con)
    if len(parts) == 3 and parts[1] == "contato":
        if method == "PUT":
            try:
                return et.salvar_contato(con, parts[2], body, papel)
            except PermissionError as e:
                raise ApiError(str(e), 403)
        return et.contato(con, parts[2].upper())
    if len(parts) < 3 or parts[1] not in et.TABS or not parts[2].isdigit():
        raise ApiError("Rota não encontrada.", 404)
    tab, ref, acao = parts[1], int(parts[2]), (parts[3] if len(parts) > 3 else None)
    if acao is None:
        if method == "PUT":
            return et.salvar(con, tab, ref, body.get("dados") or {}, papel, body.get("carregado_em"))
        return et.obter(con, tab, ref, papel)
    if acao == "foto":
        if method == "POST":
            return {"arquivo": et.guardar_foto(con, tab, ref, body.get("base64") or "")}
        f = et.caminho_foto(tab, ref, parts[4] if len(parts) > 4 else "")
        return (f.read_bytes(), "image/jpeg", f.name)
    if acao == "pastas":
        return et.sugestoes_pastas(con, tab, ref, q.get("busca") or "", papel)
    if acao == "pasta":
        if method == "PUT":
            return et.escolher_pasta(con, tab, ref, body.get("pasta"), papel)
        f = et.arquivo_da_pasta(con, tab, ref, q.get("caminho") or "", papel)
        tipos = {".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}
        return (f.read_bytes(), tipos.get(f.suffix.lower(), "application/octet-stream"), f.name)
    if acao == "planilha" and method == "POST":
        return et.ler_planilha_materiais(et.arquivo_da_pasta(con, tab, ref, body.get("caminho") or "", papel))
    if acao == "pdf":
        if method == "POST":                     # grava no Drive: só por POST (com o cabeçalho do sistema)
            pdf, nome, _ = et.gerar(con, tab, ref, papel)
        else:
            pdf, nome = et.pdf_salvo(con, tab, ref)
        return (pdf, "application/pdf", nome)
    if acao == "reabrir" and method == "POST":   # desfaz a entrega gerada (2/12/2026): só financeiro, com motivo
        try:
            return et.reabrir(con, tab, ref, body.get("motivo"), papel)
        except PermissionError as e:
            raise ApiError(str(e), 403)
    if acao == "ppt" and method == "GET":        # o PowerPoint da última geração (30/11/2026)
        try:
            ppt, nome = et.ppt_salvo(con, tab, ref)
        except ValueError as e:
            raise ApiError(str(e), 404)
        return (ppt, "application/vnd.openxmlformats-officedocument.presentationml.presentation", nome)
    raise ApiError("Rota não encontrada.", 404)


def _rota_agenda(method, parts, q, body, con):
    """Rotas /api/agenda/*: período (GET), itens (compromissos), rotinas (cronograma), feito e modelo."""
    sub = parts[1] if len(parts) > 1 else ""
    rid = int(parts[2]) if len(parts) > 2 and parts[2].isdigit() else None
    if sub == "itens":
        if method == "POST":
            return {"id": agenda.salvar_item(con, body)}
        if method == "PUT" and rid:
            agenda.salvar_item(con, body, rid)
        elif method == "DELETE" and rid:
            agenda.excluir_item(con, rid)
        return {"ok": True}
    if sub == "rotinas":
        if method == "POST":
            return {"ids": agenda.criar_rotinas(con, body)}
        if method == "PUT" and rid:
            return {"id": agenda.salvar_rotina(con, rid, body)}
        if method == "DELETE" and rid:
            agenda.excluir_rotina(con, rid, q.get("a_partir"))
        return {"ok": True}
    if sub == "feito" and method == "POST":
        agenda.marcar(con, body)
        return {"ok": True}
    if sub == "modelo" and method == "POST":
        return agenda.carregar_modelo(con, body.get("qual") or "tudo")
    if sub == "avisos" and method == "GET":          # o sino do topo (8/12/2026)
        return agenda.avisos(con)
    if sub == "" and method == "GET":
        return agenda.periodo(con, q.get("de"), q.get("ate"), ver=q.get("ver"))
    raise ApiError("Rota da Agenda não encontrada.", 404)


def _rota_precificacao(method, parts, q, body, con):
    """Rotas /api/precificacao: base (GET), calcular (POST), orcamentos[/<id>] (POST, PUT, DELETE, GET)."""
    from . import precificacao as pr
    sub = parts[1] if len(parts) > 1 else ""
    oid = _id_da_rota(parts[2], "Orçamento não encontrado.") if len(parts) > 2 else None
    if sub == "" and method == "GET":
        return pr.base(con)
    if sub == "calcular" and method == "POST":
        return pr.calcular(con, body)
    if sub == "orcamentos":
        if len(parts) == 4 and parts[3] == "impressao" and method == "GET" and oid:
            return pr.impressao(con, oid)          # proposta do cliente: sem custos nem margens
        if len(parts) > 3:
            raise ApiError("Rota da Precificação não encontrada.", 404)
        if method == "POST" and not oid:
            return {"id": pr.salvar(con, body)}
        if method == "PUT" and oid:
            return {"id": pr.salvar(con, body, oid)}
        if method == "DELETE" and oid:
            pr.excluir(con, oid)
            return {"ok": True}
        if method == "GET":
            return pr.ler(con, oid) if oid else pr.listar(con)
    raise ApiError("Rota da Precificação não encontrada.", 404)


def _trava_operador_estoque(con, sub, method, rid, body):
    """Acesso da rede (operador): o que muda o custo na DRE é do financeiro. Centros de custo (linha da DRE e empresa),
    saldo e custo inicial dos itens, compras que vieram de nota de compra e baixas de NF-e de venda."""
    fin = "é com o financeiro (computador principal ou acesso master)."
    if sub == "centros" and method in ("POST", "PUT", "DELETE"):
        raise ApiError("Criar ou alterar centro de custo " + fin, 403)
    if sub == "itens" and method in ("POST", "PUT"):
        atual = con.execute("SELECT saldo_inicial, custo_inicial FROM estoque_itens WHERE id=?", (rid,)).fetchone() if rid else None
        base = {"saldo_inicial": num(atual["saldo_inicial"]) if atual else 0.0, "custo_inicial": num(atual["custo_inicial"]) if atual else 0.0}
        for k, v in base.items():
            if body.get(k) not in (None, "") and abs(num(body.get(k)) - v) > 1e-9:
                raise ApiError("Saldo e custo inicial do item " + fin + " Para acertar a quantidade, use a contagem do estoque.", 403)
        body = {**body, **base}                  # o que não veio continua como está (não zera)
    if sub == "entradas" and method in ("PUT", "DELETE") and rid:
        r = con.execute("SELECT nf_id FROM estoque_entradas WHERE id=?", (rid,)).fetchone()
        if r and r["nf_id"]:
            raise ApiError("Esta compra veio de uma nota de compra lançada: alterar ou excluir " + fin, 403)
    if sub == "saidas" and method in ("PUT", "DELETE") and rid and rid in estoque.saidas_nfe(con):
        raise ApiError("Esta saída é a baixa de uma NF-e de venda: alterar ou excluir " + fin, 403)
    if sub == "devolucoes" and method == "POST" and int(num(body.get("saida_id"))) in estoque.saidas_nfe(con):
        raise ApiError("Esta saída é a baixa de uma NF-e de venda: devolução " + fin, 403)
    return body


def _rota_estoque(method, parts, q, body, con, papel="admin"):
    """Rotas /api/estoque/*: painel, itens, entradas, saidas (requisições), destinos, centros, opcoes, projeto."""
    sub = parts[1] if len(parts) > 1 else "painel"
    rid = int(parts[2]) if len(parts) > 2 and parts[2].isdigit() else None
    if sub == "painel":
        return estoque.painel(con)
    if sub == "opcoes":
        return estoque.opcoes(con)
    if sub == "projeto" and len(parts) == 4:
        return estoque.saidas(con, {"projeto": f"{parts[2]}:{parts[3]}"})
    if sub == "destinos":
        if method == "PUT":
            for it in (body.get("lista") or [body]):          # um ou vários vínculos de uma vez
                estoque.vincular_destino(con, it.get("chave"), it.get("destino"))
        return estoque.destinos(con)
    # ---- Requisições Obras (4/12/2026): pessoas ativas, devolução de vários produtos do projeto e PDF da retirada
    if sub == "pessoas" and method == "GET":
        return estoque_requisicao.pessoas_ativas(con)
    if sub == "devolucoes-lote" and method == "POST":
        return estoque_requisicao.devolver_lote(con, body)
    if sub == "retirada-pdf" and method == "GET":
        pdf, nome = estoque_requisicao.retirada_pdf(con, str(q.get("ids") or "").split(","))
        return (pdf, "application/pdf", nome)
    if sub == "devolucoes":
        if papel == "operador":
            _trava_operador_estoque(con, sub, method, rid, body)
        if method == "POST":
            return {"id": estoque.devolver(con, body)}
        if method == "DELETE" and rid:
            estoque.excluir_devolucao(con, rid)
            return {"ok": True}
        raise ApiError("Use POST para devolver.", 405)
    if sub == "reposicao":
        return estoque.reposicao(con)
    if sub == "minmax" and method == "PUT":
        return estoque.aplicar_minmax(con, body.get("lista"))
    if sub == "contagem" and method == "POST":
        return estoque.contagem(con, body)
    if sub == "lote-saidas" and method == "POST":
        return estoque.lote_saidas(con, body)
    if sub == "lote-entradas" and method == "POST":
        return estoque.lote_entradas(con, body)
    # ---- controle financeiro do estoque (estoque_fin): nota lida do PDF/XML, teto, liberações, perdas e pendências
    acao = parts[2] if len(parts) > 2 else ""
    if sub == "nf" and method == "POST" and acao == "ler":
        return estoque_fin.ler_nota(con, body)
    if sub == "nf" and acao == "fila":          # notas enviadas por Notas recebidas, aguardando conferência (18/11/2026)
        if len(parts) > 3 and method == "POST":
            return estoque_fin.ler_recebida(con, _id_da_rota(parts[3], "Nota não encontrada."))
        return fiscal.fila_estoque(con)
    if sub == "nf" and method == "POST" and acao == "lancar":
        # conta a pagar é do financeiro: o operador só lança a entrada; a nota fica em Pendências para o financeiro ligar
        # ou criar a conta (a tela do operador nem oferece as outras opções, mas a regra vale aqui no servidor).
        # Nota da fila (recebida_id): a conta segue a regra combinada, decidida no servidor (estoque_fin_nota._conta_auto).
        if papel == "operador" and not body.get("recebida_id") and ((body.get("conta") or {}).get("modo") or "nenhuma") != "nenhuma":
            raise ApiError("Conta a pagar é com o financeiro: lance a nota com “Deixar para depois”.", 403)
        return estoque_fin.registrar_nf(con, body)
    if sub == "teto":
        return estoque_fin.teto(con, q.get("mes") or (q.get("data") or "")[:7], extra=float(q.get("valor") or 0))
    if sub == "perdas" and method == "POST":
        return {"id": estoque_fin.registrar_perda(con, body)}
    if sub == "liberacoes":
        if method == "POST":
            return {"id": estoque_fin.pedir_liberacao(con, body)}
        if method == "PUT" and rid:
            return estoque_fin.decidir_liberacao(con, rid, body)
        return estoque_fin.liberacoes(con, q.get("mes"))
    if sub == "controle":
        if method == "PUT" and acao == "config":
            return estoque_fin.salvar_config(con, body)
        return estoque_fin.painel(con, q.get("mes"))
    if sub == "pendencias":
        if method == "POST" and acao == "resolver":
            return estoque_fin.resolver(con, body)
        return estoque_fin.pendencias(con)
    # ---- Produtos e Fornecedores (4/12/2026): ficha do produto, curva ABC, cadastro de fornecedores e pedido de compra
    if sub == "produtos" and rid and method == "GET":
        return estoque_produtos.detalhe(con, rid)
    if sub == "patrimonio":                       # 4/12/2026: ferramentas e bens, com depreciação; sugestões e mudança de tipo
        if acao == "sugestoes" and method == "GET":
            return estoque_patrimonio.sugestoes(con)
        if acao == "mover" and method == "POST":
            return {"alterados": estoque_patrimonio.mover(con, body.get("ids"), body.get("tipo"))}
        if method == "GET":
            return estoque_patrimonio.listar(con)
    if sub == "abc" and method == "GET":
        return estoque_produtos.curva_abc(con, q.get("de") or None, q.get("ate") or None)
    if sub == "fornecedores":
        if acao == "nomes":
            return estoque_fornecedores.ligar(con, body.get("lista")) if method == "PUT" else estoque_fornecedores.nomes(con)
        if method == "POST":
            return {"id": estoque_fornecedores.salvar(con, body)}
        if method == "PUT" and rid:
            estoque_fornecedores.salvar(con, body, rid)
            return {"ok": True}
        if method == "DELETE" and rid:
            estoque_fornecedores.excluir(con, rid)
            return {"ok": True}
        return estoque_fornecedores.detalhe(con, rid) if rid else estoque_fornecedores.listar(con, q.get("de") or None, q.get("ate") or None)
    if sub == "pedidos":
        quem = trilha.AUTOR.get() or ("Financeiro" if papel != "operador" else "Almoxarifado")
        passo = parts[3] if len(parts) > 3 else ""
        if rid and passo == "pdf":
            pdf, nome = estoque_pedidos.pdf(con, rid)
            return (pdf, "application/pdf", nome)
        if rid and method == "POST" and passo:
            try:
                return {"status": estoque_pedidos.mudar(con, rid, passo, papel, quem)}
            except PermissionError as e:
                raise ApiError(str(e), 403)
        if method == "POST":
            return {"id": estoque_pedidos.criar(con, body, quem)}
        if method == "PUT" and rid:
            estoque_pedidos.alterar(con, rid, body)
            return {"ok": True}
        if method == "DELETE" and rid:
            estoque_pedidos.excluir(con, rid)
            return {"ok": True}
        return estoque_pedidos.obter(con, rid) if rid else estoque_pedidos.listar(con)
    if papel == "operador":
        body = _trava_operador_estoque(con, sub, method, rid, body)
    crud = {"itens": (estoque.itens, estoque.salvar_item, estoque.excluir_item),
            "entradas": (estoque.entradas, estoque.salvar_entrada, estoque.excluir_entrada),
            "saidas": (lambda c: (lambda nfe: [{**s, "nfe": s["id"] in nfe} for s in estoque.saidas(c)])(estoque.saidas_nfe(c)),
                       estoque.salvar_saida, estoque.excluir_saida),
            "centros": (lambda c: estoque.opcoes(c)["centros"], estoque.salvar_centro, None)}
    if sub not in crud:
        raise ApiError("Rota do Estoque não encontrada.", 404)
    listar, salvar, excluir = crud[sub]
    if method == "POST":
        return {"id": salvar(con, body)}
    if method == "PUT" and rid:
        salvar(con, body, rid)
        return {"ok": True}
    if method == "DELETE" and rid and excluir:
        excluir(con, rid)
        return {"ok": True}
    return listar(con)


# no fim do arquivo de propósito (veja o cabeçalho): estes nomes são os do server.py
from .server import EM_REDE, VERSION, XLSX, ApiError, _id_da_rota, porta_rede  # noqa: E402
