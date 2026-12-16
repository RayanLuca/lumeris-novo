# CRM — seleção do tipo ao criar oportunidade

- Ao clicar em **Nova oportunidade**, a aplicação abre uma etapa inicial para escolher LMN, LE ou LSS.
- A escolha abre o formulário já configurado para o tipo selecionado e oculta a troca de template durante a criação, evitando iniciar com campos de outra operação.
- Os campos específicos continuam vinculados ao template e ao objeto `proposal` já utilizados pelo CRM; edição de oportunidades existentes preserva o tipo salvo.
- A seleção não altera o fluxo de edição nem a persistência atual.

Validação: `node --check public/legacy/app.js` concluído. O build Vite não foi executado porque as dependências (`vite`) não estão instaladas nesta cópia.
