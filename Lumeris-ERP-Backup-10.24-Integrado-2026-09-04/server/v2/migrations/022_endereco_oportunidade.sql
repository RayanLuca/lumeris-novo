-- 022: endereço na oportunidade (30/12/2026, pedido do usuário). O CEP digitado em Dados preenche a rua,
-- que serve para a visita técnica e completa o cadastro do cliente quando ele está vazio.
ALTER TABLE crm_oportunidades ADD COLUMN IF NOT EXISTS cep text;
ALTER TABLE crm_oportunidades ADD COLUMN IF NOT EXISTS logradouro text;
ALTER TABLE crm_oportunidades ADD COLUMN IF NOT EXISTS endereco_numero text;
ALTER TABLE crm_oportunidades ADD COLUMN IF NOT EXISTS bairro text;
ALTER TABLE crm_oportunidades ADD COLUMN IF NOT EXISTS uf text;
