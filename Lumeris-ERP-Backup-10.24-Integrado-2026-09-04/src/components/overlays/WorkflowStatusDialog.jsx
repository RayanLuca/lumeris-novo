import React from 'react';
export default function WorkflowStatusDialog(){return <dialog className="workflow-status-dialog" id="workflowStatusDialog">
  <form method="dialog" className="modal" id="workflowStatusForm">
    <div className="modal-head"><div><h2 id="workflowStatusDialogTitle">Atualizar etapa</h2><small id="workflowStatusDialogSubtitle" className="muted"></small></div><button type="button" className="icon-btn" data-close-workflow-status>×</button></div>
    <input type="hidden" id="workflowStatusKind"/><input type="hidden" id="workflowStatusRecordId"/><input type="hidden" id="workflowStatusTargetStage"/>
    <div className="workflow-dialog-grid">
      <label className="full">Observação (opcional)<textarea id="workflowStatusDescription" rows="4" maxLength="700" placeholder="Observação opcional: o que foi realizado, pendências ou qualquer detalhe importante."></textarea></label>
      <label>Data prevista (opcional) <input id="workflowStatusExpectedDate" type="date"/></label>
      <label>Data realizada / atualização (opcional) <input id="workflowStatusActualDate" type="date"/></label>
    </div>
    <div className="dialog-actions"><button type="button" className="secondary-btn" data-close-workflow-status>Cancelar</button><button type="submit" className="primary-btn">Confirmar mudança</button></div>
  </form>
</dialog>}
