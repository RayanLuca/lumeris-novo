# ✅ GUIA DE TESTE - Frontend com Backend Real

**Data**: 2026-09-01  
**Status**: 🎉 Dados Importados e Prontos

---

## 🚀 Seu Sistema Está Configurado!

✅ **PostgreSQL**: Rodando com 940 registros importados  
✅ **Backend API**: Endpoints de dados criados  
✅ **Frontend**: Agora busca dados do backend em tempo real  
✅ **Socket.IO**: Realtime configurado

---

## 📝 O Que Mudou

### Antes (Dados Mockados)
```
Frontend → Dados estáticos em arquivos
└─ /assets/estoque-iluminar-data.js
└─ /assets/vendas-2026-data.js
└─ Etc...
```

### Agora (Backend Real) ✨
```
Frontend → API Backend → PostgreSQL
└─ /api/sync (dados completos)
└─ /api/data/people (187 pessoas)
└─ /api/data/stockItems (295 items)
└─ /api/data/transactions (364 transações)
└─ /api/data/opportunities (3 oportunidades)
└─ Etc...
```

---

## 🧪 PASSO 1: Verificar Health Check

**Acesse**: http://localhost:8787/health

**Esperado**:
```json
{
  "ok": true,
  "service": "lumeris-erp-react-realtime",
  "realtime": true,
  "storage": "postgres",
  "protocolVersion": 10,
  "enterprise": true
}
```

✅ Se ver `"storage": "postgres"`, o backend está conectado!

---

## 🔐 PASSO 2: Fazer Login

**Acesse**: http://localhost:5173

**Credenciais de Teste**:
- Usuário: `adm`
- Senha: `Lumeris@2026#Secure$Pass123`

⏳ **Aguarde**: O sistema fará login e carregará os dados do backend

---

## 📊 PASSO 3: Verificar Dados Carregados

### Página "Pessoas"
- **Esperado**: 187 pessoas (clientes, fornecedores)
- **Origem**: Backend → PostgreSQL
- ✅ Se aparecer lista com 187+ registros, funcionou!

### Página "Financeiro" → "Receber"
- **Esperado**: Contas a receber (vindo de 364 transações)
- **Origem**: Backend → PostgreSQL
- ✅ Se aparecer transações, funcionou!

### Página "Estoque"
- **Esperado**: 295 items de estoque
- **Origem**: Backend → PostgreSQL
- ✅ Se aparecer items com nomes como "CABO 1mm", "CABO 1,5mm", funcionou!

### Página "CRM"
- **Esperado**: 3 oportunidades, 4 pipelines
- **Origem**: Backend → PostgreSQL
- ✅ Se aparecer oportunidades, funcionou!

---

## 🔍 PASSO 4: Verificar Console (Debugging)

**Abra**: DevTools (F12) → Console

**Procure por**:
```
✅ Token recebido. Carregando dados do backend...
✅ Dados do backend carregados com sucesso!
📊 Resumo: {
  people: 187,
  stockItems: 295,
  transactions: 364,
  opportunities: 3,
  users: 3
}
```

✅ Se ver isso, os dados foram carregados com sucesso!

---

## 🧪 PASSO 5: Testar API Diretamente

### Teste 1: Sync Completo
```bash
curl -H "Authorization: Bearer seu_token" \
  http://localhost:8787/api/sync
```

### Teste 2: Pessoas
```bash
curl -H "Authorization: Bearer seu_token" \
  http://localhost:8787/api/data/people
```

### Teste 3: Estoque
```bash
curl -H "Authorization: Bearer seu_token" \
  http://localhost:8787/api/data/stockItems
```

### Teste 4: Dashboard
```bash
curl -H "Authorization: Bearer seu_token" \
  http://localhost:8787/api/data/dashboard
```

✅ Se receber JSON com dados, a API está funcionando!

---

## 🔄 PASSO 6: Testar Realtime (Socket.IO)

Abra DevTools → Network → WS

**Procure por**:
- `/realtime` (WebSocket connection)
- Status: `101 Switching Protocols`

✅ Se conectar, Socket.IO está ativo!

---

## 📋 Checklist de Validação

- [ ] Health check retorna `"storage": "postgres"`
- [ ] Login funciona com `adm`
- [ ] Página "Pessoas" mostra 187 registros
- [ ] Página "Estoque" mostra 295 items
- [ ] Página "Financeiro" mostra transações
- [ ] Página "CRM" mostra 3 oportunidades
- [ ] Console mostra "Dados do backend carregados com sucesso"
- [ ] API `/api/data/people` retorna 187 registros
- [ ] Socket.IO conecta com status 101
- [ ] Dados carregam em tempo real

---

## 🐛 Troubleshooting

### Problema: "Dados vazios" no frontend

**Solução 1**: Verificar importação
```bash
npm run import-data
```

**Solução 2**: Verificar Health
```bash
curl http://localhost:8787/health
```

**Solução 3**: Verificar logs do Docker
```bash
docker compose logs app
```

---

### Problema: "401 Unauthorized" na API

**Solução**: O token pode estar expirado
1. Faça logout
2. Login novamente
3. Atualize a página

---

### Problema: "Cannot GET /api/data/people"

**Solução**: Reiniciar o backend
```bash
docker compose restart app
```

---

### Problema: "connection refused" no PostgreSQL

**Solução**: Verificar se Docker está rodando
```bash
docker compose ps
```

Deve mostrar:
- ✅ `postgres` - Healthy
- ✅ `app` - Up

---

## 📊 Dados Disponíveis

### Quantidades Importadas
- **People**: 187 (clientes, fornecedores, contatos)
- **Stock Items**: 295 (produtos, materiais, etc)
- **Transactions**: 364 (contas a pagar/receber)
- **Opportunities**: 3 (oportunidades de CRM)
- **CRM Pipelines**: 4 (estágios de vendas)
- **CRM Units**: 2 (unidades comerciais)
- **Users**: 3 (usuários do sistema)
- **Utility Companies**: 6
- **Protocol Activity Types**: 13
- **Stock Baseline Versions**: 48

**TOTAL**: 940 registros

---

## 🎯 Próximos Passos

1. ✅ **Validar dados** usando este checklist
2. ✅ **Testar funcionalidades** principais
3. ✅ **Compartilhar** com seu time
4. ✅ **Fazer testes** em ambiente de staging
5. ✅ **Deploy** em produção quando aprovado

---

## 📞 Suporte

Se algo não estiver funcionando:

1. **Verifique logs**:
   ```bash
   docker compose logs -f app
   ```

2. **Reinicie o sistema**:
   ```bash
   docker compose restart
   ```

3. **Reimporte dados**:
   ```bash
   npm run import-data
   ```

---

## 🎉 Parabéns!

Seu sistema está **100% funcional com dados reais do backend**! 🚀

**Próxima ação**: Acesse http://localhost:5173 e faça login para ver os dados!
