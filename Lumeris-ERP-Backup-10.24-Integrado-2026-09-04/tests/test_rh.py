"""RH – gestão de pessoas (18/11/2026): vencimentos e bloqueio na escala, férias (CLT art. 130/134), EPI, indicadores,
checklist de admissão, banco de horas, avaliação e clima (NR-1)."""
import base64
import datetime as dt
import unittest

from test_core import novo_banco  # noqa: E402
from lumeris import estoque, pessoas, rh  # noqa: E402

HOJE = dt.date(2026, 11, 18)
TABELAS = ("rh_documentos", "rh_ferias", "rh_epi", "rh_checklist", "rh_banco_horas", "rh_avaliacoes", "rh_clima", "rh_clima_respostas", "escala")


class Base(unittest.TestCase):
    def setUp(self):
        self.con = novo_banco()
        for t in TABELAS:
            self.con.execute(f"DELETE FROM {t}")
        self.con.commit()
        self.ana = pessoas.salvar_funcionario(self.con, {"nome": "Ana Souza", "tipo": "CLT", "area": "OBRA", "salario": 3000, "admissao": "2024-03-10"})
        self.bia = pessoas.salvar_funcionario(self.con, {"nome": "Bia Lima", "tipo": "COOPERADO", "area": "OBRA", "salario": 200, "admissao": "2026-10-01"})
        self.proj = self.con.execute("INSERT INTO instalacao (id_projeto, cliente, empresa) VALUES ('IE 1-11-26', 'Obra', 'ILUMINAR')").lastrowid
        self.con.commit()

    def tearDown(self):
        self.con.close()


class Documentos(Base):
    def test_validade_padrao_alerta_e_arquivo(self):
        did = rh.salvar_documento(self.con, {"func_id": self.ana, "tipo": "NR35", "emissao": "2024-12-01",
                                             "arquivo_nome": "nr35.pdf", "arquivo_base64": base64.b64encode(b"%PDF-1.4 teste").decode()})
        d = rh.documentos(self.con, self.ana, hoje=HOJE)[0]
        self.assertEqual((d["validade"], d["situacao"], d["tem_arquivo"]), ("2026-12-01", "vence", True))   # 24 meses, vence em 13 dias
        self.assertNotIn("arquivo", d)                                                                 # nome interno não sai
        dados, tipo, nome = rh.arquivo_documento(self.con, did)
        self.assertEqual((dados, tipo, nome), (b"%PDF-1.4 teste", "application/pdf", "NR-35 Ana Souza.pdf"))
        with self.assertRaises(ValueError):
            rh.salvar_documento(self.con, {"func_id": self.ana, "tipo": "ASO", "arquivo_nome": "x.exe", "arquivo_base64": "AA=="})

    def test_quadro_de_vencimentos_cobra_os_obrigatorios_da_obra(self):
        rh.salvar_documento(self.con, {"func_id": self.ana, "tipo": "ASO", "emissao": "2025-10-01"})          # vencido em 01/10/2026
        v = rh.vencimentos(self.con, hoje=HOJE)
        ana = next(p for p in v["pessoas"] if p["func_id"] == self.ana)
        self.assertEqual((ana["docs"]["ASO"]["situacao"], ana["docs"]["NR35"]["situacao"], ana["pendencias"]), ("vencido", "falta", 3))
        self.assertTrue(any(a["func_id"] == self.ana and a["tipo"] == "ASO" and a["bloqueia"] for a in v["alertas"]))

    def test_escala_de_obra_bloqueia_com_documento_vencido(self):
        rh.salvar_documento(self.con, {"func_id": self.ana, "tipo": "ASO", "emissao": "2025-10-01"})
        corpo = {"funcionarios": [self.ana], "destino": f"instalacao:{self.proj}", "de": "2026-11-23", "ate": "2026-11-27"}
        with self.assertRaises(ValueError) as e:
            pessoas.salvar_escala(self.con, corpo)
        self.assertIn("ASO", str(e.exception))
        pessoas.salvar_escala(self.con, {**corpo, "destino": "escritorio"})                        # escritório não bloqueia
        pessoas.salvar_escala(self.con, {**corpo, "funcionarios": [self.bia]})                      # sem documento: não bloqueia
        rh.salvar_documento(self.con, {"func_id": self.ana, "tipo": "ASO", "emissao": "2026-11-10"})   # renovou: libera
        pessoas.salvar_escala(self.con, corpo)


class Ferias(Base):
    def test_periodos_direito_pelas_faltas_e_vencimento(self):
        f = dict(self.con.execute("SELECT * FROM funcionarios WHERE id=?", (self.ana,)).fetchone())
        for d in range(2, 12):                                                                     # 8 faltas no 2º período
            if dt.date(2025, 6, d).weekday() < 5:
                self.con.execute("INSERT INTO presenca (func_id, data, situacao) VALUES (?,?, 'F')", (self.ana, f"2025-06-{d:02d}"))
        per = rh.periodos_ferias(self.con, f, hoje=HOJE)
        self.assertEqual([(p["periodo_inicio"], p["direito"], p["situacao"]) for p in per],
                         [("2024-03-10", 30, "vencido"), ("2025-03-10", 24, "aberto"), ("2026-03-10", 30, "aquisicao")])
        self.assertEqual(per[0]["limite"], "2026-03-09")
        self.assertEqual(rh.ferias(self.con, hoje=HOJE)["alertas"][0]["periodo_inicio"], "2024-03-10")

    def test_regras_da_programacao_e_presenca(self):
        base = {"func_id": self.ana, "periodo_inicio": "2024-03-10"}
        with self.assertRaises(ValueError):                     # sexta: 2 dias antes do domingo
            rh.salvar_ferias(self.con, {**base, "inicio": "2026-12-04", "dias": 20}, hoje=HOJE)
        with self.assertRaises(ValueError):                     # parte menor que 5 dias
            rh.salvar_ferias(self.con, {**base, "inicio": "2026-12-07", "dias": 4}, hoje=HOJE)
        with self.assertRaises(ValueError):                     # abono acima de 1/3
            rh.salvar_ferias(self.con, {**base, "inicio": "2026-12-07", "dias": 15, "abono_dias": 11}, hoje=HOJE)
        r = rh.salvar_ferias(self.con, {**base, "inicio": "2026-12-07", "dias": 20, "abono_dias": 10}, hoje=HOJE)
        self.assertEqual((r["fim"], r["retorno"], r["pagar_ate"], r["valor_estimado"]), ("2026-12-26", "2026-12-27", "2026-12-05", 4000.0))
        n = self.con.execute("SELECT COUNT(*) FROM presenca WHERE func_id=? AND situacao='FE'", (self.ana,)).fetchone()[0]
        self.assertEqual(n, 20)
        with self.assertRaises(ValueError):                     # sem saldo
            rh.salvar_ferias(self.con, {**base, "inicio": "2027-01-11", "dias": 5}, hoje=HOJE)
        rh.excluir_ferias(self.con, r["id"])
        self.assertEqual(self.con.execute("SELECT COUNT(*) FROM presenca WHERE situacao='FE'").fetchone()[0], 0)


class EpiBancoAvaliacaoClima(Base):
    def test_ficha_de_epi_com_ca_troca_e_sugestao_do_estoque(self):
        luva = estoque.salvar_item(self.con, {"nome": "LUVA ISOLANTE", "categoria": "EPI"})
        rh.salvar_ca_item(self.con, luva, {"ca": "12345", "ca_validade": "2026-12-01", "vida_util_dias": 180})
        cen = self.con.execute("SELECT id FROM estoque_centros WHERE nome='EPI'").fetchone()[0]
        sid = self.con.execute("INSERT INTO estoque_saidas (data, quem, item_id, qtd, centro_id) VALUES ('2026-05-01', 'Ana', ?, 2, ?)", (luva, cen)).lastrowid
        self.con.commit()
        fic = rh.epi_ficha(self.con, self.ana, hoje=HOJE)
        self.assertEqual([s["saida_id"] for s in fic["sugestoes"]], [sid])
        rh.salvar_epi(self.con, {"func_id": self.ana, "saida_id": sid, "data": "2026-05-01"})
        fic = rh.epi_ficha(self.con, self.ana, hoje=HOJE)
        e = fic["entregas"][0]
        self.assertEqual((e["item"], e["ca"], e["ca_situacao"], e["troca_prevista"], e["troca_situacao"], fic["sugestoes"]),
                         ("LUVA ISOLANTE", "12345", "vence", "2026-10-28", "vencido", []))
        with self.assertRaises(ValueError):                     # a mesma requisição não entra 2 vezes
            rh.salvar_epi(self.con, {"func_id": self.ana, "saida_id": sid, "data": "2026-05-01"})

    def test_banco_de_horas_saldo_e_vencimento(self):
        rh.lancar_banco(self.con, {"func_id": self.ana, "data": "2026-05-01", "horas": 8, "motivo": "sábado"})
        rh.lancar_banco(self.con, {"func_id": self.ana, "data": "2026-06-01", "horas": 4})
        rh.lancar_banco(self.con, {"func_id": self.ana, "data": "2026-11-20", "horas": -8, "folga": True})
        p = next(x for x in rh.banco_horas(self.con, hoje=HOJE)["pessoas"] if x["func_id"] == self.ana)
        self.assertEqual((p["saldo"], [x["horas"] for x in p["a_vencer"]]), (4.0, [4.0]))       # crédito de 01/06 vence 01/12
        self.assertEqual(self.con.execute("SELECT situacao FROM presenca WHERE func_id=? AND data='2026-11-20'", (self.ana,)).fetchone()[0], "FO")

    def test_avaliacao_media_e_criterios_da_area(self):
        crit = [c for c, _ in rh.CRITERIOS["OBRA"]]
        with self.assertRaises(ValueError):
            rh.salvar_avaliacao(self.con, {"func_id": self.ana, "notas": {crit[0]: 5}})
        r = rh.salvar_avaliacao(self.con, {"func_id": self.ana, "data": "2026-11-18", "notas": {c: (4 if i % 2 else 5) for i, c in enumerate(crit)}})
        self.assertEqual(r["media"], 4.5)
        eq = next(x for x in rh.avaliacoes(self.con)["equipe"] if x["func_id"] == self.ana)
        self.assertEqual((eq["media"], eq["historico"]), (4.5, [4.5]))

    def test_clima_anonimo_so_mostra_com_minimo_e_inverte_perguntas(self):
        pid = rh.salvar_pesquisa(self.con, {"titulo": "Clima nov/26"})
        todas5 = {str(i): 5 for i in range(len(rh.CLIMA))}
        for _ in range(2):
            rh.responder(self.con, pid, {"respostas": todas5, "setor": "obra"})
        self.assertIsNone(rh.clima(self.con)["pesquisas"][0]["resultado"])                  # menos de 3: não mostra
        rh.responder(self.con, pid, {"respostas": todas5, "comentario": "ok"})
        res = {x["dimensao"]: x for x in rh.clima(self.con)["pesquisas"][0]["resultado"]}
        self.assertEqual((res["carga"]["media"], res["carga"]["risco"], res["autonomia"]["media"]), (3.0, "moderado", 5.0))
        with self.assertRaises(ValueError):
            rh.responder(self.con, pid, {"respostas": {"0": 5}})

    def test_checklist_e_indicadores(self):
        rh.marcar_checklist(self.con, {"func_id": self.bia, "chave": "aso", "feito": True})
        c = next(x for x in rh.checklist(self.con, hoje=HOJE) if x["func_id"] == self.bia)
        self.assertEqual((c["recente"], c["feitos"], c["total"]), (True, 1, len(rh.CHECKLIST["COOPERADO"])))
        ind = rh.indicadores(self.con, 2026, 11, hoje=HOJE)
        self.assertEqual(len(ind["meses"]), 12)
        out = next(m for m in ind["meses"] if m["mes"] == "2026-10")
        self.assertEqual((out["admissoes"], ind["meses"][-1]["headcount"]), (1, 2))
        self.assertTrue(rh.alertas(self.con, hoje=HOJE)["admissao"])

    def test_ficha_admissao_preenchida_e_em_branco(self):
        pessoas.salvar_funcionario(self.con, {"rg": "12.345.678-9", "banco_pix": "pix 11999", "tam_botina": "38"}, self.bia)
        rh.marcar_checklist(self.con, {"func_id": self.bia, "chave": "aso", "feito": True})
        fi = rh.ficha_admissao(self.con, self.bia)
        self.assertEqual((fi["tipo"], fi["pessoa"]["rg"], fi["pessoa"]["tam_botina"]), ("COOPERADO", "12.345.678-9", "38"))
        self.assertNotIn("salario", fi["pessoa"])                                    # sem remuneração na ficha
        self.assertTrue(next(i for i in fi["itens"] if i["chave"] == "aso")["feito"])
        br = rh.ficha_admissao(self.con, tipo="ESTAGIARIO", empresa="LUMERIS")
        self.assertEqual((br["tipo"], br["pessoa"]["nome"], len(br["itens"])), ("ESTAGIARIO", None, len(rh.CHECKLIST["ESTAGIARIO"])))
        self.assertTrue(all(not i["feito"] for i in br["itens"]))


if __name__ == "__main__":
    unittest.main()
