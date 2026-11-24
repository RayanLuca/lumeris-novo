# Correção da geração e impressão de propostas — 24/11/2026

## O que foi corrigido

- O fluxo principal **Gerar / visualizar proposta** não baixa mais uma planilha Excel como alternativa quando o conversor PDF está indisponível.
- O modelo **LE** agora é preenchido diretamente sobre o template PDF oficial de 8 páginas, usando os dados do CRM e sem etapa intermediária de Excel.
- O PDF LE é normalizado para papel A4, preservando a proporção e centralizando o conteúdo para evitar cortes.
- O modelo **LSS** passa a ajustar a largura de impressão para uma página A4, evitando a divisão lateral do documento.
- O modelo **LMN** mantém suas configurações originais de impressão, pois já estava saindo em uma página.
- A conversão de LSS/LMN usa um perfil isolado do LibreOffice por requisição e valida o cabeçalho do PDF retornado.
- A documentação da implantação Vercel explica que LSS/LMN precisam do serviço Docker `proposal-converter/`; LE não depende dele.
- O bundle legado recebeu uma nova versão para evitar cache do código antigo.
- A leitura dos parâmetros globais da proposta está disponível para qualquer usuário autenticado; a alteração desses parâmetros continua exclusiva do administrador.
- A aba do PDF é aberta diretamente no clique, antes das chamadas assíncronas, para evitar bloqueio de pop-ups pelo navegador.

## Testes realizados

- `node --check` nos arquivos JavaScript alterados.
- Teste do gerador PDF LE: 8 páginas, tamanho A4 e dados do cliente presentes.
- Conversão de referência dos modelos LSS/LMN com LibreOffice: LSS em 1 página após ajuste; LMN preservado em 1 página.

## Observação de implantação

No GK2Cloud, publique a aplicação usando o `Dockerfile` da raiz: ele instala LibreOffice em `/usr/bin/soffice`, que gera os PDFs LSS e LMN localmente. O serviço dá prioridade a esse conversor local quando disponível, sem exigir `PROPOSAL_CONVERTER_URL`.

Na Vercel, como o runtime não inclui LibreOffice, configure `PROPOSAL_CONVERTER_URL` e `PROPOSAL_CONVERTER_KEY` para o serviço Docker `proposal-converter/` para habilitar a geração PDF de LSS e LMN.
