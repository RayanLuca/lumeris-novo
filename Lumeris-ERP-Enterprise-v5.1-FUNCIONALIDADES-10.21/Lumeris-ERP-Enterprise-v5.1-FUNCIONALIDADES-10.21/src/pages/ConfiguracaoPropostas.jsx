import React from 'react';
import './ConfiguracaoPropostas.css';

export default function ConfiguracaoPropostasPage() {
  return (
    <section className="view" id="configpropostas">
      <div className="split proposal-settings-layout">
        <form className="panel form-panel" id="proposalSettingsForm">
          <div className="panel-head">
            <div>
              <h2>Parâmetros gerenciais de propostas</h2>
              <p className="muted">Defina os padrões usados nas novas propostas. Propostas já salvas preservam seus próprios valores.</p>
            </div>
          </div>
          <div className="form-grid">
            <label>Mão de obra por placa (R$)<input id="proposalSettingLaborPerPanel" type="number" min="0" step="0.01" required /></label>
            <label>Custos extras padrão (R$)<input id="proposalSettingExtraCost" type="number" min="0" step="0.01" required /></label>
            <label>Material até 7 placas (R$)<input id="proposalSettingMaterialSmall" type="number" min="0" step="0.01" required /></label>
            <label>Material de 8 a 25 placas (R$)<input id="proposalSettingMaterialMedium" type="number" min="0" step="0.01" required /></label>
            <label>Material a partir de 26 placas (R$)<input id="proposalSettingMaterialLarge" type="number" min="0" step="0.01" required /></label>
            <label>Imposto (%)<input id="proposalSettingTaxPercent" type="number" min="0" step="0.01" required /></label>
            <label>Comissão (%)<input id="proposalSettingCommissionPercent" type="number" min="0" step="0.01" required /></label>
            <label>Margem mínima (%)<input id="proposalSettingTargetMarginPercent" type="number" min="0" step="0.01" required /></label>
            <label>Custo variável por km (R$)<input id="proposalSettingDistanceRatePerKm" type="number" min="0" step="0.01" required /></label>
          </div>
          <button className="primary-btn" type="submit">Salvar configurações</button>
        </form>
        <section className="panel proposal-rules-panel">
          <h2>Regra de uso</h2>
          <div className="report-list">
            <article className="report-item"><strong>Vendedor</strong><span>Utiliza os padrões definidos pela gerência e pode ajustar os campos comerciais permitidos na proposta.</span></article>
            <article className="report-item"><strong>Gerência comercial</strong><span>Configura custos, impostos, comissão, margem e faixas de material usadas pelo cálculo.</span></article>
            <article className="report-item"><strong>Histórico preservado</strong><span>Cada proposta salva mantém a fotografia dos parâmetros utilizados naquele momento.</span></article>
          </div>
        </section>
      </div>
    </section>
  );
}
