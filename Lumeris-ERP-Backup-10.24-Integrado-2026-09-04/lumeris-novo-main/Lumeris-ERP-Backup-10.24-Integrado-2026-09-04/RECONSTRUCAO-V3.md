# Lumeris ERP v3.0 — estabilização estrutural

Esta versão parte do banco PostgreSQL/Neon como fonte autoritativa e corrige os pontos que mais afetavam o uso multiusuário.

## Alterações críticas
- Todas as chamadas de geração de propostas agora passam pelo cliente HTTP autenticado (`fetchWithTimeout`), eliminando 401/403 causados por ausência do Bearer token.
- Debounce de gravação aumentado de 20 ms para 450 ms para agrupar alterações rápidas e reduzir rajadas de POST ao Neon.
- Timeout de sync reduzido para 25 s para falhar de forma recuperável, em vez de manter a UI presa por 90 s.
- Atualizações realtime são coalescidas e continuam bloqueadas enquanto existe rascunho/formulário ativo, evitando reset de selects e campos.
- Templates oficiais: LE, LSS e LMS, copiados sem reconstrução visual.
- PDF é sempre convertido a partir do XLSX oficial via LibreOffice no Dockerfile.

## Deploy obrigatório para PDF
Use o serviço Docker no Render. O runtime Node puro não possui LibreOffice/soffice.
