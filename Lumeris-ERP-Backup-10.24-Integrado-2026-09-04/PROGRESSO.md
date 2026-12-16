# Progresso — Lumeris unificada

Contrato: `ESPECIFICACAO.md` (16/12/2026). Destino: `app/` (base Aplicação 1
Node v3.5.0). Sem servidor/banco real, sem push; zip final para Rayan escolher.

## Estado

- [x] Base copiada da Aplicação 1 para `app/` (28 MB, sem `node_modules`,
  sem `dist` de origem, sem `.env`, sem `production-sync-full.json`).
- [x] Fase 1/2 backend: módulos portados sob `/api/v2/`, sessão/permissões
  da App 1, migração aditiva (detalhe em "Backend (fases 1-2)" abaixo).
- [x] Fase 1/2 frontend: menu único padrão App 1 + telas da App 2 em
  `src/v2/`, api() -> `/api/v2/` (detalhe em "Frontend (fases 1-2)" abaixo).
- [x] Fase 3: portes do Java — entrega técnica/campo, fiscal, RH/folha/
  bônus/rescisões (backend `server/v2/api/{entrega,fiscal,rh}.js` +
  auxiliares; detalhe em "Fase 3" abaixo).
- [x] Fase 4: pontes de fluxo CRM/cliente/projeto -> contas/estoque/custo/
  entrega; backup unificado + compatível com backup antigo (detalhe em
  "Fase 4" abaixo; religação dos botões exportar/importar no legacy é
  integração final, linhas exatas em `app/server/v2/PONTES.md`).
- [x] Fase 5 (integração final + validação): botões backup religados,
  `go('dados')` apontando p/ o menu, config alinhada ao menu, E2E
  122/122 em banco isolado, build/check OK (detalhe em "Fase 5" abaixo).
- [ ] Entrega: zip em `~/workspace/your_files/lumeris-unificada-v1.zip`
  + README GK2/GitHub (coordenador; Rayan escolheu validar e receber o
  zip primeiro, antes de qualquer subida ao GitHub).

## Contrato de integração (fixo entre frentes)

- Backend novo em `app/server/v2/`; rotas sob `/api/v2/<sub>` onde `<sub>` é
  o mesmo caminho que as telas da App 2 chamam hoje em `/api/<sub>`
  (ex.: `meta`, `sessao`, `contas/...`). Despacho no padrão do porte Node:
  `rotaX(method, sub, body, query, quem, ip, usuario)` ->
  `{tratado, valor}` ou `{tratado, arquivo:{contentType,nome,buffer}}`.
- Um login só: sessão/cookie da App 1 (`req.auth`: sub, username, name,
  role, sectors). `administrador` = acesso total; demais mapeados por
  setores -> abas da App 2 (mapa documentado no código/README).
  `/api/v2/sessao` e `/api/v2/meta` respondem no formato que as telas da
  App 2 esperam (papel/usuario{abas,...} / plano, empresas, categorias,
  params, versao...).
- Tabelas relacionais do porte (migrations 001-003 do node-rewrite) em
  schema próprio aditivo, sem alterar tabelas da App 1
  (`lumeris_realtime_v2.*`). Migração idempotente na subida.
- Frontend novo em `app/src/v2/` (páginas da App 2 adaptadas, lib com
  api() -> `/api/v2/`), montado como seções `.view` no layout da App 1,
  menu novo na Sidebar (grupos da especificação), telas antigas
  substituídas fora do menu. Views novas com prefixo `v2-` quando houver
  colisão de nome com view da App 1 (ex.: estoque, instalacoes, presencas).
- Portes da fase 3 exportam `rotaEntrega`, `rotaFiscal`, `rotaRh` com o
  mesmo contrato de despacho; o roteador v2 os chama (require opcional
  tolerante a ausência durante a construção).
- Integrações reais (banco/fiscal/certificado) só simulado/sem credencial.

## Frontend (fases 1-2) — feito

- Telas da App 2 em `app/src/v2/` (51 arquivos JS/JSX + 5 CSS com escopo
  `.v2-app` + imagens do tema; 1,8 MB): Agenda, Operacao (Avisos),
  Precificacao, Instalacoes, Estoque (+Novo/Controle/Interno/Nota), Produtos,
  Fornecedores, Entregas, Presenca, Projeto360, CrudPage+schemas
  (instalacao/manutencao/seguro/monitoramento/custos, com CustosBanner),
  Conciliacao, ContasLista (pagar/receber), Extrato, FluxoCaixa (+Fluxo),
  BancoConfig, Fiscal (painel/emitidas/recebidas/config + Emissor/Produtos/
  Reforma), Rh (+Gestao/Novo/Terceiros), FolhaPagamento e dependências
  (components/, lib/, Clientes/Crm só como dependência interna de
  CrudPage/Avisos, bancoUtil.js). Fora do pedido não entrou no menu
  (relatórios/DRE/KPIs, protocolos, status, bônus, parâmetros, dados/backup,
  vendas/TV da App 2).
- `src/v2/V2App.jsx`: provedor do contexto da App 2 (meta, visao, ano,
  mesFech, refreshKey, bump, go/navegar, reloadMeta, sessao, papel, usuario,
  abas, somenteLeitura), busca `/api/v2/sessao` + `/api/v2/meta` após o login
  da App 1 (evento `lumeris:authenticated` ou sessão restaurada), renderiza
  28 seções `.view` (`v2-agenda` … `v2-folha` + `v2-estoque-controle` fora do
  menu) montando só a tela ativa; filtro visão/ano/fechamento nas telas que
  o tinham no topo da App 2. `lib.js`: api/download/baixarPost -> `/api/v2/`
  com `X-Lumeris: 1` e erro `{erro}`. Montado no `AppLayout`.
- Menu novo na `Sidebar.jsx` (36 itens, grupos da especificação: Principal,
  Vendas, Rotina, Instalação, Financeiro, Banco, Fiscal, Pessoas,
  Configurações) + Exportar/Importar backup mantidos. Telas antigas
  substituídas saíram só do menu (componentes/legacy intactos).
- Legacy `public/legacy/app.js` (edição cirúrgica): mapa setores -> views
  v2 em `SECTOR_ALLOWED_VIEWS` alinhado a `server/v2/PERMISSOES.md`
  (administrador tudo; banco/fiscal config só administrador; RH/folha só
  diretoria+administrador; agenda/comunicação todos os setores), títulos
  v2 em `viewNames` (+ `lss`, que faltava), `renderCurrentView` tolera
  `v2-*` (render é do React), `setView` emite `lumeris:v2-view` e expõe
  `window.LumerisSetView`, tela inicial de não-admin cai numa view do menu
  novo. `node --check` OK.
- `package.json`: + recharts 2.15.0, pdfjs-dist ^6.5.438, tesseract.js
  ^7.0.0, @fontsource/montserrat 5.1.0 (devDependencies, como react/vite da
  App 1) e qrcode ^1.5.4 (dependencies, backend). Sem mudança em
  vite.config.js/index.html (worker do pdfjs via `?url` já resolve).
- CSS da App 2 (styles/tema-oficial/modulos-oficial/tema-escuro/relatorios)
  copiado com escopo `.v2-app` em todos os seletores (auditoria: 0
  vazamentos) para não quebrar o visual da App 1; tema escuro segue o
  `data-theme` da App 1.

## Backend (fases 1-2) — feito

- `app/server/v2/api/`: os 19 módulos do porte Node copiados sem reescrever
  regra (cadastros, pessoas, financeiro, indicadores, banco/banco-api/
  banco-contas/banco-conciliacao, estoque/estoque-base/estoque-cadastro/
  estoque-core/estoque-financeiro, crm, comercial, obras, agenda,
  precificacao, _util); única diferença para a fonte é o import
  `../core/auth` -> `../core/auth-util` (conferido por diff).
- `server/v2/core/database.js`: mesmo `DATABASE_URL`/`PG_SSL` da App 1,
  schema próprio aditivo `lumeris_v2` via `search_path` em toda conexão;
  `server/v2/migrations/001-003` idênticas às do porte, aplicadas uma vez
  cada (`lumeris_v2.schema_migrations`, trava consultiva), 114 tabelas.
- `server/v2/core/auth-util.js`: recorte do auth do porte sem login/TOTP/
  CRUD de usuários — `ApiError`, `trilha`, `proteger`/`abrirSegredo`,
  `papelRotas`, `nivel`/`rotulo` e a guarda `usuarioPode`
  (REGRAS/PREFIXOS_ABA/NUNCA do Java).
- `server/v2/index.js` (montado em `/api/v2` depois de `auth.middleware` +
  `apiRateLimit`, antes do static; 3 linhas no `server/index.js` da App 1):
  despacho na ordem do porte, casca `ping`/`sessao`/`me`/`meta`/`logout`
  (só confirma; sessão é da App 1), escrita exige `X-Lumeris: 1`,
  `garantirMesAtual` nas escritas, arquivo -> download, erro `{erro}`,
  sem permissão 403, rota desconhecida 404, `acesso/usuarios|perfis` e
  `login` 403 claro (usuários/login são da App 1). Migração v2 disparada
  na subida sem derrubar o servidor: banco fora -> `/api/v2` 503 `{erro}`
  e nova tentativa na chamada seguinte. Fase 3 entra por require opcional
  tolerante a ausência (`rotaEntrega`/`rotaFiscal`/`rotaRh`).
- Permissões (`server/v2/permissoes.js` + `PERMISSOES.md`): `administrador`
  = `admin` com as 33 abas; setor `diretoria` = operacional com todas as
  abas/funções (barrado nas cabeças NUNCA: categorias/plano/empresas/
  backup/importar/trilha/acesso); demais setores pela união do mapa
  (financeiro/comercial/vendas/projetos/instaladores/presencas/engenharia/
  estoque/protocolos, espelhando perfis-semente da App 2 e `canScope` da
  App 1); sem setor, só ping/sessao/meta/agenda própria. Sem setor de RH na
  App 1, `rh`/`folha` só via diretoria/administrador (decisão pendente de
  Rayan se quiser setor novo). O usuário da App 1 é espelhado em
  `lumeris_v2.acesso_usuarios` (sem senha utilizável) para agenda/CRM/obras
  resolverem dono/responsáveis; quem nunca abriu tela v2 ainda não aparece
  nas listas (ponte completa é fase 4).
- `.env.example`: + `LUMERIS_DADOS`, `LUMERIS_CHAVE`, `LUMERIS_BACKUP`,
  `LUMERIS_BANCO_SIMULADO=1` (sem segredos). `package.json` não tocado
  nesta frente (qrcode já entrou pela frente frontend).

## Fase 3 — feito

- Arquivos novos em `app/server/v2/api/` (nenhum outro tocado):
  `entrega.js` (`rotaEntrega`), `fiscal.js` (`rotaFiscal`), `rh.js`
  (`rotaRh`) + auxiliares `entrega-arquivos.js` (ZIP/XLSX/PDF/PPTX
  próprios, sem dependência), `fiscal-regras.js` (cálculos puros),
  `fiscal-xml.js` (parser XML/NF-e/NFS-e próprio), `rh-folha.js`
  (folha/férias/contas/contábil/rescisão). Imports diretos do contrato:
  `../core/database`, `../core/auth-util`, `./_util` (+ auxiliares da
  própria frente). Arquivos gerados/anexos em `$LUMERIS_DADOS`
  (`entregas/`, `fiscal/`, `rh/`; padrão `./dados`).
- Entrega/campo: projetos, contato do cliente, obter/salvar (limites e
  mescla de fotos de campo do Java), foto JPEG, pasta Drive (só se
  `LUMERIS_PASTA_PROJETOS` existir), planilha de materiais, gerar
  PDF/PPT, reabrir (financeiro, motivo), campo config/pessoas/acessos/
  projetos/andamento. Sincronização com o app de campo NÃO chama servidor
  externo: `campo/testar` e `campo/buscar` validam a config e devolvem
  erro claro, estado local preservado. PDF/PPT = relatório de texto com
  os mesmos dados (fotos listadas, sem embutir imagem/desenho).
- Fiscal: painel, opções, tomadores (CRUD/vínculos), validar, notas
  emitidas (criar/editar/emitir/registrar/cancelar/consultar/duplicar/
  CC-e/importar XML/PDF/XML), recebidas (importar idempotente por chave,
  manifestar, contas a pagar das duplicatas, crédito IBS/CBS, fila de
  estoque, planilha), config (empresas/modelos/produtos/regras por NCM/
  sugestões das compras/planilha/integrações com token cifrado),
  apuração IBS/CBS, simulação da reforma, agenda, planilhas XLSX.
  Simulado/sem credencial: emissão real, SEFAZ/prefeitura/provedor/ADN,
  certificado A1 (não guarda arquivo nem senha; erro claro), tabelas RTC
  oficiais, conferência Claude — sem integração ligada a nota fica
  "pronta" p/ emitir no site (como o Java sem credencial); com integração
  ativa, erro claro preservando o estado; manifestar/cancelar registram
  local com evento explícito de não envio. DANFE/DANFSe = PDF simplificado
  em texto; XLSX simples sem estilos. Cadastro fiscal real do Java
  (CNPJ/endereço) NÃO foi copiado: defaults genéricos + pendências na
  validação até o financeiro preencher a config.
- RH/folha: documentos/vencimentos (ASO/NR, bloqueio de escala
  exportado), férias (períodos, validações, marca presença FE), EPI,
  indicadores, checklist, ficha de admissão, banco de horas, avaliações,
  clima NR-1, alertas; folha CLT (INSS/IRRF 2026, contábil real ou
  estimado, ajustes, férias/recibo, gerar contas, rateio, importar
  extrato contábil, holerite), rescisões completas (motivos/avisos/
  projeção/FGTS+multa/contas), bônus operacional e terceiros — estes dois
  eram 501 no Java e foram implementados da tela+schema (inferências no
  cabeçalho de `rh.js`: obras = entrega técnica gerada no mês, início do
  bônus param `bonus_inicio` ou 2026-12, excluir prestadora desvincula
  as pessoas). Bônus não gera conta a pagar.

## Testes

- Frontend (16/12/2026): `npm install --no-audit` OK (261 pacotes; aviso
  EBADENGINE node 24 local vs engines 22.x) e `npm run build` OK — 667
  módulos transformados, JS principal 1.787,57 kB (gzip 465,61 kB), CSS
  807,27 kB (gzip 132,34 kB), worker pdfjs 1.271,92 kB, dist 21 MB.
  Consistência conferida por script: 36 itens de menu, 28 views v2 (27 no
  menu + estoque-controle interna), toda view v2 com título no legacy,
  nenhum item de menu sem seção (rankvendas é canônica de vendas).
- Limite: sem servidor/banco/login nesta frente — validação das telas com
  dados é a fase 5. Navegação interna `go('dados')` (Dados e backup da
  App 2) não tem tela: backup é o Exportar/Importar do menu.

- Backend (16/12/2026): `node --check` em 26 arquivos (index da App 1 +
  v2 inteiro, incl. entrega da fase 3 já presente), 0 falhas. Banco
  isolado PGlite (Postgres WASM em socket TCP, pasta temporária fora do
  app, `maxConnections: 10`; deps express/pg/cors/fflate/qrcode só no
  ambiente de teste via NODE_PATH): migração v2 aplicada 001-003 e
  reaplicada sem efeito (idempotente), 114 tabelas em `lumeris_v2`,
  `current_schema()=lumeris_v2`. Servidor unificado subiu contra esse
  banco com login bootstrap da App 1: 16/16 verificações — ping, sessao
  (admin, 33 abas, nível total), meta (plano 73, empresas 2, categorias
  49), contas leitura (0 itens) + escrita R$ 1.234,56 em 2x de R$ 617,28,
  escrita sem `X-Lumeris` 403 `{erro}`, estoque item criado (id 1) e
  listado, agenda item criado (id 3) e listado, `acesso/usuarios` 403
  claro, rota inexistente 404 `{erro}`, logout v2 sem deslogar a App 1,
  sem login 401. Banco fora do ar (observado nas primeiras rodadas):
  servidor de pé e `/api/v2` 503 `{erro}`. Unitário do mapa de
  permissões sem banco: 23/23 (admin/diretoria/financeiro/estoque/
  presencas/sem setor/união de setores, contas pagar×receber, NUNCA).
- Limite backend: PGlite não é Postgres real (conexão única multiplexada;
  a migração longa concorrente com a da App 1 resetava o socket até
  pré-migrar em sequência — em Postgres real os pools são independentes).
  Não exercitados: os demais módulos além de financeiro/estoque/agenda/
  meta/sessao, usuário não-admin ponta a ponta (só unitário), download de
  arquivo, GK2/Neon reais.

- Fase 3 (16/12/2026): `node --check` nos 7 arquivos novos, 0 falhas.
  Script temporário fora do app (`/tmp/f3/testes.js`, banco fake em
  memória injetado no require-cache de `core/database` — NÃO é Postgres:
  não valida colunas/tipos), 91/91 asserts com números conferidos à mão:
  INSS 2026 (1621→121,57; 3000→248,58; 6000→641,50; teto→988,07),
  IRRF (3000→0; 6000→385,11; 10000→1.569,55), NFS-e 10.000 (ISS 500,
  PIS 165, COFINS 760, base IBS/CBS 8.575, CBS 77,18, IBS 8,57), NF-e
  10.000 CST00 18% (ICMS 1.800, CBS 90, IBS 10), DIFAL RJ (800 + FCP
  200), Simples 2027 (CBS DAS 100, IBS DAS 50); entrega criar/salvar/
  PDF; fiscal config semeada (4 modelos), validar pode_emitir, nota
  rascunho→pronta→registrada 101 marcando o projeto (EMITIDA, 10.000),
  painel emitido no mês 10.000, recebida XML importada 1x e duplicada
  idempotente, contas da recebida 16.400 venc. 2027-01-09 (2ª vez erro),
  saldo de produto 100+20−14+2=108, planilhas XLSX, simulação reforma
  (DAS 3.000), certificado simulado sem gravar nada; folha nov/2026 CLT
  3.000 (INSS 248,58, IRRF 0, contribuição 30, adiantamento 1.200,
  saldo 1.521,42, FGTS 240) e cooperada 4.000 (taxa 400); rescisão sem
  justa causa saída 2026-12-16 (saldo 1.600, aviso 36d 3.600, 13º 13
  avos c/ projeção 3.250, adiantamento 640, líquido 7.810, conta
  FGTS+multa 4.586,40, venc. 2026-12-26); bônus dez/2026 (14 módulos ×
  10 + homologação 200 = 340); terceiros e alertas RH.
- Limite fase 3: sem Postgres real nesta frente (fake em memória);
  rotas exercitadas são as do script — o restante passou por
  `node --check` + leitura fiel do Java/telas. Validação em banco
  isolado é a fase 5.

## Fase 4 — feito

- `app/server/v2/pontes.js` + migração `004_ligacao_app1.sql` (aditiva,
  idempotente): chave de ligação estável `ligacao_app1 (tipo, id_app1,
  tabela_v2, id_v2, hash)` — cliente→`fiscal_tomadores`,
  oportunidade→`crm_oportunidades`, projeto→`instalacao`
  (+`projeto_detalhes`/`centros_custo`), venda→`vendas`, parcela
  receber→`contas_parcelas` (origem instalacao), usuário→
  `acesso_usuarios` (espelho completo, inativo bloqueado). Hash do
  registro mapeado: App 1 sem mudança não toca a linha v2 (edição v2
  sobrevive); nada apagado dos dois lados; baixa v2 nunca desfeita,
  baixa App 1 só entra em parcela aberta. Disparos:
  `POST /api/v2/pontes/sincronizar` (admin), leitura das telas v2
  relevantes se a revisão da App 1 mudou, e após
  `POST /api/sales/commit-flow` (recibo ganha `ponte:{ok,...}`).
  `GET /api/v2/pontes/status` e `/pontes/projeto/:idApp1` (consolidado).
- Baixa/conciliação v2 → App 1: tudo baixado avança
  `projectSectorStatuses` financeiro para `pagamento_recebido` (sem
  rebaixar concluído/encerrado nem estágio manual intermediário);
  transactions da App 1 não são reescritas (segunda verdade). Estoque→
  custo já existia (`estoque_saidas` vinc + `sincronizarProjetos` →
  `instalacao.material`); entrega idem (vinc_tab/ref) — a ponte garante
  a linha `instalacao` do projeto da App 1 nos seletores.
- Lacuna fechada: `instalacao|manutencao|continua|preventiva|seguros`
  (lista calculada/CRUD/renovar) não eram despachadas e davam 404 —
  CrudPage/Projeto360 dependem. Porte de Tabelas/Vigencia/Preventiva/
  calcSeguros em `pontes.js`, calc* exportados de `indicadores.js`;
  `mao_obra`/`bonificacao` na lista = 0 (gancho vazio, como
  indicadores). Escrita exige a aba da tabela ou administrador.
- Backup unificado: arquivo = estado App 1 atual + chave extra
  `lumerisV2:{versao:1,schema,exportadoEm,tabelas,contagens}` (todas as
  tabelas de `lumeris_v2` exceto `schema_migrations`/`sessoes`).
  `POST /api/admin/backups` devolve também `dados` (arquivo completo);
  `POST /api/admin/import-backup` aceita backup antigo (sem lumerisV2,
  v2 mantida) e unificado (valida formato antes, restaura App 1 +
  tabelas v2 em transação, só tabelas conhecidas, trilha via DISABLE
  TRIGGER quando possível, sequências ajustadas, ponte resincroniza).
  `POST /api/v2/backup/exportar|importar` (admin; importar exige
  `confirmacao:'restaurar-backup-v2'`). Segredos bancários/fiscais vão
  cifrados com `LUMERIS_CHAVE` — a chave acompanha o backup por fora.
  Botão atual exporta no navegador e o importar descarta a chave no
  `normalizeState`: religação é 2 edições no legacy, linhas exatas em
  `app/server/v2/PONTES.md` (integração final).
- Testes fase 4 (16/12/2026, PGlite socket, deps só em /tmp, pré-migrar
  em sequência): 41/41 + 11/11 permissões. Login App 1 → bootstrap
  (3 usuários, cliente+fornecedor, oportunidade) → sincronizar
  (cliente 1/fornecedor ignorado, oportunidade 1, usuários 3; repetir:
  0 criados) → venda R$ 50.000 (entrada 10.000 + 2×20.000) → contas a
  receber 3 parcelas somando 50.000, `instalacao` a_receber 50.000;
  repetir venda não duplica; edição v2 compra_kit 21.000 sobrevive;
  saída estoque 20×700 → material 14.000 e destino `instalacao:1`;
  entrega lista o projeto; baixas 10.000→a_receber 40.000, tudo baixado
  → status financeiro App 1 `pagamento_recebido`; cliente novo aparece
  após leitura de contas; seguros CRUD/etapa/renovar, preventiva 12
  boletos somando 6.000; exportar com contagens (instalacao 1,
  contas_parcelas 3, ligacao ≥10), sem segredos/schema_migrations/
  sessoes; importar backup antigo mantém v2; importar unificado em
  banco limpo restaura ligações (cliente 2, projeto 1, parcela 3,
  usuário 3, venda 1), projeto com compra_kit/material/recebido
  50.000, parcelas baixadas, estado App 1 (people 3, projects 1, sales
  1) e resincronizar não duplica. Permissões: vendedor 403 em
  instalacao/pontes; financeiro lê instalacao/consolidado, 403 em
  sincronizar/backup. `node --check` 7 arquivos + `npm run check` OK;
  `backup-import.test.js` 2/2 (falha pré-existente em
  `business-mediator.test.js`, arquivo não tocado nesta fase).
- Limites fase 4: transactions `pagar` e receber sem vínculo com
  venda/projeto não espelham (contas a pagar é da v2); venda sem
  oportunidade não gera linha em `vendas` (NOT NULL) mas gera
  projeto+parcelas; limite de 35 MB do express.json nas rotas de
  backup; PGlite não é Postgres real (DISABLE TRIGGER da trilha
  exercitado como dono; em produção depende do usuário do banco).

## Fase 5 — integração final + validação (feito)

- Integração: (a) Exportar backup no legacy busca o arquivo unificado
  do servidor (`POST /api/admin/backups` -> `dados`, timeout 60 s) com
  fallback p/ o estado local avisando que é só a App 1; Importar
  captura `lumerisV2` antes do `normalizeState` e envia inteiro
  (`data` + `lumerisV2`), toast diz se os módulos novos foram
  restaurados/mantidos; backup antigo segue igual. (b) `go('dados')`
  (ContasLista/Estoque) mostra instrução clara e foca o Exportar backup
  do menu lateral, sem tela nova. (c) Menu x API: banco-config já era
  só admin no backend (categorias/depara/plano NUNCA, escrita de
  centros-custo e credencial de API idem; leitura de centros-custo
  mantida p/ telas de contas); fiscal-config NÃO era — quem tinha aba
  fiscal alcançava `fiscal/config*`. Alinhado ao menu em
  `core/auth-util.js`: `fiscal/config*` (leitura e escrita) só
  administrador, inclusive diretoria; painel/emitidas/recebidas/
  opções/validar seguem p/ aba fiscal (nenhuma tela fora da config lê
  `fiscal/config`). Decisão documentada em `server/v2/PERMISSOES.md`.
- E2E reexecutável em `testes/fase5-e2e.js` (PGlite socket efêmero,
  deps só em /tmp via NODE_PATH, pré-migrar em sequência; instruções no
  topo): **122/122 verificações**. Roteiro com números: login bootstrap
  adm (sessao 33 abas, meta plano 73/empresas 2/categorias 49) ->
  usuários adm/financeiro/projetos -> cliente -> oportunidade CRM ->
  venda 50.000 (entrada 10.000 + 2x20.000, ponte projeto+3 parcelas)
  -> projeto IE-100 em instalacao/obras-servicos/project-overview
  (venda/a_receber 50.000) -> receber 3 parcelas somando 50.000 +
  pagar 7.000 -> estoque item+entrada 30x700+saída 20 p/ projeto
  (saldo 10, material 14.000, custo_total 16.000) -> funcionário CLT
  3.000 + presença 19 dias úteis nov/2026 (sem feriados) + 16/12 ->
  conta bancária + extrato CSV importado (1 linha 10.000) + conciliação
  baixando a entrada (recebido 10.000, a_receber 40.000) -> fiscal
  config ILUMINAR (admin) + validar pode_emitir total 10.000 + nota
  rascunho -> emitir sem integração = pronta -> registrar 101
  emitida_fora, projeto EMITIDA/valor_nf 10.000 -> folha nov/2026
  (bruto 3.000, INSS 248,58, IRRF 0, contribuição 30, adiantamento
  1.200, saldo 1.521,42, FGTS 240) -> entrega técnica lista/salva/liga
  -> varredura **51 rotas GET** das 27 telas v2 + sessao/meta, todas
  200 (agenda, avisos, precificacao, instalacoes, estoque, produtos,
  fornecedores, entregas, presenca, projeto360, instalacao, manutencao,
  seguro, monitoramento, conciliacao, pagar/receber, extrato, custos,
  fluxo, banco_config, fiscal, emitidas, recebidas, fiscal_config, rh,
  folha) -> financeiro pode contas/fiscal painel+notas/centros-custo
  leitura/instalacao/banco-contas e NÃO pode (403) fiscal/config
  leitura+escrita, categorias, centros-custo escrita, pontes/
  sincronizar, backup, folha, rh; projetos pode instalacao/estoque/
  entrega/presença/obras e NÃO pode (403) contas, fiscal, folha,
  banco/contas, backup; escrita sem `X-Lumeris` 403 -> backup
  unificado exportado (instalacao 1, contas_parcelas 3, funcionarios 1,
  fiscal_notas 1, entregas_tecnicas 1, extrato_mov 1, presenca 20;
  sem passwordHash/salt/schema_migrations/sessoes) -> importar em
  banco limpo no formato do botão (data + lumerisV2 ao lado) conferindo
  ligações (cliente 1/projeto 1/parcela 3/usuário 3), projeto
  (material 14.000/recebido 10.000/a_receber 40.000/NF 10.000), contas
  (receber soma 50.000 entrada baixada, pagar 7.000), estoque saldo 10,
  folha saldo 1.521,42, nota 101, entrega, estado App 1 (people 1/
  projects 1/sales 1/users 3), resincronizar sem duplicar -> importar
  backup antigo sem lumerisV2: restaura App 1, v2 mantida.
- Defeitos corrigidos: (1) `PUT pessoas/presenca` sem ano/mês gravava a
  marcação e respondia 400 `'None'` — `grade()` agora usa o mês atual
  como padrão (`server/v2/api/pessoas.js`). (2) 3 testes de menu da
  App 1 (`client-first-projects`, `lss-insurance`, `ui-layout-v341`)
  assertavam o formato/ordem do menu antigo; atualizados p/ o menu
  unificado da especificação (clientes antes do CRM, LSS no menu,
  visualização após dashboard, telas substituídas fora do menu).
  Observado, sem correção (comportamento da App 1): `auth.js` cacheia
  usuários por 5 s — login de usuário recém-criado pode dar 401 nessa
  janela; o E2E espera a janela.
- Build/testes: `npm run build` OK (JS principal 1.787,88 kB, gzip
  465,76 kB; CSS 807,27 kB; worker pdfjs 1.271,92 kB), `npm run check`
  OK, `node --check` nos alterados OK. `test:stability`: **163/168**
  (5 falhas), idêntico à fonte antiga da App 1 rodada do mesmo jeito
  (163/168, mesmas 5: business-mediator saída de solicitação,
  alocações por data, calendário TV, importação de estoque mutação,
  kanban reler status) — pré-existentes, nenhuma nova.
- Limites restantes: PGlite não é Postgres real (pool 1, pré-migrar em
  sequência); telas conferidas por rota de leitura + fluxo, sem
  navegador/clique real (botões backup e `go('dados')` validados por
  código + contrato HTTP do E2E, não por clique); integrações reais
  (Itaú/Inter, emissão fiscal/SEFAZ, certificado A1) só simuladas;
  GK2/Neon reais não tocados; zip/README são do coordenador.

## Limites conhecidos

- Homologação real Itaú/Inter/fiscal/certificado A1 fora desta entrega.
