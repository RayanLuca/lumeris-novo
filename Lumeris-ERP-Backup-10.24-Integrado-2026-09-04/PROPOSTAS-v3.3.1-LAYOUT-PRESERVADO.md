# Lumeris ERP v3.3.1 — propostas com layout preservado

Correções desta versão:

- Corrige o editor XML do XLSX. Células vazias auto-fechadas (`<c .../>`) não podem mais apagar o restante da linha/planilha.
- Preserva o atributo de estilo de cada célula ao preencher LE e LMN.
- Mantém imagens, desenhos, mesclagens, larguras, alturas, bordas e demais partes do template original.
- LSS não injeta mais texto em células da planilha. Os três valores do seguro são alterados diretamente nos textos dos círculos do desenho original.
- Campos LSS do ERP agora correspondem ao template real: preço de 1 ano, 2 anos e 3 anos.
- Campos específicos LE/LMN/LSS são restaurados ao reabrir uma oportunidade.
- LMN é tratado como LMN (compatibilidade mantida com MN/LMS antigos).
- Contadores de propostas passam a consolidar LE, LSS e LMN, mantendo compatibilidade com eventos antigos.
- Geração PDF pode usar `PROPOSAL_CONVERTER_URL` + `PROPOSAL_CONVERTER_KEY` na Vercel.
- Incluído `proposal-converter/` com Docker + LibreOffice para deploy separado no Render.

## Variáveis para PDF exato na Vercel

Na Vercel:

```env
PROPOSAL_CONVERTER_URL=https://SEU-CONVERSOR.onrender.com
PROPOSAL_CONVERTER_KEY=SUA-CHAVE-SECRETA
```

No serviço `proposal-converter` do Render configure a mesma `PROPOSAL_CONVERTER_KEY`.

Sem o conversor, o ERP continua gerando o XLSX oficial preservado, mas não substitui o PDF por uma versão HTML visualmente diferente.
