import React from 'react';
import './Banco.css';

export default function BancoPage() {
  return (
    <section className={"view"} id={"banco"}>
      <div className={"toolbar bank-toolbar"}>
        <label className={"secondary-btn file-btn light-file"} htmlFor={"ofxFile"}>
          {"Importar OFX"}
        </label>
        <input id={"ofxFile"} type={"file"} accept={".ofx,application/x-ofx,text/plain"} />
        <button className={"secondary-btn"} id={"openBankBulkImportBtn"} type={"button"}>
          {"Importar classificações"}
        </button>
        <input id={"bankSearch"} type={"search"} placeholder={"Buscar historico, banco, documento"} />
        <select id={"bankCategoryFilter"}>
          <option value={"todas"}>
            {"Todas as categorias"}
          </option>
        </select>
        <select id={"bankStatus"}>
          <option value={"todos"}>
            {"Todos"}
          </option>
          <option value={"pendente"}>
            {"Pendentes"}
          </option>
          <option value={"conciliado"}>
            {"Conciliados"}
          </option>
          <option value={"classificado"}>
            {"Classificados"}
          </option>
        </select>
        <select id={"bankAccountFilter"}>
          <option value={"todas"}>
            {"Todas as contas"}
          </option>
        </select>
        <label>
          {"De "}
          <input id={"bankDateStart"} type={"date"} />
        </label>
        <label>
          {"Até "}
          <input id={"bankDateEnd"} type={"date"} />
        </label>
        <label>
          {"Mês "}
          <select id={"bankMonthFilter"}>
            <option value={""}>
              {"Todos"}
            </option>
            <option value={"01"}>
              {"Janeiro"}
            </option>
            <option value={"02"}>
              {"Fevereiro"}
            </option>
            <option value={"03"}>
              {"Março"}
            </option>
            <option value={"04"}>
              {"Abril"}
            </option>
            <option value={"05"}>
              {"Maio"}
            </option>
            <option value={"06"}>
              {"Junho"}
            </option>
            <option value={"07"}>
              {"Julho"}
            </option>
            <option value={"08"}>
              {"Agosto"}
            </option>
            <option value={"09"}>
              {"Setembro"}
            </option>
            <option value={"10"}>
              {"Outubro"}
            </option>
            <option value={"11"}>
              {"Novembro"}
            </option>
            <option value={"12"}>
              {"Dezembro"}
            </option>
          </select>
        </label>
        <label>
          {"Ano "}
          <input id={"bankYearFilter"} type={"number"} min={"2000"} max={"2100"} step={"1"} placeholder={"Todos"} />
        </label>
        <button className={"secondary-btn"} id={"exportBankCsv"} type={"button"}>
          {"Exportar CSV"}
        </button>
      </div>
      <section className={"panel bank-sync-panel"}>
        <div className={"panel-head"}>
          <div>
            <h2>
              {"Contas bancárias por CNPJ"}
            </h2>
            <small className={"muted"}>
              {"Contas atuais preservadas e quatro novas posições preparadas para cadastro."}
            </small>
          </div>
          <small className={"muted"}>
            {"Sincronize o extrato de cada conta após configurar os dados bancários."}
          </small>
        </div>
        <div className={"bank-sync-list"} id={"bankSyncList"}></div>
      </section>
      <div className={"kpi-grid bank-kpis"}>
        <article className={"kpi"}>
          <span>
            {"Entradas importadas"}
          </span>
          <strong id={"bankInTotal"}>
            {"R$ 0,00"}
          </strong>
          <small id={"bankInCount"}>
            {"0 movimentos"}
          </small>
        </article>
        <article className={"kpi"}>
          <span>
            {"Saidas importadas"}
          </span>
          <strong id={"bankOutTotal"}>
            {"R$ 0,00"}
          </strong>
          <small id={"bankOutCount"}>
            {"0 movimentos"}
          </small>
        </article>
        <article className={"kpi"}>
          <span>
            {"Saldo movimentado"}
          </span>
          <strong id={"bankNetTotal"}>
            {"R$ 0,00"}
          </strong>
          <small>
            {"No extrato importado"}
          </small>
        </article>
        <article className={"kpi"}>
          <span>
            {"Pendentes"}
          </span>
          <strong id={"bankPendingCount"}>
            {"0"}
          </strong>
          <small>
            {"Movimentos sem conciliacao"}
          </small>
        </article>
      </div>
      <div className={"table-wrap"}>
        <table>
          <thead>
            <tr>
              <th>
                {"Data"}
              </th>
              <th>
                {"Tipo"}
              </th>
              <th>
                {"Historico"}
              </th>
              <th>
                {"Categoria"}
              </th>
              <th>
                {"Grupo DRE"}
              </th>
              <th>
                {"Status"}
              </th>
              <th className={"money"}>
                {"Valor"}
              </th>
              <th>
                {"Acoes"}
              </th>
            </tr>
          </thead>
          <tbody id={"bankTable"}></tbody>
        </table>
      </div>
    </section>
  );
}
