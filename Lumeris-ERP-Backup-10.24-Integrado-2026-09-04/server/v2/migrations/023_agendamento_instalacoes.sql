-- 023: agendamento de serviços de instalação (30/12/2026, pedido do Rayan,
-- igual à aplicação antiga): um serviço pode ocupar vários dias da equipe.
-- datas_agendamento guarda a lista (JSON de AAAA-MM-DD, ordenada) e
-- data_prevista continua sendo o primeiro dia, para o resto do sistema
-- (lista, KPIs, TV Mês) seguir lendo o mesmo campo. obs_agendamento é a
-- observação do agendamento, separada da observação geral do serviço.
-- A certeza continua em data_certa: 1 = data confirmada (verde na TV),
-- 0 = data incerta / a confirmar (amarelo). Aditiva e idempotente,
-- compatível com o PostgreSQL antigo do GK2.
ALTER TABLE servicos ADD COLUMN IF NOT EXISTS datas_agendamento text;
ALTER TABLE servicos ADD COLUMN IF NOT EXISTS obs_agendamento text;
