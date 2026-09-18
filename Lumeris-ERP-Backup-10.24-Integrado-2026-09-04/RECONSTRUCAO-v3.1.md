# Lumeris ERP v3.1 — estabilização

Mudanças desta entrega:
- chamadas de propostas agora usam o mesmo cliente HTTP autenticado das demais APIs, eliminando 403 por Bearer ausente;
- debounce de persistência aumentado de 20 ms para 450 ms para evitar tempestade de gravações e resets de formulário;
- timeout de sync reduzido de 90 s para 25 s para falhar de forma previsível e recuperar mais rápido;
- apenas três templates físicos oficiais: LE.xlsx, LSS.xlsx e LMS.xlsx;
- templates oficiais são cópias byte-a-byte dos modelos aprovados pelo usuário;
- aliases históricos IE/IEP/MN/LMN continuam aceitos apenas no backend para registros antigos;
- endpoint de descoberta anuncia LE/LSS/LMS;
- teste v3 garante por SHA-256 que o gerador não reserializa nem altera o layout dos XLSX.

Observação: o PDF exige LibreOffice/soffice no ambiente de produção; o Dockerfile instala libreoffice-calc.
