import React from 'react';
import './LoginScreen.css';

export default function LoginScreen() {
  return (
    <section className="login-screen" id="loginScreen" aria-label="Acesso ao Lumeris ERP">
      <div className="login-card" role="presentation">
        <img
          className="login-card-logo"
          src="/assets/logo-login-canto.png"
          alt=""
          aria-hidden="true"
          decoding="async"
          fetchPriority="low"
        />
        <div className="login-brand-panel" aria-label="Lumeris Engenharia">
          <img className="login-brand-art" src="/assets/login.png" alt="Lumeris Engenharia" decoding="async" fetchPriority="high" />
          <div className="login-brand-caption">
            <span>GESTÃO OPERACIONAL</span>
          </div>
        </div>
        <form className="login-form-panel" id="loginForm">
          <div className="login-heading">
            <span className="login-kicker">LUMERIS ERP</span>
            <h1>Entrar</h1>
            <p>Acesse sua conta para continuar</p>
            <span className="login-heading-line" />
          </div>
          <label htmlFor="loginUsername">Usuário
            <input id="loginUsername" name="username" required maxLength={60} autoComplete="username" placeholder="Digite seu usuário" />
          </label>
          <label htmlFor="loginPassword">Senha
            <input id="loginPassword" name="password" type="password" required maxLength={120} autoComplete="current-password" placeholder="Digite sua senha" />
          </label>
          <p className="login-error" id="loginError" role="alert" />
          <button className="primary-btn login-submit" id="loginSubmit" type="submit">Entrar <span aria-hidden="true">→</span></button>
          <small className="login-security-note"><span /> Ambiente seguro de acesso</small>
        </form>
      </div>
      <span className="login-copyright">© Lumeris Engenharia</span>
    </section>
  );
}
