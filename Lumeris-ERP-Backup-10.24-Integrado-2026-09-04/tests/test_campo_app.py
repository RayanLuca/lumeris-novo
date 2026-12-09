"""App de campo da entrega técnica (2/12/2026): o app de verdade (app-campo/campo.py) num endereço local, o ERP de teste
ligado nele, e o caminho inteiro — pessoa e projeto vão ao app, login com senha provisória, troca de senha, foto e vídeo,
concluir, o ERP busca e a foto entra na seção da entrega. Mais as travas de segurança."""
import hashlib
import http.cookiejar
import json
import os
import shutil
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from socketserver import ThreadingMixIn
from wsgiref.simple_server import WSGIRequestHandler, WSGIServer, make_server

import test_core  # noqa: F401  (põe o backend no caminho)
import pessoas_casos as bc

APP = Path(__file__).resolve().parents[2] / "app-campo"
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 200 + b"\xff\xd9"
MP4 = b"\x00\x00\x00\x18ftypmp42" + b"\x00" * 300
ASSIN = "data:image/jpeg;base64," + __import__("base64").b64encode(b"\xff\xd8\xff\xe0" + b"\x00" * 900 + b"\xff\xd9").decode()


class _Srv(ThreadingMixIn, WSGIServer):
    daemon_threads = True


class _Quieto(WSGIRequestHandler):
    def log_message(self, *a):
        pass


@unittest.skipUnless(APP.is_dir(), "pasta app-campo não encontrada")
class AppCampo(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp()
        os.environ["CAMPO_DADOS"] = cls.tmp
        sys.path.insert(0, str(APP))
        import campo
        campo.DADOS = Path(cls.tmp)
        cls.campo = campo
        cls.srv = make_server("127.0.0.1", 0, campo.application, server_class=_Srv, handler_class=_Quieto)
        cls.url = f"http://127.0.0.1:{cls.srv.server_port}"
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
        c = campo.conectar()
        cls.chave = campo.nova_chave_erp(c)
        c.close()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()
        shutil.rmtree(cls.tmp, ignore_errors=True)
        os.environ.pop("CAMPO_DADOS", None)

    def setUp(self):
        from lumeris import db
        self.antes = bc.ambiente_isolado()
        self.con = db.connect()
        db.init_db(self.con)
        self.campo._ERROS_IP.clear()
        c = self.campo.conectar()                       # app zerado a cada teste
        for t in ("usuarios", "projetos", "acessos", "sessoes", "arquivos", "conclusoes"):
            c.execute(f"DELETE FROM {t}")
        c.commit()
        c.close()

    def tearDown(self):
        self.con.close()
        bc.restaurar(self.antes)

    # ---------------- ajudantes
    def navegador(self):
        jar = http.cookiejar.CookieJar()
        return urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))

    def chamar(self, nav, caminho, corpo=None, metodo=None, bruto=None, campo=True, tipo="application/json"):
        dados = bruto if bruto is not None else (json.dumps(corpo).encode() if corpo is not None else None)
        req = urllib.request.Request(self.url + caminho, data=dados, method=metodo or ("POST" if dados is not None else "GET"),
                                     headers={**({"X-Campo": "1"} if campo else {}), **({"Content-Type": tipo} if dados is not None else {})})
        try:
            with nav.open(req, timeout=10) as r:
                b = r.read()
                return r.status, (json.loads(b) if r.headers.get("Content-Type", "").startswith("application/json") else b)
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"{}")

    def ligar_erp(self):
        from lumeris import campo_app
        campo_app.salvar_config(self.con, {"url": self.url, "chave": self.chave, "ativo": True})
        self.con.execute("INSERT INTO instalacao (id_projeto, cliente, empresa) VALUES ('IEV 0300-12-26', 'Maria Teste', 'LUMERIS')")
        self.con.execute("INSERT INTO instalacao (id_projeto, cliente, empresa) VALUES ('IEV 0301-12-26', 'Outro Cliente', 'LUMERIS')")
        self.con.commit()
        from lumeris import terceiros
        eid = terceiros.salvar_empresa(self.con, {"razao": "Montadora X"})
        tid = terceiros.salvar_pessoa(self.con, {"nome": "José da Silva", "empresa_id": eid, "funcao": "Instalador"})
        pid = campo_app.salvar_pessoa(self.con, {"terc_id": tid})          # terceiro do cadastro (RH › Terceiros)
        senha = campo_app.nova_senha(self.con, pid)
        campo_app.salvar_acessos(self.con, pid, ["instalacao:1"])
        r = campo_app.buscar(self.con)
        self.assertEqual((r["pessoas"], r["projetos"]), (1, 1))
        return pid, senha

    def entrar(self, senha, nova="senhaNova123"):
        nav = self.navegador()
        st, r = self.chamar(nav, "/api/login", {"login": "jose.silva", "senha": senha})
        self.assertEqual(st, 200, r)
        self.assertTrue(r["trocar_senha"])
        st, r = self.chamar(nav, "/api/projetos")
        self.assertEqual(st, 403)                      # senha provisória: nada antes de trocar
        st, r = self.chamar(nav, "/api/senha", {"atual": senha, "nova": nova})
        self.assertEqual(st, 200, r)
        return nav

    # ---------------- caminho inteiro
    def test_caminho_inteiro(self):
        from lumeris import campo_app, entrega_tecnica as et
        _, senha = self.ligar_erp()
        nav = self.entrar(senha)
        st, lista = self.chamar(nav, "/api/projetos")
        self.assertEqual([p["codigo"] for p in lista], ["IEV 0300-12-26"])         # só o projeto liberado
        self.assertNotIn("valor", json.dumps(lista))
        st, r = self.chamar(nav, "/api/enviar?projeto=instalacao:1&secao=inversor&item=instalado&tipo=foto&cid=abcdef123456", bruto=JPEG, tipo="image/jpeg")
        self.assertEqual(st, 200, r)
        st, r2 = self.chamar(nav, "/api/enviar?projeto=instalacao:1&secao=inversor&item=instalado&tipo=foto&cid=abcdef123456", bruto=JPEG, tipo="image/jpeg")
        self.assertTrue(r2.get("repetido"))                                         # reenvio da fila: não duplica
        st, r = self.chamar(nav, "/api/enviar?projeto=instalacao:1&secao=videos&tipo=video&cid=video0000001", bruto=MP4, tipo="video/mp4")
        self.assertEqual(st, 200, r)
        st, r = self.chamar(nav, "/api/concluir", {"projeto": "instalacao:1"})
        self.assertEqual(st, 400)                                                   # sem aceite (assinaturas) não conclui
        n = 1
        for s in self.campo.SECOES:
            for i in s["itens"]:
                if (s["chave"], i["chave"]) != ("inversor", "instalado"):
                    st, r = self.chamar(nav, f"/api/enviar?projeto=instalacao:1&secao={s['chave']}&item={i['chave']}&tipo=foto&cid=foto-{s['chave']}-{i['chave']}",
                                        bruto=JPEG, tipo="image/jpeg")
                    self.assertEqual(st, 200, r)
                    n += 1
        self.assertEqual(n, self.campo.TOTAL_ITENS)
        st, r = self.chamar(nav, "/api/concluir", {"projeto": "instalacao:1", "cliente_nome": "Maria Teste"})
        self.assertEqual(st, 400)                                                   # sem as assinaturas não conclui
        st, r = self.chamar(nav, "/api/concluir", {"projeto": "instalacao:1", "obs": "Cliente acompanhou", "cliente_nome": "Maria Teste",
                                                   "assin_cliente": ASSIN, "tecnico_nome": "José da Silva", "assin_tecnico": ASSIN})
        self.assertEqual(st, 200, r)

        r = campo_app.buscar(self.con)
        self.assertEqual((r["fotos"], r["videos"], r["avisos"], r["erros"]), (n, 1, 1, []))
        dados = et._dados(self.con, "instalacao", 1)
        inv = next(s for s in dados["secoes"] if s["chave"] == "inversor")
        self.assertEqual(len(inv["fotos"]), 3)                                      # instalado, etiqueta e tela
        self.assertEqual(inv["fotos"][0]["legenda"], "Inversor instalado")          # o item vira a legenda no PDF
        f = et.caminho_foto("instalacao", 1, inv["fotos"][0]["arquivo"])
        self.assertEqual(f.read_bytes(), JPEG)
        ac = dados["aceite"]
        self.assertEqual((ac["cliente_nome"], ac["tecnico_nome"], ac["ausente"]), ("Maria Teste", "José da Silva", False))
        self.assertTrue(et.caminho_foto("instalacao", 1, ac["assinatura_cliente"]).is_file())
        self.assertTrue(et.caminho_foto("instalacao", 1, ac["assinatura_tecnico"]).is_file())
        self.assertIn("sistema fotovoltaico", ac["declaracao"])
        vids = list((et._dir("instalacao", 1) / "videos").iterdir())            # sem pasta do Drive: fica no sistema
        self.assertEqual(len(vids), 1)
        self.assertEqual(vids[0].read_bytes(), MP4)
        self.assertEqual(self.con.execute("SELECT obs FROM campo_avisos").fetchone()[0], "Cliente acompanhou")
        self.assertEqual(campo_app.buscar(self.con)["fotos"], 0)                  # confirmado: não baixa de novo
        an = campo_app.andamento(self.con)                                          # "Projetos no app"
        self.assertEqual(len(an), 1)
        a = an[0]
        self.assertEqual((a["codigo"], a["pessoas"]), ("IEV 0300-12-26", ["José da Silva"]))
        self.assertEqual((a["fotos_erp"], a["videos_erp"], a["fotos_app"], a["videos_app"]), (n, 1, n, 1))
        self.assertEqual((a["aceite"]["cliente"], a["aceite"]["ausente"]), ("Maria Teste", False))
        c = self.campo.conectar()
        self.assertEqual(c.execute("SELECT COUNT(*) FROM arquivos WHERE baixado_em IS NULL").fetchone()[0], 0)
        import datetime as dt
        self.assertEqual(self.campo.limpar(c, dt.datetime.now() + dt.timedelta(days=8)), n + 1)   # 7 dias depois: apaga lá
        self.assertEqual(c.execute("SELECT COUNT(*) FROM conclusoes WHERE assin_cliente IS NOT NULL").fetchone()[0], 0)
        c.close()

        # o salvar da tela não apaga o aceite, e a entrega sai com a página de aceite
        et.salvar(self.con, "instalacao", 1, dados)
        self.assertEqual(et._dados(self.con, "instalacao", 1)["aceite"]["cliente_nome"], "Maria Teste")
        from lumeris import entrega_pdf
        tudo = et.obter(self.con, "instalacao", 1)
        pags = entrega_pdf._aceite({"pagina": __import__("lumeris.pdfdoc", fromlist=["PaginaRica"]).PaginaRica, "n": 0, "empresa": "LUMERIS",
                                    "empresa_nome": "Lumeris", "codigo": "IEV 0300-12-26", "cliente": "Maria Teste"},
                                   tudo["dados"], lambda nome: et.caminho_foto("instalacao", 1, nome))
        self.assertEqual(len(pags), 1)
        # salvar automático da tela aberta antes da foto chegar não perde a foto
        tela = et.obter(self.con, "instalacao", 1)
        self.chamar(nav, "/api/enviar?projeto=instalacao:1&secao=inversor&tipo=foto&cid=depois-da-tela", bruto=JPEG, tipo="image/jpeg")
        campo_app.buscar(self.con)
        velho = {**dados, "secoes": dados["secoes"]}
        et.salvar(self.con, "instalacao", 1, velho, carregado_em=tela["carregado_em"])
        inv = next(s for s in et._dados(self.con, "instalacao", 1)["secoes"] if s["chave"] == "inversor")
        self.assertEqual(len(inv["fotos"]), 4)

        # gerou a entrega: o projeto sai do app
        self.con.execute("UPDATE entregas_tecnicas SET gerado_em='2026-12-02T10:00:00' WHERE vinc_tab='instalacao' AND vinc_ref=1")
        self.con.commit()
        campo_app.buscar(self.con)
        st, lista = self.chamar(nav, "/api/projetos")
        self.assertEqual(lista, [])

    # ---------------- travas
    def test_seguranca(self):
        _, senha = self.ligar_erp()
        nav = self.entrar(senha)
        st, _ = self.chamar(nav, "/api/enviar?projeto=instalacao:2&secao=inversor&tipo=foto&cid=outroprojeto1", bruto=JPEG, tipo="image/jpeg")
        self.assertEqual(st, 403)                                                   # projeto não liberado
        st, _ = self.chamar(nav, "/api/projeto/instalacao:2")
        self.assertEqual(st, 403)
        st, r = self.chamar(nav, "/api/enviar?projeto=instalacao:1&secao=inversor&tipo=foto&cid=naoejpeg0001", bruto=b"<html>oi</html>" * 5, tipo="image/jpeg")
        self.assertEqual(st, 400)                                                   # não é JPEG
        st, _ = self.chamar(nav, "/api/enviar?projeto=instalacao:1&secao=inversor&item=inventado&tipo=foto&cid=iteminvalido", bruto=JPEG, tipo="image/jpeg")
        self.assertEqual(st, 400)                                                   # item que não existe na etapa
        st, _ = self.chamar(nav, "/api/enviar?projeto=instalacao:1&secao=inversor&tipo=foto&cid=semcabecalho", bruto=JPEG, campo=False)
        self.assertEqual(st, 403)                                                   # sem X-Campo (outro site)
        st, _ = self.chamar(self.navegador(), "/api/projetos")
        self.assertEqual(st, 401)                                                   # sem login
        req = urllib.request.Request(self.url + "/api/erp/novidades", headers={"Authorization": "Bearer chave-errada"})
        with self.assertRaises(urllib.error.HTTPError) as e:
            urllib.request.urlopen(req, timeout=10)
        self.assertEqual(e.exception.code, 401)                                     # chave do ERP errada
        nav2 = self.navegador()
        for _ in range(5):
            self.chamar(nav2, "/api/login", {"login": "jose.silva", "senha": "errada"})
        st, r = self.chamar(nav2, "/api/login", {"login": "jose.silva", "senha": "senhaNova123"})
        self.assertEqual(st, 401)                                                   # 5 erros: pausa de 15 min, mesmo com a senha certa
        st2, r2 = self.chamar(nav2, "/api/login", {"login": "ninguem.aqui", "senha": "qualquer1"})
        self.assertEqual((st2, r2["erro"]), (st, r["erro"]))                        # auditoria B3: não revela quem existe
        for _ in range(self.campo.ERROS_APARELHO):
            self.chamar(nav2, "/api/login", {"login": "outro.login", "senha": "errada"})
        st, _ = self.chamar(nav2, "/api/login", {"login": "jose.silva", "senha": "senhaNova123"})
        self.assertEqual(st, 429)                                                   # limite do aparelho
        self.campo._ERROS_IP.clear()

    def test_senha_fraca(self):
        f = self.campo.senha_fraca
        for ruim in ("12345678", "87654321", "aaaaaaaa", "abababab", "jose.silva1", "senha123", "abcdefgh", "curta"):
            self.assertTrue(f(ruim, "jose.silva"), ruim)
        self.assertIsNone(f("Telhado#Sol24", "jose.silva"))

    def test_cliente_ausente(self):
        from lumeris import campo_app, entrega_tecnica as et
        _, senha = self.ligar_erp()
        nav = self.entrar(senha)
        st, r = self.chamar(nav, "/api/concluir", {"projeto": "instalacao:1", "ausente": True, "motivo": "Cliente viajando",
                                                   "assin_tecnico": ASSIN})
        self.assertEqual((st, "pelo menos uma foto" in r.get("erro", "")), (400, True))   # sem nenhuma foto não conclui
        st, r = self.chamar(nav, "/api/enviar?projeto=instalacao:1&secao=paineis&item=&tipo=foto&cid=aus-livre-0001",
                            bruto=JPEG, tipo="image/jpeg")                          # uma foto livre basta (nada é obrigatório)
        self.assertEqual(st, 200, r)
        st, _ = self.chamar(nav, "/api/concluir", {"projeto": "instalacao:1", "ausente": True, "assin_tecnico": ASSIN})
        self.assertEqual(st, 400)                                                   # ausente pede o motivo
        st, r = self.chamar(nav, "/api/concluir", {"projeto": "instalacao:1", "ausente": True, "motivo": "Cliente viajando",
                                                   "assin_tecnico": ASSIN})
        self.assertEqual(st, 200, r)
        campo_app.buscar(self.con)
        ac = et._dados(self.con, "instalacao", 1)["aceite"]
        self.assertEqual((ac["ausente"], ac["motivo"], ac["assinatura_cliente"]), (True, "Cliente viajando", None))
        self.assertEqual(ac["tecnico_nome"], "José da Silva")                       # sem nome digitado: o de quem entrou

    def test_pessoa_desativada_perde_acesso(self):
        from lumeris import campo_app
        pid, senha = self.ligar_erp()
        nav = self.entrar(senha)
        p = next(x for x in campo_app.pessoas(self.con) if x["id"] == pid)
        campo_app.salvar_pessoa(self.con, {**p, "ativo": False}, pid)
        campo_app.buscar(self.con)
        st, _ = self.chamar(nav, "/api/projetos")
        self.assertEqual(st, 401)

    def test_so_admin_e_master(self):
        from lumeris import acesso_usuarios as au, campo_app
        with self.assertRaises(PermissionError):
            campo_app.rota("GET", ["campo", "config"], {}, {}, self.con, "financeiro")
        self.assertFalse(au.pode_operacional(list(au.CHAVES_ABAS), "GET", "campo/config"))
        cfg = campo_app.config_tela(self.con)
        self.assertNotIn("chave", cfg)                                              # a chave nunca volta para a tela
        with self.assertRaises(ValueError):
            campo_app.salvar_config(self.con, {"url": "http://campo.exemplo.com", "chave": "x" * 40})   # http fora do local


if __name__ == "__main__":
    unittest.main()
