import React from 'react';
import './Pessoas.css';

export default function PessoasPage() {
  return (
    <section className={"view"} id={"pessoas"}>
      <div className={"split"}>
        <form className={"panel form-panel"} id={"personForm"}>
          <h2 id={"personFormTitle"}>
            {"Novo cliente ou fornecedor"}
          </h2>
          <input type={"hidden"} id={"personId"} />
          <label>
            {"ID único "}
            <input id={"personPublicId"} readOnly placeholder={"Gerado automaticamente ao salvar"} />
          </label>
          <label>
            {"Tipo "}
            <select id={"personType"} required>
              <option value={"cliente"}>
                {"Cliente"}
              </option>
              <option value={"fornecedor"}>
                {"Fornecedor"}
              </option>
              <option value={"ambos"}>
                {"Cliente e fornecedor"}
              </option>
            </select>
          </label>
          <label>
            {"Nome "}
            <input id={"personName"} required maxLength={"80"} />
          </label>
          <label>
            {"Telefone "}
            <input id={"personPhone"} type={"tel"} maxLength={"30"} />
          </label>
          <label>
            {"CPF "}
            <input id={"personCpf"} inputMode={"numeric"} maxLength={"14"} />
          </label>
          <label>
            {"CNPJ "}
            <input id={"personCnpj"} inputMode={"numeric"} maxLength={"18"} />
          </label>
          <label>
            {"Documento "}
            <input id={"personDocument"} maxLength={"30"} placeholder={"CPF, CNPJ ou identificação"} />
          </label>
          <label>
            {"Contato "}
            <input id={"personContact"} maxLength={"80"} placeholder={"E-mail ou outro contato"} />
          </label>
          <button className={"primary-btn"} id={"personSaveButton"} type={"submit"}>
            {"Salvar cadastro"}
          </button>
        </form>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Clientes e fornecedores"}
            </h2>
            <input id={"peopleSearch"} type={"search"} placeholder={"Buscar nome, ID, telefone, CPF ou CNPJ"} />
          </div>
          <div className={"people-list"} id={"peopleList"}></div>
        </section>
      </div>
    </section>
  );
}
