-- 008: segredos de integrações cifrados no PostgreSQL (fases 1 e 2,
-- 18/12/2026). Aditiva e idempotente, só no schema lumeris_v2
-- (search_path do runner em server/v2/core/database.js, que aplica
-- migrations/*.sql em ordem na inicialização). Nada destrutivo e nada
-- nas tabelas da Aplicação 1.
--
-- Por quê: na Vercel o disco é efêmero, então certificado/chave de
-- banco (Inter/Itaú) e o PFX fiscal A1 não podem viver só em arquivo
-- na pasta de dados. As colunas novas guardam o material CIFRADO
-- (AES-256-GCM via proteger() de server/v2/core/auth-util.js, chave
-- LUMERIS_CHAVE do ambiente — obrigatória na Vercel, Production e
-- Preview; sem ela nada é guardado). Nunca guardar PEM/PFX em claro
-- nestas colunas e nunca devolver o conteúdo em resposta de API
-- (só metadados: tem_certificado/titular/valido_ate).
--
--   banco_api.cert_cifrado / chave_cifrada   -> par PEM do Inter
--   banco_cred.cert_cifrado / chave_cifrada  -> par PEM do Itaú
--   fiscal_certificados.pfx_cifrado          -> PFX A1 (fase 2)
--
-- pfx_path continua existindo como marcador/metadado compatível:
-- 'postgres-cifrado' quando o material está nas colunas cifradas, ou
-- o caminho do arquivo local em instalações fora da Vercel (fallback
-- de leitura de credenciais antigas só com arquivo).
ALTER TABLE banco_api ADD COLUMN IF NOT EXISTS cert_cifrado text;
ALTER TABLE banco_api ADD COLUMN IF NOT EXISTS chave_cifrada text;
ALTER TABLE banco_cred ADD COLUMN IF NOT EXISTS cert_cifrado text;
ALTER TABLE banco_cred ADD COLUMN IF NOT EXISTS chave_cifrada text;
ALTER TABLE fiscal_certificados ADD COLUMN IF NOT EXISTS pfx_cifrado text;
