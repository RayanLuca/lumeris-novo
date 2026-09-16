# v2.15.3 — Persistência de custos de Bancos e Instalações

- Bancos: classificação/rateio vinculado a projeto é confirmado no backend usando sincronização integral antes de informar sucesso.
- Instalações: instalação, mão de obra, terceirização e materiais são confirmados juntos no backend.
- Orçamento: 100% utilizado ou orçamento estourado NÃO bloqueia lançamento de novos custos. O percentual é apenas indicador gerencial e pode ultrapassar 100%.
- Em falha de confirmação bancária, a alteração local é revertida para não aparentar salvamento que desaparece após atualizar.
