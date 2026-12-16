# v2.5.2 — Configuração de propostas autoritativa

Correção baseada na versão enviada `lumeris-novo-main(7)`.

- Novo endpoint autenticado `/api/proposal-settings` fornece diretamente a configuração global do PostgreSQL.
- Toda oportunidade busca essa configuração ao abrir o modal.
- Antes de gerar PDF ou Excel, a configuração é buscada novamente e reaplicada.
- Alterações da administração são propagadas em realtime a propostas que estejam abertas.
- Mão de obra, material, custo extra padrão, imposto, comissão, margem e custos de deslocamento são tratados como parâmetros centrais.
- Usuários sem permissão gerencial não podem sobrescrever esses campos manualmente.
- O material é calculado por faixa usando quantidade de placas; se a quantidade estiver vazia, usa potência do sistema / potência da placa como fallback.
- Dados específicos da proposta (kit, distância, ajuste, dados do cliente e equipamentos) continuam pertencendo à oportunidade.
