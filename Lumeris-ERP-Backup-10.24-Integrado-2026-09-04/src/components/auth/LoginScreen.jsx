import React from 'react';

export default function LoginScreen() {
  return (
    <div className={"login-screen"} id={"loginScreen"}>
      <form className={"login-card"} id={"loginForm"}>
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
          {"Entrar"}
        </h1>
        <label>
          {"Usuário "}
          <input id={"loginUsername"} required maxLength={"60"} autoComplete={"username"} />
        </label>
        <label>
          {"Senha "}
          <input id={"loginPassword"} type={"password"} required maxLength={"120"} autoComplete={"current-password"} />
        </label>
        <p className={"login-error"} id={"loginError"} role={"alert"}></p>
        <button className={"primary-btn login-submit"} id={"loginSubmit"} type={"submit"}>
          {"Entrar"}
        </button>
      </form>
    </div>
  );
}
