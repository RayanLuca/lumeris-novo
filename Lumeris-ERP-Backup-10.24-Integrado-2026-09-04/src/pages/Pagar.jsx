import React from 'react';
import './ContasFinanceiras.css';
import './Pagar.css';

export default function PagarPage() {
  return (
    <section className={"view"} id={"pagar"}>
      <section className={"financial-accounts-hero"}>
        <div>
          <span className={"eyebrow"}>{"Financeiro operacional"}</span>
          <h2>{"Contas a pagar"}</h2>
          <p>{"Compromissos, fornecedores e pagamentos. Ao cadastrar uma conta, vincule-a ao projeto para que ela apareça automaticamente nas contas a pagar do projeto."}</p>
        </div>
        <button className={"secondary-btn"} type={"button"} data-new-finance-transaction={"pagar"}>{"+ Conta a pagar"}</button>
      </section>
      <div className={"toolbar"}>
        <input id={"pagarSearch"} type={"search"} placeholder={"Buscar fornecedor, descrição, categoria"} />
        <select id={"pagarCompanyFilter"} aria-label={"Empresa das contas a pagar"} defaultValue={"todos"}>
          <option value={"todos"}>Todas as empresas</option>
          <option value={"lumeris"}>Somente Lumeris</option>
          <option value={"iluminar"}>Somente Iluminar</option>
        </select>
        <select id={"pagarStatus"}>
          <option value={"todos"}>
            {"Todos os status"}
          </option>
          <option value={"aberto"}>
            {"Em aberto"}
          </option>
          <option value={"pago"}>
            {"Pago"}
          </option>
          <option value={"vencido"}>
            {"Vencido"}
          </option>
        </select>
        <select id={"pagarPeriodMode"} defaultValue={"todos"} aria-label={"Período das contas a pagar"}>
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
        <select id={"pagarYear"} className={"toolbar-year hidden"} aria-label={"Ano das contas a pagar"}></select>
        <label className={"toolbar-period hidden"} data-transaction-custom-period={"pagar"}>
          {"De "}
          <input id={"pagarPeriodStart"} type={"date"} className={"toolbar-date"} />
        </label>
        <label className={"toolbar-period hidden"} data-transaction-custom-period={"pagar"}>
          {"Até "}
          <input id={"pagarPeriodEnd"} type={"date"} className={"toolbar-date"} />
        </label>
        <strong className={"toolbar-total"} id={"pagarTotal"}>
          {"Total: R$ 0,00"}
        </strong>
        <button className={"secondary-btn"} data-export-csv={"pagar"} type={"button"}>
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
                {"Fornecedor"}
              </th>
              <th>
                {"Descrição"}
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
          <tbody id={"pagarTable"}></tbody>
        </table>
      </div>
    </section>
  );
}
