# App de campo da entrega técnica

Site que o celular instala como app, sem loja. Quem está na obra entra com o próprio login, vê só os projetos liberados para
ele e manda as fotos (por seção da entrega técnica) e os vídeos. O ERP financeiro busca tudo daqui a cada 5 minutos, usando
uma chave. Nada do ERP fica aberto para a internet.

Precisa só de Python 3.8 ou mais novo. Não usa nenhuma biblioteca de fora.

## Instalar no GK2 (subdomínio `campo.lumeris.eco.br`)

1. No painel, crie o subdomínio `campo.lumeris.eco.br` com certificado HTTPS (Let's Encrypt).
2. Envie esta pasta inteira (`campo.py`, `passenger_wsgi.py`, `estatico/`) para a pasta do subdomínio.
3. Crie a aplicação Python. No cPanel e no CyberPanel, ela aparece como "Setup Python App" ou "Python":
   - Python 3.8 ou mais novo;
   - pasta da aplicação = a pasta enviada;
   - arquivo de entrada `passenger_wsgi.py`, função `application`.
4. Se o painel deixar, defina a variável `CAMPO_DADOS` com uma pasta **fora** da pasta pública (ex.: `/home/<conta>/campo_dados`).
   Sem ela, os dados ficam em `dados/` dentro da pasta do app, e o arquivo `.htaccess` desta pasta bloqueia o acesso a ela pelo site.
5. No terminal do painel, dentro da pasta do app, rode:

   ```
   python3 campo.py nova-chave
   ```

   Copie a chave que aparecer; ela não é mostrada de novo.
6. No ERP, em Estoque › Entrega técnica › App de campo:
   - cole o endereço `https://campo.lumeris.eco.br` e a chave;
   - clique em **Testar ligação** e depois em **Ligar**.

Para trocar a chave, por exemplo se ela vazar, rode `nova-chave` de novo e cole a nova no ERP. A chave antiga deixa de valer na hora.

## Usar

- No ERP: **Adicionar pessoa** (funcionário do RH ou terceirizado) → anote a senha provisória → **Projetos** para liberar as obras.
- No celular: abra `https://campo.lumeris.eco.br`, entre com o usuário e a senha provisória e crie a sua senha.
  No menu do navegador, use "Adicionar à tela inicial".
- Sem sinal na obra, as fotos ficam guardadas no celular e são enviadas quando a conexão voltar.
- Depois que o ERP recebe, o arquivo é apagado do servidor em 7 dias.

## Testar neste computador

```
python rodar_local.py 8790
```

O app abre em http://127.0.0.1:8790. É só para teste: no servidor, quem roda o app é o painel, sempre com HTTPS.
