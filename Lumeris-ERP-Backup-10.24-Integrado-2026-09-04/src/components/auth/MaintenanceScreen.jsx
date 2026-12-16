import React from 'react';

export default function MaintenanceScreen() {
  return (
    <div className={"maintenance-screen hidden"} id={"maintenanceScreen"}>
      <section className={"maintenance-card"}>
        <div className={"brand login-brand"}>
          <img className={"brand-logo"} src={"assets/logo-lumeris-wide.jpeg"} alt={"Lumeris Engenharia"} />
          <div>
            <strong>
              {"Lumeris Engenharia"}
            </strong>
            <small>
              {"Gestão operacional"}
            </small>
          </div>
        </div>
        <h1>
          {"Sistema em manutenção"}
        </h1>
        <p id={"maintenanceMessage"}>
          {"Estamos realizando ajustes. Por favor, tente novamente em alguns minutos."}
        </p>
        <small>
          {"Para evitar perda de dados, o salvamento está temporariamente bloqueado para usuários comuns."}
        </small>
        <button className={"secondary-btn"} id={"maintenanceLogoutBtn"} type={"button"}>
          {"Voltar para login"}
        </button>
      </section>
    </div>
  );
}
