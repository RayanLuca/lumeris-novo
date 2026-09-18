# 🚀 INÍCIO RÁPIDO - Migração de Dados Lumeris

## Em 3 Passos:

### Passo 1: Fazer Backup (Segurança)
```bash
npm run backup-data
```
✅ Seus dados originais estarão seguros em `./backups/`

### Passo 2: Exportar Dados
```bash
npm run migrate-data
```
✅ Todos os dados serão exportados em múltiplos formatos em `./exports/`

### Passo 3: Revisar Análise
```bash
# Abra o arquivo gerado
cat ./exports/analysis-*.json
```
✅ Verifique quantos registros foram exportados

---

## 📦 O Que Será Exportado?

Baseado no seu `realtime-store.json` atual:

- **People** (Clientes, fornecedores) - ✅ ~40+ registros
- **Proposals** (Propostas) - ✅ Todos
- **Sales** (Vendas) - ✅ Todos
- **Finance** (Financeiro) - ✅ Todos
- **Inventory** (Estoque) - ✅ Todos
- **Projects** (Projetos) - ✅ Todos
- **Audit Log** (Histórico) - ✅ Todos

*(Veja `analysis-*.json` para números exatos)*

---

## 💾 Importar Para Diferentes Plataformas

### ✅ PostgreSQL (Recomendado para Produção)
```bash
# 1. Exportar
npm run migrate-data

# 2. Executar SQL
psql -U seu_usuario -d sua_database -f ./exports/lumeris-export-*.sql

# 3. Atualizar .env
DATABASE_URL=postgresql://...
STORAGE_MODE=postgres

# 4. Reiniciar
npm run dev
```

### ✅ MongoDB
```bash
# Os JSONs estão prontos em ./exports/
# Use MongoDB Compass ou mongoimport para importar
```

### ✅ Google Sheets / Excel
```bash
# Use os arquivos CSV gerados
# Cada entidade fica em um arquivo .csv
```

### ✅ Firebase/Firestore
```bash
# Use o JSON export e importe via Firebase Admin SDK
```

---

## 🔍 Entidades Disponíveis

Veja o arquivo gerado `analysis-*.json` para:
- Total de registros por entidade
- Estrutura de dados
- Datas de criação/modificação

---

## 🛠️ Troubleshooting

**Erro ao executar?**
```bash
# Limpe e reinstale
rm -rf node_modules
npm install
npm run migrate-data
```

**Dados não aparecem?**
- Verifique `server/data/realtime-store.json`
- Confirme que aplicação está rodando com `STORAGE_MODE=local`

**Arquivo muito grande?**
- Os CSV são menores que JSON
- PostgreSQL é mais eficiente para armazenamento

---

## 📋 Arquivos Criados

```
/scripts/
  ├── migrate-data.js      ← Exportação completa
  ├── export-data.js       ← Exportação simples
  └── backup-data.js       ← Backup seguro

/exports/
  ├── lumeris-export-*.json ← Dados brutos (universal)
  ├── lumeris-export-*.sql  ← Scripts PostgreSQL
  ├── *.csv                 ← Por entidade (Excel)
  └── analysis-*.json       ← Relatório de integridade
```

---

## ❓ Qual Plataforma Escolher?

| Plataforma | Melhor para | Comando |
|-----------|-----------|---------|
| **PostgreSQL** | Produção, dados grandes | `npm run migrate-data` |
| **MongoDB** | Flexibilidade, escalabilidade | Usar JSON export |
| **MySQL** | Compatibilidade, simples | Converter CSV/SQL |
| **Firebase** | Sem servidor, em tempo real | Usar JSON + Admin SDK |
| **Google Sheets** | Análise rápida, compartilhamento | Usar CSV |

---

## 🎯 Próximo Passo

1. Execute: `npm run migrate-data`
2. Escolha sua plataforma acima
3. Siga as instruções específicas em `GUIA-MIGRACAO-DADOS.md`
4. Teste tudo em um ambiente de staging primeiro!

---

## 📞 Documentação Adicional

- `GUIA-MIGRACAO-DADOS.md` - Guia completo detalhado
- `DEPLOY-PRODUCAO-v5.md` - Deploy em produção
- `README.md` - Configuração geral da aplicação

---

**Dúvidas?** Consulte os comentários em:
- `scripts/migrate-data.js`
- `scripts/backup-data.js`
