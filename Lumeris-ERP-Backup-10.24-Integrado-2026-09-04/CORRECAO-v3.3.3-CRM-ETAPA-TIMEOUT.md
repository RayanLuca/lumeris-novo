# v3.3.3 — CRM: mudança de etapa sem rollback falso

Base: versão 3.3.2 recebida em 22/09/2026.

## Problema corrigido

Ao alterar uma oportunidade de etapa no board, o banco podia concluir o COMMIT,
mas o navegador perdia ou estourava o tempo da resposta. A interface interpretava
isso como falha definitiva, restaurava a etapa anterior e exibia mensagem de erro.
Após F5, a oportunidade reaparecia na etapa correta porque a alteração já estava
salva no PostgreSQL.

## Alterações

- Mudança de etapa agora usa `mutationId` idempotente de ponta a ponta.
- Reenvio da mesma mutação no backend devolve o COMMIT existente sem criar outra revisão.
- Em timeout/erro de transporte, o frontend repete a mesma mutação antes de concluir falha.
- Foi criada consulta autoritativa `GET /api/crm/opportunities/:id` para confirmar a etapa real.
- Timeout não causa mais rollback imediato do card.
- Falhas ambíguas mantêm a etapa visual e entram em reconciliação automática em segundo plano.
- Rollback ocorre somente quando o servidor devolve rejeição definitiva.
- Respostas antigas não sobrescrevem uma mudança de etapa mais nova da mesma oportunidade.
- O fluxo de `ganho`/`perdido` não informa confirmação de nuvem enquanto a confirmação ainda estiver pendente.
- Build atualizado para `3.3.3-crm-stage-reconcile` para evitar cache dos scripts antigos.

## Validação local

- `node --check` aprovado nos arquivos alterados.
- 12 testes de regressão de confirmação CRM aprovados, incluindo:
  - timeout após COMMIT;
  - retry com a mesma `mutationId`;
  - confirmação por GET autoritativo;
  - falha ambígua sem rollback falso;
  - rejeição HTTP definitiva com rollback.

Não houve conexão com o Neon/Vercel de produção durante a correção.

## Teste após publicar

1. Abra o CRM em dois navegadores/computadores.
2. Mude uma oportunidade de uma etapa para outra.
3. O card deve permanecer na etapa nova.
4. O segundo navegador deve receber a atualização pelo ciclo de sincronização.
5. Pressione F5 nos dois navegadores e confirme que a etapa continua igual.
6. Repita rapidamente com duas mudanças consecutivas para validar que resposta antiga não desfaz a mais recente.
