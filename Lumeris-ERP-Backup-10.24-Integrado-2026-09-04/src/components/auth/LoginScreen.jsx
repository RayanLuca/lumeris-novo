import React from 'react';

export default function LoginScreen() {
  return (
    <div className="login-screen" id="loginScreen">
      <div className="login-atmosphere" aria-hidden="true">
        <span className="login-orb login-orb-one" />
        <span className="login-orb login-orb-two" />
        <span className="login-grid" />
      </div>

      <form className="login-card" id="loginForm">
        <div className="login-card-accent" aria-hidden="true" />

        <div className="brand login-brand">
          <img className="brand-logo" src="assets/logo-lumeris-wide.jpeg" alt="Lumeris Engenharia" />
          <div className="login-brand-copy">
            <strong>CRM LUMERIS ENGENHARIA</strong>
            <small>Gestão operacional</small>
          </div>
        </div>

        <div className="login-heading">
          <span>Acesso seguro</span>
          <h1>Entrar</h1>
          <p>Entre com seus dados para acessar o sistema.</p>
        </div>

        <div className="login-fields">
          <label className="login-field">
            <span>Usuário</span>
            <input id="loginUsername" required maxLength="60" autoComplete="username" placeholder="Digite seu usuário" />
          </label>

          <label className="login-field">
            <span>Senha</span>
            <input id="loginPassword" type="password" required maxLength="120" autoComplete="current-password" placeholder="Digite sua senha" />
          </label>
        </div>

        <p className="login-error" id="loginError" role="alert"></p>

        <button className="primary-btn login-submit" id="loginSubmit" type="submit">
          Entrar
        </button>
      </form>
    </div>
  );
}
