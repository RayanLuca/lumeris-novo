# Propostas v3.3.0 — LE, LSS e LMN

- Templates oficiais substituídos pelos arquivos enviados em 21/09/2026.
- LE.xlsx -> novo LE(6).xlsx
- LSS.xlsx -> novo LSS(6).xlsx
- LMN.xlsx -> novo MN(5).xlsx
- LMN deixou de ser redirecionado incorretamente para LMS.
- O backend agora escreve os dados nas células do XLSX preservando o pacote OOXML (imagens, estilos, mesclagens, gráficos e áreas de impressão).
- LE: cliente, vendedor, contato, endereço, cidade, documento, consumo mensal, módulos, inversor, telhado, fornecedores, autotransformador, distância, custos, impostos, comissão e investimento.
- LSS: seguradora, plano, valores, prêmio, mensalidade, franquia, vigência, cobertura e observações.
- LMN: cliente, documento, endereço, cidade, telefone, até 6 serviços, até 7 materiais, deslocamento, pedágios, pagamentos e observações.

## PDF
A conversão XLSX -> PDF continua usando LibreOffice/soffice para manter o layout do Excel. Em um backend com LibreOffice, o botão Imprimir/PDF devolve o PDF diretamente. Vercel Serverless não inclui LibreOffice por padrão; para PDF em produção nesse ambiente é necessário um serviço de conversão compatível ou mover apenas essa rota para um runtime com LibreOffice.
