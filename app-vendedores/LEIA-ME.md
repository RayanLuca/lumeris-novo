# App de vendedores e entrega técnica

Orçamento de instalação solar no celular em três passos (cliente, consumo, preço) e entrega técnica guiada de 11 slides, ligados ao ERP pelas rotas que ele já tem. O app não tem banco: cliente, oportunidade, proposta, tarefa e aviso ficam no ERP, gravados com o login da própria pessoa. A entrega técnica é preenchida por projeto no celular (dados e fotos, com rascunho no aparelho), o cliente assina na tela do app e, ao concluir, fotos, dados e assinatura sobem para o projeto escolhido no ERP e a entrega aparece como feita (gerada) na tela de entrega técnica; também gera PDF e PowerPoint no modelo da Lumeris.

- `servidor/`: ponte com o ERP. O preço é calculado pelo ERP; custo, margem, lucro e comissão não vão para o celular.
- `servidor/cartao.js`: parcelas no cartão, com a conta do simulador da operadora: preço à vista ÷ (1 − taxa). Taxas reais em `dados/cartao.json` ({"taxas": {"1": 0.03}}); as de exemplo só com APP_TREINO=1.
- `servidor/referencia.js`: material real dos projetos concluídos; só atualiza quando entra no app alguém que já vê as instalações no ERP.
- `servidor/rotina.js`: tarefas, clientes parados, ficha e "cliente fechou" (avisa o gestor; não registra venda).
- `servidor/entrega.js`: documento da entrega técnica (PDF e PowerPoint de 11 slides, preto/branco/amarelo-solar), sem biblioteca.
- `web/`: telas, ícone e arquivo de instalação no celular.
- `testes/`: `node --test testes/app.test.js`

Acesso por perfil, conferido no ERP a cada login: só vendas (CRM e Precificação) vê lead/orçamento; só projetos/instalação (Entregas) vê só a entrega técnica; quem tem os dois escolhe a área na abertura. O servidor também barra a rota da outra área.

## Rodar

Gerar as telas (usa as ferramentas do ERP, com `npm install` já feito lá):

    node ../Lumeris-ERP-Backup-10.24-Integrado-2026-09-04/node_modules/vite/bin/vite.js build --config vite.config.js

Ligar: `ERP_URL=http://127.0.0.1:8787 node servidor/index.js` (porta 8810; muda com `PORT` e `HOST`). Publicado com https, usar também `APP_HTTPS=1`.

## No servidor da empresa

O app fica em `~/app-vendedores`, com endereço próprio, ao lado do ERP e sem usar a pasta dele. No cPanel, Application Manager: caminho `app-vendedores`, arquivo `app.js`. Não há senha a configurar.
`bash publicar.sh` publica a main e `bash publicar.sh --voltar` volta à versão anterior. A versão nova é aberta e conferida antes de trocar.
