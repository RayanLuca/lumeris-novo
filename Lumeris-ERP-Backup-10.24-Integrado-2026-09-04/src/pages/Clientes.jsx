import React from 'react';
import './Clientes.css';

export default function ClientesPage() {
  return (
    <section className="view" id="clientes">
      <div className="split">
        <form className="panel form-panel" id="clientForm">
          <h2 id="clientFormTitle">Novo cliente</h2>
          <input type="hidden" id="clientId" />
          <label>Código Lumeris
            <input id="clientCode" readOnly disabled aria-readonly="true" tabIndex={-1} placeholder="Gerado automaticamente ao salvar" />
          </label>
          <label>Nome / Razão social
            <input id="clientName" required maxLength="120" />
          </label>
          <label>CPF / CNPJ
            <input id="clientDocument" maxLength="30" placeholder="Documento do cliente" />
          </label>
          <label>Telefone / E-mail
            <input id="clientContact" maxLength="120" placeholder="Principal contato" />
          </label>
          <div className="row-actions">
            <button className="primary-btn" type="submit">Salvar cliente</button>
            <button className="secondary-btn" id="clientCancelEdit" type="button">Limpar</button>
          </div>
          <small className="muted">O código é exclusivo, gerado automaticamente e não pode ser alterado.</small>
        </form>
        <section className="panel">
          <div className="panel-head">
            <div><h2>Clientes cadastrados</h2><small className="muted">Selecione um cliente para consultar seus projetos.</small></div>
            <input id="clientSearch" type="search" placeholder="Buscar código, nome ou documento" />
          </div>
          <div className="people-list" id="clientList"></div>
        </section>
      </div>
      <section className="panel" id="clientProjectsPanel">
        <div className="panel-head"><h2 id="clientProjectsTitle">Projetos do cliente</h2></div>
        <div className="people-list" id="clientProjectsList"><p className="muted">Selecione um cliente para visualizar os projetos vinculados.</p></div>
      </section>
    </section>
  );
}
