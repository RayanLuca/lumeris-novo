# Correção v15 — validação obrigatória e preenchimento determinístico das propostas

## Causa raiz encontrada
O utilitário `setExistingCell` usava `RegExp` construído a partir de string com `\b`, `\s` e `\s\S` sem o escape duplo necessário. A expressão não localizava as células existentes do XLSX; com isso, os valores já gravados no template permaneciam e reapareciam na proposta gerada.

## Regra nova
A geração é bloqueada tanto no frontend quanto no backend até todos os campos obrigatórios do modelo selecionado estarem completos. O erro retorna a lista de campos faltantes e o frontend destaca cada campo e permite clicar no erro para ir direto ao campo.

## LE
Cliente, código/número, data, validade, CPF/CNPJ, telefone, endereço, cidade/UF, vendedor, contato do vendedor, padrão/entrada, latitude, módulos, inversor, telhado, tarifa, forma de pagamento, prazo, investimento, escopo, não incluído, consumo dos 12 meses e fornecedor/kit ou fornecedor selecionado.

## LSS
Cliente, identificação básica da proposta e os três preços de 1, 2 e 3 anos.

## LMN
Cliente, identificação básica, pelo menos um serviço completo, distância, pedágios, dois valores de pagamento e as respectivas condições.

## Proteções
- O template é tratado como layout visual; dados antigos do modelo não podem ser usados como fonte.
- A seleção de cliente do CRM tem prioridade sobre rótulos/caches antigos.
- O servidor revalida os dados mesmo que a UI seja contornada.
- Os testes de geração verificam a substituição dos clientes de exemplo por um cliente fictício atual e verificam os três preços do LSS.
