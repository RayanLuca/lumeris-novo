import React from 'react';
import './Pessoas.css';

export default function PessoasPage() {
  return (
    <section className={"view"} id={"pessoas"}>
      <div className={"split"}>
        <form className={"panel form-panel"} id={"personForm"}>
          <h2 id={"personFormTitle"}>{"Novo fornecedor"}</h2>
          <input type={"hidden"} id={"personId"} />
          <input type={"hidden"} id={"personType"} value={"fornecedor"} />
          <label>
            {"ID único "}
            <input id={"personPublicId"} readOnly placeholder={"Gerado automaticamente ao salvar"} />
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
            {"Salvar fornecedor"}
          </button>
        </form>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Fornecedores"}
            </h2>
            <input id={"peopleSearch"} type={"search"} placeholder={"Buscar fornecedor, ID, telefone ou documento"} />
          </div>
          <div className={"people-list"} id={"peopleList"}></div>
        </section>
      </div>
    </section>
  );
}
