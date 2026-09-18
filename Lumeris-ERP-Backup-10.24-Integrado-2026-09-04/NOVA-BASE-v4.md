# Lumeris ERP v4.0 — nova base estável

## Implantação recomendada
Implante a aplicação inteira no Render como Docker Web Service. O mesmo processo Node entrega o frontend, API e Socket.IO. Isso evita o handshake WebSocket 200 observado na Vercel e mantém o LibreOffice disponível para converter os templates XLSX oficiais em PDF.

Variáveis obrigatórias: DATABASE_URL, AUTH_SECRET, INITIAL_ADMIN_PASSWORD e WEB_ORIGIN. WEB_ORIGIN deve ser a URL pública final do serviço.

## Realtime e persistência
PostgreSQL continua sendo a fonte de verdade. Socket.IO apenas propaga eventos. O GET /api/sync agora possui fallback para snapshot completo se a consulta incremental falhar, em vez de derrubar toda a inicialização com HTTP 500.

## Propostas
Somente LE.xlsx, LSS.xlsx e LMS.xlsx permanecem como templates físicos. O fallback HTML que produzia um PDF visualmente diferente foi removido: sem LibreOffice, a aplicação entrega o XLSX oficial e informa que o PDF requer o serviço Docker.

Observação: os templates são preservados integralmente. O mapeamento de preenchimento de células precisa ser definido por modelo; a versão anterior não preenchia o XLSX, apenas copiava o arquivo mestre. Não foi inventado um mapeamento de células nesta reconstrução.
