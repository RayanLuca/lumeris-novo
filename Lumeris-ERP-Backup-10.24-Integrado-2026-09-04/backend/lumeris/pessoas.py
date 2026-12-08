"""Pessoas: funcionários, feriados, controle de presença (com o local/centro de custo de cada dia), calculadora da
folha (salário, benefícios, encargos) e rateio do custo de mão de obra nos projetos.

Regras combinadas:
- presença diária: Presente (em um ou mais locais: projeto ou Escritório), Falta, Atestado, Férias, Folga;
- custo de cada pessoa no mês (calculadora) ÷ dias com presença = custo do dia; cada dia vai para o(s) local(is)
  daquele dia (dividido igualmente). O que cai em projeto vira custo do projeto (margem); Escritório fica na empresa;
- CLT: salário mensal, desconto de falta (salário ÷ 30 por falta), VT por dia trabalhado, adiantamento, FGTS, INSS patronal
  e provisões de férias/13º. Os valores reais da contabilidade (saldo, FGTS, INSS, VT) podem substituir os estimados;
- cooperado: valor mensal ou por dia, Flash (mensal ou por dia) e taxa da cooperativa; recebe uma vez no mês;
- a folha do mês gera contas a pagar em Custos nas linhas da DRE (entram na DRE quando pagas, como os demais custos).

Organização (desde 16/11/2026), sempre usada como pessoas.<nome> pelo resto do sistema:
  pessoas_base.py      constantes e ajudantes (tipos, situações, linhas da DRE, feriados padrão, regras da jornada)
  pessoas_cadastro.py  funcionários e feriados
  pessoas_presenca.py  presença do dia, escala, presença prevista, alocação
  pessoas_folha.py     contagem, calculadora, folha do mês, ajustes, rateio nos projetos
  pessoas_contas.py    contas a pagar da folha em Custos
  pessoas_rescisao.py  rescisão CLT e acerto de saída de cooperado/estagiário (contas em Custos, linha 65)
  pessoas.py (este)    só reúne os nomes acima
"""
from __future__ import annotations

# peças comuns: ficam em pessoas_base.py; continuam disponíveis como pessoas.<nome>
from .pessoas_base import (  # noqa: F401
    AREAS, CAMPOS_FUNC, COD_BENEFICIOS, COD_ESTAGIO, COD_FGTS, COD_INSS, COD_SALARIO, COD_TAXA_COOP, ESCRITORIO,
    FERIADOS_PADRAO, SITUACOES, TIPOS, TRABALHO, _dias, _no_mes, _prox, _r2, _vinculado, regras)
# funcionários e feriados: ficam em pessoas_cadastro.py
from .pessoas_cadastro import (  # noqa: F401
    excluir_feriado, excluir_funcionario, feriados, funcionarios, salvar_feriado, salvar_funcionario)
# presença, escala e alocação: ficam em pessoas_presenca.py
from .pessoas_presenca import (  # noqa: F401
    _previstos, alocar, confirmar_previstos, destinos, escala_lista, excluir_escala, grade, marcar, salvar_escala)
# folha do mês (calculadora, ajustes) e rateio nos projetos: ficam em pessoas_folha.py
from .pessoas_folha import (  # noqa: F401
    _contagem, _custo_horas, _horas_dia, _meses_com_presenca, calcular_funcionario, folha, folha_publica, mao_obra_projetos,
    rateio, salvar_ajuste)
# contas a pagar da folha (planejar e gerar em Custos): ficam em pessoas_contas.py
from .pessoas_contas import _dia_fixo, _dia_util, _planejar, _ultimo_dia_util, gerar_contas  # noqa: F401
# rescisão (CLT) e acerto de saída (cooperado/estagiário): ficam em pessoas_rescisao.py
from .pessoas_rescisao import (  # noqa: F401
    COD_RESCISAO, MOTIVOS, rescisoes, saidas_no_mes)
from .pessoas_rescisao import NaoEncontrada as RescisaoNaoEncontrada  # noqa: F401
from .pessoas_rescisao import calcular as calcular_rescisao, confirmar as confirmar_rescisao  # noqa: F401
from .pessoas_rescisao import desfazer as desfazer_rescisao, detalhe as detalhe_rescisao  # noqa: F401
from .pessoas_rescisao import excluir as excluir_rescisao, salvar as salvar_rescisao  # noqa: F401


