# Ajuste das telas TV Mês e TV Ano — 22/10/2026

## Alterações
- Reestruturado o ranking da TV para seguir a composição da referência: marca/título/relógio, faixa de indicadores, pódio de três vendedores, cartões inferiores e rodapé.
- Aplicado o mesmo layout aos modos TV Mês e TV Ano, tanto na fonte CRM quanto nos indicadores manuais.
- Os cartões inferiores agora são construídos a partir de todos os vendedores cadastrados ativos, complementados pelos vendedores presentes nos dados do período.
- Adicionado trilho horizontal contínuo: três cartões visíveis e avanço de um cartão à esquerda a cada 60 segundos, com cartões-clone para uma transição contínua.
- O índice do carrossel é preservado quando os dados da TV são atualizados. A consulta automática foi espaçada para 65 segundos para não cortar a animação do carrossel.
- Fotos, valores, propostas, vendas, conversão e atingimento são alimentados pelos dados existentes na aplicação. O indicador “Dias na atividade” é derivado de datas de atividades/propostas/vendas encontradas no período; quando não há datas, mostra 0% em vez de inventar atividade.
- Mantidas as fontes Julius Sans One e Kdam Thmor Pro, com cores preto, dourado, grafite e cinza.

## Arquivos alterados
- `public/legacy/app.js`
- `public/legacy/styles.css`

## Validação
- `node --check public/legacy/app.js`: aprovado.
- `npm run check`: aprovado.
- Parser CSS `tinycss2`: nenhum erro de sintaxe no stylesheet.
- `npm run build`: não executado porque o pacote `vite` não está instalado neste ambiente (`vite: not found`). A animação ainda precisa de validação visual no navegador após publicar no servidor.
