# Correções LMN - Lumeris ERP (27/11/2026)

## Arquivos alterados (substituir nos caminhos correspondentes do projeto)

1. `public/legacy/app.js`
2. `src/components/overlays/LegacyOverlays.jsx`
3. `server/services/proposal-generator.js`
4. `server/services/proposal-pdf-lmn-lss.js`

## O que foi corrigido

### 1. Pagamento LMN em apenas 1x
- Nova opção no seletor: **"1x / À vista (somente 1º pagamento)"**
- Validação (frontend + backend) permite 2º pagamento = 0 quando o 1º cobre o total líquido
- PDF mostra apenas a linha do 1º pagamento quando o 2º é zero

### 2. Formatação PDF LMN
- Removida a duplicação de serviços em 2 colunas
- Layout: esquerda = serviços (com UNIT/TOTAL), direita = materiais
- Ajuste de enquadramento de textos

### 3. Valor do ganho (OP / modal pós-venda)
- Ao salvar proposta LMN, o investment/value passa a ser o netTotal calculado
- No modal "Concluir ganho", o valor exibido prioriza proposal.lmn.netTotal / investment

### 4. Campos MN no formulário LE
- Removidos os campos legados "Descrição do serviço (MN)", "Material (MN)" e "Quantidade do material (MN)" que apareciam no preenchimento de LE

## Como aplicar
Copie os 4 arquivos para as pastas correspondentes do seu projeto Lumeris-ERP e faça o deploy / rebuild.
