import React from 'react';

export default function Topbar() {
  return (
    <header className={"topbar"}>
      <div>
        <p className={"eyebrow"} id={"currentPeriod"}></p>
        <h1 id={"viewTitle"}>
          {"Painel financeiro"}
        </h1>
      </div>
      <div className={"topbar-actions"}>
        <span className={"sync-status"} id={"syncStatus"} data-state={"offline"}></span>
        <button className={"secondary-btn"} id={"printBtn"} type={"button"}>
          {"Imprimir"}
        </button>
        <button className={"secondary-btn logout-topbar-btn"} id={"topbarLogoutBtn"} type={"button"}>
          {"Sair"}
        </button>
        <button className={"secondary-btn"} id={"newSaleBtn"} type={"button"}>
          {"Venda parcelada"}
        </button>
        <button className={"primary-btn"} id={"newTransactionBtn"} type={"button"}>
          {"Novo lançamento"}
        </button>
      </div>
    </header>
  );
}
