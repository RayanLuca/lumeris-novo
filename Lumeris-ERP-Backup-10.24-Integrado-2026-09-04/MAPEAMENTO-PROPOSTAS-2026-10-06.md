# Auditoria do preenchimento CRM → propostas

Data da auditoria: 06/10/2026.

## Fluxo da tela

1. Cliente e oportunidade.
2. Projeto, local e acompanhamento.
3. Escolha do modelo oficial: LE, LSS ou LMN.
4. Dados específicos do modelo.
5. Preço, prazo, aceite e observações.
6. Anexos e histórico.
7. Salvar oportunidade e proposta.

Ao trocar cliente ou projeto, a tela tenta preencher automaticamente documento, cidade e endereço da proposta quando esses dados estão disponíveis.

## Destino dos dados

### LE.xlsx

- Identificação: código, cliente, documento, vendedor, contato, endereço, cidade/UF e telefone.
- Técnico: padrão elétrico, consumo mensal, módulos, inversor, telhado e autotransformador.
- Comercial: distância, impostos, comissão, investimento, pagamento e prazo.
- Texto da proposta: data, validade, latitude, escopo e não incluído.

### LSS.xlsx

- Preço de 1 ano.
- Preço de 2 anos.
- Preço de 3 anos.

O template oficial LSS atualmente não tem outras células/áreas comerciais sem alterar o layout, portanto os outros campos ficam registrados no CRM e não são artificialmente inseridos no desenho.

### LMN.xlsx

- Cabeçalho: código, validade, data, cliente, documento, endereço, cidade, telefone, vendedor e contato.
- Serviços: até 6 linhas.
- Materiais: até 7 linhas.
- Logística: distância e pedágios.
- Pagamentos: duas condições.
- Observações: campo final do template.

## Proteção do template

O gerador procura a célula existente no XLSX oficial e substitui somente seu conteúdo, mantendo atributos de estilo e mesclagens. Se uma célula esperada desaparecer de uma futura versão do template, o gerador não cria uma célula sem estilo.

## Validação feita

- `node --check public/legacy/app.js`: OK.
- `node --check server/services/proposal-generator.js`: OK.
- IDs estáticos da tela de oportunidade: sem duplicidades relevantes no formulário atual.
- Células de destino LE e LMN verificadas no XLSX oficial.
- Âncoras de preço do LSS verificadas no desenho oficial.
