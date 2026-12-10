# Lumeris ERP: Aplicação 3 (uma entrada, um login, um menu)

```
lumeris-erp-unico/
├─ portal/          a porta de entrada (http://localhost:8080): login único + menu único
├─ modulo-oficial/  ERP oficial (Aplicação 1): Node + PostgreSQL, porta 8787
├─ modulo-erp/      ERP financeiro (Aplicação 2): Python, porta 8775
├─ .env.example     configuração única (o INSTALAR.bat cria o .env)
└─ *.bat            atalhos
```

## De onde veio cada tela
| Área | Vem de | Telas |
|---|---|---|
| Login | Aplicação 1 | usuário e senha do ERP oficial; vale para os dois módulos |
| Principal | Aplicação 1 | Dashboard, Visualização Geral do Projeto |
| Vendas | Aplicação 1 | Clientes, CRM, Seguros LSS, Rank Vendas, Vendas, Status Vendas |
| Projetos | Aplicação 1 | Projetos, Visualizar custos do projeto, Central de Protocolos, Status Protocolos, Instalações, Presenças e equipe, Status Instalação, Status Entrega do Kit, Estoque |
| Projetos | Aplicação 2 | Entrega técnica |
| Financeiro | Aplicação 2 | Projetos instalação, Projetos manutenção, Manutenção Preventiva, Seguro (ISS), Monitoramento (IMS), Relatórios financeiros |
| Bancos | Aplicação 2 | Conciliação, Contas a pagar, Contas a receber, Extrato, Contas fixas, Fluxo de caixa, Configurações do banco |
| Fiscal | Aplicação 2 | Painel fiscal, Notas emitidas, Notas recebidas, Configuração fiscal |
| Pessoas | Aplicação 2 | RH e Pessoas, Folha de pagamento, Bonificação operacional |
| Configurações | Aplicação 1 | Configuração de propostas, Usuários |

Total: 40 telas, sem repetição (19 do ERP oficial, 21 do ERP financeiro). Como as áreas foram escolhidas por origem, não há mais tela 1 e 2.

## Primeira vez (Windows)
Precisa de **Python 3**, **Node.js 22** e um **PostgreSQL** (local ou na nuvem, como Neon).
1. `INSTALAR.bat`: cria o `.env`, instala e compila. Ele mostra a senha do primeiro acesso (usuário `adm`).
2. Abra o `.env` e confira a linha `DATABASE_URL`.
3. `INICIAR-TUDO.bat`: liga os dois módulos e o portal e abre http://localhost:8080.
4. Entre com `adm` e a senha. Em **Usuários** crie as pessoas de verdade; depois troque `ADMIN_RECOVERY_ENABLED` para `false` no `.env`.

## Como o login único funciona
- Você entra no portal; o portal repassa o login ao ERP oficial, que devolve um cookie de sessão (`lumeris_session`).
- O ERP financeiro confere esse mesmo cookie com a mesma chave (`AUTH_SECRET`, no `.env`). Não pede senha de novo.
- No ERP financeiro o login próprio e a criação de administrador ficam **desligados** (só vale o portal).
- **Administrador** do ERP oficial = acesso total no ERP financeiro. **Demais pessoas** veem só as telas ligadas aos setores delas:
  financeiro → Financeiro, Bancos (menos configurações) e Fiscal (menos configuração); diretoria → o mesmo mais Entrega técnica;
  projetos, engenharia, instaladores e estoque → Entrega técnica. **RH, Folha, Bonificação, Configurações do banco e Configuração fiscal são só do administrador.**
  A tabela está em `modulo-erp/backend/lumeris/acesso_sso.py` (`SETOR_ABAS`) e, espelhada, em `portal/public/menu.json` (`setorAbas`); mude as duas juntas.

## O que testei
Com PostgreSQL de verdade: login errado é recusado; login certo libera o ERP oficial **e** o ERP financeiro com o mesmo cookie; sem cookie o financeiro não abre; cookie vencido ou com chave errada é recusado; Sair no portal volta à tela de login.
Não testei com dados reais (bancos vazios) nem as emissões fiscais e as integrações com bancos.

## Limites que você precisa saber
1. **Dois bancos de dados.** O ERP oficial usa PostgreSQL; o ERP financeiro usa o banco dele. Uma venda do CRM **não** vira conta a receber sozinha, e um cliente cadastrado num lado não aparece no outro. Isso exige uma etapa à parte (integração entre os módulos).
2. **Código das telas não usadas continua lá.** O menu mostra só as 40 telas acima, mas o código das demais ainda está dentro de cada módulo (por exemplo Controle Financeiro e Notas Fiscais do ERP oficial, Agenda e Comunicação do ERP financeiro). Dá para limpar depois, com cuidado.
3. **Usuário desativado:** o ERP financeiro não consulta o banco do ERP oficial. Quem é desativado perde o acesso lá quando o cookie vence (8 horas) ou ao sair.
4. **Uso no computador onde os módulos rodam.** O ERP financeiro só aceita acesso local por segurança; abrir de outro computador da rede é uma etapa futura.
5. O ERP oficial dentro do portal ainda mostra a barra de cima dele (sino, tema, "Sair"); o menu lateral dele é escondido.

## O que mudei dentro dos módulos
| Arquivo | Mudança |
|---|---|
| `modulo-erp/backend/lumeris/acesso_sso.py` | novo: confere o cookie do ERP oficial e monta o usuário |
| `modulo-erp/backend/lumeris/server.py` | usa o login único; desliga login próprio quando ele está ativo; libera abrir no portal |
| `modulo-erp/web/*` e `frontend/*` | `portal-bridge.js` (esconde o menu próprio e troca de tela quando o portal pede) |
| `modulo-erp/configuracao.json` | novo: porta 8775, sem abrir o navegador sozinho |
| `modulo-oficial/server/index.js` | lê o `.env` da pasta raiz; libera abrir no portal |
| `modulo-oficial/index.html` e `public/portal-bridge.js` | ponte com o portal |
