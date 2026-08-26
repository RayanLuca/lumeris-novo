# Lumeris ERP v3 — React + JavaScript

Aplicação refeita do zero com base no relatório funcional do ERP Lumeris.

## Stack
- Frontend: React + Vite
- Backend: Node.js + Express
- Banco de dados: persistência local em JSON gerenciada integralmente por JavaScript
- Tempo real: Socket.IO

A versão abre pronta, com dados demonstrativos, sem Docker e sem banco externo obrigatório.

## Iniciar no Windows
1. Instale Node.js 20 ou superior.
2. Extraia o ZIP.
3. Abra PowerShell na pasta do projeto.
4. Rode:

```powershell
npm install
npm run dev
```

5. Abra: http://localhost:5173
6. Login: `admin`
7. Senha: `admin123`

A API abre em http://localhost:4000/api/health

## Dados
Os dados ficam em `server/data/lumeris.json` e são criados automaticamente no primeiro início. O sistema já possui dados demonstrativos para que todas as telas apareçam preenchidas e o frontend possa ser validado imediatamente.

## Módulos
Dashboard, CRM/Kanban, tarefas e follow-up, vendas e ranking, metas, contas a receber, contas a pagar, bancos, movimentações, notas fiscais, projetos, protocolos, instalações, estoque, movimentações de estoque, pessoas, equipes, relatórios/DRE, usuários/auditoria, configurações, backup e modo de manutenção.

## Produção
Para uso empresarial em múltiplas instâncias, recomenda-se substituir o adaptador JSON por PostgreSQL/Neon mantendo a mesma API. Esta entrega prioriza funcionamento imediato e verificável sem depender de Docker ou configuração externa.
