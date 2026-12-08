"""Bloco Fiscal – serviços externos: interface dos provedores de nota (adaptadores), o registro de quais estão ligados
(ADAPTADORES: o fiscal.py registra os da SEFAZ e da NFS-e Nacional) e o recebimento dos avisos (webhooks).
Separado do fiscal.py em 16/11/2026 sem mudar comportamento; o fiscal.py continua oferecendo todos estes nomes
(fiscal.ADAPTADORES é o mesmo dicionário daqui)."""
from __future__ import annotations

import hashlib
import hmac
import json

from . import db
from .fiscal_regras import PROVEDORES, _agora
from .fiscal_cadastros import _integracao, integracoes


class _Adaptador:
    """Interface de um provedor. Os reais implementam estes métodos com a API do provedor."""
    def __init__(self, con, empresa, integracao):
        self.con, self.empresa, self.cfg = con, empresa, integracao

    def emitir(self, nota):
        raise ValueError(f'Integração "{PROVEDORES[self.cfg["provedor"]]["nome"]}" pronta para vincular: falta ligar a API. '
                         "Por enquanto emita no site e use “Registrar emitida”.")

    consultar = cancelar = distribuir = manifestar = emitir

ADAPTADORES: dict = {}          # provedor -> classe (ex.: ADAPTADORES["focus"] = FocusAdaptador)


def adaptador(con, emp, serv):
    i = _integracao(con, emp, serv)
    if not i or i["provedor"] in ("manual", "xml") or not i["ativo"]:
        return None
    return ADAPTADORES.get(i["provedor"], _Adaptador)(con, emp, i)


# provedor -> função(corpo_bruto: bytes, cabecalhos) -> bool que confere a assinatura HMAC do provedor sobre o corpo bruto.
# Fica vazio até cada provedor ser ligado (cada um assina de um jeito); o segredo na URL continua valendo para todos.
ASSINATURAS: dict = {}


def registrar_webhook(con, servico, segredo_recebido, bruto, cabecalhos=None):
    """Recebe o aviso do provedor (nota autorizada, rejeitada, nova nota recebida…). Só aceita com o segredo da integração.
    `bruto` é o corpo exatamente como chegou (bytes): é conferido ANTES de ser interpretado e é a base da chave que impede
    processar o mesmo aviso duas vezes (provedores reenviam quando não recebem resposta a tempo)."""
    if not isinstance(bruto, (bytes, bytearray)):
        bruto = json.dumps(bruto, ensure_ascii=False).encode("utf-8")
    recebido = str(segredo_recebido or "").encode("utf-8")
    ok = [i for i in integracoes(con) if i["servico"] == servico and i["webhook_segredo"]
          and hmac.compare_digest(str(i["webhook_segredo"]).encode("utf-8"), recebido)]
    if not ok:
        raise ValueError("Webhook não autorizado.")
    provedor = ok[0]["provedor"]
    conferir = ASSINATURAS.get(provedor)
    if conferir and not conferir(bytes(bruto), cabecalhos or {}):
        raise ValueError("Webhook não autorizado.")
    payload = json.loads(bruto.decode("utf-8")) if bruto else {}      # só depois de conferido
    if not isinstance(payload, dict):
        payload = {"dados": payload}
    # repetição: pelo id do EVENTO quando o provedor manda um (reenvio com outro horário no corpo continua sendo o mesmo
    # aviso); sem ele, pelo corpo inteiro. A chave é sempre um hash, sem dado do aviso (auditoria 19/11/2026, B1)
    ev = next((str(payload[k]) for k in CAMPOS_ID_EVENTO if payload.get(k) not in (None, "")), None)
    base = f"evento:{ev}".encode("utf-8") if ev else bytes(bruto)
    chave = f"{servico}:{provedor}:{hashlib.sha256(base).hexdigest()}"
    with db.transacao_imediata(con):          # grava o ID primeiro; se já existia, é repetição: responde ok e não faz mais nada
        novo = con.execute("INSERT INTO fiscal_webhook_recebidos (chave, servico, provedor, recebido_em) VALUES (?,?,?,?) "
                           "ON CONFLICT(chave) DO NOTHING", (chave, servico, provedor, _agora())).rowcount
        if novo:
            con.execute("INSERT INTO fiscal_eventos (nota_id, recebida_id, quando, tipo, descricao) VALUES (?,?,?,?,?)",
                        (None, None, _agora(), "webhook", f'{provedor} · {resumo_aviso(payload)}'))
    return {"ok": True} if novo else {"ok": True, "repetido": True}


CAMPOS_ID_EVENTO = ("event_id", "evento_id", "id_evento", "webhook_id", "delivery_id")
# o que do aviso vai para o histórico: só identificação e situação. CPF, endereço, valores, e-mail e o XML ficam de fora
# (o aviso é só um sinal; a nota é consultada no provedor) — auditoria 19/11/2026, B1
CAMPOS_RESUMO = CAMPOS_ID_EVENTO + ("evento", "event", "tipo", "type", "status", "situacao", "ref", "referencia", "numero",
                                     "chave", "chave_acesso", "protocolo", "codigo", "mensagem")


def resumo_aviso(payload: dict) -> str:
    partes = {k: str(payload[k])[:120] for k in CAMPOS_RESUMO if k in payload and not isinstance(payload[k], (dict, list))}
    outros = sorted(k for k in payload if k not in partes)
    txt = json.dumps(partes, ensure_ascii=False)
    return (txt + (f" · outros campos: {', '.join(outros[:20])}" if outros else ""))[:900]
