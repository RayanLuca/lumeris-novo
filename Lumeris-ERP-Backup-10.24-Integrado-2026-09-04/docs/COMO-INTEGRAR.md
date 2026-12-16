# Como integrar CRM + Protocolos na App 2 (base)

Este documento lista as alterações pontuais no código da **Lumeris Financeiro (App 2)** para ativar o unificado.

---

## 1. Schema e migração

No `db_migracoes.py` (ou no `init_db`), após criar as tabelas existentes:

```python
from .crm_protocolos_schema import CRM_PROTOCOLOS_DDL, CRM_SEED

def garantir_crm_protocolos(con):
    con.executescript(CRM_PROTOCOLOS_DDL)
    for sql, args in CRM_SEED:
        try:
            con.execute(sql, args)
        except Exception:
            pass
    con.commit()
```

Chamar `garantir_crm_protocolos(con)` no final de `init_db`.

Arquivo novo a copiar para `backend/lumeris/`:
- `crm_protocolos_schema.py`
- `crm.py`
- `protocolos.py`

---

## 2. Rotas no servidor

Em `server_rotas.py` (ou no `route()` de `server.py`), registrar:

```python
from . import crm, protocolos

# dentro do roteador, exemplos:

# --- CRM ---
if path == "/api/crm/pipelines" and method == "GET":
    return self._json({"lista": crm.listar_pipelines()})

if path == "/api/crm/etapas" and method == "GET":
    pid = int(q.get("pipeline_id") or 0) or None
    return self._json({"lista": crm.listar_etapas(pid)})

if path == "/api/crm/oportunidades" and method == "GET":
    return self._json({"lista": crm.listar_oportunidades({
        "pipeline_id": q.get("pipeline_id"),
        "etapa_id": q.get("etapa_id"),
        "status": q.get("status"),
        "responsavel": q.get("responsavel"),
        "busca": q.get("busca"),
        "data_inicio": q.get("data_inicio"),
        "data_fim": q.get("data_fim"),
        "filtro_data": q.get("filtro_data"),
        "valor_min": q.get("valor_min"),
        "valor_max": q.get("valor_max"),
    })})

if path == "/api/crm/oportunidades" and method == "POST":
    body = self._body_json()
    return self._json(crm.criar_oportunidade(body, usuario=self._usuario()))

if path.startswith("/api/crm/oportunidades/") and method == "PATCH":
    oid = int(path.rsplit("/", 1)[-1])
    return self._json(crm.atualizar_oportunidade(oid, self._body_json(), usuario=self._usuario()))

if path.endswith("/mover") and method == "POST":
    oid = int(path.split("/")[-2])
    body = self._body_json()
    return self._json(crm.mover_etapa(oid, int(body["etapa_id"]), usuario=self._usuario()))

if path.endswith("/converter") and method == "POST":
    oid = int(path.split("/")[-2])
    body = self._body_json()
    return self._json(crm.converter_em_projeto(
        oid, tab=body.get("tab") or "instalacao",
        extras=body.get("extras") or body,
        usuario=self._usuario(),
    ))

if path == "/api/crm/resumo" and method == "GET":
    return self._json(crm.resumo_kanban(int(q.get("pipeline_id") or 1)))

# --- Protocolos ---
if path == "/api/protocolos/tipos" and method == "GET":
    return self._json({"lista": protocolos.listar_tipos()})

if path == "/api/protocolos/empresas" and method == "GET":
    return self._json({"lista": protocolos.listar_empresas()})

if path == "/api/protocolos/resumo" and method == "GET":
    return self._json({"lista": protocolos.resumo_status()})

if path == "/api/protocolos" and method == "GET":
    return self._json({"lista": protocolos.listar({
        "status": q.get("status"),
        "projeto_tab": q.get("projeto_tab"),
        "projeto_ref": q.get("projeto_ref"),
        "tipo_id": q.get("tipo_id"),
        "responsavel": q.get("responsavel"),
        "busca": q.get("busca"),
        "data_inicio": q.get("data_inicio"),
        "data_fim": q.get("data_fim"),
    })})

if path == "/api/protocolos" and method == "POST":
    return self._json(protocolos.criar(self._body_json(), usuario=self._usuario()))

if path.startswith("/api/protocolos/") and path.endswith("/historico") and method == "GET":
    pid = int(path.split("/")[-2])
    return self._json({"lista": protocolos.historico(pid)})

if path.startswith("/api/protocolos/") and method == "PATCH":
    pid = int(path.rsplit("/", 1)[-1])
    return self._json(protocolos.atualizar(pid, self._body_json(), usuario=self._usuario()))

if path == "/api/protocolos/padrao-projeto" and method == "POST":
    body = self._body_json()
    return self._json({"lista": protocolos.criar_padrao_para_projeto(
        body["projeto_tab"], int(body["projeto_ref"]),
        projeto_nome=body.get("projeto_nome") or "",
        cliente_nome=body.get("cliente_nome") or "",
        tipos_ids=body.get("tipos_ids"),
        usuario=self._usuario(),
    )})
```

Ajustar os helpers `_body_json`, `_usuario`, `_json` conforme o estilo já usado no `server.py` da App 2.

---

## 3. Frontend

1. Copiar para `frontend/src/pages/`:
   - `Crm.jsx`
   - `Protocolos.jsx`

2. Em `App.jsx`, no array `NAV`, incluir no grupo Comercial / Visão geral:

```jsx
['CRM', 'CRM', 'users'],           // chave de rota: crm
['protocolos', 'Protocolos', 'doc'],
```

3. No switch de páginas:

```jsx
import Crm from './pages/Crm'
import Protocolos from './pages/Protocolos'

// ...
if (pg === 'crm') return <Crm />
if (pg === 'protocolos') return <Protocolos />
```

4. Em permissões de tela (acesso_usuarios / parâmetros), liberar as chaves `crm` e `protocolos`.

5. CSS mínimo: reutilizar classes `.crm-toolbar`, `.kpi`, `.modal` já existentes ou copiar estilos da App 1 (`Crm.css` / `Protocolos.css`) se quiser o visual original.

---

## 4. Gatilho automático Projeto → Protocolos

No ponto em que um projeto de **instalação** é criado (módulo `projetos.py` ou rota correspondente), após o `INSERT`:

```python
from . import protocolos
protocolos.criar_padrao_para_projeto(
    "instalacao", projeto_id,
    projeto_nome=cliente_ou_codigo,
    cliente_nome=cliente,
    usuario=usuario_atual,
)
```

Assim todo projeto de instalação já nasce com Homologação + Vistoria + ART.

---

## 5. Ordem de trabalho sugerida

1. Copiar os 3 arquivos Python novos + rodar migração (abrir o sistema uma vez)
2. Registrar as rotas e testar com `curl` / Postman
3. Colocar as páginas no menu e validar o kanban
4. Testar o fluxo: criar oportunidade → mover para Ganha → Converter em projeto → ver protocolos
5. Ajustar permissões e CSS
6. (Opcional) script de importação dos dados da App 1

---

## 6. Teste manual do fluxo real

1. CRM → Nova oportunidade “Cliente Teste” valor 50.000  
2. Mover para Proposta → Negociação → Ganha  
3. Clicar **Criar projeto**  
4. Ir em Projetos → Instalação e confirmar o registro  
5. Ir em Protocolos → devem existir 3 protocolos (se o gatilho automático estiver ativo) ou criar manualmente  
6. Marcar Homologação como **Aprovado**  
7. Em Contas / Financeiro, gerar parcelas do projeto  
8. Em Estoque, criar requisição ligada ao mesmo projeto  

Se esses 8 passos funcionarem, o fluxo real está de pé.
