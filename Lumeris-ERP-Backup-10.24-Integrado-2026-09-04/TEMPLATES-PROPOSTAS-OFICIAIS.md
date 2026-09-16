# Templates oficiais de propostas

A partir desta versão, existe uma única fonte para os templates de proposta:

`server/templates/proposals/`

Arquivos reconhecidos:
- `IE.xlsx`
- `IEP.xlsx`
- `IEV.xlsx`
- `MN.xlsx`

Tanto **Gerar Excel** quanto **Imprimir / PDF** usam esses mesmos arquivos. O PDF é produzido preenchendo primeiro o XLSX oficial e convertendo o resultado com LibreOffice no servidor.

Para trocar um modelo no futuro, substitua somente o XLSX correspondente nessa pasta, mantendo o nome, faça commit/push e um novo deploy. Não é necessário trocar arquivos em `legacy`, `overlays` ou `public/assets`.

No Render, use o runtime Docker desta versão, pois a conversão XLSX -> PDF depende do LibreOffice instalado pelo `Dockerfile`.
