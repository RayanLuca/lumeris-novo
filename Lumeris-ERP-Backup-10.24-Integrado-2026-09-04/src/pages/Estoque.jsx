import React from 'react';
import './Estoque.css';

function printStockPurchaseList() {
  const source = document.querySelector('#stockPurchaseCategoryCards');
  if (!source) return;
  const categories = [...source.querySelectorAll('.stock-purchase-category-card')];
  if (!categories.length) {
    window.alert('Não há materiais críticos para imprimir.');
    return;
  }
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  const content = categories.map((card) => {
    const category = card.querySelector('.stock-purchase-category-head h3')?.textContent?.trim() || 'Sem categoria';
    const items = [...card.querySelectorAll('.stock-purchase-critical-item')].map((item) => {
      const name = item.querySelector('strong')?.textContent?.trim() || '';
      const detail = item.querySelector(':scope > div:first-child span')?.textContent?.trim() || '';
      const quantities = [...item.querySelectorAll('.stock-purchase-critical-qty span')].map((span) => span.textContent.trim());
      const value = (prefix) => quantities.find((entry) => entry.toLowerCase().startsWith(prefix))?.split(':').slice(1).join(':').trim() || '—';
      return `<tr><td><strong>${escape(name)}</strong><small>${escape(detail)}</small></td><td>${escape(value('saldo'))}</td><td>${escape(value('mín.'))}</td><td>${escape(value('sugestão'))}</td><td class="check"></td></tr>`;
    }).join('');
    return `<section class="print-category"><h2>${escape(category)}</h2><table><thead><tr><th>Material / código / unidade</th><th>Saldo</th><th>Mínimo</th><th>Qtd. sugerida</th><th>Conferido</th></tr></thead><tbody>${items}</tbody></table></section>`;
  }).join('');
  const root = document.createElement('div');
  root.id = 'stockPurchasePrintRoot';
  root.innerHTML = `<header><h1>Necessidade de Compra</h1><p>Materiais críticos para reposição · Emitido em ${new Date().toLocaleDateString('pt-BR')}</p></header>${content}`;
  document.body.appendChild(root);
  const cleanup = () => { root.remove(); window.removeEventListener('afterprint', cleanup); };
  window.addEventListener('afterprint', cleanup);
  window.print();
}

function printStockFullReport() {
  const report = window.__lumerisStockPrintData;
  if (!report) {
    window.alert('Os dados do estoque ainda não estão disponíveis.');
    return;
  }
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
  const table = (headers, rows) => `<table><thead><tr>${headers.map((header) => `<th>${escape(header)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
  const itemRows = report.items.map((item) => `<tr><td>${escape(item.code)}</td><td><strong>${escape(item.name)}</strong><small>${escape(item.description || '')}</small></td><td>${escape(item.category)}</td><td>${escape(item.unit)}</td><td>${escape(item.quantity)}</td><td>${escape(item.minQuantity)}</td><td>${escape(item.maxQuantity)}</td><td>${escape(item.averageCost)}</td><td>${escape(item.totalValue)}</td><td>${escape(item.status)}</td></tr>`);
  const entryRows = report.movements.filter((movement) => movement.type === 'entrada').map((movement) => `<tr><td>${escape(movement.date)}</td><td>${escape(movement.itemName)}</td><td>${escape(movement.quantity)} ${escape(movement.unit)}</td><td>${escape(movement.unitCost)}</td><td>${escape(movement.totalCost)}</td><td>${escape(movement.reference)}</td><td>${escape(movement.context)}</td><td>${escape(movement.responsible)}</td></tr>`);
  const exitRows = report.movements.filter((movement) => movement.type === 'saida').map((movement) => `<tr><td>${escape(movement.date)}</td><td>${escape(movement.itemName)}</td><td>${escape(movement.quantity)} ${escape(movement.unit)}</td><td>${escape(movement.unitCost)}</td><td>${escape(movement.totalCost)}</td><td>${escape(movement.reference)}</td><td>${escape(movement.context)}</td><td>${escape(movement.responsible)}</td></tr>`);
  const purchaseRows = report.purchase.map((item) => `<tr><td>${escape(item.code)}</td><td><strong>${escape(item.name)}</strong></td><td>${escape(item.category)}</td><td>${escape(item.quantity)}</td><td>${escape(item.minQuantity)}</td><td>${escape(item.suggestion)}</td><td>${escape(item.averageCost)}</td><td>${escape(item.suggestedValue)}</td></tr>`);
  const section = (title, html) => `<section class="print-section"><h2>${escape(title)}</h2>${html}</section>`;
  const root = document.createElement('div');
  root.id = 'stockFullPrintRoot';
  root.innerHTML = `<header><h1>Relatório completo do estoque</h1><p>Emitido em ${escape(report.emittedAt)} · Período das movimentações: ${escape(report.period)}</p></header>
    ${section(`Resumo geral`, table(['Indicador', 'Valor'], [
      `<tr><td>Valor total em estoque</td><td>${escape(report.summary.totalValue)}</td></tr>`,
      `<tr><td>Itens ativos</td><td>${escape(report.summary.activeItems)}</td></tr>`,
      `<tr><td>Itens a comprar</td><td>${escape(report.summary.purchaseItems)}</td></tr>`,
      `<tr><td>Itens abaixo do mínimo</td><td>${escape(report.summary.belowMin)}</td></tr>`,
      `<tr><td>Itens zerados</td><td>${escape(report.summary.zero)}</td></tr>`,
      `<tr><td>Itens acima do máximo</td><td>${escape(report.summary.aboveMax)}</td></tr>`,
      `<tr><td>Entradas no período</td><td>${escape(report.summary.entries)}</td></tr>`,
      `<tr><td>Saídas no período</td><td>${escape(report.summary.exits)}</td></tr>`
    ]))}
    ${section(`Todos os materiais em estoque`, table(['Código', 'Material', 'Categoria', 'Unidade', 'Saldo', 'Mínimo', 'Máximo', 'Custo médio', 'Valor total', 'Situação'], itemRows))}
    ${section(`Todas as entradas (${entryRows.length})`, entryRows.length ? table(['Data', 'Material', 'Quantidade', 'Custo unit.', 'Valor total', 'Fornecedor / NF', 'Projeto', 'Responsável'], entryRows) : '<p>Nenhuma entrada registrada.</p>')}
    ${section(`Todas as saídas (${exitRows.length})`, exitRows.length ? table(['Data', 'Material', 'Quantidade', 'Custo unit.', 'Valor total', 'Tipo / destino', 'Projeto / motivo', 'Responsável'], exitRows) : '<p>Nenhuma saída registrada.</p>')}
    ${section(`Lista completa para compra (${purchaseRows.length})`, purchaseRows.length ? table(['Código', 'Material', 'Categoria', 'Saldo', 'Mínimo', 'Qtd. sugerida', 'Custo médio', 'Valor sugerido'], purchaseRows) : '<p>Não há itens críticos para compra no momento.</p>')}`;
  document.body.appendChild(root);
  const cleanup = () => { root.remove(); window.removeEventListener('afterprint', cleanup); };
  window.addEventListener('afterprint', cleanup);
  window.print();
}

export default function EstoquePage() {
  return (
    <section className={"view estoque-page"} id={"estoque"}>
      <header className={"stock-page-header"}>
        <div className={"stock-page-heading"}>
          <span className={"stock-eyebrow"}>Controle operacional</span>
          <h1>Estoque</h1>
          <p>Gerencie materiais, movimentações, níveis mínimos e necessidades de compra em um único lugar.</p>
        </div>
        <div className={"stock-header-actions"}>
          <button className={"secondary-btn stock-import-btn stock-header-action"} type={"button"} onClick={printStockFullReport}>
            <span aria-hidden={"true"}>▤</span>
            {"Imprimir relatório completo"}
          </button>
          <button className={"primary-btn stock-import-btn stock-header-action"} id={"addStockSpreadsheetBtn"} type={"button"}>
            <span aria-hidden={"true"}>＋</span>
            {"Adicionar planilha de estoque"}
          </button>
          <button className={"secondary-btn stock-import-btn stock-header-action"} id={"importIluminarStockBtn"} type={"button"}>
            <span aria-hidden={"true"}>↻</span>
            {"Atualizar planilha Lumeris"}
          </button>
          <input id={"stockSpreadsheetFileInput"} className={"hidden"} type={"file"} accept={".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"} />
        </div>
      </header>
      <nav className={"stock-tabs-shell"} aria-label={"Seções do estoque"}>
      <div className={"toolbar invoice-kind-tabs"} id={"stockTabs"}>
        <button type={"button"} className={"chip-tab active"} data-stock-tab={"itens"}>
          {"Itens"}
        </button>
        <button type={"button"} className={"chip-tab"} data-stock-tab={"entrada"}>
          {"Entrada de Material"}
        </button>
        <button type={"button"} className={"chip-tab"} data-stock-tab={"saida"}>
          {"Saída de Material"}
        </button>
        <button type={"button"} className={"chip-tab"} data-stock-tab={"compras"}>
          {"Necessidade de Compra"}
        </button>
        <button type={"button"} className={"chip-tab"} data-stock-tab={"solicitacoes"}>
          {"Verificar solicitações de materiais"}
        </button>

      </div>
      </nav>
      <div id={"stockItemsOverview"}>
      <div className={"stock-section-intro"}>
        <div>
          <span className={"stock-section-label"}>Visão geral</span>
          <h2>Resumo do estoque</h2>
        </div>
      </div>
      <div className={"stock-period-filter"} aria-label={"Período das movimentações do estoque"}>
        <label htmlFor={"stockMovementPeriodMode"}>Período das movimentações</label>
        <select id={"stockMovementPeriodMode"}>
          <option value={"month"}>Por mês</option>
          <option value={"custom"}>Período personalizado</option>
        </select>
        <input id={"stockMovementPeriodMonth"} type={"month"} aria-label={"Mês das movimentações"} />
        <div id={"stockMovementCustomRange"} className={"stock-period-custom-range hidden"}>
          <label htmlFor={"stockMovementPeriodStart"}>De</label>
          <input id={"stockMovementPeriodStart"} type={"date"} />
          <label htmlFor={"stockMovementPeriodEnd"}>Até</label>
          <input id={"stockMovementPeriodEnd"} type={"date"} />
        </div>
        <small id={"stockMovementPeriodCaption"}>Valores de entradas e saídas no mês selecionado.</small>
      </div>
      <div className={"kpi-grid stock-alert-kpis"}>
        <article className={"kpi"}>
          <span>
            {"Valor total em estoque"}
          </span>
          <strong id={"stockTotalValue"}>
            {"R$ 0,00"}
          </strong>
        </article>
        <article className={"kpi stock-filter-kpi stock-month-detail-kpi"} data-stock-purchase-details="true" role={"button"} tabIndex={0} aria-label={"Abrir lista de itens a comprar"}>
          <span>
            {"Itens a comprar"}
          </span>
          <strong id={"stockPurchaseCount"}>
            {"0"}
          </strong>
          <small> Clique para ver os materiais</small>
        </article>
        <article className={"kpi stock-filter-kpi"} data-stock-status-filter={"abaixo_minimo"} role={"button"} tabIndex={"0"}>
          <span>
            {"Itens abaixo do mínimo"}
          </span>
          <strong id={"stockAlertBelowMin"}>
            {"0"}
          </strong>
        </article>
        <article className={"kpi stock-filter-kpi"} data-stock-status-filter={"zerado"} role={"button"} tabIndex={"0"}>
          <span>
            {"Itens zerados"}
          </span>
          <strong id={"stockAlertZero"}>
            {"0"}
          </strong>
        </article>
        <article className={"kpi stock-filter-kpi"} data-stock-status-filter={"acima_maximo"} role={"button"} tabIndex={"0"}>
          <span>
            {"Itens acima do máximo"}
          </span>
          <strong id={"stockAlertAboveMax"}>
            {"0"}
          </strong>
        </article>
        <article className={"kpi stock-month-detail-kpi"} role={"button"} tabIndex={0} data-stock-month-details={"entrada"} aria-label={"Abrir lista de entradas do mês"}>
          <span id={"stockMonthEntryLabel"}>
            {"Entradas no mês"}
          </span>
          <strong id={"stockMonthEntryTotal"}>
            {"R$ 0,00"}
          </strong>
          <small> Clique para ver as movimentações</small>
        </article>
        <article className={"kpi stock-month-detail-kpi"} role={"button"} tabIndex={0} data-stock-month-details={"saida"} aria-label={"Abrir lista de saídas do mês"}>
          <span id={"stockMonthExitLabel"}>
            {"Saídas no mês"}
          </span>
          <strong id={"stockMonthExitTotal"}>
            {"R$ 0,00"}
          </strong>
          <small> Clique para ver as movimentações</small>
        </article>
        <article className={"kpi"}>
          <span id={"stockMonthResultLabel"}>
            {"Resultado do mês"}
          </span>
          <strong id={"stockMonthResultTotal"}>
            {"R$ 0,00"}
          </strong>
        </article>
      </div>
      <div className={"stock-quick-search"} role={"search"} aria-label={"Pesquisar peças no estoque"}>
        <label htmlFor={"stockQuickSearch"}>Buscar peça por nome ou código</label>
        <input
          id={"stockQuickSearch"}
          type={"search"}
          placeholder={"Digite o nome, código ou descrição da peça..."}
          autoComplete={"off"}
          aria-describedby={"stockQuickSearchHelp"}
        />
        <small id={"stockQuickSearchHelp"}>A pesquisa localiza peças em todas as categorias, sem precisar abrir cada categoria.</small>
      </div>
      <section id={"stockQuickSearchResults"} className={"stock-quick-search-results hidden"} aria-live={"polite"} aria-label={"Resultados da pesquisa de peças"}></section>
      <section className={"stock-category-section"} aria-labelledby={"stockCategoryHeading"}>
        <div className={"stock-category-section-head"}>
          <div>
            <span className={"stock-section-label"}>Materiais por categoria</span>
            <h2 id={"stockCategoryHeading"}>Navegue pelo estoque visualmente</h2>
            <p>Selecione uma categoria para ver todos os materiais e a situação de cada saldo.</p>
          </div>
          <div className={"stock-health-legend"}>
            <span className={"health-good"}><i></i>Estoque saudável</span>
            <span className={"health-warning"}><i></i>Acabando</span>
            <span className={"health-urgent"}><i></i>Compra urgente</span>
          </div>
        </div>
        <div className={"stock-category-grid"} id={"stockCategoryCards"}></div>
        <section className={"stock-category-detail hidden"} id={"stockCategoryDetail"}>
          <div className={"stock-category-detail-head"}>
            <div><span>Categoria selecionada</span><h3 id={"stockCategoryDetailTitle"}>Materiais</h3></div>
            <button type={"button"} className={"secondary-btn"} id={"closeStockCategoryDetail"}>Fechar</button>
          </div>
          <section className={"panel stock-filter-panel stock-category-filter-panel"}>
        <div className={"panel-head"}>
          <h2>
            {"Filtros desta categoria"}
          </h2>
          <button className={"secondary-btn"} id={"clearStockFilters"} type={"button"}>
            {"Limpar filtros"}
          </button>
        </div>
        <div className={"toolbar stock-filter-toolbar"}>
          <label className={"toolbar-period"}>
            {"De "}
            <input id={"stockFilterStart"} type={"date"} className={"toolbar-date"} />
          </label>
          <label className={"toolbar-period"}>
            {"Até "}
            <input id={"stockFilterEnd"} type={"date"} className={"toolbar-date"} />
          </label>
          <label>
            {"Tipo "}
            <select id={"stockFilterType"}>
              <option value={""}>
                {"Todos"}
              </option>
              <option value={"entrada"}>
                {"Entradas"}
              </option>
              <option value={"saida"}>
                {"Saídas"}
              </option>
            </select>
          </label>
          <label>
            {"Projeto "}
            <select id={"stockFilterProject"}></select>
          </label>
          <label>
            {"Item "}
            <select id={"stockFilterItem"}></select>
          </label>
          <label>
            {"Situação do item "}
            <select id={"stockFilterStatus"}>
              <option value={""}>
                {"Todas"}
              </option>
              <option value={"comprar"}>
                {"A comprar"}
              </option>
              <option value={"abaixo_minimo"}>
                {"Abaixo do mínimo"}
              </option>
              <option value={"zerado"}>
                {"Itens zerados"}
              </option>
              <option value={"inativo"}>
                {"Inativos"}
              </option>
              <option value={"acima_maximo"}>
                {"Acima do máximo"}
              </option>
            </select>
          </label>
          <label>
            {"Categoria "}
            <select id={"stockFilterCategory"}></select>
          </label>
          <button className={"primary-btn"} id={"applyStockFilters"} type={"button"}>
            {"Aplicar filtros"}
          </button>
        </div>
          </section>
          <div className={"stock-material-grid"} id={"stockCategoryItemCards"}></div>
        </section>
      </section>
      </div>
      <div className={"stock-panel"} data-stock-panel={"itens"}>
        <div className={"stock-items-layout stock-legacy-hidden"}>
          <section className={"panel stock-items-panel"}>
            <div className={"panel-head stock-items-head"}>
              <div>
                <h2>
                  {"Itens cadastrados"}
                </h2>
                <small className={"muted"} id={"stockItemCount"}>
                  {"0 itens em estoque"}
                </small>
              </div>
              <input id={"stockItemSearch"} type={"search"} placeholder={"Buscar código, nome, descrição, categoria"} />
            </div>
            <div className={"table-wrap stock-items-wrap"}>
              <table className={"stock-items-table"}>
                <thead>
                  <tr>
                    <th>
                      {"Código"}
                    </th>
                    <th>
                      {"Descrição do item"}
                    </th>
                    <th>
                      {"Categoria"}
                    </th>
                    <th>
                      {"Unidade"}
                    </th>
                    <th className={"money"}>
                      {"Saldo"}
                    </th>
                    <th className={"money"}>
                      {"Mínimo"}
                    </th>
                    <th className={"money"}>
                      {"Máximo"}
                    </th>
                    <th className={"money"}>
                      {"Custo médio"}
                    </th>
                    <th className={"money"}>
                      {"Valor total"}
                    </th>
                    <th>
                      {"Status"}
                    </th>
                    <th>
                      {"Ações"}
                    </th>
                  </tr>
                </thead>
                <tbody id={"stockItemTable"}></tbody>
              </table>
            </div>
          </section>
          <form className={"panel form-panel stock-item-form-panel"} id={"stockItemForm"}>
            <button className={"secondary-btn stock-edit-back-btn hidden"} id={"backToStockItemsBtn"} type={"button"}>← Voltar para o estoque</button>
            <h2 id={"stockItemFormTitle"}>
              {"Novo item"}
            </h2>
            <input type={"hidden"} id={"stockItemId"} />
            <label>
              {"Código interno "}
              <input id={"stockInternalCode"} maxLength={"40"} />
            </label>
            <label>
              {"Código de barras "}
              <input id={"stockBarcode"} maxLength={"60"} />
            </label>
            <label className={"full"}>
              {"Nome do item "}
              <input id={"stockName"} required maxLength={"120"} autoComplete={"off"} />
            </label>
            <label className={"full"}>
              {"Descrição "}
              <input id={"stockDescription"} maxLength={"200"} />
            </label>
            <label>
              {"Categoria "}
              <select id={"stockCategory"}></select>
            </label>
            <label className={"hidden"} id={"stockNewCategoryWrap"}>
              {"Nova categoria "}
              <input id={"stockNewCategory"} maxLength={"60"} />
            </label>
            <label>
              {"Subcategoria "}
              <input id={"stockSubcategory"} maxLength={"60"} />
            </label>
            <label>
              {"Marca "}
              <input id={"stockBrand"} maxLength={"60"} />
            </label>
            <label>
              {"Modelo "}
              <input id={"stockModel"} maxLength={"60"} />
            </label>
            <label>
              {"Unidade de medida "}
              <select id={"stockUnit"}>
                <option value={"unidade"}>
                  {"Unidade"}
                </option>
                <option value={"peca"}>
                  {"Peça"}
                </option>
                <option value={"metro"}>
                  {"Metro"}
                </option>
                <option value={"metro_quadrado"}>
                  {"Metro quadrado"}
                </option>
                <option value={"metro_cubico"}>
                  {"Metro cúbico"}
                </option>
                <option value={"quilo"}>
                  {"Quilo"}
                </option>
                <option value={"litro"}>
                  {"Litro"}
                </option>
                <option value={"caixa"}>
                  {"Caixa"}
                </option>
                <option value={"pacote"}>
                  {"Pacote"}
                </option>
                <option value={"rolo"}>
                  {"Rolo"}
                </option>
              </select>
            </label>
            <label>
              {"Fornecedor principal "}
              <select id={"stockSupplier"}></select>
            </label>
            <label>
              {"Localização física "}
              <select id={"stockLocation"}></select>
            </label>
            <label>
              {"Quantidade atual "}
              <input id={"stockQuantity"} type={"number"} min={"0"} step={"0.01"} defaultValue={"0"} required />
              <small id={"stockQuantityEditHint"} className={"muted hidden"}>O saldo não pode ser alterado na edição do item. Registre uma entrada ou saída de material.</small>
            </label>
            <label>
              {"Estoque mínimo "}
              <input id={"stockMinQuantity"} type={"number"} min={"0"} step={"0.01"} defaultValue={"0"} />
            </label>
            <label>
              {"Estoque máximo "}
              <input id={"stockMaxQuantity"} type={"number"} min={"0"} step={"0.01"} defaultValue={"0"} />
            </label>
            <label>
              {"Valor unitário "}
              <input id={"stockAverageCost"} type={"number"} min={"0"} step={"0.01"} defaultValue={"0"} />
            </label>
            <label className={"checkbox-line"}>
              <input id={"stockActive"} type={"checkbox"} defaultChecked />
              {" Ativo "}
            </label>
            <label className={"full"}>
              {"Observações "}
              <textarea id={"stockNotes"} rows={"2"} maxLength={"300"}></textarea>
            </label>
            <div className={"form-actions"}>
              <button className={"secondary-btn hidden"} id={"cancelStockItemEditBtn"} type={"button"}>
                {"Cancelar edição"}
              </button>
              <button className={"primary-btn"} id={"saveStockItemBtn"} type={"submit"}>
                {"Salvar item"}
              </button>
            </div>
          </form>
        </div>
      </div>
      <div className={"stock-panel hidden"} data-stock-panel={"entrada"}>
        <div className={"stock-single-form"}>
          <form className={"panel form-panel"} id={"stockEntryForm"}>
            <h2>
              {"Entrada de material"}
            </h2>
            <label>
              {"Data da entrada "}
              <input id={"stockEntryDate"} type={"date"} required />
            </label>
            <label>
              {"Fornecedor "}
              <div className={"inline-control"}>
                <select id={"stockEntrySupplier"}></select>
                <button className={"secondary-btn"} id={"newStockEntrySupplierBtn"} type={"button"}>
                  {"Novo fornecedor"}
                </button>
              </div>
            </label>
            <label className={"full stock-entry-first-item-field"}>
              {"Item "}
              <div className={"inline-control stock-entry-item-picker"}>
                <select id={"stockEntryItem"} required></select>
                <button className={"secondary-btn"} id={"newStockEntryItemBtn"} type={"button"}>＋ Novo item</button>
              </div>
            </label>
            <div className={"stock-entry-first-line full"}>
              <label>
                {"Quantidade "}
                <input id={"stockEntryQuantity"} type={"number"} min={"0.01"} step={"0.01"} required />
              </label>
              <label>
                {"Valor unitário "}
                <input id={"stockEntryUnitCost"} type={"number"} min={"0"} step={"0.01"} required />
                <button className={"secondary-btn stock-average-cost-btn"} id={"replicateStockAverageCostBtn"} type={"button"}>Replicar valor médio do estoque</button>
              </label>
              <label>
                {"Valor total "}
                <input id={"stockEntryTotalCost"} type={"number"} step={"0.01"} disabled />
              </label>
            </div>
            <div className={"stock-entry-batch-tools full"}>
              <span>Adicione vários materiais no mesmo recebimento, mantendo a mesma data e os mesmos dados da nota.</span>
              <strong className={"stock-entry-batch-total"}>Total da entrada: <span id={"stockEntryBatchTotal"}>R$ 0,00</span></strong>
            </div>
            <div className={"stock-entry-extra-rows full"} id={"stockEntryExtraRows"}></div>
            <div className={"stock-entry-add-line-footer full"}>
              <button className={"secondary-btn"} id={"addStockEntryLineBtn"} type={"button"}>＋ Adicionar item</button>
            </div>
            <label>
              {"Número da NF "}
              <input id={"stockEntryInvoiceNumber"} maxLength={"40"} />
            </label>
            <label>
              {"NF de despesa vinculada "}
              <select id={"stockEntryInvoice"}></select>
            </label>
            <label>
              {"Pedido de compra "}
              <select id={"stockEntryPurchaseRequest"}></select>
            </label>
            <label>
              {"Conta a pagar vinculada "}
              <select id={"stockEntryTransaction"}></select>
            </label>
            <label>
              {"Projeto vinculado "}
              <select id={"stockEntryProject"}></select>
            </label>
            <label className={"full"}>
              {"Observações "}
              <textarea id={"stockEntryNotes"} rows={"2"} maxLength={"300"}></textarea>
            </label>
            <button className={"primary-btn"} type={"submit"}>
              {"Registrar entrada"}
            </button>
          </form>
          <section className={"panel stock-legacy-hidden"}>
            <div className={"panel-head"}>
              <h2>
                {"Últimas entradas"}
              </h2>
            </div>
            <div className={"report-list"} id={"stockEntryList"}></div>
          </section>
        </div>
      </div>
      <div className={"stock-panel hidden"} data-stock-panel={"saida"}>
        <div className={"stock-single-form"}>
          <form className={"panel form-panel"} id={"stockExitForm"}>
            <h2>
              {"Saída de material"}
            </h2>
            <label>
              {"Data da saída "}
              <input id={"stockExitDate"} type={"date"} required />
            </label>
            <label className={"full stock-exit-item-field"}>
              {"Item "}
              <select id={"stockExitItem"} required></select>
            </label>
            <div className={"stock-exit-cost-grid full"}>
              <label>
                {"Quantidade "}
                <input id={"stockExitQuantity"} type={"number"} min={"0.01"} step={"0.01"} required />
              </label>
              <label>
                {"Custo unitário (R$) "}
                <input id={"stockExitUnitCost"} type={"text"} readOnly value={"R$ 0,00"} aria-live={"polite"} />
              </label>
              <label className={"stock-exit-total-field"}>
                {"Valor total (R$) "}
                <input id={"stockExitTotalCost"} type={"text"} readOnly value={"R$ 0,00"} aria-live={"polite"} />
              </label>
            </div>
            <div className={"stock-entry-batch-tools full stock-exit-batch-tools"}>
              <span>Adicione várias saídas no mesmo lançamento. Data, tipo, projeto e observações serão aplicados a todos os itens.</span>
              <strong className={"stock-entry-batch-total"}>Total das saídas: <span id={"stockExitBatchTotal"}>R$ 0,00</span></strong>
            </div>
            <div className={"stock-entry-extra-rows full"} id={"stockExitExtraRows"}></div>
            <div className={"stock-entry-add-line-footer full"}>
              <button className={"secondary-btn stock-exit-add-line-btn"} id={"addStockExitLineBtn"} type={"button"}>＋ Adicionar item</button>
            </div>
            <label>
              {"Tipo de saída "}
              <select id={"stockExitType"}>
                <option value={"consumo_projeto"}>
                  {"Consumo em projeto"}
                </option>
                <option value={"uso_interno"}>
                  {"Uso interno"}
                </option>
                <option value={"transferencia"}>
                  {"Transferência"}
                </option>
                <option value={"perda"}>
                  {"Perda"}
                </option>
                <option value={"avaria"}>
                  {"Avaria"}
                </option>
                <option value={"descarte"}>
                  {"Descarte"}
                </option>
                <option value={"emprestimo"}>
                  {"Empréstimo"}
                </option>
                <option value={"outro"}>
                  {"Outro"}
                </option>
              </select>
            </label>
            <label id={"stockExitProjectWrap"}>
              {"Projeto de destino "}
              <div className={"inline-control"}>
                <select id={"stockExitProject"}></select>
                <button className={"secondary-btn"} id={"newStockExitProjectBtn"} type={"button"}>
                  {"Novo projeto"}
                </button>
              </div>
            </label>
            <label id={"stockExitCostCenterWrap"}>
              {"Centro de custo interno "}
              <input id={"stockExitCostCenter"} maxLength={"120"} placeholder={"Ex.: Operação interna"} />
            </label>
            <label>
              {"Funcionário/equipe que recebeu "}
              <input id={"stockExitRecipient"} maxLength={"120"} />
            </label>
            <label className={"full"}>
              {"Motivo "}
              <input id={"stockExitReason"} maxLength={"200"} />
            </label>
            <label className={"full"}>
              {"Observações "}
              <textarea id={"stockExitNotes"} rows={"2"} maxLength={"300"}></textarea>
            </label>
            <button className={"primary-btn"} type={"submit"}>
              {"Registrar saída"}
            </button>
          </form>
          <section className={"panel stock-legacy-hidden"}>
            <div className={"panel-head"}>
              <h2>
                {"Últimas saídas"}
              </h2>
            </div>
            <div className={"report-list"} id={"stockExitList"}></div>
          </section>
        </div>
      </div>
      <div className={"stock-panel hidden"} data-stock-panel={"compras"}>
        <section className={"stock-purchase-cards-section"}>
          <div className={"panel"} style={{ marginBottom: 12 }}>
            <div className={"panel-head"}><div><h2>Pedidos e teto mensal de compras</h2><small className={"muted"}>Solicite reposições, respeite o teto aprovado e registre o recebimento contra o pedido.</small></div></div>
            <div id={"stockPurchaseRequests"} className={"report-list"}></div>
          </div>
          <div className={"stock-category-section-head"}>
            <div>
              <span className={"stock-section-label"}>Compra urgente</span>
              <h2>Materiais críticos por categoria</h2>
              <p>São exibidos somente os materiais em vermelho, que exigem reposição urgente.</p>
            </div>
            <button className={"secondary-btn stock-print-purchase-btn"} type={"button"} onClick={printStockPurchaseList}>
              <span aria-hidden={"true"}>▤</span> Imprimir lista
            </button>
          </div>
          <div className={"stock-purchase-category-grid"} id={"stockPurchaseCategoryCards"}></div>
          <table className={"stock-legacy-hidden"} aria-hidden={"true"}>
            <tbody id={"stockPurchaseNeedTable"}></tbody>
          </table>
        </section>
      </div>
      <div className={"stock-panel hidden"} data-stock-panel={"solicitacoes"}>
        <section className={"panel"}>
          <div className={"panel-head"}><div><h2>Solicitações de materiais</h2><small className={"muted"}>Solicitações enviadas pela equipe de instalação. O estoque é responsável por registrar a saída para o projeto.</small></div></div>
          <div id={"stockMaterialRequestSummary"} className={"kpi-grid"}></div>
          <div id={"stockMaterialRequestList"} className={"report-list"}></div>
        </section>
      </div>
      <dialog id={"stockEntryNewItemDialog"} className={"stock-entry-new-item-dialog"}>
        <form id={"stockEntryNewItemForm"} className={"stock-entry-new-item-form"}>
          <div className={"stock-entry-new-item-head"}>
            <div>
              <span className={"stock-section-label"}>Entrada de material</span>
              <h2>Cadastrar novo item</h2>
              <p>O item será cadastrado no estoque e selecionado nesta entrada. Informe a quantidade e o custo logo após.</p>
            </div>
            <button id={"closeStockEntryNewItemDialog"} className={"secondary-btn"} type={"button"}>Fechar</button>
          </div>
          <div className={"form-grid"}>
            <label className={"full"}>Nome do item<input id={"stockEntryNewItemName"} maxLength={"120"} required autoComplete={"off"} /></label>
            <label>Código interno<input id={"stockEntryNewItemCode"} maxLength={"40"} placeholder={"Gerado automaticamente se vazio"} /></label>
            <label>Categoria
              <select id={"stockEntryNewItemCategory"} required>
                <option value={""}>Selecione uma categoria</option>
              </select>
            </label>
            <label>Unidade de medida
              <select id={"stockEntryNewItemUnit"} required>
                <option value={"unidade"}>Unidade</option>
                <option value={"peca"}>Peça</option>
                <option value={"metro"}>Metro</option>
                <option value={"metro_quadrado"}>Metro quadrado</option>
                <option value={"metro_cubico"}>Metro cúbico</option>
                <option value={"quilo"}>Quilo</option>
                <option value={"litro"}>Litro</option>
                <option value={"caixa"}>Caixa</option>
                <option value={"pacote"}>Pacote</option>
                <option value={"rolo"}>Rolo</option>
              </select>
            </label>
            <label className={"full"}>Descrição<input id={"stockEntryNewItemDescription"} maxLength={"200"} /></label>
          </div>
          <div className={"stock-entry-new-item-actions"}>
            <button id={"cancelStockEntryNewItemBtn"} className={"secondary-btn"} type={"button"}>Cancelar</button>
            <button className={"primary-btn"} type={"submit"}>Cadastrar e selecionar item</button>
          </div>
        </form>
      </dialog>
      <dialog id={"stockMonthlyMovementsDialog"} className={"stock-monthly-movements-dialog"}>
        <div className={"stock-monthly-movements-modal"}>
          <div className={"stock-monthly-movements-head"}>
            <div><span className={"stock-section-label"}>Resumo mensal</span><h2 id={"stockMonthlyMovementsTitle"}>Movimentações do mês</h2><p id={"stockMonthlyMovementsSubtitle"}>Todas as movimentações do mês atual.</p></div>
            <button id={"closeStockMonthlyMovementsDialog"} className={"secondary-btn"} type={"button"}>Fechar</button>
          </div>
          <div id={"stockMonthlyMovementsSummary"} className={"stock-monthly-movements-summary"}></div>
          <div id={"stockMonthlyMovementsList"} className={"stock-monthly-movements-list"}></div>
        </div>
      </dialog>
    </section>
  );
}
