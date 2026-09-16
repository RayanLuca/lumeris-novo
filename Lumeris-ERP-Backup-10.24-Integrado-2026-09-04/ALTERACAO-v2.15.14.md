# v2.15.14

- Histórico de contatos removido do corpo dos cards de Follow-up e movido para dentro da janela "Registrar contato".
- O modal mostra até 10 contatos recentes com data/hora, tipo e observação.
- LSS/IEP e MN continuam usando os novos XLSX e gerando PDF.
- Adicionado Dockerfile de produção com LibreOffice Calc, necessário para converter os templates XLSX em PDF no Render.

## Render
O runtime Node nativo do Render não inclui LibreOffice. Para esta conversão funcionar em produção, o serviço precisa ser implantado com o Dockerfile incluído nesta versão (runtime Docker). Mantenha as mesmas variáveis de ambiente, principalmente DATABASE_URL e segredos de autenticação.
