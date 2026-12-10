# ERP Lumeris Engenharia (esqueleto do ERP único)

Núcleo: o Financeiro Lumeris (versão 3.164.0) com os módulos que vinham do ERP oficial refeitos sobre o mesmo banco.
Esta pasta não tem dados: o banco é criado vazio em `dados/` na primeira abertura e não vai para o Git.

## Rodar neste computador

    INICIAR.bat

Abre em http://localhost:8775 (porta do `configuracao.json`). O Financeiro em uso continua na pasta
`lumeris-financeiro`, porta 8765, com o banco dele; esta pasta não lê nem grava nada de lá.
Na primeira abertura o sistema pede para configurar o administrador (usuário, senha e o código do app autenticador).

## O que entrou do ERP oficial

| Menu | Tela | Onde grava |
|---|---|---|
| Rotina | Comunicação | `avisos` |
| Comercial | CRM e oportunidades | `crm_oportunidades`, `crm_atividades` |
| Comercial | Vendas e ranking | `vendas` (leitura) |
| Operação | Status das obras (kit, instalação, homologação) | `obra_status` |
| Operação | Protocolos | `protocolos` |

Código: `backend/lumeris/vendas_crm.py`, `frontend/src/pages/Crm.jsx`, `frontend/src/pages/Operacao.jsx`.

## A venda entra no Financeiro

O vendedor registra a venda na oportunidade (botão **Registrar venda**). O servidor grava, de uma vez:

- o projeto na tabela do tipo vendido: instalação → Projetos instalação; manutenção → Projetos manutenção;
  preventiva → Manutenção Preventiva (com os boletos); seguro → Seguro (número ISS); monitoramento → Monitoramento (IMS);
- o cliente no cadastro de Clientes (pelo CPF/CNPJ, sem duplicar);
- o vendedor e os módulos no projeto (base da comissão e do bônus);
- a entrada e as parcelas em Contas a receber, sem recebimento: baixa só pelo financeiro.

A soma das parcelas precisa fechar com o valor da venda. A mesma oportunidade não gera duas vendas. Depois de
registrada, a oportunidade não muda mais pela tela do comercial. Tudo fica na trilha de alterações.

## Acesso por funcionário

Abas novas em Acesso › Funcionários: CRM e oportunidades, Vendas e ranking, Status das obras, Protocolos, Comunicação.
Nenhuma delas abre Projetos, Contas ou Banco. O vendedor com login próprio só lança venda no nome dele.

## App de campo

`app-campo/` é o app do celular da entrega técnica (sobe no GK2 em `campo.lumeris.eco.br`; ver `app-campo/LEIA-ME.md`).
No ERP: Estoque › Entrega técnica › App de campo.

## Testes

    cd tests
    py -3 test_vendas_crm.py

Cada `tests/test_*.py` roda sozinho (unittest).
