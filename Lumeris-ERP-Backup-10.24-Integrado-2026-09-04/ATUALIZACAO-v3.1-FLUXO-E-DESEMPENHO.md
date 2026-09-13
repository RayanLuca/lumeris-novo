# Lumeris ERP v3.1.0 — navegação e fluxo integrado

## Desempenho

- A troca visual ocorre antes da renderização pesada, usando `requestAnimationFrame`.
- Trocas rápidas cancelam uma renderização anterior que ainda não começou.
- Páginas ocultas usam `content-visibility`, reduzindo o trabalho de layout do navegador.
- A consulta de manutenção na navegação possui intervalo mínimo de 15 segundos; o realtime e o heartbeat continuam ativos.

## Fluxo empresarial

Ao confirmar uma venda originada ou não do CRM, uma única confirmação no servidor atualiza:

1. oportunidade do CRM e etapa ganha;
2. ranking de vendas;
3. venda e parcelas em Contas a Receber;
4. custos previstos em Contas a Pagar;
5. projeto e centro de custo;
6. protocolo inicial de homologação;
7. serviço de instalação pendente.

O estoque não é baixado automaticamente sem seleção de materiais, e nenhuma nota fiscal é emitida sem confirmação humana. Os registros ficam vinculados por `processId`, `saleId`, `opportunityId`, `projectId`, `protocolId` e `installationId`.
