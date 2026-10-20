# Ajuste visual TV Mês / TV Ano — 20/10/2026

- Cabeçalho reorganizado para manter a marca à esquerda, o título centralizado e data/relógio discretos à direita.
- TV Mês recebe a cápsula cinza de meta centralizada, pódio de três cartões e três painéis inferiores com percentuais e tabela comercial compacta.
- TV Ano mantém seus indicadores anuais no mesmo padrão visual, reutilizando a identidade de fundo preto, grafite e dourado.
- Tipografia definida por contexto: Julius Sans One para textos e Kdam Thmor Pro para valores e percentuais.
- Os dados do ranking continuam dinâmicos e ligados ao estado atual da aplicação; não foram fixados valores de vendas ou metas no CSS.

## Validação

- `node --check public/legacy/app.js`: aprovado.
- `npm run check`: aprovado.
- `npm run build`: não executado com sucesso neste ambiente porque a dependência local `vite` não está instalada.
- `npm run test:stability`: 80 testes passaram e 3 falharam por questões preexistentes no ambiente/código de base: dois testes não conseguem carregar `pg`, e um teste de estoque espera timeout de 90000 ms enquanto o código atual usa 55000 ms. Esses pontos não estão relacionados à tela de TV.
