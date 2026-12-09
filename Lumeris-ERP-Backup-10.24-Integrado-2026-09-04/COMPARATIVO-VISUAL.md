# Comparativo visual: o seu ERP × o ERP oficial (8/12/2026)

O sistema ganhou a cara do ERP oficial (`lumeris-novo-main`). O visual foi feito e testado primeiro na pasta
`erp completo 2026 - visual oficial` e depois trazido para esta pasta (8/12/2026).
Banco, regras, telas e permissões não mudaram: só a aparência.

## O que era diferente

| Item | Seu ERP (antes) | ERP oficial | Nesta cópia |
|---|---|---|---|
| Fundo geral | bege-acinzentado `#e8e9e2` | cinza-azulado claro `#f1f3f8` | igual ao oficial |
| Menu lateral | preto liso, 248 px, borda fina escura | carvão com foto de usina ao fundo, 244 px, **borda amarela de 2 px** | igual ao oficial |
| Item ativo do menu | amarelo liso | amarelo em degradê com sombra | igual ao oficial |
| Logo do menu | logo pequeno (96 px), "ERP LUMERIS / GESTÃO INTEGRADA" | logo grande (150 px) "ERP INTEGRADO / GESTÃO OPERACIONAL / VERSÃO" | igual ao oficial, com a versão do seu sistema |
| Topo | barra branca, título pequeno (19 px) | **faixa escura com foto**, período em amarelo, título grande em branco | igual ao oficial |
| Recolher menu | botão no pé do menu | botão `‹ ›` no topo, ao lado do título | igual ao oficial |
| Conta / Sair | texto pequeno no pé do menu | avatar com iniciais, nome e nível no topo + botão Sair | igual ao oficial (e mantido no pé do menu com "Trocar senha") |
| Imprimir | só dentro de algumas telas | botão de impressora fixo no topo | igual ao oficial (usa a mesma escolha de orientação de antes) |
| Cartões | canto 12 px, sombra marcada, borda dourada embaixo | canto 13 px, sombra discreta | igual ao oficial |
| Indicadores (KPI) | valor em peso 650 | **barra fina à esquerda** e valor em peso 900 | igual ao oficial (barra fica vermelha quando o valor é negativo) |
| Botão principal | preto (`.btn.pri`) | **amarelo-solar** em degradê | igual ao oficial |
| Campos | 32 px, canto 7 px | 36–39 px, canto 9 px, foco com anel amarelo | igual ao oficial |
| Cabeçalho de tabela | normal, fundo creme | **CAIXA-ALTA**, cinza, fundo `#f6f7fa`; linha amarelada ao passar o mouse | igual ao oficial |
| Abas | sublinhado amarelo | bloco branco com a aba ativa escura (como no Estoque do oficial) | igual ao oficial; a 2ª linha de abas (DRE Financeiro) fica amarela |
| Janelas (modal) | borda simples | borda amarela no topo, canto 14 px, fundo escurecido com desfoque | igual ao oficial |
| Fonte | Montserrat 14 px | Montserrat 13 px (até peso 900) | igual ao oficial |

## Onde está cada mudança

- `frontend/src/tema-oficial.css` – **todo o visual novo, num arquivo só**, separado por seções
  (cores, menu, topo, conteúdo, cartões, botões, tabelas, abas, kanban, janelas, sino, telas pequenas, impressão).
- `frontend/src/main.jsx` – carrega o tema por último (e o peso 900 da Montserrat).
  Tirando a linha `import './tema-oficial.css'`, o visual antigo volta.
- `frontend/src/App.jsx` – só o "casco": logo e textos do menu, topo novo (período, título, filtros, sino,
  impressora, conta, Sair) e o pé do menu com quem está logado. Nenhuma tela, regra ou permissão mudou.
- `frontend/public/tema/ENGENHARIAbg.png` e `frontend/src/tema/*.jpg` – logo e fotos de usina do ERP oficial.
- `web/` – já compilado com o visual novo.

## Como abrir

1. Feche a janela preta do sistema original (as duas pastas usam a porta configurada em `configuracao.json`).
2. Nesta pasta, abra `INICIAR.bat` e aperte **Ctrl+F5** no navegador.

Atenção: esta cópia tem o próprio `dados/` (copiado em 8/12/2026 às 15h50). O que for lançado aqui não aparece
na pasta original e vice-versa. Para usar o visual novo de verdade, o caminho é levar só os arquivos da lista acima
para a pasta original (ou trocar de pasta de vez).

## Tema escuro (8/12/2026)

Botão lua/sol no topo, como no oficial; a escolha fica guardada neste computador. Arquivo próprio:
`frontend/src/tema-escuro.css` (e as variáveis escuras do Painel executivo em `frontend/src/lib/painelExec.js`).
Mesmas cores do oficial: fundo `#1b1b1b`, blocos `#282828`, cabeçalhos `#303030`, linhas `#414141`, texto branco e
amarelo `#f5c400` no item do menu, abas, botão principal e avatar. O topo mantém a foto da usina.

Diferenças de propósito em relação ao escuro do oficial, que deixa tudo cinza: aqui o valor negativo continua
vermelho, as situações (pago, atrasado, falta, atestado, férias…) continuam com cor em tom escuro, cada empresa
mantém a sua cor no Fiscal e os gráficos mantêm as cores. A impressão sai sempre clara.

## O que ficou de fora (de propósito)

- **Ícones de mensagens/conversas** do topo do oficial: o seu sistema não tem esse módulo; o sino já cobre os avisos.
- Botões "Venda parcelada" e "Novo lançamento" do topo do oficial: no seu sistema essas ações ficam dentro das telas
  (CRM e Contas a pagar/receber), então não foram duplicadas no topo.

## Funções do ERP oficial trazidas (8/12/2026)

| Oficial | No seu ERP | Onde |
|---|---|---|
| Menu **Vendas**: Clientes, CRM, Rank Vendas, Vendas, Status Vendas | igual (+ Precificação no fim) | `App.jsx` (NAV) |
| **Rank de vendas**: meta mensal, andamento por dezena (1-10, 11-20, 21-fim, sobra passa para a seguinte), TV mês / TV ano, dados manuais para a TV | igual | `pages/RankVendas.jsx`, `backend/lumeris/ranking_tv.py` |
| **TV do escritório** (tela cheia, foto de usina, relógio, meta, indicadores, pódio, dezenas / mês a mês) | igual, atualiza a cada minuto; abre por `#tv/mes/AAAA-MM` ou `#tv/ano/AAAA` | `pages/TvRanking.jsx` |
| **Filtros do CRM**: Unidade, Pipeline, Responsável, Etapa, Projeto, Busca rápida, Valor mín./máx., Filtrar período por, Datas, Atividade pendente, Sem movimento, Limpar filtros, Mapa de leads, Nova oportunidade | igual; Unidade = empresa, Pipeline = tipo de negócio, Projeto = com/sem venda registrada, fechamento = dia em que a OP foi ganha/perdida | `pages/Crm.jsx` |
| Bloco **Projetos**: custos do projeto, Central de Protocolos, Status Protocolos, Presenças e equipe, Status Instalação, Status Entrega do Kit, Estoque | igual, com o bloco Estoque juntado a Projetos (+ Status Homologação, Entrega técnica, Produtos, Fornecedores, Bonificação) | `App.jsx` |
| **Central de Protocolos**: condição, status (20 do oficial), alertas, 13 filtros, tabela, quadro por status, concessionárias e tipos | igual, em página inteira; número interno PRT-0001; histórico pela trilha | `pages/Protocolos.jsx`, `backend/lumeris/protocolos.py` |

### Organização dos módulos (8/12/2026, segunda parte)

| Pedido | Como ficou | Onde |
|---|---|---|
| Menu **Projetos** | Central de Protocolos, Status dos projetos, Bonificação operacional | `App.jsx` |
| Menu **Instalação** | Instalações, Estoque, Produtos, Fornecedores, Entrega técnica, Controle de presença | `App.jsx` |
| Projeto 360° | voltou para o menu Financeiro ("Visualizar custos do projeto") | `App.jsx` |
| Central de Protocolos + Status Protocolos | uma tela só, com abas Tabela / Quadro por status e os mesmos filtros; checklist de documentos (pendente, enviado, aprovado, rejeitado; modelo padrão da homologação); alerta "com documentos pendentes" | `pages/Protocolos.jsx`, `protocolos.py` |
| Status Homologação, Instalação e Entrega do Kit | um quadro só: **Status dos projetos** (8 etapas, do kit à homologação). O cartão abre a ficha do projeto: fornecedor e valor do kit (vai para "Compra kit" no Financeiro), NF, datas, instalação, homologação. Em **Homologado** o projeto fica "Homologado = Sim" com a data no Financeiro (base da bonificação); protocolo de homologação concluído também marca | `pages/StatusProjetos.jsx`, `projeto_status.py` |
| **Instalações** (novo, do oficial, melhorado) | indicadores clicáveis (filtram a lista e explicam o número), filtros, prazo de 15 dias úteis, pós-venda em 2 dias úteis, eficiência terceirizada × própria, projetos sem serviço com "Criar serviço"; serviço "Instalação de projeto" avança o Status dos projetos | `pages/Instalacoes.jsx`, `instalacoes.py` |
| Meta individual por vendedor | tabela no Rank Vendas, % atingida no ranking, no pódio e nas dezenas da TV (cada dezena usa 1/3 da meta) | `pages/RankVendas.jsx`, `pages/TvRanking.jsx`, `ranking_tv.py` |

Status Vendas continua no menu Vendas. O item "Projetos" (lista geral) do oficial não foi trazido, como pedido.

**Correção do tema (vale também para o ERP financeiro):** a animação de entrada da página usava `transform` e prendia as janelas (modais) dentro da área da página, que abriam cortadas atrás do topo. Agora a animação é só de opacidade.
