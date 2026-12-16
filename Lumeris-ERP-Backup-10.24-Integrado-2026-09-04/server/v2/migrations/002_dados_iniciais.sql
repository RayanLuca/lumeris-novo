-- Adaptado da migração Flyway V2 da Aplicação 3 (Java). Aplicada uma única vez pelo runner (schema_migrations).


INSERT INTO acesso_perfis (id, nome, abas, abas_ver, funcoes, atualizado) VALUES (1, 'Vendedor', '["crm", "vendas", "precificacao", "clientes", "avisos"]', '[]', '[]', '2026-12-09T16:54:05');
INSERT INTO acesso_perfis (id, nome, abas, abas_ver, funcoes, atualizado) VALUES (2, 'Financeiro', '["pagar", "receber", "conciliacao", "extrato", "custos", "fluxo", "instalacao", "manutencao", "continua", "seguro", "monitoramento", "projeto360", "financeiro", "clientes", "fiscal_recebidas", "avisos"]', '[]', '[]', '2026-12-09T16:54:05');
INSERT INTO acesso_perfis (id, nome, abas, abas_ver, funcoes, atualizado) VALUES (3, 'Almoxarifado', '["estoque", "entregas", "campo", "obras", "avisos"]', '[]', '[]', '2026-12-09T16:54:05');
INSERT INTO acesso_perfis (id, nome, abas, abas_ver, funcoes, atualizado) VALUES (4, 'Projetos e obras', '["obras", "protocolos", "instalacoes", "entregas", "campo", "projeto360", "avisos"]', '["projeto360"]', '[]', '2026-12-09T16:54:05');
INSERT INTO acesso_perfis (id, nome, abas, abas_ver, funcoes, atualizado) VALUES (5, 'RH', '["rh", "presenca", "folha", "avisos"]', '[]', '["ver_salarios"]', '2026-12-09T16:54:05');

INSERT INTO agenda_itens (id, titulo, descricao, categoria, rec, data, dia, modo, ajuste, inicio, fim, responsavel, tela, ativo, criado_em, dono_id, bloqueio, hora_ini, hora_fim, ate_data) VALUES (1, 'Entram em vigor as Regras comerciais 2026', 'A partir de 01/12/2026 o sistema passa a usar "Regras comerciais 2026" no Comercial (Orçado × Realizado) e na DRE.
Meta individual do mês: R$ 200.000,00. Meta da equipe: sem meta.
Decêndio: R$ 400,00 com venda de R$ 67.000,00 ou mais.
Mês: 0,5% com a meta batida; 0,25% a partir de 80% da meta.
Trimestre 0,4%, semestre 0,3%, ano 0,2% com a meta batida.
Comissão de quem não está na lista: 4%.
GILBERTO ALVES: comissão 4%, bônus pela meta individual.
MARCIO ALEXANDRE PIRES PASSOS: comissão 4%, bônus pela meta individual.
Victor Hugo: comissão 4%, bônus pela meta individual.
Pedro Rosso: comissão 0%, sem bônus.
Eduardo: comissão 4%, sem bônus, sem meta individual.', 'Gestão', 'unica', '2026-12-01', NULL, 'dia', 'manter', NULL, NULL, NULL, 'comercial', 1, '2026-12-09 16:54:06', NULL, 0, NULL, NULL, NULL);
INSERT INTO agenda_itens (id, titulo, descricao, categoria, rec, data, dia, modo, ajuste, inicio, fim, responsavel, tela, ativo, criado_em, dono_id, bloqueio, hora_ini, hora_fim, ate_data) VALUES (2, 'Entram em vigor as Regras comerciais 2027', 'A partir de 01/01/2027 o sistema passa a usar "Regras comerciais 2027" no Comercial (Orçado × Realizado) e na DRE.
Meta individual do mês: R$ 200.000,00. Meta da equipe: R$ 600.000,00.
Decêndio: R$ 400,00 com venda de R$ 67.000,00 ou mais.
Mês: 0,5% com a meta batida; 0,25% a partir de 80% da meta.
Trimestre 0,4%, semestre 0,3%, ano 0,2% com a meta batida.
Comissão de quem não está na lista: 4%.
GILBERTO ALVES: comissão 4%, bônus pela meta individual.
MARCIO ALEXANDRE PIRES PASSOS: comissão 4%, bônus pela meta individual.
Victor Hugo: comissão 4%, bônus pela meta individual.
Pedro Rosso: comissão 0%, bônus pela meta da equipe.
Eduardo: comissão 4%, sem bônus, sem meta individual.', 'Gestão', 'unica', '2027-01-01', NULL, 'dia', 'manter', NULL, NULL, NULL, 'comercial', 1, '2026-12-09 16:54:06', NULL, 0, NULL, NULL, NULL);

INSERT INTO categorias (nome, codigo) VALUES ('Combustíveis', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('Combustiveis - TICKET LOG', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('Compra', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('COMPRA PONTO NOVO ESTOQUE', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('Copa e Cozinha', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('Correios', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('Descontos incondicionais obtidos', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('DESPESAS ADMINISTRATIVAS', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('DESPESAS COM CARTAO', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('DESPESAS COMERCIAIS- FERRAMENTAS DE TRABALHO', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('DEVOLUÇÃO DE PAGAMENTO', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('EPI', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('Estoque', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('Férias', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('Honorários (outros)', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('Manutenção de Veículos', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('MATERIAL DE CONSUMO (TIPO BATERIAS/FONTES ...)', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('MATERIAL DE USO E CONSUMO', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('MONITORAMENTO', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('Pedágios', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('Receitas de Serviços', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('Receitas de Vendas', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('RECEITAS DIVERSAS', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('Reembolso', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('Retenção - Darf 1708 - IRRF', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('SALARIOS - COOPERADOS ADM', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('SEGURO - VENDA (custo)', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('SEGURO - VENDAS (receita)', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('Serviços Contratados', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('Transitória', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('Transitória Saída', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('Transporte Urbano (táxi, Uber)', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('Uniformes', NULL);
INSERT INTO categorias (nome, codigo) VALUES ('KIT Fotovoltaico', 14);
INSERT INTO categorias (nome, codigo) VALUES ('Materiais Aplicados na Prestação de Serviços', 15);
INSERT INTO categorias (nome, codigo) VALUES ('Fretes pagos', 19);
INSERT INTO categorias (nome, codigo) VALUES ('Honorários - Instaladores Terceirizados', 20);
INSERT INTO categorias (nome, codigo) VALUES ('CREA / ART / Taxas Técnicas', 21);
INSERT INTO categorias (nome, codigo) VALUES ('Comissões de Vendedores', 28);
INSERT INTO categorias (nome, codigo) VALUES ('Marketing e Publicidade', 29);
INSERT INTO categorias (nome, codigo) VALUES ('ISS sobre Faturamento', 9);
INSERT INTO categorias (nome, codigo) VALUES ('Aluguel', 36);
INSERT INTO categorias (nome, codigo) VALUES ('Energia Elétrica', 37);
INSERT INTO categorias (nome, codigo) VALUES ('Telefonia e Internet', 37);
INSERT INTO categorias (nome, codigo) VALUES ('Telefonia Móvel', 37);
INSERT INTO categorias (nome, codigo) VALUES ('Seguros de Veículos', 40);
INSERT INTO categorias (nome, codigo) VALUES ('Materiais de Escritório', 41);
INSERT INTO categorias (nome, codigo) VALUES ('Água e Saneamento', 48);
INSERT INTO categorias (nome, codigo) VALUES ('Tarifas Bancárias', 57);

INSERT INTO comercial_regras (id, nome, inicio, dados, agenda_id, criado_em, alterado_em) VALUES (1, 'Regras comerciais 2026', '2026-12-01', '{"comissao_padrao": 0.04, "meta_individual": 200000.0, "meta_equipe": null, "decendio_valor": 400.0, "decendio_minimo": 67000.0, "mensal_pct": 0.005, "mensal_faixa_min": 0.8, "mensal_faixa_pct": 0.0025, "trimestre_pct": 0.004, "semestre_pct": 0.003, "anual_pct": 0.002, "pessoas": [{"nome": "GILBERTO ALVES", "comissao": 0.04, "bonus": "individual", "meta": true}, {"nome": "MARCIO ALEXANDRE PIRES PASSOS", "comissao": 0.04, "bonus": "individual", "meta": true}, {"nome": "Victor Hugo", "comissao": 0.04, "bonus": "individual", "meta": true}, {"nome": "Pedro Rosso", "comissao": 0.0, "bonus": "nenhum", "meta": true}, {"nome": "Eduardo", "comissao": 0.04, "bonus": "nenhum", "meta": false}]}', 1, '2026-12-09 16:54:06', '2026-12-09 16:54:06');
INSERT INTO comercial_regras (id, nome, inicio, dados, agenda_id, criado_em, alterado_em) VALUES (2, 'Regras comerciais 2027', '2027-01-01', '{"comissao_padrao": 0.04, "meta_individual": 200000.0, "meta_equipe": 600000.0, "decendio_valor": 400.0, "decendio_minimo": 67000.0, "mensal_pct": 0.005, "mensal_faixa_min": 0.8, "mensal_faixa_pct": 0.0025, "trimestre_pct": 0.004, "semestre_pct": 0.003, "anual_pct": 0.002, "pessoas": [{"nome": "GILBERTO ALVES", "comissao": 0.04, "bonus": "individual", "meta": true}, {"nome": "MARCIO ALEXANDRE PIRES PASSOS", "comissao": 0.04, "bonus": "individual", "meta": true}, {"nome": "Victor Hugo", "comissao": 0.04, "bonus": "individual", "meta": true}, {"nome": "Pedro Rosso", "comissao": 0.0, "bonus": "equipe", "meta": true}, {"nome": "Eduardo", "comissao": 0.04, "bonus": "nenhum", "meta": false}]}', 2, '2026-12-09 16:54:06', '2026-12-09 16:54:06');

INSERT INTO contas_fin (id, nome, tipo, banco, empresa, saldo_inicial, ativa, config, ordem) VALUES (1, 'Caixa físico', 'Caixa', 'Caixa', 'ILUMINAR', 0, 1, NULL, 0);
INSERT INTO contas_fin (id, nome, tipo, banco, empresa, saldo_inicial, ativa, config, ordem) VALUES (2, 'Banco Inter Iluminar', 'Conta corrente', 'Inter', 'ILUMINAR', 0, 1, NULL, 1);
INSERT INTO contas_fin (id, nome, tipo, banco, empresa, saldo_inicial, ativa, config, ordem) VALUES (3, 'Banco Inter Lumeris', 'Conta corrente', 'Inter', 'LUMERIS', 0, 1, NULL, 2);
INSERT INTO contas_fin (id, nome, tipo, banco, empresa, saldo_inicial, ativa, config, ordem) VALUES (4, 'Santander Iluminar', 'Conta corrente', 'Santander', 'ILUMINAR', 0, 1, NULL, 3);
INSERT INTO contas_fin (id, nome, tipo, banco, empresa, saldo_inicial, ativa, config, ordem) VALUES (5, 'Santander Lumeris', 'Conta corrente', 'Santander', 'LUMERIS', 0, 1, NULL, 4);

INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (1, 10, 40, 'HDI SEGUROS - PALIO', 'ILUMINAR', '03', NULL, NULL, '7/10', '2026-11', 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (2, 20, 40, 'HDI SEGUROS - STRADA /ETIOS SD', 'ILUMINAR', '03', NULL, NULL, '10/10', '2026-11', 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (3, 30, 29, 'FACEBK', 'ILUMINAR', '03', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (4, 40, 38, 'google one', 'ILUMINAR', '03', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (5, 50, 38, 'ebn Canva', 'ILUMINAR', '03', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (6, 60, 38, 'Vercel mkt neon', 'ILUMINAR', '03', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (7, 70, 57, 'iof despesa', 'ILUMINAR', '03', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (8, 80, 47, 'MABMED 1 X 3 clinica medicina do trabalho', 'ILUMINAR', '05', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (9, 90, 34, 'Salários - CLT (ADMINISTRATIVO)', 'ILUMINAR', '05', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (10, 100, 30, 'Salários - CLT (VENDEDOR)', 'ILUMINAR', '05', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (11, 110, 26, 'Salários - CLT (COORDENADOR DE OBRAS)', 'ILUMINAR', '05', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (12, 120, 43, 'VALE TRANSPORTE', 'ILUMINAR', '05', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (13, 130, 25, 'Salario COOPERATIVA(AUXILIAR OBRA) PJ', 'ILUMINAR', '05', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (14, 140, 25, 'Salario COOPERATIVA(AUXILIAR OBRA) PJ', 'ILUMINAR', '05', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (15, 150, 42, 'Salario COOPERATIVA(ALMOXARIFADO) PJ', 'ILUMINAR', '05', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (16, 160, 30, 'Salario COOPERATIVA(VENDEDOR) PJ', 'ILUMINAR', '05', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (17, 170, 25, 'Salario COOPERATIVA (ENGENHEIRO) PJ', 'ILUMINAR', '05', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (18, 180, 42, 'Taxa Salários - Cooperativa', 'ILUMINAR', '05', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (19, 190, 36, 'Aluguel Escritório', 'ILUMINAR', '05', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (20, 200, 42, 'Salario ADM(Financeiro) PJ', 'ILUMINAR', '05', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (21, 210, 46, 'ESTAGIÁRIO', 'ILUMINAR', '05', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (23, 230, 57, 'Banco do Brasil', 'ILUMINAR', '05', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (24, 240, 57, 'Santander', 'ILUMINAR', '08', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (25, 250, 23, 'Combustivel Ticket solucoes', 'ILUMINAR', '09', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (26, 260, 38, 'Pampulha Energia(Solarvielw)', 'ILUMINAR', '09', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (27, 270, 4, 'energia compartilhada', 'ILUMINAR', '10', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (28, 280, 36, 'Aluguel Estoque(Lava rapido)', 'ILUMINAR', '10', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (29, 290, 50, 'Compra ponto -Estoque novo(Robson) 8x16', 'ILUMINAR', '10', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (30, 300, 9, 'ISS Iluminar', 'ILUMINAR', '10', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (31, 310, 23, 'Rastreadores (LOGSAT)', 'ILUMINAR', '10', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (32, 320, 47, 'Sindicato  Engenesc', 'LUMERIS', '10', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (33, 330, 37, 'Internet (DEB AUT)', 'ILUMINAR', '10', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (34, 340, 39, 'Escritório Contabil ILUMINAR', 'ILUMINAR', '10', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (35, 350, 39, 'Escritório Contabil ENGENESC', 'LUMERIS', '10', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (36, 360, 30, 'Vale- AD. SALARIO ENGENESC (Comercial)', 'LUMERIS', '15', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (37, 370, 34, 'Vale- AD. SALARIO ENGENESC (ADM)', 'LUMERIS', '15', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (38, 380, 26, 'Vale- AD. SALARIO ENGENESC (coordenador)', 'LUMERIS', '15', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (39, 390, 23, 'Pedágios', 'ILUMINAR', '15', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (40, 400, 44, 'FGTS LUMERIS', 'LUMERIS', '20', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (41, 410, 45, 'INSS -DARF LUMERIS', 'LUMERIS', '20', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (42, 420, 10, 'DAS LUMERIS', 'LUMERIS', '20', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (43, 430, 38, 'IPPF- Plataforma  Assinaturas', 'ILUMINAR', '21', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (44, 440, 37, 'CPFL - Energia (DEB. AUT)', 'ILUMINAR', '21', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (45, 450, 23, 'Ticket Log', 'ILUMINAR', '23', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (46, 460, 48, 'Água  Escritorio (SANTANDER)', 'ILUMINAR', '26', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (47, 470, 48, 'Água  Estoque novo (SANTANDER)', 'ILUMINAR', '26', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (48, 480, 40, 'Seguro de vida LUMERIS', 'LUMERIS', '28', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (49, 490, 37, 'CPFL - Energia Escritório', 'ILUMINAR', '29', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (50, 500, 43, 'Cartão Flash - Cooperados', 'ILUMINAR', '30', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (51, 510, 23, 'Pedágios', 'ILUMINAR', '30', NULL, NULL, NULL, NULL, 1, NULL);
INSERT INTO custos_modelo (id, ordem, codigo, descricao, empresa, dia, fornecedor, conta_id, parcela, parcela_ref, ativo, observacao) VALUES (22, 220, 69, 'Pagamento 03 x 16 Marcelo Saldania', 'ILUMINAR', '05', NULL, NULL, NULL, NULL, 1, NULL);

INSERT INTO depara_extrato (id, palavra, categoria) VALUES (1, 'TARIFA', 'Tarifas Bancárias');
INSERT INTO depara_extrato (id, palavra, categoria) VALUES (2, 'PACOTE DE SERV', 'Tarifas Bancárias');

INSERT INTO empresas (nome, regime, estimar_pis_cofins, aliq_pis_cofins, aliq_simples) VALUES ('ILUMINAR', 'Lucro real', 1, 0.0925, NULL);
INSERT INTO empresas (nome, regime, estimar_pis_cofins, aliq_pis_cofins, aliq_simples) VALUES ('LUMERIS', 'Simples Nacional', 0, 0.0925, 0.08);

INSERT INTO estoque_centros (id, nome, codigo_dre, empresa, ativo) VALUES (1, 'Uniforme', 63, 'ILUMINAR', 1);
INSERT INTO estoque_centros (id, nome, codigo_dre, empresa, ativo) VALUES (2, 'EPI', 62, 'ILUMINAR', 1);
INSERT INTO estoque_centros (id, nome, codigo_dre, empresa, ativo) VALUES (3, 'Ferramentas', 23, 'ILUMINAR', 1);
INSERT INTO estoque_centros (id, nome, codigo_dre, empresa, ativo) VALUES (4, 'Venda de mercadorias (NF-e)', 15, 'ILUMINAR', 1);

INSERT INTO extrato_config (banco, primeira_linha, col_data, col_desc, col_desc2, col_valor, col_debito) VALUES ('ILUMINAR', 7, 1, 2, 3, 4, NULL);
INSERT INTO extrato_config (banco, primeira_linha, col_data, col_desc, col_desc2, col_valor, col_debito) VALUES ('LUMERIS', 2, 1, 2, NULL, 3, NULL);

INSERT INTO feriados (data, nome) VALUES ('2026-01-01', 'Confraternização Universal');
INSERT INTO feriados (data, nome) VALUES ('2026-02-16', 'Carnaval');
INSERT INTO feriados (data, nome) VALUES ('2026-02-17', 'Carnaval');
INSERT INTO feriados (data, nome) VALUES ('2026-04-03', 'Sexta-feira Santa');
INSERT INTO feriados (data, nome) VALUES ('2026-04-21', 'Tiradentes');
INSERT INTO feriados (data, nome) VALUES ('2026-05-01', 'Dia do Trabalho');
INSERT INTO feriados (data, nome) VALUES ('2026-06-04', 'Corpus Christi');
INSERT INTO feriados (data, nome) VALUES ('2026-08-15', 'Aniversário de Sorocaba / N. Sra. da Ponte');
INSERT INTO feriados (data, nome) VALUES ('2026-09-07', 'Independência');
INSERT INTO feriados (data, nome) VALUES ('2026-10-12', 'Nossa Senhora Aparecida');
INSERT INTO feriados (data, nome) VALUES ('2026-11-02', 'Finados');
INSERT INTO feriados (data, nome) VALUES ('2026-11-15', 'Proclamação da República');
INSERT INTO feriados (data, nome) VALUES ('2026-11-20', 'Consciência Negra');
INSERT INTO feriados (data, nome) VALUES ('2026-12-25', 'Natal');
INSERT INTO feriados (data, nome) VALUES ('2027-01-01', 'Confraternização Universal');
INSERT INTO feriados (data, nome) VALUES ('2027-02-08', 'Carnaval');
INSERT INTO feriados (data, nome) VALUES ('2027-02-09', 'Carnaval');
INSERT INTO feriados (data, nome) VALUES ('2027-03-26', 'Sexta-feira Santa');
INSERT INTO feriados (data, nome) VALUES ('2027-04-21', 'Tiradentes');
INSERT INTO feriados (data, nome) VALUES ('2027-05-01', 'Dia do Trabalho');
INSERT INTO feriados (data, nome) VALUES ('2027-05-27', 'Corpus Christi');
INSERT INTO feriados (data, nome) VALUES ('2027-08-15', 'Aniversário de Sorocaba / N. Sra. da Ponte');
INSERT INTO feriados (data, nome) VALUES ('2027-09-07', 'Independência');
INSERT INTO feriados (data, nome) VALUES ('2027-10-12', 'Nossa Senhora Aparecida');
INSERT INTO feriados (data, nome) VALUES ('2027-11-02', 'Finados');
INSERT INTO feriados (data, nome) VALUES ('2027-11-15', 'Proclamação da República');
INSERT INTO feriados (data, nome) VALUES ('2027-11-20', 'Consciência Negra');
INSERT INTO feriados (data, nome) VALUES ('2027-12-25', 'Natal');

INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('receita_bruta', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('receita_liquida', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('crescimento_rl', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('margem_bruta', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('ebitda', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('margem_ebitda', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('lucro_liquido', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('margem_liquida', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('cmv_rl', NULL, 'menor');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('comercial_rl', NULL, 'menor');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('adm_rl', NULL, 'menor');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('margem_contribuicao', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('custos_fixos', NULL, 'menor');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('ponto_equilibrio', NULL, 'menor');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('margem_seguranca', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('ticket_medio', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('receita_colaborador', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('bookings', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('backlog', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('leads', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('propostas', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('cac', NULL, 'menor');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('financiadas_pct', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('saldo_estoque', NULL, 'menor');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('giro_estoque', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('cobertura_estoque', NULL, 'menor');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('contas_receber', NULL, 'menor');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('dso', NULL, 'menor');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('inadimplencia', NULL, 'menor');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('pdd_pct', NULL, 'menor');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('resultado_fin_rl', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('ticket_venda', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('conv_proposta', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('conv_contrato', NULL, 'maior');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('compras_estoque', NULL, 'menor');
INSERT INTO kpi_metas (chave, meta, direcao) VALUES ('contas_pagar', NULL, 'menor');

INSERT INTO params (chave, valor) VALUES ('empresa', 'Grupo Iluminar / Lumeris');
INSERT INTO params (chave, valor) VALUES ('ano', '2026');
INSERT INTO params (chave, valor) VALUES ('mes_fechamento', '9');
INSERT INTO params (chave, valor) VALUES ('regime', 'Lucro real / Simples Nacional');
INSERT INTO params (chave, valor) VALUES ('margem_minima', '0.2');
INSERT INTO params (chave, valor) VALUES ('custo_interno_modulo', '0');
INSERT INTO params (chave, valor) VALUES ('estoque_inicial', '0');
INSERT INTO params (chave, valor) VALUES ('valor_modulo_terceirizado', '120');
INSERT INTO params (chave, valor) VALUES ('wp_modulo', '620');
INSERT INTO params (chave, valor) VALUES ('empresa_conta_azul', 'ILUMINAR');
INSERT INTO params (chave, valor) VALUES ('iss_aliquota', '0.05');
INSERT INTO params (chave, valor) VALUES ('colaboradores', '11');
INSERT INTO params (chave, valor) VALUES ('saldo_inicial_caixa', '0');
INSERT INTO params (chave, valor) VALUES ('tolerancia_dias', '3');
INSERT INTO params (chave, valor) VALUES ('empresa_padrao_abas', 'ILUMINAR');
INSERT INTO params (chave, valor) VALUES ('pis_cofins_modo', 'planilha');
INSERT INTO params (chave, valor) VALUES ('comissao_aliquota', '0.05');
INSERT INTO params (chave, valor) VALUES ('inadimplencia_dias', '30');
INSERT INTO params (chave, valor) VALUES ('pdd_dias', '90');
INSERT INTO params (chave, valor) VALUES ('folha_fgts_pct', '8');
INSERT INTO params (chave, valor) VALUES ('folha_jornada_horas', '8');
INSERT INTO params (chave, valor) VALUES ('folha_meio_periodo_horas', '4');
INSERT INTO params (chave, valor) VALUES ('folha_horas_mes', '220');
INSERT INTO params (chave, valor) VALUES ('folha_tolerancia_atraso_min', '10');
INSERT INTO params (chave, valor) VALUES ('folha_adicional_extra_pct', '50');
INSERT INTO params (chave, valor) VALUES ('folha_adicional_domingo_pct', '100');
INSERT INTO params (chave, valor) VALUES ('folha_adicional_extra_clt_pct', '60');
INSERT INTO params (chave, valor) VALUES ('folha_inss_iluminar_pct', '0');
INSERT INTO params (chave, valor) VALUES ('folha_inss_lumeris_pct', '0');
INSERT INTO params (chave, valor) VALUES ('folha_provisoes', '1');
INSERT INTO params (chave, valor) VALUES ('folha_dia_adiantamento', '15');
INSERT INTO params (chave, valor) VALUES ('folha_dia_saldo', '5');
INSERT INTO params (chave, valor) VALUES ('folha_dia_util_salario', '5');
INSERT INTO params (chave, valor) VALUES ('folha_dia_fechamento_flash', '25');
INSERT INTO params (chave, valor) VALUES ('folha_dia_cooperados', '5');
INSERT INTO params (chave, valor) VALUES ('folha_dia_encargos', '20');
INSERT INTO params (chave, valor) VALUES ('saldo_inicial_iluminar', '0');
INSERT INTO params (chave, valor) VALUES ('saldo_inicial_lumeris', '0');
INSERT INTO params (chave, valor) VALUES ('auto_seguradora', '0');
INSERT INTO params (chave, valor) VALUES ('impostos_reais_desde', '2026-12-01');
INSERT INTO params (chave, valor) VALUES ('vendedores', 'Victor Hugo
Pedro Rosso
Eduardo
Gilberto Alves');
INSERT INTO params (chave, valor) VALUES ('fluxo_reserva_meses', '1');
INSERT INTO params (chave, valor) VALUES ('meta_vendas_mes', '500000');
INSERT INTO params (chave, valor) VALUES ('bonus_decendio_valor', '400');
INSERT INTO params (chave, valor) VALUES ('bonus_mensal_pct', '0.005');
INSERT INTO params (chave, valor) VALUES ('bonus_trimestre_pct', '0.004');
INSERT INTO params (chave, valor) VALUES ('bonus_semestre_pct', '0.003');
INSERT INTO params (chave, valor) VALUES ('bonus_anual_pct', '0.002');
INSERT INTO params (chave, valor) VALUES ('bonus_parcial_minimo', '0.8');
INSERT INTO params (chave, valor) VALUES ('bonus_parcial_fator', '0.5');
INSERT INTO params (chave, valor) VALUES ('vendedores_sem_bonus', 'Eduardo');
INSERT INTO params (chave, valor) VALUES ('lr_depreciacao_mensal', '4568.19');
INSERT INTO params (chave, valor) VALUES ('auto_kit', '1');
INSERT INTO params (chave, valor) VALUES ('auto_comissao', '1');
INSERT INTO params (chave, valor) VALUES ('auto_iss', '1');
INSERT INTO params (chave, valor) VALUES ('schema_v2', '1');
INSERT INTO params (chave, valor) VALUES ('bonus_semente_v1', '1');
INSERT INTO params (chave, valor) VALUES ('subcategorias_v1', '1');
INSERT INTO params (chave, valor) VALUES ('vinculo_clientes_v1', '1');
INSERT INTO params (chave, valor) VALUES ('lr_prejuizo_saldo', '32356.38');
INSERT INTO params (chave, valor) VALUES ('lr_prejuizo_desde', '2026-11');
INSERT INTO params (chave, valor) VALUES ('prejuizo_contador_2611', '1');
INSERT INTO params (chave, valor) VALUES ('vendedores_rh_v1', '1');
INSERT INTO params (chave, valor) VALUES ('modelo_custos_semeado', '1');
INSERT INTO params (chave, valor) VALUES ('modelo_inicio', '2026-12');
INSERT INTO params (chave, valor) VALUES ('participacao_fora_dre_v1', '1');
INSERT INTO params (chave, valor) VALUES ('regras_comerciais_v1', '1');
INSERT INTO params (chave, valor) VALUES ('schema_v3', '1');
INSERT INTO params (chave, valor) VALUES ('schema_invest_transf', '1');
INSERT INTO params (chave, valor) VALUES ('schema_v4_forma_pagto', '1');
INSERT INTO params (chave, valor) VALUES ('schema_v5_vigencia', '1');

INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (1, 'Receita bruta', 'Projetos Instalação', 'Receita');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (2, 'Receita bruta', 'Projetos Manutenção', 'Receita');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (3, 'Receita bruta', 'Manutenção Preventiva', 'Receita');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (4, 'Receita bruta', 'Energia / assinatura (GD compartilhada)', 'Receita');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (5, 'Receita bruta', 'Monitoramento', 'Receita');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (6, 'Receita bruta', 'Seguros – valor cobrado do cliente', 'Receita');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (7, 'Deduções da receita', 'ICMS sobre vendas', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (8, 'Deduções da receita', 'PIS e COFINS', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (9, 'Deduções da receita', 'ISS sobre serviços', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (10, 'Deduções da receita', 'Simples Nacional (DAS)', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (11, 'Deduções da receita', 'Devoluções e cancelamentos', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (12, 'Deduções da receita', 'Descontos incondicionais concedidos', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (13, 'Deduções da receita', 'Demais taxas', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (14, 'CMV – equipamentos e materiais', 'Kits Módulos fotovoltaicos', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (15, 'CMV – equipamentos e materiais', 'Estoque', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (16, 'CMV – equipamentos e materiais', 'Material externo', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (17, 'CMV – equipamentos e materiais', 'Cabos, string box e proteções elétricas', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (18, 'CMV – equipamentos e materiais', 'Baterias e armazenamento (BESS)', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (19, 'CMV – equipamentos e materiais', 'Fretes e logística de equipamentos', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (20, 'Custos de instalação e serviços', 'Instaladores terceirizados', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (21, 'Custos de instalação e serviços', 'Projeto de engenharia e ART', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (22, 'Custos de instalação e serviços', 'Taxas e vistorias da concessionária', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (23, 'Custos de instalação e serviços', 'Veículos, combustível e ferramentas de obra', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (24, 'Custos de instalação e serviços', 'Garantia e pós-venda', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (25, 'Custos de instalação e serviços', 'Salários – cooperados (PJ) instalação', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (26, 'Custos de instalação e serviços', 'Salários – instalação (CLT)', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (27, 'Custos de instalação e serviços', 'Seguros – custo pago à seguradora', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (28, 'Despesas comerciais', 'Comissões de vendas', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (29, 'Despesas comerciais', 'Marketing e mídia paga', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (30, 'Despesas comerciais', 'Salários – equipe comercial', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (31, 'Despesas comerciais', 'Comissões de financiadoras e subsídio', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (32, 'Despesas comerciais', 'Viagens e representação comercial', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (33, 'Despesas comerciais', 'Inadimplência / PDD', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (34, 'Despesas administrativas', 'Salários – administrativo', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (35, 'Despesas administrativas', 'Pró-labore', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (36, 'Despesas administrativas', 'Aluguel, condomínio e IPTU', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (37, 'Despesas administrativas', 'Energia, internet e telefonia', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (38, 'Despesas administrativas', 'Softwares e sistemas', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (39, 'Despesas administrativas', 'Contabilidade, jurídico e consultorias', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (40, 'Despesas administrativas', 'Seguros (equipamentos, frota, obra)', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (41, 'Despesas administrativas', 'Material de escritório e outras despesas', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (42, 'Despesas administrativas', 'Cooperados (PJ) – administrativo e taxa', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (43, 'Despesas administrativas', 'Benefícios (VT, Flash, adiantamentos)', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (44, 'Despesas administrativas', 'FGTS', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (45, 'Despesas administrativas', 'INSS', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (46, 'Despesas administrativas', 'Estágio', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (47, 'Despesas administrativas', 'Sindicato e outros de pessoal', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (48, 'Despesas administrativas', 'Água, limpeza e manutenção predial', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (49, 'Outras receitas e despesas operacionais', 'Outras receitas operacionais', 'Outras');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (50, 'Outras receitas e despesas operacionais', 'Outras despesas operacionais', 'Outras');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (51, 'Outras receitas e despesas operacionais', 'Despesa intragrupo Iluminar/Lumeris (eliminada no Total)', 'Outras');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (52, 'Outras receitas e despesas operacionais', 'Receita intragrupo Iluminar/Lumeris (eliminada no Total)', 'Outras');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (53, 'Resultado financeiro', 'Rendimentos de aplicações financeiras', 'Financeiro');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (54, 'Resultado financeiro', 'Juros recebidos e descontos obtidos', 'Financeiro');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (55, 'Resultado financeiro', 'Variação cambial ativa', 'Financeiro');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (56, 'Resultado financeiro', 'Juros sobre empréstimos e financiamentos', 'Financeiro');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (57, 'Resultado financeiro', 'Tarifas bancárias e IOF', 'Financeiro');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (58, 'Resultado financeiro', 'Variação cambial passiva', 'Financeiro');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (59, 'Resultado financeiro', 'Custo de antecipação de recebíveis', 'Financeiro');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (60, 'Impostos sobre o lucro', 'IRPJ', 'Imposto s/ lucro');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (61, 'Impostos sobre o lucro', 'CSLL', 'Imposto s/ lucro');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (62, 'Custos de instalação e serviços', 'EPI e segurança do trabalho', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (63, 'Despesas administrativas', 'Uniformes', 'Fixo');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (64, 'Receita bruta', 'Venda de mercadorias (NF-e)', 'Receita');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (65, 'Despesas administrativas', 'Rescisões trabalhistas', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (66, 'Deduções da receita', 'CBS (reforma tributária, a partir de 2027)', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (67, 'Deduções da receita', 'IBS (reforma tributária, a partir de 2027)', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (68, 'CMV – equipamentos e materiais', 'Promoção de vendas (repasse do kit)', 'Outras');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (69, 'Fora do resultado (só caixa)', 'Compra de participação societária (só caixa)', 'Fora da DRE');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (70, 'Despesas comerciais', 'Bonificação da equipe comercial', 'Variável');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (71, 'Fora do resultado (só caixa)', 'Dívidas – parcelas de empréstimos, financiamentos e parcelamentos', 'Fora da DRE');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (72, 'Fora do resultado (só caixa)', 'Investimentos – equipamentos, veículos e obras', 'Fora da DRE');
INSERT INTO plano_contas (codigo, grupo, nome, natureza) VALUES (73, 'Custos de instalação e serviços', 'Bonificação da equipe de instalação', 'Variável');

INSERT INTO protocolo_listas (id, lista, nome) VALUES (1, 'tipo', 'Consulta de viabilidade');
INSERT INTO protocolo_listas (id, lista, nome) VALUES (2, 'tipo', 'Homologação');
INSERT INTO protocolo_listas (id, lista, nome) VALUES (3, 'tipo', 'Troca de medidor');
INSERT INTO protocolo_listas (id, lista, nome) VALUES (4, 'tipo', 'Troca de titularidade');
INSERT INTO protocolo_listas (id, lista, nome) VALUES (5, 'tipo', 'Ligação nova');
INSERT INTO protocolo_listas (id, lista, nome) VALUES (6, 'tipo', 'Aumento de carga');
INSERT INTO protocolo_listas (id, lista, nome) VALUES (7, 'tipo', 'Alteração de demanda');
INSERT INTO protocolo_listas (id, lista, nome) VALUES (8, 'tipo', 'ART');
INSERT INTO protocolo_listas (id, lista, nome) VALUES (9, 'tipo', 'Prefeitura');
INSERT INTO protocolo_listas (id, lista, nome) VALUES (10, 'tipo', 'Outro');
INSERT INTO protocolo_listas (id, lista, nome) VALUES (11, 'concessionaria', 'CPFL Piratininga');
INSERT INTO protocolo_listas (id, lista, nome) VALUES (12, 'concessionaria', 'CPFL Paulista');
INSERT INTO protocolo_listas (id, lista, nome) VALUES (13, 'concessionaria', 'Elektro (Neoenergia)');
INSERT INTO protocolo_listas (id, lista, nome) VALUES (14, 'concessionaria', 'Enel SP');

SELECT pg_catalog.setval('acesso_perfis_id_seq', 5, true);

SELECT pg_catalog.setval('acesso_usuarios_id_seq', 1, false);

SELECT pg_catalog.setval('agenda_itens_id_seq', 2, true);

SELECT pg_catalog.setval('agenda_rotinas_id_seq', 1, false);

SELECT pg_catalog.setval('avisos_id_seq', 1, false);

SELECT pg_catalog.setval('banco_api_conta_id_seq', 1, false);

SELECT pg_catalog.setval('banco_boletos_id_seq', 1, false);

SELECT pg_catalog.setval('banco_cobranca_conta_id_seq', 1, false);

SELECT pg_catalog.setval('bonus_participantes_id_seq', 1, false);

SELECT pg_catalog.setval('bonus_valores_id_seq', 1, false);

SELECT pg_catalog.setval('campo_config_id_seq', 1, false);

SELECT pg_catalog.setval('campo_pessoas_id_seq', 1, false);

SELECT pg_catalog.setval('comercial_regras_id_seq', 2, true);

SELECT pg_catalog.setval('conc_link_id_seq', 1, false);

SELECT pg_catalog.setval('contas_ajustes_id_seq', 1, false);

SELECT pg_catalog.setval('contas_fin_id_seq', 5, true);

SELECT pg_catalog.setval('continua_id_seq', 1, false);

SELECT pg_catalog.setval('controller_analises_id_seq', 1, false);

SELECT pg_catalog.setval('crm_anexos_id_seq', 1, false);

SELECT pg_catalog.setval('crm_atividades_id_seq', 1, false);

SELECT pg_catalog.setval('crm_oportunidades_id_seq', 1, false);

SELECT pg_catalog.setval('custos_id_seq', 1, false);

SELECT pg_catalog.setval('custos_modelo_id_seq', 51, true);

SELECT pg_catalog.setval('depara_extrato_id_seq', 2, true);

SELECT pg_catalog.setval('entregas_tecnicas_id_seq', 1, false);

SELECT pg_catalog.setval('escala_id_seq', 1, false);

SELECT pg_catalog.setval('estoque_centros_id_seq', 4, true);

SELECT pg_catalog.setval('estoque_devolucoes_id_seq', 1, false);

SELECT pg_catalog.setval('estoque_entradas_id_seq', 1, false);

SELECT pg_catalog.setval('estoque_fornecedores_id_seq', 1, false);

SELECT pg_catalog.setval('estoque_itens_id_seq', 1, false);

SELECT pg_catalog.setval('estoque_liberacoes_id_seq', 1, false);

SELECT pg_catalog.setval('estoque_nf_id_seq', 1, false);

SELECT pg_catalog.setval('estoque_pedidos_id_seq', 1, false);

SELECT pg_catalog.setval('estoque_saidas_id_seq', 1, false);

SELECT pg_catalog.setval('extrato_import_id_seq', 1, false);

SELECT pg_catalog.setval('extrato_mov_id_seq', 1, false);

SELECT pg_catalog.setval('fiscal_eventos_id_seq', 1, false);

SELECT pg_catalog.setval('fiscal_modelos_id_seq', 1, false);

SELECT pg_catalog.setval('fiscal_notas_id_seq', 1, false);

SELECT pg_catalog.setval('fiscal_produtos_item_id_seq', 1, false);

SELECT pg_catalog.setval('fiscal_recebidas_id_seq', 1, false);

SELECT pg_catalog.setval('fiscal_regras_id_seq', 1, false);

SELECT pg_catalog.setval('fiscal_tomadores_id_seq', 1, false);

SELECT pg_catalog.setval('funcionarios_id_seq', 1, false);

SELECT pg_catalog.setval('instalacao_id_seq', 1, false);

SELECT pg_catalog.setval('lancamentos_id_seq', 1, false);

SELECT pg_catalog.setval('manutencao_id_seq', 1, false);

SELECT pg_catalog.setval('operacional_id_seq', 1, false);

SELECT pg_catalog.setval('plano_contas_codigo_seq', 1, false);

SELECT pg_catalog.setval('precificacoes_id_seq', 1, false);

SELECT pg_catalog.setval('preventiva_id_seq', 1, false);

SELECT pg_catalog.setval('projeto_detalhes_vinc_ref_seq', 1, false);

SELECT pg_catalog.setval('protocolo_listas_id_seq', 14, true);

SELECT pg_catalog.setval('protocolos_id_seq', 1, false);

SELECT pg_catalog.setval('ranking_tv_id_seq', 1, false);

SELECT pg_catalog.setval('rescisoes_id_seq', 1, false);

SELECT pg_catalog.setval('rh_avaliacoes_id_seq', 1, false);

SELECT pg_catalog.setval('rh_banco_horas_id_seq', 1, false);

SELECT pg_catalog.setval('rh_clima_id_seq', 1, false);

SELECT pg_catalog.setval('rh_clima_respostas_id_seq', 1, false);

SELECT pg_catalog.setval('rh_documentos_id_seq', 1, false);

SELECT pg_catalog.setval('rh_epi_id_seq', 1, false);

SELECT pg_catalog.setval('rh_ferias_id_seq', 1, false);

SELECT pg_catalog.setval('seguros_id_seq', 1, false);

SELECT pg_catalog.setval('servicos_id_seq', 1, false);

SELECT pg_catalog.setval('terc_empresas_id_seq', 1, false);

SELECT pg_catalog.setval('terceiros_id_seq', 1, false);

SELECT pg_catalog.setval('trilha_id_seq', 1, false);

SELECT pg_catalog.setval('vendas_id_seq', 1, false);


