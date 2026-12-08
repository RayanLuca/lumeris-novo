# Remediação da auditoria — ERP Lumeris

**Data:** 24/09/2026  
**Base recebida:** `lumeris-novo-main(20260924-112009).zip`  
**Auditoria de referência:** v23.02, 23/09/2026.

## Resultado executivo

Esta revisão confrontou a base recebida com os achados da auditoria anterior e aplicou as correções que podem ser feitas com segurança no código sem migrar/destruir dados reais do PostgreSQL.

Principais resultados desta versão:

- removida a tela e o backend ativo da Conta Azul;
- unificadas as telas **Controle Financeiro** e **Custos do Projeto**;
- preservados os dados de custos, notas fiscais, saídas bancárias, detalhamento e cadastro de gasto;
- mantidos **Saldo bancário atual, Entradas, Saídas, A receber, A pagar e Caixa projetado**;
- mantidos os cards laterais de **Fluxo de caixa** e **Alertas financeiros**;
- removidos o card da Conta Azul e o card redundante **Orçamento x custo real por projeto**;
- introduzido **Mediator** no backend para os fluxos críticos entre CRM, Vendas e dados compartilhados;
- corrigida a divergência entre relatório por competência e por caixa;
- endurecida a autorização server-side já existente na base recebida;
- sessão web migrada para **cookie HttpOnly/Secure/SameSite**, sem JWT armazenado pelo JavaScript;
- Apps Script reduzido a um gateway autenticado somente para anexos do CRM/Drive;
- restauração de backup protegida com permissão de administrador, backup pré-restauração e rollback local se o COMMIT remoto falhar;
- implementados testes de regressão específicos para a remediação.

## 1. Tela financeira unificada

A navegação agora possui uma única entrada **Controle Financeiro e Custos**.

A tela reúne:

1. KPIs gerais: saldo bancário atual, entradas de caixa, saídas de caixa, a receber, a pagar e caixa projetado;
2. custos dos projetos com orçamento, custo realizado, NFs, compromissos em aberto e status de orçamento;
3. cards clicáveis dos projetos com detalhamento na própria tela;
4. gastos e movimentações do projeto;
5. notas fiscais e saídas bancárias vinculadas;
6. formulário de **Cadastrar gasto** vinculado ao projeto e ao A Pagar;
7. fluxo de caixa lateral;
8. alertas financeiros laterais;
9. tabela consolidada dos projetos em aberto.

Os filtros de projeto e situação de orçamento das duas antigas áreas foram sincronizados para evitar duas visões divergentes da mesma seleção.

## 2. Padrão Mediator

Foram criados:

- `server/core/mediator.js`
- `server/services/business-mediator.js`

O Mediator é usado hoje para:

- `sales.commit-flow`;
- `crm.change-stage`;
- `people.upsert`.

O fluxo de venda valida escopo, cliente, valor, data, processo e fechamento do total das parcelas antes de delegar a transação ao store. Isso reduz o acoplamento da rota HTTP com as regras de negócio e cria um ponto central para novos fluxos multi-módulo.

## 3. Situação dos achados da auditoria

| Achado | Estado nesta revisão | Ação |
|---|---|---|
| Leitura global sem autorização | ✅ Resolvido na base recebida e mantido | `/api/sync`, `/api/data` e rotas por recurso filtram por escopo/ator. |
| `sales/commit-flow` sem escopo | ✅ Resolvido e reforçado | Passou a ser coordenado pelo Mediator com validação de `vendas` e oportunidade do ator. |
| Dados operacionais publicados em `public/` | ✅ Resolvido na base recebida | Nenhum `*-data.js`, JSON operacional ou backup foi encontrado em `public/`; `.gitignore` bloqueia os padrões. |
| Apps Script expunha dados/operações | ✅ Resolvido nesta revisão | Script foi reduzido a gateway de Drive; exige segredo compartilhado e não aceita mais sincronização do ERP. |
| Restauração automática de backup no boot | ✅ Resolvido na base recebida | Inicialização não chama restauração embarcada. |
| SHA-256 simples para senha | ✅ Resolvido na base recebida | Migração automática para `scrypt` no próximo login. |
| JWT em `localStorage/sessionStorage` | ✅ Resolvido nesta revisão | JWT fica em cookie HttpOnly; o navegador mantém apenas um marcador sem credencial. |
| Cache do navegador em máquina compartilhada | ✅ Mitigado nesta revisão | Logout/401 limpam sessão e caches operacionais sensíveis. |
| DRE/resumo divergente entre caixa e competência | ✅ Resolvido nesta revisão | Resumo, DRE, listas e exportação usam a mesma base selecionada. |
| Estoque sem validação server-side negativa | ✅ Já corrigido na base recebida | Store rejeita quantidade/saldo/custo inválido e saldo negativo. |
| Importação abrangente de backup | ✅ Reforçado nesta revisão | Somente admin, confirmação explícita, backup pré-restauração, COMMIT confirmado e rollback local. |
| CSP/cabeçalhos | ✅ Já corrigido e reforçado | CSP, HSTS em produção, frame deny, nosniff; `connect-src` agora somente `'self'`. |
| Logs expõem stack em produção | ✅ Já corrigido | Produção retorna `requestId` e não expõe stack ao cliente. |
| Rate limit | 🟡 Parcial | Login/API possuem limite, mas ainda em memória; para múltiplas instâncias o ideal é bucket compartilhado no PostgreSQL/Redis. |
| Entidades críticas em JSONB sem FK | ⏳ Estrutural | Continua pendente; exige migração gradual de dados reais para tabelas relacionais. |
| Exclusão física / razão financeira imutável | ⏳ Estrutural | Continua pendente; deve virar livro de eventos com cancelamento/estorno e trilha append-only. |
| Baixa parcial como evento financeiro | ⏳ Estrutural | A interface possui parcelamentos, porém não há ledger imutável de pagamentos/estornos. |
| Lock global de escrita | ⏳ Estrutural | Ainda existe `FOR UPDATE` no metadado global. Remoção segura depende da migração por entidade. |
| Monólito `public/legacy/app.js` | 🟡 Parcial | Duplicatas executáveis antigas foram removidas e regras críticas começaram a sair para Mediator; o legado ainda é grande. |
| Testes antigos conflitantes | 🟡 Parcial | Novos testes de remediação/regressão foram adicionados; a suíte histórica ainda contém contratos de arquiteturas anteriores. |

## 4. Segurança de sessão

O login agora cria o cookie `lumeris_session` com:

- `HttpOnly`;
- `SameSite=Lax`;
- `Secure` em produção;
- validade validada pelo `exp` do JWT;
- limpeza explícita no logout e em autenticação inválida.

O backend ainda aceita `Authorization: Bearer` como compatibilidade para integrações autorizadas, mas o frontend não grava nem envia o JWT via JavaScript.

## 5. Google Drive / Apps Script

O navegador não chama mais o Apps Script diretamente. O fluxo é:

`Frontend autenticado -> /api/crm/drive -> backend -> Apps Script -> Google Drive`

O backend exige escopo CRM e aceita somente:

- `crm.capabilities`;
- `crm.createLeadFolder`;
- `crm.uploadLeadFile`;
- `crm.listAttachmentFolders`.

O Apps Script aceita as mesmas operações e rejeita qualquer outra ação.

### Configuração obrigatória antes do deploy

No backend:

```env
APPS_SCRIPT_URL=https://script.google.com/macros/s/SEU_DEPLOYMENT_ID/exec
APPS_SCRIPT_SHARED_SECRET=UM_SEGREDO_LONGO_ALEATORIO
```

No Apps Script, em **Configurações > Propriedades do script**:

```text
LUMERIS_API_SHARED_SECRET = o mesmo valor de APPS_SCRIPT_SHARED_SECRET
LUMERIS_CRM_OPPORTUNITIES_FOLDER_ID = ID da pasta Oportunidades em 06- Sistema ERP
```

Depois, publique uma **nova implantação** do Apps Script usando o conteúdo atualizado de `AppsScript_Code.gs`.

## 6. Validações executadas

Executado com sucesso:

- `npm run check` — sintaxe dos arquivos críticos aprovada;
- 11 testes novos de remediação/Mediator — **11 aprovados**;
- 10 testes de regressão de confirmação/sincronização CRM — **10 aprovados**;
- 3 testes do fluxo de usuários/sessão — **3 aprovados**;
- total executado sem dependências externas: **24/24 aprovados**.

### Limitação do ambiente desta revisão

O ambiente de análise não conseguiu resolver `registry.npmjs.org` (DNS indisponível). Por isso `npm ci` não pôde concluir e, sem `node_modules`, não foi possível executar `npm run build`, a suíte que importa `pg` nem `npm audit` nesta máquina. Isso é uma limitação do ambiente de validação, não um resultado de build aprovado.

Após baixar a versão em uma máquina com internet, executar:

```bash
npm ci
npm run check
npm run build
npm run test:stability
npm audit
```

## 7. Itens estruturais ainda pendentes

Os itens abaixo não foram fingidos como “resolvidos”, porque exigem migração controlada do banco real e testes com dados operacionais:

1. migrar Financeiro, Vendas, Projetos e Estoque de arrays JSONB para entidades relacionais com FK/constraints;
2. criar razão financeira append-only para pagamento, recebimento, baixa parcial, cancelamento e estorno;
3. criar livro de estoque imutável e saldo derivado por transação;
4. remover o lock global somente depois que as gravações estiverem particionadas por entidade;
5. substituir rate-limit em memória por controle distribuído;
6. continuar extraindo domínios do `public/legacy/app.js` para serviços/módulos;
7. executar teste E2E com dois ou mais usuários contra uma cópia do banco real.

Essas mudanças devem ser feitas em migrations versionadas e validadas contra um backup restaurável do banco, não por alteração destrutiva automática no primeiro boot.
