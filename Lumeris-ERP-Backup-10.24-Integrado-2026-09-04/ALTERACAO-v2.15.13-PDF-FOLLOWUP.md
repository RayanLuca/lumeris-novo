# v2.15.13 — PDF LSS/MN + histórico Follow-up

- CRM Follow-up: removido o campo Local/Mapa dos cards.
- Follow-up: exibe último contato com data e horário e um histórico breve dos 3 contatos mais recentes, incluindo tipo e observação.
- Registrar contato continua persistindo no CRM e o histórico é atualizado após salvar.
- CRM propostas: IEP/LSS e MN solicitam PDF ao backend; o XLSX preenchido pelo template novo é convertido para PDF antes do download.
- IE/IEV e demais fluxos foram preservados.
- Produção precisa ter LibreOffice/soffice disponível; pode-se definir LIBREOFFICE_PATH quando necessário.
