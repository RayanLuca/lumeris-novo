# v3.3.2 — confirmação de gravação

Base: ZIP lumeris-novo-main(20260921-155858).zip, package 3.3.1.
Alteração pontual, mantendo templates, telas, dados e fluxo empresarial.

## Corrigido

- persistAndConfirm aceita recibo committed com noChanges.
- Recibos validados de envios em andamento são compartilhados por escopo;
  aguardar um envio automático não causa erro por ausência de recibo local.
- Falta de recibo ou alterações ainda pendentes continuam sendo erro real.
- Mudança de etapa usa recibo do POST confirmado após COMMIT. Falha na
  atualização secundária de vendas não desfaz a etapa salva.
- Atualiza somente a oportunidade confirmada, sem substituir todo o estado
  e sem avançar o cursor de leitura global por uma resposta parcial.
- Fluxo de venda não depende de um GET posterior para ser considerado salvo;
  falhas visuais posteriores não solicitam novamente uma venda já confirmada.
- Falha de renderização no envio compartilhado não é tratada como falha do POST.
- Identificador dos scripts atualizado para evitar reutilização do build antigo.

## Instalação

Preserve a estrutura de pasta e o Root Directory atualmente configurado na Vercel.
Substitua os arquivos da aplicação pelo conteúdo desta versão, mantendo seu .env.
Não importe snapshots nem execute restauração de backup para aplicar esta correção.
Use Node 22.x. Execute npm ci --include=dev, npm run check,
npm run test:stability e npm run build.
Após deploy, feche abas antigas e abra novamente.

## Testes e limites

Os testes novos executam as funções reais do frontend em ambiente isolado,
com respostas simuladas de API, incluindo rejeições, recibos ausentes,
noChanges, confirmação concorrente e falhas pós-COMMIT.
Não houve acesso ao Neon ou Vercel de produção nem teste de carga real.
Validação local: 13 testes de estabilidade aprovados, sintaxe e build aprovados.
O ambiente de validação possui Node 24.19.0; o projeto exige Node 22.x
em produção, e emitiu aviso de versão durante a instalação.
Falha de rede antes de receber um recibo ainda exige reconciliação; não
substituímos confirmação real por mensagem de sucesso.

Teste após publicar: editar CRM, trocar etapa, aguardar outro navegador,
salvar financeiro/estoque/ranking e verificar persistência após recarregar.
