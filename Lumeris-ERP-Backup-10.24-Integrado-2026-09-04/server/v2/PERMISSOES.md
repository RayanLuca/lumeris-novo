# Permissões v2 — setores da Aplicação 1 → abas da Aplicação 2

Um login só: o da Aplicação 1 (cookie `lumeris_session`, `req.auth` com
`sub, username, name, role, sectors`). O roteador `server/v2/index.js`
converte esse usuário para o formato dos módulos portados
(`{nome, usuario, tipo, abas, abas_ver, funcoes}`) em
`server/v2/permissoes.js`, e a guarda fina por rota é a do porte Node
(`usuarioPode` em `core/auth-util.js`: REGRAS/PREFIXOS_ABA/NUNCA do Java).
Sem permissão → `403 {erro: "Acesso restrito: ..."}`.

## Regras gerais

| Quem (App 1) | tipo v2 | Abas |
|---|---|---|
| `role = administrador` | `admin` | **todas** (acesso total, inclusive cadastros que operacional nunca alcança: categorias, plano, empresas, backup, importar, trilha) |
| setor `diretoria` | `operacional` | **todas** as abas + todas as funções, mas **não** é admin: continua barrado nas cabeças NUNCA acima (na App 1 isso também é só do administrador) |
| demais setores | `operacional` | união das abas do mapa abaixo |
| sem setor | `operacional` | nenhuma aba; só o que o porte libera a qualquer logado (`ping`, `sessao`, `meta`, agenda própria, `params` de tela `ano`/`mes_fechamento`) |

- `abas_ver` (só ver) fica vazio: a App 1 não tem "só ver" por setor;
  quem tem a aba pode escrever nela, como nos escopos da App 1.
- Escrita exige header `X-Lumeris: 1` (anti-CSRF das telas da App 2).
- `acesso/usuarios` e `acesso/perfis` **não existem** na v2 (403 com
  explicação): usuários são da tela Usuários da Aplicação 1.
  `login`/`acesso/minha-senha` idem; `logout` v2 só confirma (a sessão
  é da App 1).
- Mutações de `contas/*` continuam item a item por aba `pagar`/`receber`
  (contasOk do Java); credencial de API bancária (`PUT banco/contas/:id/api`)
  e centros de custo seguem restritos como no porte.
- Configurações alinhadas ao menu (fase 5): `v2-banco-config` e
  `v2-fiscal-config` só aparecem para administrador e o backend segue
  igual — `categorias`/`depara`/`plano` (NUNCA), escrita de
  `banco/centros-custo`, `PUT banco/contas/:id/api` e **tudo**
  `fiscal/config*` (leitura e escrita) são só do administrador,
  inclusive para diretoria. Leitura necessária mantida:
  `GET banco/centros-custo` para quem tem aba de banco (telas de
  contas), `GET banco/contas/:id/api` sem segredo para a aba
  conciliação, e painel/emitidas/recebidas/`fiscal/opcoes`/`validar`
  para quem tem aba fiscal (nenhuma tela fora da configuração lê
  `fiscal/config`).

## Mapa setor → abas

Espelha os perfis-semente da Aplicação 2 (Vendedor, Financeiro,
Almoxarifado, Projetos e obras, RH) e os escopos `canScope` da App 1.

| Setor (App 1) | Abas (App 2) | Funções |
|---|---|---|
| `financeiro` | financeiro, dre_contabil, planejamento, instalacao, manutencao, continua, seguro, monitoramento, projeto360, conciliacao, pagar, receber, extrato, custos, fluxo, fiscal, fiscal_emitidas, fiscal_recebidas, clientes, avisos | ver_salarios |
| `comercial` | comercial, crm, vendas, precificacao, clientes, avisos | — |
| `vendas` | crm, vendas, precificacao, clientes, avisos | — |
| `projetos` | obras, protocolos, instalacoes, entregas, campo, projeto360, estoque, presenca, avisos | ver_agenda_todos |
| `instaladores` | instalacoes, entregas, campo, presenca, obras, avisos | — |
| `presencas` | presenca, avisos (sem rh/folha: salários fora, como no `canScope` da App 1) | — |
| `engenharia` | obras, protocolos, instalacoes, entregas, campo, projeto360, estoque, precificacao, avisos | ver_agenda_todos |
| `estoque` | estoque (cobre Produtos e Fornecedores), entregas, campo, obras, avisos | — |
| `protocolos` | protocolos, obras, avisos | — |
| `diretoria` | todas | travar_agenda, ver_agenda_todos, ver_salarios |

## Hub de Relatórios (`relatorios/*`)

- Leitura **e** escrita de `relatorios/*` (comercial, leads, orçado,
  metas/listas, DRE, painel, mensal, KPIs, DRE contábil, planejamento,
  estoque, Projeto 360°, parâmetros e dados-mensais do hub) são só de
  quem tem a aba `financeiro`: setor `financeiro`, setor `diretoria`
  (todas as abas) e `administrador`. Comercial/vendas/projetos/estoque
  recebem 403, mesmo nas rotas comerciais do hub.
- A guarda é explícita em `podeOperacional` (`core/auth-util.js`),
  antes do mapa genérico de prefixos; a rota direta `dados-mensais`
  continua nas cabeças NUNCA (só admin) — a do hub é
  `relatorios/dados-mensais`.

Observações:

- Não há setor de RH/folha na App 1: as abas `rh` e `folha` só chegam
  via `diretoria` (e administrador). Se Rayan quiser um setor
  `rh`/`pessoas` na tela Usuários, é acrescentar a linha no mapa
  (`SETOR_ABAS` em `permissoes.js`) — decisão dele, não tomada aqui.
- `gestor`/equipe do porte ficam desligados (`gestor: 0`, listas
  vazias): a App 1 não tem esse conceito; na agenda, operacional vê a
  própria agenda (e a de todos com `ver_agenda_todos`).
- O `id` numérico dos módulos (dono da agenda etc.) é o `sub` da App 1
  quando numérico; `sub` textual (ex.: bootstrap `master-adm`) vira um
  inteiro positivo estável derivado dele.
