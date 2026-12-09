"""Controle de presença (2/12/2026): atraso / saída antecipada em minutos, tolerância de 10 min no dia, desconto pela
hora normal (sem adicional) para diarista, cooperado mensal e CLT estimado, e menos horas no custo da obra."""
import unittest

from test_core import novo_banco  # noqa: E402
from lumeris import pessoas  # noqa: E402


class Atraso(unittest.TestCase):
    def setUp(self):
        self.con = novo_banco()
        # casos montados com o dia de 9 h; desde 4/12/2026 o padrão é 8 h (parâmetro). A regra do atraso não mudou.
        from lumeris import db
        db.set_params(self.con, {"folha_jornada_horas": "9"})

    def tearDown(self):
        self.con.close()

    def func(self, nome, tipo, salario, base="mensal"):
        return pessoas.salvar_funcionario(self.con, {"nome": nome, "tipo": tipo, "area": "OBRA", "empresa": "LUMERIS",
                                                     "salario": salario, "remuneracao_base": base, "admissao": "2025-01-02"})

    def marcar(self, fid, data, sit="P", **kw):
        pessoas.marcar(self.con, [{"func_id": fid, "data": data, "situacao": sit, "locais": ["escritorio"], **kw}])

    def linha(self, fid):
        return next(l for l in pessoas.folha(self.con, 2026, 11)["linhas"] if l["funcionario"]["id"] == fid)

    def test_diarista_desconta_so_acima_da_tolerancia(self):
        d = self.func("Diarista", "COOPERADO", 270, "dia")            # hora = 270 ÷ 9 = 30
        self.marcar(d, "2026-11-03", atraso_min=30)
        self.marcar(d, "2026-11-04", atraso_min=10)                    # dentro da tolerância: não desconta
        l = self.linha(d)
        self.assertEqual(l["contagem"]["horas_atraso"], 0.5)
        self.assertEqual(l["contagem"]["horas_normais"], 17.5)
        self.assertEqual(l["verbas"]["desconto_atraso"], -15.0)
        self.assertEqual(l["verbas"]["horas_normais_valor"], 540.0)
        self.assertEqual(l["verbas"]["remuneracao"], 525.0)

    def test_tolerancia_passou_desconta_o_tempo_todo(self):
        d = self.func("Diarista", "COOPERADO", 270, "dia")
        self.marcar(d, "2026-11-03", atraso_min=11)
        self.assertEqual(self.linha(d)["verbas"]["desconto_atraso"], -5.5)     # 11 min × 30/h

    def test_mensal_e_clt(self):
        c = self.func("Cooperado", "COOPERADO", 2200)                  # hora = 2200 ÷ 220 = 10
        t = self.func("Clt", "CLT", 2200)
        for f in (c, t):
            self.marcar(f, "2026-11-05", atraso_min=60)
        lc, lt = self.linha(c), self.linha(t)
        self.assertEqual(lc["verbas"]["desconto_atraso"], -10.0)
        self.assertEqual(lc["verbas"]["remuneracao"], 2190.0)
        self.assertEqual(lt["verbas"]["desconto_atraso"], -10.0)
        self.assertEqual(lt["verbas"]["salario_bruto"], 2190.0)

    def test_hora_extra_no_mesmo_dia_nao_compensa(self):
        d = self.func("Diarista", "COOPERADO", 270, "dia")
        self.marcar(d, "2026-11-03", atraso_min=60, horas_extra=1)
        l = self.linha(d)
        self.assertEqual(l["verbas"]["desconto_atraso"], -30.0)
        self.assertEqual(l["valor_extras"], 45.0)                       # 1 h × 30 × 1,5
        self.assertEqual(l["verbas"]["remuneracao"], 8 * 30 + 45)

    def test_custo_da_obra_tem_menos_horas(self):
        d = self.func("Diarista", "COOPERADO", 270, "dia")
        self.marcar(d, "2026-11-03", atraso_min=30)
        r = [x for x in pessoas.rateio(self.con, 2026, 11) if x["func_id"] == d]
        self.assertEqual((r[0]["horas"], r[0]["valor"]), (8.5, 255.0))

    def test_gravacao(self):
        d = self.func("Diarista", "COOPERADO", 270, "dia")
        self.marcar(d, "2026-11-03", atraso_min=30)
        self.marcar(d, "2026-11-03", horas_extra=1)                      # sem o campo: o atraso gravado fica
        at = lambda: self.con.execute("SELECT atraso_min FROM presenca WHERE func_id=? AND data='2026-11-03'", (d,)).fetchone()[0]  # noqa: E731
        self.assertEqual(at(), 30)
        self.marcar(d, "2026-11-03", sit="F", atraso_min=30)              # falta: não tem atraso
        self.assertEqual(at(), 0)
        for ruim in (-5, 9999, 12.5):
            with self.assertRaises(ValueError):
                self.marcar(d, "2026-11-04", atraso_min=ruim)
        self.assertEqual(pessoas.grade(self.con, 2026, 11)["regras"]["tolerancia_atraso"], 10.0)


if __name__ == "__main__":
    unittest.main()
