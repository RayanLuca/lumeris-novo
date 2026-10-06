# Correção v12 — propostas e conciliação financeira

## Propostas
- O gerador passa a preencher também a aba visual `Proposta` do LE, não apenas a aba `Dados`.
- Campos editáveis do template oficial são sempre sobrescritos pelo cadastro atual.
- Valores de exemplo antigos do template são limpos nas áreas editáveis quando o usuário deixou o campo vazio.
- LMN limpa linhas de serviços/materiais de exemplo antes de escrever os itens reais.
- LSS deixa de carregar os preços de exemplo do template quando não há preço informado; os três preços do formulário são os valores usados na proposta.
- Fator de geração, dados da entrada de serviço e observações passam a ser refletidos no LE.

## Conciliação
- Ao conciliar um pagamento a partir do Controle Financeiro, a janela do projeto passa a listar também saídas que já foram vinculadas ao projeto, mesmo que ainda estejam classificadas e sem conta a pagar.
- O vínculo ao pagamento passa a aceitar uma saída já vinculada ao mesmo projeto.
- Entradas mantêm o comportamento anterior.
