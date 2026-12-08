import React from 'react';
import './Presencas.css';

export default function PresencasPage() {
  return <section className="view" id="presencas">
    <header className="attendance-heading">
      <div><span className="attendance-eyebrow">GESTÃO OPERACIONAL</span><h1>Presenças e alocação de equipe</h1><p>Controle diário da equipe e acompanhamento dos colaboradores por obra.</p></div>
      <label>Data de referência<input id="attendanceDate" type="date" /></label>
    </header>
    <div className="attendance-kpis" id="attendanceKpis"></div>
    <section className="panel attendance-panel">
      <div className="panel-head"><div><h2>Controle de presença</h2><small className="muted">Selecione a situação de cada funcionário. As alterações são salvas no ERP.</small></div><button className="secondary-btn" id="attendanceRefresh" type="button">Atualizar lista</button></div>
      <form id="attendanceEmployeeForm" className="attendance-employee-form">
        <input type="hidden" name="employeeId" id="attendanceEmployeeId" value="" />
        <label>Nome do funcionário<input name="name" required maxLength="100" placeholder="Nome completo" /></label>
        <label>Função / setor<input name="role" maxLength="100" placeholder="Ex.: Eletricista" /></label>
        <label>Entrada padrão<input name="standardEntryTime" type="time" /></label>
        <label>Saída padrão<input name="standardExitTime" type="time" /></label>
        <div className="attendance-employee-actions">
          <button className="primary-btn" type="submit" id="attendanceEmployeeSubmit">Adicionar funcionário</button>
          <button className="secondary-btn" type="button" id="attendanceEmployeeCancel" hidden>Cancelar edição</button>
        </div>
      </form>
      <small className="muted">Os horários padrão são reutilizados nos registros diários e podem ser ajustados por funcionário quando necessário. Use Editar na tabela para alterar nome, função ou horários.</small>
      <div className="attendance-legend"><span><i className="att-dot present"/> Presente</span><span><i className="att-dot absent"/> Falta</span><span><i className="att-dot justified"/> Falta justificada</span><span><i className="att-dot early"/> Saiu mais cedo</span><span><i className="att-dot pending"/> Sem registro</span></div>
      <div className="table-wrap"><table className="attendance-table"><thead><tr><th>Funcionário</th><th>Função / setor</th><th>Entrada padrão</th><th>Saída padrão</th><th>Situação</th><th>Entrada do dia</th><th>Saída do dia</th><th>Horas extras</th><th>Observação</th><th>Ação</th></tr></thead><tbody id="attendanceRows"></tbody></table></div>
    </section>
    <section className="panel attendance-panel attendance-history-panel">
      <div className="panel-head"><div><h2>Histórico mensal de presença e horas</h2><small className="muted">Consulte as horas trabalhadas em cada dia e o total mensal por funcionário. Já é descontada 1h de almoço por dia.</small></div><div className="attendance-history-filters"><label className="attendance-month-picker">Mês / ano<input id="attendanceHistoryMonth" type="month" /></label><label className="attendance-month-picker">Pesquisar funcionário<input id="attendanceHistoryEmployeeSearch" type="search" maxLength="100" placeholder="Digite o nome do funcionário" /></label></div></div>
      <div className="attendance-history-legend"><span><i className="attendance-history-mark present">P</i> Presente</span><span><i className="attendance-history-mark absent">F</i> Falta</span><span><i className="attendance-history-mark justified">FJ</i> Falta justificada (conta as horas previstas)</span><span><i className="attendance-history-mark early">S</i> Saída antecipada</span><span><i className="attendance-history-mark pending">—</i> Sem registro</span><span><small>Horas extras são somadas ao total mensal</small></span></div>
      <div className="attendance-history-summary" id="attendanceHistorySummary"></div>
      <div id="attendanceHistory"></div>
    </section>
    <section className="panel attendance-panel attendance-allocation">
      <div className="panel-head"><div><h2>Alocação nas obras</h2><small className="muted">Registre onde os funcionários estão atuando no dia. É possível alocar vários funcionários de uma vez no mesmo projeto.</small></div></div>
      <form id="allocationForm" className="allocation-form">
        <label>Data da alocação<input id="allocationDate" type="date" required /></label>
        <label>Obra / projeto<select id="allocationProject" required><option value="">Selecione</option></select></label>
        <div className="allocation-employees-block">
          <div className="allocation-employees-head">
            <span>Funcionários</span>
            <button type="button" className="allocation-add-employee" id="allocationAddEmployee" title="Adicionar outro funcionário">+</button>
          </div>
          <div id="allocationEmployeesList" className="allocation-employees-list">
            <div className="allocation-employee-row">
              <select className="allocation-employee-select" required>
                <option value="">Selecione</option>
              </select>
            </div>
          </div>
        </div>
        <label>Local / frente de serviço<input id="allocationLocation" maxLength="160" placeholder="Ex.: Obra - setor elétrico" /></label>
        <label>Responsável no local<input id="allocationLead" maxLength="100" placeholder="Nome do encarregado" /></label>
        <label>Observações<input id="allocationNotes" maxLength="240" placeholder="Atividade ou informação adicional" /></label>
        <button className="primary-btn" type="submit">Salvar alocação</button>
      </form>
      <form id="allocationHistoryFilter" className="allocation-history-filter">
        <label>Pesquisar por dia<input id="allocationHistoryDate" type="date" /></label>
        <label>Funcionário<select id="allocationHistoryEmployee"><option value="">Todos os funcionários</option></select></label>
        <label>Atividade / obra<input id="allocationHistorySearch" type="search" maxLength="120" placeholder="Obra, local ou observação" /></label>
        <button className="secondary-btn" type="submit">Pesquisar histórico</button>
      </form>
      <div className="table-wrap"><table className="attendance-table"><thead><tr><th>Data</th><th>Funcionário</th><th>Obra / projeto</th><th>Local de atuação</th><th>Responsável</th><th>Observações</th><th>Ação</th></tr></thead><tbody id="allocationRows"></tbody></table></div>
    </section>
  </section>;
}
