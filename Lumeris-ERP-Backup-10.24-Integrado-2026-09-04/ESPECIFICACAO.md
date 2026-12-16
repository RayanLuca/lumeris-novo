# Lumeris — versão unificada (pedido de Rayan, 16/12/2026)

## Objetivo

Uma só aplicação, seguindo os padrões da **Aplicação 1** (a que roda hoje
no servidor GK2/cPanel: Node + Express + PostgreSQL, estrutura
`package.json`, `server/`, `src/`, `public/`, `dist/`), com as telas
abaixo trabalhando em um fluxo único, preservando o comportamento que já
funciona em cada aplicação. Ao terminar: oferecer baixar o zip ou subir
para o GitHub (subir só com aprovação de Rayan, em branch própria).

## Fontes conferidas

- **Aplicação 1 (real, do servidor):** Node v3.5.0, commit `eb4ad416`,
  zip `lumeris-novo-main__1__1_untx.zip`, fonte em
  `~/workspace/lumeris-node-rewrite/antiga-node/`. Login por cookie
  `lumeris_session` (JWT), estado/sync em PostgreSQL, backup
  exportar/importar em `/api/admin/backups` e `/api/admin/import-backup`,
  menu em `src/components/layout/Sidebar.jsx`, telas legadas em
  `public/legacy/app.js`.
  - Atenção: o zip registrado como "aplicação 1" neste chat em
    16/12/2026 (`Sistema_de_Energia_Solar__1.zip`) contém só 2 artes
    PNG, sem código. A Aplicação 1 deste pedido é a do servidor, acima.
- **Aplicação 2 (registrada em 16/12/2026):** Java 21 + Spring Boot
  3.5.7 + React/Vite, commit `5878b921`, fonte em
  `~/workspace/lumeris-registro/aplicacao-2/fonte/`, 50 telas em
  `src/pages/`, menu `NAV` em `src/App.jsx`, API relativa `/api/...`
  com header `X-Lumeris: 1`.
- **Porte Node já feito e testado** em
  `~/workspace/lumeris-node-rewrite/app/` (fases até CRM/vendas/obras/
  agenda): cadastros, pessoas/presença, financeiro/indicadores, bancos,
  estoque, CRM, comercial, obras, agenda, precificação, avisos.
  Ainda em 501 lá: folha/bônus/rescisões/`rh/*`, entrega técnica/campo,
  fiscal, relatórios mensais, backup/export do modelo relacional.

## Telas da Aplicação 1 (manter como estão)

| Tela pedida | Origem na Aplicação 1 |
|---|---|
| Login | `LoginScreen.jsx` + `/api/auth/login|logout|session` |
| Dashboard | view `dashboard` |
| Configuração de propostas | view `configpropostas` + `/api/proposal-settings`, geração de proposta |
| Usuários | view `usuarios` |
| Visualização geral do projeto | view `visualizacaoprojeto` + `/api/project-overview/:id` |
| CRM | view `crm` + `/api/crm/*`, `/api/sales/commit-flow` |
| Clientes | view `clientes` |
| Seguro LSS | view `lss` (`LssInsurance.jsx`, `public/legacy/lss-insurance.js`) |
| Rank de vendas | view `rankvendas` |
| Status vendas | view `statusvendas` |
| Exportar/importar backup | botões da sidebar + `/api/admin/backups`, `/api/admin/import-backup` (formato atual, sem quebrar) |

## Telas da Aplicação 2 (trazer)

| Tela pedida | Origem na Aplicação 2 (`src/App.jsx` NAV) | Backend Node |
|---|---|---|
| Agenda e cronograma | `agenda` / `Agenda.jsx` | portado (`agenda.js`) |
| Comunicação | `avisos` / `Operacao.jsx` (Avisos) | portado (avisos) |
| Precificação | `precificacao` / `Precificacao.jsx` | portado (`precificacao.js`) |
| Instalação | `instalacoes` / `Instalacoes.jsx` | portado (`obras.js`) |
| Estoque | `estoque` / `Estoque.jsx` | portado (`estoque*.js`) |
| Produtos | `produtos` / `Produtos.jsx` | portado (estoque-cadastro) |
| Fornecedores | `fornecedores` / `Fornecedores.jsx` | portado (cadastros/estoque) |
| Entrega técnica | `entregas` / `Entregas.jsx` | **portar do Java** (`entrega/*`) |
| Controle de presenças | `presenca` / `Presenca.jsx` | portado (`pessoas.js`) |
| Visualizar custo do projeto | `projeto360` / `Projeto360.jsx` | portado (`indicadores.js`), conferir gancho mão de obra |
| Projetos instalação | `instalacao` (schema) | portado (financeiro/indicadores) |
| Projetos manutenção | `manutencao` (schema) | portado (idem) |
| Seguro | `seguro` (schema) | portado (idem) — não confundir com Seguro LSS da App 1 |
| Monitoramento | `monitoramento` (schema) | portado (idem) |
| Conciliação bancária | `conciliacao` / `Conciliacao.jsx` | portado (`banco-conciliacao.js`), só simulado |
| Contas a pagar | `pagar` / `ContasLista.jsx` | portado (`financeiro.js`) |
| Contas a receber | `receber` / `ContasLista.jsx` | portado (`financeiro.js`) |
| Extrato de movimentação | `extrato` / `Extrato.jsx` | portado (`banco-contas.js`) |
| Contas fixas | `custos` (schema) | portado (`financeiro.js`) |
| Fluxo de caixa | `fluxo` / `FluxoCaixa.jsx` | portado (`indicadores.js`) |
| Configurações | `banco_config` / `BancoConfig.jsx` | portado (`banco*.js`) |
| Painel fiscal | `fiscal` / `Fiscal.jsx` | **portar do Java** (`fiscal/*`) |
| Notas emitidas | `fiscal_emitidas` | **portar do Java** |
| Notas recebidas | `fiscal_recebidas` | **portar do Java** |
| Configuração fiscal | `fiscal_config` | **portar do Java** |
| RH e pessoas | `rh` / `Rh*.jsx` | parcial (`pessoas.js`); **portar `rh/*`** |
| Folha de pagamento | `folha` / `FolhaPagamento.jsx` | **portar do Java** (`pessoas/*` folha/bônus/rescisão) |

Fora do pedido (não entram no menu novo, salvo dependência interna):
relatórios/DRE/KPIs, protocolos, status dos projetos, bonificação,
parâmetros, dados e backup da Aplicação 2, vendas/TV da Aplicação 2,
e as telas financeiras/projetos antigas da Aplicação 1 que foram
substituídas pelas da Aplicação 2 (financeiro geral, status financeiro,
receber/pagar antigos, banco, APIs bancárias, notas fiscais antiga,
relatórios antigos, projetos, protocolos, instalações antiga,
presenças antiga, estoque antigo).

## Arquitetura decidida

1. **Base = Aplicação 1** copiada para `~/workspace/lumeris-unificada/app/`
   (sem `node_modules`/`dist` de origem; build novo). Nada muda no
   servidor GK2 nem no banco real; tudo local/isolado até a entrega.
2. **Um login só:** o da Aplicação 1 (cookie/sessão/usuários/setores).
   As telas da Aplicação 2 chamam a API com a mesma sessão; o backend
   novo valida a sessão da Aplicação 1 e mapeia papel/setores para as
   permissões por aba da Aplicação 2 (administrador = acesso total;
   demais conforme setores, documentando o mapa). Sem segundo login,
   sem TOTP novo obrigatório para quem já usa o sistema.
3. **Um menu só** no padrão visual da Aplicação 1, com os grupos:
   Principal (Dashboard, Visualização Geral), Vendas (Clientes, CRM,
   Seguro LSS, Rank, Status Vendas, Precificação), Rotina (Agenda,
   Comunicação), Instalação (Instalação, Estoque, Produtos,
   Fornecedores, Entrega técnica, Presenças), Financeiro (Custo do
   projeto, Projetos instalação/manutenção, Seguro, Monitoramento),
   Banco (Conciliação, Pagar, Receber, Extrato, Contas fixas, Fluxo,
   Configurações), Fiscal (Painel, Emitidas, Recebidas, Configuração),
   Pessoas (RH e Pessoas, Folha), Configurações (Propostas, Usuários)
   e Exportar/Importar backup.
4. **Backend Node único:** rotas atuais da Aplicação 1 intactas +
   módulos relacionais portados sob prefixo que não colida
   (ex.: `/api/v2/...`, com o `api()` das telas da App 2 apontando para
   ele), tabelas relacionais novas no **mesmo PostgreSQL**, criadas por
   migração aditiva e idempotente. Nenhuma tabela/campo atual é
   alterado ou apagado.
5. **Fluxo único entre telas (pontes de dados):**
   - Cliente/projeto criados no CRM/Clientes da App 1 aparecem nas
     telas da App 2 (custo do projeto, instalação, estoque, contas),
     com chave de ligação estável (id do projeto/cliente da App 1
     guardado na tabela relacional), sem duplicar cadastro.
   - Venda fechada no CRM gera/continua gerando projeto e contas a
     receber visíveis em Contas a receber/Fluxo; baixa/conciliação
     reflete no status financeiro do projeto.
   - Estoque: saída para projeto reflete no custo do projeto;
     presença/folha alimentam custo de mão de obra quando o gancho
     existir; entrega técnica ligada ao projeto.
   - Backup exportar/importar da App 1 continua funcionando no formato
     atual **e** passa a incluir as tabelas novas (export completo da
     versão unificada), com importação que aceita backup antigo da
     App 1 (sem as tabelas novas) sem quebrar.
6. **Limites honestos:** integrações reais (Itaú/Inter, emissão fiscal,
   certificado A1) só em modo simulado/sem credencial nesta entrega;
   homologação real é etapa separada com aprovação. Testes em banco
   isolado/efêmero, nunca no banco de produção.

## Fases de construção

1. Base: cópia da App 1, build e testes atuais passando; menu novo;
   casca das telas da App 2 montada no layout da App 1; ponte de
   sessão/permissões; migração aditiva das tabelas relacionais.
2. Módulos já portados ligados: agenda, comunicação, precificação,
   instalação, estoque/produtos/fornecedores, presença, financeiro/
   banco completo, custo do projeto e schemas (instalação/manutenção/
   seguro/monitoramento/contas fixas).
3. Portes que faltam do Java: entrega técnica/campo, fiscal (painel,
   emitidas, recebidas, configuração), RH/folha/bônus/rescisões.
4. Pontes de fluxo (CRM→projeto→contas/estoque/custo/entrega),
   backup unificado + compatibilidade com backup antigo.
5. Validação de ponta a ponta em banco isolado (roteiro: login →
   cliente → CRM → venda → projeto → instalação/estoque/presença →
   contas → conciliação → fiscal rascunho → folha → backup
   exportar/importar), build de produção, zip final em
   `~/workspace/your_files/` e README de instalação em paralelo no
   GK2 (sem tocar a aplicação em uso) + instruções de GitHub.

## Critério de pronto

- `npm run build` e checagens de sintaxe OK; servidor sobe local com
  banco isolado; login da App 1 abre todas as telas do menu sem erro
  de rota 404/501 nas telas pedidas.
- Roteiro de fluxo acima exercitado com números conferidos.
- Zip final sem `node_modules`, sem segredos, com `.env.example` e
  README; opções de baixar o zip ou subir para o GitHub apresentadas
  a Rayan (push só após ele escolher, em branch nova).
