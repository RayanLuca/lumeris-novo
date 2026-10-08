import React from 'react';

export default function LoginScreen() {
  return (
    <div className="login-screen" id="loginScreen">
      <form className="login-card" id="loginForm">
        <div className="login-visual" aria-hidden="true">
          <div className="login-visual-glow" />
          <img className="brand-logo" src="assets/logo-lumeris-wide.jpeg" alt="" />
          <div className="login-visual-copy">
            <span className="login-kicker">ERP integrado</span>
            <strong>Lumeris Engenharia</strong>
            <small>Gestão operacional em um só lugar</small>
          </div>
        </div>
        <div className="login-form-content">
          <div className="login-heading">
            <span className="eyebrow">Bem-vindo de volta</span>
            <h1>Entrar na sua conta</h1>
            <p>Acesse o painel para continuar sua operação.</p>
          </div>
          <label htmlFor="loginUsername">
            Usuário
            <input id="loginUsername" required maxLength="60" autoComplete="username" placeholder="Digite seu usuário" />
          </label>
          <label htmlFor="loginPassword">
            Senha
            <input id="loginPassword" type="password" required maxLength="120" autoComplete="current-password" placeholder="Digite sua senha" />
          </label>
          <p className="login-error" id="loginError" role="alert" />
          <button className="primary-btn login-submit" id="loginSubmit" type="submit">Entrar</button>
          <small className="login-footer">Acesso seguro ao ambiente Lumeris</small>
        </div>
      </form>
    </div>
  );
}
