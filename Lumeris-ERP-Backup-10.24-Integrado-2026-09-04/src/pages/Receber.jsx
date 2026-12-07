import React from 'react';
import './ContasFinanceiras.css';
import './Receber.css';

export default function ReceberPage() {
  return (
    <section className={"view"} id={"receber"}>
      <section className={"financial-accounts-hero"}>
        <div>
          <span className={"eyebrow"}>{"Financeiro operacional"}</span>
          <h2>{"Contas a receber"}</h2>
          <p>{"Cobranças, parcelas e recebimentos. Ao cadastrar uma conta, vincule-a ao projeto para que ela apareça automaticamente no financeiro do projeto."}</p>
        </div>
        <button className={"primary-btn"} type={"button"} data-new-finance-transaction={"receber"}>{"+ Conta a receber"}</button>
      </section>
      <div className={"toolbar"}>
        <input id={"receberSearch"} type={"search"} placeholder={"Buscar cliente, descrição, categoria"} />
        <select id={"receberCompanyFilter"} aria-label={"Empresa das contas a receber"} defaultValue={"todos"}>
          <option value={"todos"}>Todas as empresas</option>
          <option value={"lumeris"}>Somente Lumeris</option>
          <option value={"iluminar"}>Somente Iluminar</option>
        </select>
        <select id={"receberStatus"}>
          <option value={"todos"}>
            {"Todos os status"}
          </option>
          <option value={"aberto"}>
            {"Em aberto"}
          </option>
          <option value={"recebido"}>
            {"Recebido"}
          </option>
          <option value={"vencido"}>
            {"Vencido"}
          </option>
        </select>
        <select id={"receberPeriodMode"} aria-label={"Período das contas a receber"}>
          <option value={"mes_atual"}>
            {"Mês atual"}
          </option>
          <option value={"ano"}>
            {"Ano"}
          </option>
          <option value={"periodo"}>
            {"Período específico"}
          </option>
          <option value={"todos"}>
            {"Todos os períodos"}
          </option>
        </select>
        <select id={"receberYear"} className={"toolbar-year hidden"} aria-label={"Ano das contas a receber"}></select>
        <label className={"toolbar-period hidden"} data-transaction-custom-period={"receber"}>
          {"De "}
          <input id={"receberPeriodStart"} type={"date"} className={"toolbar-date"} />
        </label>
        <label className={"toolbar-period hidden"} data-transaction-custom-period={"receber"}>
          {"Até "}
          <input id={"receberPeriodEnd"} type={"date"} className={"toolbar-date"} />
        </label>
        <strong className={"toolbar-total"} id={"receberTotal"}>
          {"Total: R$ 0,00"}
        </strong>
        <button className={"secondary-btn"} data-export-csv={"receber"} type={"button"}>
          {"Exportar CSV"}
        </button>
      </div>
      <div className={"table-wrap"}>
        <table>
          <thead>
            <tr>
              <th>
                {"Vencimento"}
              </th>
              <th>
                {"Cliente"}
              </th>
              <th>
                {"Descrição"}
              </th>
              <th>
                {"Parcela"}
              </th>
              <th>
                {"Categoria"}
              </th>
              <th>
                {"Status"}
              </th>
              <th className={"money"}>
                {"Valor"}
              </th>
              <th>
                {"Ações"}
              </th>
            </tr>
          </thead>
          <tbody id={"receberTable"}></tbody>
        </table>
      </div>
    </section>
  );
}
