# Propostas Excel no CRM

Esta versão inclui quatro botões na seção **Proposta fotovoltaica** da oportunidade: **Criar IE**, **Criar IEP**, **Criar IEV** e **Criar MN**.

Os arquivos originais enviados foram preservados em `server/templates/proposals/`. O gerador altera somente as células de entrada do template diretamente dentro do XLSX/OOXML, preservando imagens, gráficos, fórmulas, estilos e demais partes do arquivo.

## Campos compartilhados

Cliente, CPF/CNPJ, contato, vendedor, contato do vendedor, endereço da instalação, cidade/UF, número da oportunidade/proposta e valor são enviados ao template. IE/IEP/IEV também recebem tarifa, consumo/geração mensal, potência, módulos, inversor e tipo de telhado. MN usa os campos adicionais **Descrição do serviço**, **Material** e **Quantidade do material**.

## Teste

1. `npm install`
2. `npm run dev`
3. Abra CRM > oportunidade.
4. Preencha os dados da proposta.
5. Clique em IE, IEP, IEV ou MN.
6. Abra o XLSX baixado no Excel; as fórmulas são marcadas para recálculo automático na abertura.
