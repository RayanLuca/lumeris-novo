import React from 'react';
import './ConfiguracaoPropostas.css';

export default function ConfiguracaoPropostasPage() {
  return (
    <section className="view" id="configpropostas">
      <section className="panel proposal-settings-page">
        <div className="panel-head">
          <div>
            <h2>Configuração de propostas</h2>
            <p className="muted">Defina aqui os parâmetros gerais usados pelo gerador de propostas do CRM.</p>
          </div>
        </div>
        <form id="proposalSettingsForm" className="proposal-settings-form">
          <div className="proposal-settings-section">
            <div className="proposal-settings-section-head"><strong>Parâmetros do gerador</strong><span>Estes valores são aplicados automaticamente às novas propostas.</span></div>
            <div className="form-grid">
              <label>Fator de geração (kWh/kWp)<input id="proposalSettingGenerationFactor" type="number" min="0" step="0.01" /></label>
              <label>Mão de obra por placa (R$)<input id="proposalSettingLaborPerPanel" type="number" min="0" step="0.01" /></label>
              <label>Custos extras (R$)<input id="proposalSettingExtraCost" type="number" min="0" step="0.01" /></label>
              <label>Material de 1 a 14 placas (R$)<input id="proposalSettingMaterialSmall" type="number" min="0" step="0.01" /></label>
              <label>Material de 15 a 40 placas (R$)<input id="proposalSettingMaterialMedium" type="number" min="0" step="0.01" /></label>
              <label>Material a partir de 41 placas (R$)<input id="proposalSettingMaterialLarge" type="number" min="0" step="0.01" /></label>
              <label>Imposto (%)<input id="proposalSettingTaxPercent" type="number" min="0" step="0.01" /></label>
              <label>Comissão (%)<input id="proposalSettingCommissionPercent" type="number" min="0" step="0.01" /></label>
              <label>Margem mínima (%)<input id="proposalSettingTargetMarginPercent" type="number" min="0" step="0.01" /></label>
              <label>Custo variável por km (R$)<input id="proposalSettingDistanceRatePerKm" type="number" min="0" step="0.01" /></label>
              <label>Custo fixo de deslocamento (R$)<input id="proposalSettingDistanceFixedCost" type="number" min="0" step="0.01" /></label>
            </div>
          </div>
          <div className="proposal-settings-footer">
            <small className="muted">Somatório de imposto, comissão e margem mínima deve permanecer abaixo de 100%.</small>
            <button className="primary-btn" type="submit">Salvar configurações</button>
          </div>
        </form>
      </section>
    </section>
  );
}
