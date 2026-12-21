-- 009: contas bancárias iguais às do Financeiro do notebook (21/12/2026).
-- Aditiva e idempotente: só cria a conta que ainda não existe (pelo nome) e
-- só preenche o layout do extrato (config) de quem ainda não tem layout.
-- Nada é apagado nem sobrescrito.
--
-- Saldo inicial fica 0: os saldos e os extratos reais sobem depois, junto
-- com os outros dados reais. O config é só o layout do extrato (linha onde
-- começam os lançamentos e colunas de data, descrição e valor), igual ao
-- usado hoje no notebook; não tem senha nem chave.
--   Inter (CSV):       primeira linha 7, data 1, descrição 2, valor 3
--   Santander (xlsx):  primeira linha 4, data 1, descrição 2, valor 4
--   Itaú Lumeris:      primeira linha 11, data 1, descrição 2, valor 5

-- A sequência do id precisa estar à frente dos ids já gravados (o 002
-- inseriu ids fixos) para as contas novas não baterem num id existente.
SELECT setval('contas_fin_id_seq', GREATEST((SELECT COALESCE(max(id), 0) FROM contas_fin), 1), true);

INSERT INTO contas_fin (nome, tipo, banco, empresa, saldo_inicial, ativa, config, ordem)
SELECT v.nome, v.tipo, v.banco, v.empresa, 0, 1, v.config, v.ordem
FROM (VALUES
  ('Caixa físico', 'Caixa', 'Caixa', 'ILUMINAR', NULL, 0),
  ('Banco Inter Iluminar', 'Conta corrente', 'Inter', 'ILUMINAR', NULL, 1),
  ('Banco Inter Lumeris', 'Conta corrente', 'Inter', 'LUMERIS', NULL, 2),
  ('Santander Iluminar', 'Conta corrente', 'Santander', 'ILUMINAR', NULL, 3),
  ('Santander Lumeris', 'Conta corrente', 'Santander', 'LUMERIS', NULL, 4),
  ('Conta Max Santander Lumeris', 'Aplicação', 'Santander', 'LUMERIS', NULL, 5),
  ('Conta Max Santander Iluminar', 'Aplicação', 'Santander', 'ILUMINAR', NULL, 6),
  ('INTER CONSERVADOR FIRF CP ILUMINAR', 'Aplicação', 'INTER', 'ILUMINAR', NULL, 7),
  ('INTER CONSERVADOR FIRF CP LUMERIS', 'Aplicação', 'INTER', 'LUMERIS', NULL, 8),
  ('ITAÚ LUMERIS', 'Conta corrente', 'BANCO ITAÚ', 'LUMERIS', NULL, 9),
  ('ITAÚ ILUMINAR', 'Conta corrente', 'BANCO ITAÚ', 'ILUMINAR', NULL, 10),
  ('INVESTIMENTOS ITAÚ LUMERIS', 'Aplicação', 'BANCO ITAÚ', 'LUMERIS', NULL, 11)
) AS v(nome, tipo, banco, empresa, config, ordem)
WHERE NOT EXISTS (SELECT 1 FROM contas_fin c WHERE lower(c.nome) = lower(v.nome))
ORDER BY v.ordem;  -- na ordem do notebook: num banco novo os ids ficam iguais aos de lá

UPDATE contas_fin c SET config = v.config
FROM (VALUES
  ('Banco Inter Iluminar', '{"primeira_linha": 7, "col_data": 1, "col_desc": 2, "col_desc2": null, "col_valor": 3, "col_debito": null}'),
  ('Banco Inter Lumeris', '{"primeira_linha": 7, "col_data": 1, "col_desc": 2, "col_desc2": null, "col_valor": 3, "col_debito": null}'),
  ('Santander Iluminar', '{"primeira_linha": 4, "col_data": 1, "col_desc": 2, "col_desc2": null, "col_valor": 4, "col_debito": null}'),
  ('Santander Lumeris', '{"primeira_linha": 4, "col_data": 1, "col_desc": 2, "col_desc2": null, "col_valor": 4, "col_debito": null}'),
  ('ITAÚ LUMERIS', '{"primeira_linha": 11, "col_data": 1, "col_desc": 2, "col_desc2": null, "col_valor": 5, "col_debito": null}')
) AS v(nome, config)
WHERE lower(c.nome) = lower(v.nome) AND COALESCE(c.config, '') = '';
