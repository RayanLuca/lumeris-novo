# v2.5.1 — Padrões globais de proposta

A configuração salva pelo administrador no PostgreSQL é a fonte central dos parâmetros
gerenciais usados por todos os usuários.

Ao abrir uma oportunidade, a aplicação busca a configuração mais recente do servidor
e aplica os valores atuais ao gerador.

Campos sempre atualizados:
- mão de obra por placa;
- custo extra padrão;
- material por faixa de placas;
- imposto;
- comissão;
- margem mínima;
- custo variável por km;
- custo fixo de deslocamento.

O material é recalculado automaticamente quando a quantidade de placas muda.

Continuam específicos de cada proposta:
- fornecedor e valor do kit;
- distância;
- custo extra específico do projeto;
- ajuste sobre o sugerido.

O sincronismo CRM/realtime e a correção de record_conflict da v2.5.0 foram preservados.
