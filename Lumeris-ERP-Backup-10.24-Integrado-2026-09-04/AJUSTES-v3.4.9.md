# Lumeris ERP v3.4.9 — compatibilidade da Visualização Geral

## Correção
Alguns projetos antigos/importados podiam exibir a mensagem "Não foi possível montar os detalhes deste projeto" quando um único campo vinculado possuía formato legado ou coleção ausente.

## Alterações
- Datas da Visualização Geral agora aceitam ISO, datas já formatadas, Date, timestamp e serial antigo do Excel sem derrubar a tela.
- Cada bloco (Dados do projeto, Vendas, Financeiro, Protocolos, Instalação e Materiais) é montado isoladamente.
- Um registro legado inválido afeta somente o bloco correspondente e não a tela inteira.
- `projectSectorStatuses`, `protocolHistory`, `protocolActivityTypes`, `utilityCompanies`, `people` e coleções relacionadas têm fallback seguro quando ausentes.
- Protocolos e solicitações antigas/malformadas são normalizados na exibição.
- Mantidas sincronização autoritativa, status unificados dos Kanbans e alerta amarelo após 15 dias.

## Validação
- `npm run check`: aprovado.
- Testes focados da Visualização Geral/Kanbans: 20/20 aprovados.
