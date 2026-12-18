# APIs dos bancos e certificados fiscais A1 — fases de 18/12/2026

Branch `apis-certificados`, a partir da `main` `725ef3a`. Nada aqui foi
promovido para produção, nenhum segredo real foi usado e nenhuma chamada
real a banco, SEFAZ ou prefeitura foi feita. Boleto real e emissão fiscal
continuam desativados até homologação aprovada pelo dono.

## O que foi feito

### Fase 1 — APIs dos bancos (Inter e Itaú)

- Migração aditiva `server/v2/migrations/008_segredos_integracoes.sql`:
  colunas `cert_cifrado`/`chave_cifrada` em `banco_api` e `banco_cred`, e
  `pfx_cifrado` em `fiscal_certificados` (compartilhada com a fase 2).
- Certificado e chave de banco (par PEM do Inter, certificado gerado do
  Itaú) passam a ficar **cifrados no PostgreSQL** (AES-256-GCM via
  `proteger()`/`LUMERIS_CHAVE`), o que funciona na Vercel, onde o disco é
  efêmero. Fora da Vercel, o par PEM local (0600) continua como fallback.
- Na Vercel, sem `LUMERIS_CHAVE` válida, cadastrar/usar segredo dá erro
  claro e **nada é guardado** — acabou a chave efêmera em `/tmp`.
- Respostas de API só devolvem metadados (`tem_segredo`,
  `tem_certificado`, `certificado_cifrado`, titular, validade); segredo,
  certificado e chave nunca voltam pela API nem vão para log.
- `LUMERIS_BANCO_SIMULADO=1` continua sendo trava total de rede.

### Fase 2 — Certificados fiscais A1 e SEFAZ/NFS-e (homologação)

- Upload e leitura de `.pfx`/`.p12` com `node-forge` (lê o PKCS#12 legado
  RC2/3DES comum no ICP-Brasil, que o OpenSSL 3 do Node recusa): valida
  senha, extrai titular, CNPJ (quando presente e com DV válido), emissor
  e validade. Senha errada, arquivo inválido ou sem chave privada (A3) =
  erro claro, nada guardado, estado anterior preservado.
- O A1 e a senha ficam **cifrados no PostgreSQL** (`pfx_cifrado` +
  `senha_cifrada`); a API só devolve metadados e situação
  (ok / vence logo / vencido). Certificado vencido é guardado e
  sinalizado, mas bloqueia o uso em integração. Remover apaga o segredo.
- Cliente SEFAZ com mTLS (certificado decifrado só em memória):
  status do serviço NF-e, consulta por chave e Distribuição DF-e, só em
  **homologação**; produção é recusada sem chamar a rede. NFS-e exige
  `url_base` de homologação configurada (Sorocaba/nacional) e testa o
  alcance mTLS — sem inventar prefeitura nem layout.
- Assinatura XML enveloped no perfil NF-e, conferível. Canonicalização
  ainda é mínima: falta o C14N completo antes de emitir de verdade.
- Flag `FISCAL_EMISSAO_ATIVA` desligada por padrão. Mesmo ligada, a
  emissão **não** está implementada/validada nesta versão: a flag é
  trava, não interruptor de emissor pronto.

## Passo do dono na Vercel: definir `LUMERIS_CHAVE`

Sem isso, nenhum segredo novo é guardado na Vercel. Faça você mesmo,
sem mandar o valor para ninguém (nem para o chat):

1. Gere um valor no seu computador:
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
2. Na Vercel, projeto `lumeris-novo` → Settings → Environment Variables,
   crie `LUMERIS_CHAVE` em **Production** com esse valor.
3. Gere **outro** valor e crie `LUMERIS_CHAVE` em **Preview** com ele
   (valores diferentes por ambiente; só use a mesma chave se Production
   e Preview compartilharem de propósito os mesmos segredos guardados).
4. Guarde os dois valores no cofre/gerenciador de senhas da empresa.
   **Não troque a chave depois** de cadastrar credencial ou certificado:
   trocar impede abrir os segredos guardados com a chave anterior.
5. Faça redeploy do ambiente alterado para a variável valer.

## Como cadastrar depois (pela tela, sem segredo no GitHub)

- **Banco Inter:** na tela de configurações do banco, por conta/empresa,
  informe Client ID e Client Secret e envie o par `.crt` + `.key` da
  aplicação Inter. Na Vercel, certificado antigo só em arquivo não é
  utilizável: recadastre uma vez para ele ficar cifrado no banco.
- **Banco Itaú:** gere a credencial pelo fluxo da tela (token provisório
  de uso único do Itaú). O sistema confere a `LUMERIS_CHAVE` antes de
  consumir o token, para não queimá-lo se não der para guardar.
- **Certificado A1:** na configuração fiscal de cada empresa
  (Iluminar e Lumeris), envie o `.pfx`/`.p12` e a senha. Confira
  titular, CNPJ e validade que a tela mostrar. Linha antiga só com
  metadados não ativa integração: reenvie o arquivo uma vez.

## Ordem de homologação (leitura primeiro)

1. Definir `LUMERIS_CHAVE` (acima) e promover esta branch só depois de
   revisar — promoção é decisão separada do dono.
2. Cadastrar credencial/certificado de **uma** conta/empresa.
3. Banco: manter `LUMERIS_BANCO_SIMULADO=1` até aprovar; depois, em
   ambiente de homologação, testar saldo e extrato (leitura). Boleto
   por último, com valor simbólico e cancelamento conferido.
4. Fiscal: ativar a integração SEFAZ em **homologação**, rodar status do
   serviço e Distribuição DF-e de verdade e conferir os retornos
   (endpoint/namespace podem precisar de ajuste na primeira vez).
   Emissão só depois de C14N completo, homologação aprovada e
   `FISCAL_EMISSAO_ATIVA` ligada de propósito.
5. Repetir por conta/empresa, uma de cada vez.

## Como desligar rápido

- Banco: voltar `LUMERIS_BANCO_SIMULADO=1` na Vercel e redeployar —
  nenhuma chamada externa acontece nesse modo.
- Fiscal: deixar `FISCAL_EMISSAO_ATIVA` vazia/desligada e desativar a
  integração na tela de configuração fiscal.
- Segredo vazado ou suspeito: revogar no banco/SEFAZ, remover o cadastro
  na tela (apaga o segredo guardado) e recadastrar com credencial nova.
  Trocar a `LUMERIS_CHAVE` sozinha **não** revoga nada e quebra a
  abertura dos segredos já guardados.

## Limites honestos desta entrega

- Homologação real (banco, SEFAZ, prefeitura) não foi exercitada: sem
  credencial/certificado real, endpoints e SOAP são constantes a
  conferir na primeira homologação.
- Emissão/cancelamento de NF-e e NFS-e não implementados; DF-e localiza
  documentos mas ainda não os importa automaticamente.
- A migração 008 é aditiva e idempotente, mas só roda de verdade no
  deploy que a promover; nos testes ela foi conferida por leitura e
  testes unitários, sem Postgres real.
