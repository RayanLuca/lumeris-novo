import React from 'react';
import './LssInsurance.css';

export default function LssInsurancePage() {
  return (
    <section className="view lss-insurance-page" id="lss">
      <header className="lss-page-heading">
        <div>
          <span className="lss-page-eyebrow">PROTEÇÃO E RENOVAÇÃO</span>
          <h2>Seguros LSS</h2>
          <p>Controle apólices, vigências e renovações em um só lugar.</p>
        </div>
        <div className="lss-page-actions">
          <input id="lssPolicyImportFile" type="file" accept=".xlsx" hidden />
          <button className="secondary-btn" id="importLssPoliciesBtn" type="button">Importar planilha</button>
          <button className="primary-btn" id="newLssPolicyBtn" type="button">+ Nova apólice</button>
        </div>
      </header>
      <p className="lss-policy-import-status" id="lssPolicyImportStatus" role="status" aria-live="polite" hidden></p>

      <div className="lss-policy-stats" id="lssPolicyStats" aria-live="polite"></div>

      <section className="panel lss-policy-editor" id="lssPolicyEditor" hidden>
        <div className="panel-head">
          <div>
            <h3 id="lssPolicyFormTitle">Cadastrar apólice</h3>
            <small>O status é calculado pelas datas da vigência. Apólices canceladas ficam identificadas separadamente.</small>
          </div>
          <button className="icon-btn" id="closeLssPolicyEditorBtn" type="button" aria-label="Fechar cadastro">×</button>
        </div>
        <form id="lssPolicyForm">
          <input id="lssPolicyId" type="hidden" />
          <div className="lss-policy-form-grid">
            <label>
              Cliente / segurado
              <input id="lssPolicyPerson" required maxLength="160" placeholder="Nome do cliente ou segurado" />
            </label>
            <label>
              Vincular cliente cadastrado (opcional)
              <select id="lssPolicyPersonLink"></select>
            </label>
            <label>
              Projeto vinculado
              <select id="lssPolicyProject"></select>
            </label>
            <label>
              Oportunidade LSS
              <select id="lssPolicyOpportunity"></select>
            </label>
            <label>
              Seguradora
              <input id="lssPolicyInsurer" maxLength="120" placeholder="Nome da seguradora" />
            </label>
            <label>
              Número da apólice / contrato
              <input id="lssPolicyNumber" maxLength="80" placeholder="Identificação do seguro" />
            </label>
            <label>
              Nº OS
              <input id="lssPolicyServiceOrder" maxLength="80" placeholder="Ordem de serviço" />
            </label>
            <label>
              Cidade
              <input id="lssPolicyCity" maxLength="120" placeholder="Cidade" />
            </label>
            <label>
              Corretora
              <input id="lssPolicyBrokerage" maxLength="160" placeholder="Corretora responsável" />
            </label>
            <label>
              Prêmio / valor (R$)
              <input id="lssPolicyPremium" type="number" min="0" step="0.01" placeholder="Opcional" />
            </label>
            <label>
              Valor do seguro (antigo)
              <input id="lssPolicyInsuranceValueOld" type="number" min="0" step="0.01" />
            </label>
            <label>
              Valor do seguro (atual)
              <input id="lssPolicyInsuranceValueNew" type="number" min="0" step="0.01" />
            </label>
            <label>
              Valor de venda
              <input id="lssPolicySaleValue" type="number" min="0" step="0.01" />
            </label>
            <label>
              Lucro
              <input id="lssPolicyProfitValue" type="number" step="0.01" />
            </label>
            <label>
              Início da vigência
              <input id="lssPolicyStartDate" type="date" />
            </label>
            <label>
              Fim da vigência
              <input id="lssPolicyEndDate" type="date" />
            </label>
            <label>
              Contato da seguradora / corretor
              <input id="lssPolicyContact" maxLength="160" placeholder="Telefone ou e-mail" />
            </label>
            <label className="lss-policy-cancel-toggle">
              <input id="lssPolicyCancelled" type="checkbox" />
              Apólice cancelada
            </label>
            <div className="lss-policy-cancellation-fields" id="lssPolicyCancellationFields" hidden>
              <label>
                Data do cancelamento
                <input id="lssPolicyCancelledAt" type="date" />
              </label>
              <label>
                Motivo do cancelamento
                <input id="lssPolicyCancellationReason" maxLength="240" placeholder="Opcional" />
              </label>
            </div>
            <label className="lss-policy-full">
              Observações do ERP
              <textarea id="lssPolicyNotes" rows="3" maxLength="1200" placeholder="Informações úteis para acompanhamento e renovação"></textarea>
            </label>
          </div>
          <div className="lss-policy-form-actions">
            <button className="secondary-btn" id="cancelLssPolicyEditBtn" type="button">Cancelar</button>
            <button className="primary-btn" type="submit">Salvar apólice</button>
          </div>
        </form>
      </section>

      <section className="panel lss-policy-list-panel">
        <div className="panel-head lss-policy-list-heading">
          <div>
            <h3>Apólices cadastradas</h3>
            <small>Vencimentos nos próximos 30 dias são destacados automaticamente.</small>
          </div>
          <div className="lss-policy-filters">
            <input id="lssPolicySearch" type="search" placeholder="Buscar cliente, apólice ou seguradora" />
            <select id="lssPolicyStatusFilter" aria-label="Filtrar apólices por status">
              <option value="todas">Todos os status</option>
              <option value="active">Ativas</option>
              <option value="expiring">Vencendo em até 30 dias</option>
              <option value="scheduled">Aguardando início</option>
              <option value="expired">Vencidas</option>
              <option value="cancelled">Canceladas</option>
            </select>
          </div>
        </div>
        <div className="lss-policy-list" id="lssPolicyList" aria-live="polite"></div>
      </section>
    </section>
  );
}
