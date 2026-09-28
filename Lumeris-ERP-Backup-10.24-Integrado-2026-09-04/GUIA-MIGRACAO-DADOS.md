# Guia Completo de Migração de Dados - Lumeris ERP

## 📋 Visão Geral

Este guia descreve como exportar todos os dados do backend da aplicação Lumeris ERP Enterprise v5.0.0 e importá-los em diferentes plataformas.

### Dados Disponíveis para Migração

- **Realtime Store** (`server/data/realtime-store.json`)
  - Sync State com todas as entidades
  - Mutations (histórico de mudanças)
  - Backups
  
- **Audit Log** (`server/data/audit-log.json`)
  - Histórico de ações de usuários
  - Rastreamento de mudanças

---

## 🚀 Opção 1: Exportação Rápida (Recomendado)

### Execute o script de migração:

```bash
npm run migrate-data
```

**O que será gerado:**

1. **JSON Export** - Formato universal, compatível com qualquer plataforma
2. **PostgreSQL SQL** - Scripts SQL prontos para importação
3. **CSV Files** - Arquivos para edição em Excel/Google Sheets
4. **Analysis Report** - Relatório de integridade dos dados

### Arquivos gerados em: `./exports/`

---

## 📊 Entidades Disponíveis

Com base na estrutura de dados, você terá acesso a:

- **people** - Clientes, fornecedores, contatos
- **proposals** - Propostas comerciais
- **sales** - Vendas e pedidos
- **inventory** - Estoque e produtos
- **finance** - Contas a pagar e receber
- **projects** - Projetos e instalações
- **users** - Usuários do sistema
- **protocols** - Protocolos de atendimento
- **audit_log** - Histórico de auditoria

*(Verifique o arquivo `analysis-*.json` para lista completa)*

---

## 💾 Opção 2: Importação no PostgreSQL

### 2.1. Prepare o banco:

```sql
CREATE DATABASE lumeris_novo;
\c lumeris_novo
```

### 2.2. Importe o SQL gerado:

```bash
psql -U seu_usuario -d lumeris_novo -f ./exports/lumeris-export-*.sql
```

### 2.3. Valide a importação:

```sql
-- Verificar todas as tabelas
\dt

-- Contar registros
SELECT 'people' as table_name, COUNT(*) as count FROM "people"
UNION ALL
SELECT 'sales', COUNT(*) FROM "sales"
UNION ALL
SELECT 'finance', COUNT(*) FROM "finance";
```

### 2.4. Configure a aplicação:

Atualize `.env`:
```env
DATABASE_URL=postgresql://user:password@localhost:5432/lumeris_novo
STORAGE_MODE=postgres
```

Reinicie o servidor:
```bash
npm run dev
```

---

## 🔄 Opção 3: Importação no MongoDB

### 3.1. Converta o JSON para MongoDB:

```bash
# Use o arquivo JSON exportado
# ./exports/lumeris-export-*.json
```

### 3.2. Importe no MongoDB:

```bash
# Para cada entidade (collection)
mongoimport --uri "mongodb://user:pass@localhost:27017/lumeris_novo" \
  --collection people \
  --file people.json \
  --jsonArray
```

### 3.3. Configure a aplicação:

Crie um adaptador MongoDB em `server/api/_lib/db-mongodb.js` e atualize o `index.js` para usar MongoDB.

---

## ☁️ Opção 4: Importação em Firestore/Firebase

### 4.1. Prepare o Firebase:

```bash
npm install firebase-admin
```

### 4.2. Script de importação:

```javascript
const admin = require('firebase-admin');
const fs = require('fs');

const serviceAccount = require('./firebase-key.json');

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
  projectId: 'seu-projeto'
});

const db = admin.firestore();
const data = JSON.parse(fs.readFileSync('./exports/lumeris-export-*.json'));

async function importData() {
  for (const [collection, documents] of Object.entries(data.entities)) {
    if (Array.isArray(documents)) {
      for (const doc of documents) {
        await db.collection(collection).doc(doc.id).set(doc);
      }
      console.log(`✅ ${collection}: ${documents.length} documentos`);
    }
  }
}

importData();
```

---

## 📥 Opção 5: Importação em MySQL

### 5.1. Prepare o banco:

```sql
CREATE DATABASE lumeris_novo CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE lumeris_novo;
```

### 5.2. Converta para MySQL (a partir do JSON):

```bash
# Use ferramentas como:
# - Navicat
# - SQLyog
# - DBeaver

# Ou importe manualmente as tabelas e execute:
```

```sql
-- Exemplo de tabela
CREATE TABLE people (
  id VARCHAR(36) PRIMARY KEY,
  type VARCHAR(50),
  name VARCHAR(255),
  document VARCHAR(50),
  contact VARCHAR(255),
  importSource VARCHAR(100),
  createdAt DATETIME,
  updatedAt DATETIME
);

-- Depois importe os dados do CSV ou JSON
```

---

## 🔐 Validação e Segurança

### Antes de usar os dados em produção:

1. **Verifique a integridade:**
   ```bash
   npm run verify
   ```

2. **Teste a restauração:**
   - Crie um backup primeiro
   - Importe em ambiente de homologação
   - Valide cada entidade

3. **Anonymize dados sensíveis (se necessário):**
   ```bash
   npm run anonymize-export
   ```

4. **Backup antes de qualquer operação:**
   ```bash
   npm run backup-data
   ```

---

## 🛠️ Troubleshooting

### Problema: Erro ao executar o script

**Solução:**
```bash
# Limpe node_modules e reinstale
rm -rf node_modules package-lock.json
npm install
npm run migrate-data
```

### Problema: Arquivo JSON muito grande

**Solução:**
Use a opção de exportação por entidade:
```bash
# Modifique o script para exportar 1 entidade por vez
```

### Problema: Conflitos de IDs ao importar

**Solução:**
- Use UUIDs gerados automaticamente
- Ou recrie os IDs durante importação
- Verifique duplicatas:
```sql
SELECT id, COUNT(*) FROM people GROUP BY id HAVING COUNT(*) > 1;
```

---

## 📋 Checklist de Migração

- [ ] Executar `npm run migrate-data`
- [ ] Revisar arquivo `analysis-*.json`
- [ ] Fazer backup dos dados originais
- [ ] Preparar banco de dados de destino
- [ ] Importar dados
- [ ] Validar contagem de registros
- [ ] Testar relacionamentos entre entidades
- [ ] Testar funcionalidades principais
- [ ] Fazer teste com usuários-chave
- [ ] Documentar qualquer transformação de dados
- [ ] Deploy em produção com rollback preparado

---

## 📞 Suporte

Consulte também:
- `DEPLOY-PRODUCAO-v5.md` - Deploy em produção
- `MIGRACAO-DADOS.md` - Documentação adicional
- `README.md` - Configuração geral

