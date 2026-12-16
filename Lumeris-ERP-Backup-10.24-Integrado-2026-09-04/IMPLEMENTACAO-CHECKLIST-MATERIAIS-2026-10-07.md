# Implementação — Etapas clicáveis e checklist de materiais por projeto

## Etapas da oportunidade/proposta

A faixa 1–6 do modal de oportunidade agora é clicável e leva diretamente para a área correspondente:

1. Cliente → identificação do cliente e oportunidade.
2. Projeto → vínculo, local e acompanhamento.
3. Modelo → seleção LE/LSS/LMN.
4. Dados → identificação e dados de preenchimento da proposta.
5. Arquivos → anexos e mídia.
6. Salvar → área dos botões de confirmação.

As seções necessárias são abertas automaticamente e a tela faz scroll suave até o ponto correto.

## Checklist de materiais retirados do estoque

Foi criado um checklist persistente por projeto, baseado nas saídas de estoque com destino a projeto.

Cada item apresenta:

- material;
- quantidade retirada;
- data da saída;
- responsável pela retirada;
- custo relacionado;
- quantidade já devolvida;
- saldo ainda fora do estoque;
- status de utilização: pendente, utilizada ou não utilizada;
- status de devolução: pendente, não devolvida, não se aplica ou devolvida;
- descrição/observação.

### Onde aparece

- Controle Financeiro: ao selecionar um projeto no filtro de projeto, o checklist aparece na área de custos.
- Visualização Geral do Projeto: dentro da seção de materiais.
- Visualizar Custos do Projeto: aparece automaticamente ao selecionar o projeto.

### Devolução física

O botão **Registrar devolução ao estoque** fica disponível para usuários com acesso ao Estoque.

Ao registrar a devolução:

- o saldo do item de estoque é incrementado;
- uma entrada de estoque auditável é criada, vinculada à saída original;
- devoluções parciais são permitidas;
- a quantidade devolvida fica registrada no checklist;
- quando toda a quantidade retirada for devolvida, o item fica como **Devolvido ao estoque**;
- o custo do projeto é reduzido proporcionalmente ao material devolvido;
- o custo médio do estoque é recalculado considerando o custo original do material devolvido.

Também foi incluído um alerta no Controle Financeiro quando existem projetos com materiais retirados ainda pendentes de conferência ou devolução.

## Persistência e permissões

O novo campo `projectMaterialChecklists` foi incluído nos escopos de Financeiro, Estoque e Projetos para permitir que o checklist permaneça sincronizado entre as telas.

A devolução física continua protegida pelo acesso ao Estoque. Usuários sem essa permissão conseguem consultar e registrar a conferência/observações quando possuem acesso às telas de Projeto ou Financeiro, mas não alteram fisicamente o saldo do estoque.

## Validação executada

Foi executado `npm run check` com sucesso, incluindo a verificação sintática do `public/legacy/app.js` e do backend.

O build Vite não foi concluído neste ambiente porque as dependências locais não estavam disponíveis após a instalação incompleta; o código entregue não inclui `node_modules`.


## Ajustes posteriores — 2026-10-07

- Na Visualização Geral do Projeto, o checklist de materiais é somente leitura: não exibe controles para alterar uso, devolução, observações ou registrar entrada no estoque. As alterações continuam nas telas de controle apropriadas.
- O formulário da tela Projetos agora aguarda confirmação de gravação no servidor antes de informar sucesso e limpar o formulário. Em caso de falha, restaura o estado anterior e informa que o projeto não foi confirmado.
- A gravação usa o escopo de Projetos e inclui escopos relacionados apenas quando o projeto possui vínculos e o usuário tem acesso às áreas correspondentes, evitando afirmar que houve sincronização antes da confirmação.
