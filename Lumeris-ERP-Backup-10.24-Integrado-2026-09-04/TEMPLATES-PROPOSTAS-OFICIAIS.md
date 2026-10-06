# Templates oficiais de propostas

A fonte oficial dos templates fica em `server/templates/proposals/`.

## Modelos oficiais

- `LE.xlsx` — proposta fotovoltaica.
- `LSS.xlsx` — proposta de seguro.
- `LMN.xlsx` — proposta de manutenção/serviços.

Aliases antigos (`IE.xlsx`, `IEP.xlsx`, `IEV.xlsx`, `LMS.xlsx`, `MN.xlsx`) são tratados somente como compatibilidade de nomenclatura pelo gerador; a versão atual gera a partir dos três arquivos oficiais acima.

## Regra de preenchimento

A tela de oportunidade tem uma ordem única de preenchimento: cliente → projeto/local → modelo da proposta → dados específicos do modelo → comercial/fechamento → anexos → salvar.

Os campos do CRM que são internos (pipeline, etapa, tags e observações internas) continuam sendo salvos na oportunidade e não são impressos em áreas comerciais do template.

Os campos relevantes para o documento do cliente são mapeados para os locais existentes nos templates, sem criar células novas que possam quebrar o layout oficial.

### LE

Recebe, entre outros: código, cliente, documento, endereço, cidade/UF, telefone, vendedor, contato comercial, padrão elétrico, consumo mensal, módulos, inversor, telhado, autotransformador, distância, impostos/comissão, investimento, data, validade, latitude, forma de pagamento, prazo, escopo e não incluído.

### LSS

O layout oficial atual possui três valores editáveis visíveis no desenho: preço de 1 ano, preço de 2 anos e preço de 3 anos. Esses valores são os únicos campos comerciais do arquivo que são alterados sem modificar o layout. Os demais dados da oportunidade permanecem salvos no CRM.

### LMN

Recebe, entre outros: código, validade, data, cliente, documento, endereço, cidade/UF, telefone, vendedor, contato comercial, até seis serviços, até sete materiais, deslocamento, pedágios, dois pagamentos e observações.

## PDF e Excel

Tanto **Gerar Excel** quanto **Gerar PDF** usam o mesmo XLSX oficial. O PDF é produzido a partir desse XLSX e, no ambiente de produção, depende do conversor configurado (`PROPOSAL_CONVERTER_URL`) ou do LibreOffice disponível no runtime.
