import React from 'react';
import './Pessoas.css';

export default function ClientesPage() {
  return (
    <section className={"view"} id={"clientes"}>
      <div className={"split"}>
        <form className={"panel form-panel"} id={"clientForm"}>
          <h2 id={"clientFormTitle"}>{"Novo cliente"}</h2>
          <input type={"hidden"} id={"clientId"} />
          <label>
            {"Código do cliente "}
            <input id={"clientPublicId"} readOnly placeholder={"Gerado automaticamente ao salvar"} />
          </label>
          <label>
            {"Nome "}
            <input id={"clientName"} required maxLength={"80"} />
          </label>
          <label>
            {"Telefone "}
            <input id={"clientPhone"} type={"tel"} maxLength={"30"} />
          </label>
          <label>
            {"CPF "}
            <input id={"clientCpf"} inputMode={"numeric"} maxLength={"14"} />
          </label>
          <label>
            {"CNPJ "}
            <input id={"clientCnpj"} inputMode={"numeric"} maxLength={"18"} />
          </label>
          <label>
            {"Documento adicional "}
            <input id={"clientDocument"} maxLength={"30"} />
          </label>
          <label>
            {"E-mail ou outro contato "}
            <input id={"clientContact"} maxLength={"80"} />
          </label>
          <button className={"primary-btn"} id={"clientSaveButton"} type={"submit"}>
            {"Salvar cliente"}
          </button>
        </form>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>{"Clientes"}</h2>
            <input id={"clientSearch"} type={"search"} placeholder={"Buscar nome, ID, telefone, CPF ou CNPJ"} />
          </div>
          <div className={"people-list"} id={"clientList"}></div>
        </section>
      </div>
    </section>
  );
}
