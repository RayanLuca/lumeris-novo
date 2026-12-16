# 🔄 Instruções de Importação - Seus Dados Específicos

## 📊 Seu Perfil de Dados

Você tem **940 registros** distribuídos principalmente em:
- **187 Pessoas** (clientes/fornecedores/contatos)
- **364 Transações Financeiras** (contas a pagar/receber)
- **295 Items de Estoque** (produtos/materiais)
- **CRM** com 3 oportunidades + pipeline

### Características
- ✅ Dados financeiros complexos
- ✅ Gestão de estoque ativa
- ✅ CRM com oportunidades
- ✅ Auditoria ativa (12 registros)

---

## 🎯 Recomendação: PostgreSQL

Para seu volume de dados e tipo (financeiro + estoque), **PostgreSQL é a melhor escolha**:

| Aspecto | Motivo |
|--------|--------|
| **Transações Financeiras** | PostgreSQL garante ACID, crucial para 364 transações |
| **Estoque** | Suporta bem queries complexas de movimento |
| **CRM** | Relacionamentos bem definidos |
| **Auditoria** | Histórico preservado com integridade |
| **Performance** | Otimizado para este volume |

---

## 📥 Importação no PostgreSQL

### Passo 1: Preparar Banco de Dados

```bash
# 1. Conectar no PostgreSQL
psql -U postgres

# 2. Criar banco
CREATE DATABASE lumeris_novo 
  WITH ENCODING 'UTF8' 
  LC_COLLATE='pt_BR.UTF-8' 
  LC_CTYPE='pt_BR.UTF-8';

# 3. Sair
\q
```

### Passo 2: Importar Dados

```bash
# Executar o SQL gerado
psql -U postgres -d lumeris_novo -f ./exports/lumeris-export-*.sql
```

**Esperado:**
- ✅ 940 registros inseridos
- ✅ 31 tabelas criadas
- ✅ Relacionamentos preservados

### Passo 3: Validar Importação

```bash
# Conectar ao novo banco
psql -U postgres -d lumeris_novo

# Verificar tabelas
\dt

# Contar registros
SELECT 'people' as tabela, COUNT(*) as registros FROM "people"
UNION ALL SELECT 'transactions', COUNT(*) FROM "transactions"
UNION ALL SELECT 'stockItems', COUNT(*) FROM "stockItems"
UNION ALL SELECT 'users', COUNT(*) FROM "users";

# Saída esperada:
# tabela        | registros
# people        |       187
# transactions  |       364
# stockItems    |       295
# users         |         3
```

### Passo 4: Configurar Aplicação

Edite `.env`:
```env
# Mudar de local para PostgreSQL
STORAGE_MODE=postgres
DATABASE_URL=postgresql://postgres:sua_senha@localhost:5432/lumeris_novo

# Manter auth
AUTH_SECRET=sk_live_51a9c3f8e7b4d2c6f5e8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9
ADMIN_TOKEN=pk_test_9f0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e
```

### Passo 5: Reiniciar e Testar

```bash
# Para desenvolvimento
npm run dev

# Abrir http://localhost:5173
# Fazer login com adm / Lumeris@2026#Secure$Pass123
```

---

## 🔄 Alternativa: MongoDB (Se Necessário)

Se precisar de mais flexibilidade (campos dinâmicos):

### Instalação
```bash
npm install mongodb
```

### Importação
```bash
# 1. Converter JSON para coleções
mongoimport --uri "mongodb://localhost:27017/lumeris_novo" \
  --collection people \
  --file ./exports/lumeris-export-*.json \
  --jsonArray

# 2. Repetir para cada entidade
```

### Configuração
```env
DATABASE_URL=mongodb://localhost:27017/lumeris_novo
STORAGE_MODE=mongodb
```

---

## ⚠️ Pontos de Atenção

### 1. **Transações Financeiras (364 registros)**
- Verifique integridade de somas após importação:
```sql
SELECT SUM(CAST(value AS DECIMAL)) FROM "transactions";
```

### 2. **Estoque (295 items)**
- Validar movimentações:
```sql
-- Verificar items sem quantidade
SELECT * FROM "stockItems" WHERE quantity IS NULL;

-- Verificar items sem valuation
SELECT * FROM "stockItems" WHERE valuation IS NULL;
```

### 3. **Pessoas (187 registros)**
- Validar documentos:
```sql
-- Duplicatas de documento
SELECT document, COUNT(*) FROM "people" 
WHERE document != '' 
GROUP BY document 
HAVING COUNT(*) > 1;
```

### 4. **Users (3 usuários)**
- Importante: Resetar senhas após importação!
```sql
-- Nenhuma senha armazenada em texto - são hashes
SELECT id, name FROM "users";
```

---

## 🔐 Segurança Pós-Importação

### 1. Resetar Senhas
```bash
# Será necessário resetar todas as 3 contas
# Use o endpoint /api/auth/reset-password
```

### 2. Auditoria
```sql
-- Verificar histórico
SELECT * FROM audit_log ORDER BY created_at DESC;
```

### 3. Backup Pós-Importação
```bash
npm run backup-data
```

---

## 🚀 Plano de Execução Recomendado

**Fase 1: Preparação**
- [ ] Backup dos dados atuais (`npm run backup-data`)
- [ ] Criar novo banco PostgreSQL
- [ ] Validar conexão

**Fase 2: Importação**
- [ ] Executar SQL do export
- [ ] Validar contagem de registros
- [ ] Verificar integridade de dados

**Fase 3: Configuração**
- [ ] Atualizar `.env`
- [ ] Resetar senhas dos 3 usuários
- [ ] Validar relacionamentos

**Fase 4: Testes**
- [ ] Teste de login
- [ ] Teste de visualização de pessoas
- [ ] Teste de transações financeiras
- [ ] Teste de estoque
- [ ] Teste de CRM

**Fase 5: Produção**
- [ ] Deploy em staging first
- [ ] Teste com usuários-chave
- [ ] Deploy em produção
- [ ] Monitoramento por 24h

---

## 📋 Comandos Úteis

```bash
# Fazer backup ANTES de tudo
npm run backup-data

# Executar migração (já feito)
npm run migrate-data

# Testar aplicação
npm run test

# Verificar produção
npm run verify

# Iniciar desenvolvimento
npm run dev

# Build para produção
npm run build
```

---

## 🛠️ Troubleshooting Específico

### Erro: "relation already exists"
**Solução:**
```bash
# Deletar banco e recriá-lo
psql -U postgres -c "DROP DATABASE lumeris_novo;"
psql -U postgres -c "CREATE DATABASE lumeris_novo;"
```

### Erro: "permission denied"
**Solução:**
```bash
# Executar como superuser
psql -U postgres -d lumeris_novo -f export.sql
```

### Erro: "encoding mismatch"
**Solução:**
```bash
# Recriar banco com encoding UTF8
CREATE DATABASE lumeris_novo ENCODING 'UTF8';
```

### Dados incompletos após import
**Verificação:**
```bash
# Ver logs do processo
cat ./exports/analysis-*.json | grep total
```

---

## 📈 Esperado Após Sucesso

```
Dashboard Lumeris
├── 187 Pessoas (Clientes/Fornecedores)
├── 364 Transações Financeiras
│   ├── Contas a Receber
│   ├── Contas a Pagar
│   └── Movimentações Bancárias
├── 295 Items de Estoque
│   ├── Produtos
│   └── Materiais
├── CRM
│   ├── 3 Oportunidades
│   ├── 4 Pipelines
│   └── 7 Stages
└── Auditoria
    └── 12 Eventos Registrados
```

---

**Dúvidas?** Consulte:
- `GUIA-MIGRACAO-DADOS.md` - Detalhes técnicos
- `README.md` - Configuração geral
- PostgreSQL docs para queries avançadas

