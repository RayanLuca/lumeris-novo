# Lumeris ERP v3.0 — sincronização estável

Esta versão foi preparada para o ambiente atual da Lumeris: frontend e API na Vercel, com PostgreSQL no Neon.

## Correções principais

- Removido o Socket.IO da aplicação publicada na Vercel. Uma função serverless não mantém esse servidor WebSocket ativo.
- Sincronização entre navegadores feita por polling condicional único a cada 12 segundos, além de atualização ao voltar para a aba.
- Fila de gravação completa persistida no navegador. Se a aba fechar durante o envio, a mesma mutação é retomada sem duplicar registros.
- `mutationId` preservado nas tentativas, garantindo idempotência no backend.
- Retry exponencial limitado para evitar tempestades de requisições quando o banco estiver ocupado.
- Conflitos reais não são mais descartados silenciosamente.
- Alterações concorrentes em campos diferentes do mesmo registro são mescladas automaticamente.
- Todas as rotinas de escrita usam timeout curto de lock e retornam `sync_busy`, em vez de ocupar a função até o timeout da Vercel.
- Inicialização serverless usa uma verificação leve e só executa DDL quando o schema ainda não existe.
- Cache curto de usuários reduz consultas repetitivas durante autenticação.
- Protocolo de sincronização atualizado para 22, bloqueando gravações de abas antigas.

## Publicação

1. Suba todo o conteúdo desta pasta para a branch de produção no GitHub.
2. Confirme na Vercel que a versão do Node.js é 22.x.
3. Mantenha configuradas as variáveis `DATABASE_URL`, `AUTH_SECRET`, `WEB_ORIGIN` e as demais integrações utilizadas.
4. Faça um novo deploy sem reutilizar o cache de build se a Vercel oferecer essa opção.
5. Nos computadores dos usuários, feche abas antigas e abra novamente a aplicação. O protocolo 22 impedirá que uma aba antiga grave dados.

## Validação incluída

```bash
npm ci --include=dev
npm run check
npm run test:stability
npm run build
```

## Observação arquitetural

Os módulos ainda preservam o formato de dados existente para evitar uma migração arriscada neste pacote. A versão reduz contenção, perda de fila e excesso de chamadas, mas uma futura evolução para tabelas relacionais por entidade continuará sendo recomendada conforme o volume de dados crescer.
