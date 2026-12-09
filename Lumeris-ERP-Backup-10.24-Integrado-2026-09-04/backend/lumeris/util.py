"""Funções de apoio: datas, números e leitura segura de fórmulas simples."""
from __future__ import annotations

import ast
import datetime as dt
import math
import operator
import re

EMPRESAS = ("ILUMINAR", "LUMERIS")
MESES = ["Jan", "Fev", "Mar", "Abr", "Mai", "Jun", "Jul", "Ago", "Set", "Out", "Nov", "Dez"]
MESES_LONGOS = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto",
                "Setembro", "Outubro", "Novembro", "Dezembro"]


def num(x) -> float:
    """Converte para float; vazio/inválido vira 0. "inf", "nan" (e Infinity/NaN do JSON) também são inválidos: um valor
    infinito no custo médio quebrava o estoque e a DRE do projeto (auditoria 19/11/2026, M1)."""
    if x is None or x == "":
        return 0.0
    try:
        v = float(x) if isinstance(x, (int, float)) else float(str(x).replace(",", "."))
    except (ValueError, OverflowError):
        return 0.0
    return v if math.isfinite(v) else 0.0


def num_or_none(x):
    if x is None or x == "":
        return None
    try:
        v = float(x)
    except (TypeError, ValueError, OverflowError):
        return None
    return v if math.isfinite(v) else None


def parse_date(x) -> dt.date | None:
    """Aceita date/datetime, 'AAAA-MM-DD' ou 'DD/MM/AAAA' (ano com 2 ou 4 dígitos)."""
    if x is None or x == "":
        return None
    if isinstance(x, dt.datetime):
        return x.date()
    if isinstance(x, dt.date):
        return x
    s = str(x).strip()
    m = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?", s)
    if m:
        try:
            return dt.date(int(m[1]), int(m[2]), int(m[3]))
        except ValueError:
            return None
    m = re.fullmatch(r"(\d{1,2})/(\d{1,2})/(\d{2,4})", s)
    if m:
        y = int(m[3])
        if y < 100:
            y += 2000
        try:
            return dt.date(y, int(m[2]), int(m[1]))
        except ValueError:
            return None
    return None


def iso(x) -> str | None:
    d = parse_date(x)
    return d.isoformat() if d else None


def month_end(year: int, month: int) -> dt.date:
    if month == 12:
        return dt.date(year, 12, 31)
    return dt.date(year, month + 1, 1) - dt.timedelta(days=1)


def norm_empresa(x, default: str = "ILUMINAR") -> str:
    s = str(x or "").strip().upper()
    return s if s in EMPRESAS else default


def safe_div(a, b):
    try:
        if b in (0, None) or a is None:
            return None
        return a / b
    except ZeroDivisionError:
        return None


# ---- avaliador seguro para fórmulas aritméticas simples vindas do Excel (ex.: "=4277*6")
_OPS = {ast.Add: operator.add, ast.Sub: operator.sub, ast.Mult: operator.mul,
        ast.Div: operator.truediv, ast.USub: operator.neg, ast.UAdd: operator.pos}


def eval_simple_formula(text: str):
    """Avalia '=167.71+167.71+167.7'. Devolve None se a fórmula não for aritmética simples."""
    if not isinstance(text, str) or not text.startswith("="):
        return None
    expr = text[1:].strip().replace("%", "/100")
    if not re.fullmatch(r"[0-9+\-*/(). ]+", expr):
        return None

    def ev(node):
        if isinstance(node, ast.Expression):
            return ev(node.body)
        if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
            return float(node.value)
        if isinstance(node, ast.BinOp) and type(node.op) in _OPS:
            return _OPS[type(node.op)](ev(node.left), ev(node.right))
        if isinstance(node, ast.UnaryOp) and type(node.op) in _OPS:
            return _OPS[type(node.op)](ev(node.operand))
        raise ValueError("não suportado")

    try:
        return ev(ast.parse(expr, mode="eval"))
    except Exception:
        return None
