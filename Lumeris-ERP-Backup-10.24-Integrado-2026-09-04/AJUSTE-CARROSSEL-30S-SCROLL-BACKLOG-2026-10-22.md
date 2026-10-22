# Ajuste do carrossel e do scroll dos backlogs — 22/10/2026

## Carrossel TV Mês / TV Ano
- Mantém o layout e o CSS visual atual dos cartões.
- O trilho dos vendedores avança um cartão à esquerda a cada 30 segundos.
- Quando alcança os clones do começo da lista, retorna ao início sem reiniciar a página.
- Reposiciona o trilho quando a resolução da tela muda.

## Scroll dos backlogs
- Captura/restaura `scrollLeft` e `scrollTop` do Kanban e das listas internas de cartões por etapa.
- Aplicado ao backlog do CRM, aos quadros de status de Vendas/Financeiro/Instalação e ao Kanban de Protocolos.
- Mantém também a posição do scroll da página durante `renderAll()` causado por sincronização/atualização de dados.

## Verificação
- `npm run check`: aprovado.
- `npm run test:stability`: 84 dos 87 testes passaram; 2 testes não carregam porque `pg` não está instalado neste ambiente e 1 teste já falha na versão original por esperar `SYNC_WRITE_TIMEOUT_MS = 90000`, enquanto o código original já usa `55000`.
- O build do Vite não foi executado porque as dependências não estão instaladas.
