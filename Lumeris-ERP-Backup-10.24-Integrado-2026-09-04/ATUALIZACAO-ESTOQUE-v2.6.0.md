# v2.6.0 — Estoque visual + baixa automática por instalação

## Estoque
- categorias em cards visuais com imagem local;
- clique abre a lista de materiais da categoria;
- borda verde: estoque saudável;
- borda amarela: saldo abaixo do mínimo / acabando;
- borda vermelha: zerado ou nível crítico (até 50% do mínimo);
- tabela técnica, entradas, saídas e necessidade de compra continuam disponíveis.

## Instalações
A tela de instalação ganhou um seletor estruturado de materiais do estoque. Ao salvar:
- materiais novos geram saída automática;
- aumento de quantidade baixa apenas a diferença;
- redução ou remoção devolve a diferença ao estoque;
- a movimentação registra `installationId`, projeto e responsável;
- instalação e estoque são confirmados juntos no servidor; se a gravação falhar, ambos são revertidos.

O realtime/Neon e os demais módulos da v2.5.3 foram preservados.
