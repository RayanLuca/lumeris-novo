# Integração de funcionalidades 10.21

Versão 5.1 criada pela fusão da aplicação `aplicacao-lumeris-10.21` com a base `Lumeris ERP Enterprise v5 - Dados Migrados 10.21`.

## Funcionalidades incorporadas da 10.21
- Tela React **Configuração de propostas** e acesso para administrador/gerente comercial.
- Persistência realtime de `proposalPricingConfig`.
- Padrões de mão de obra, custos extras, materiais por faixa, impostos, comissão, margem e deslocamento.
- Código, data, validade, cidade, endereço/local, entrada de serviço, latitude, escopo e itens não inclusos na proposta.
- Fator de geração, cálculo de potência recomendada e aplicação da média de consumo aos 12 meses.
- Potência do inversor, disponibilidade e dois itens/equipamentos adicionais.
- Custos variáveis/fixos de deslocamento e custo extra por projeto na precificação.
- KPIs de propostas geradas no dashboard, agrupados por responsável.
- Todos os IDs/controles presentes no HTML 10.21 agora possuem correspondente na interface React (diferença de IDs: 0).

## Funcionalidades Enterprise preservadas
- Node/Express + PostgreSQL.
- Socket.IO em tempo real entre usuários.
- Locks colaborativos/presença.
- Autenticação enterprise.
- Protocolos e instalações com fluxos atuais.
- Anexos do CRM.
- Geração Excel IE, IEP, IEV e MN.
- Dados já migrados do backup 10.21.

## Decisão de arquitetura
O polling legado de 30 segundos não foi reintroduzido. O Socket.IO da ERP v5 já substitui essa função com propagação mais rápida e sem consultas periódicas desnecessárias.

## Validação
- `node --check public/legacy/app.js`: OK.
- 21 testes automatizados do backend/contratos: 21 aprovados, 0 falhas.
- O build Vite não foi executado neste ambiente porque as dependências de frontend não puderam ser instaladas por completo; execute `npm install` e `npm run build` no ambiente de desenvolvimento/deploy.
