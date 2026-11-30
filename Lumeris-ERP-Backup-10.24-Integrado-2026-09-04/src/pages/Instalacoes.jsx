import React from 'react';
import './Instalacoes.css';

export default function InstalacoesPage() {
  return (
    <section className={"view"} id={"instalacoes"}>
      <div className={"installation-kpis"} id={"installationKpis"}></div>
      <section className={"panel installation-filters"}>
        <div className={"panel-head"}>
          <div>
            <h2>
              {"Agenda e desempenho"}
            </h2>
            <small className={"muted"}>Selecione um período para atualizar os indicadores e a lista de serviços.</small>
          </div>
          <div className={"row-actions"}>
            <button className={"primary-btn"} id={"toggleInstallationFormBtn"} type={"button"}>
              {"Novo serviço / instalação"}
            </button>
            <button className={"secondary-btn installation-schedule-btn"} id={"scheduleInstallationBtn"} type={"button"}>
              {"Agendar serviço"}
            </button>
            <button className={"secondary-btn"} id={"resetInstallationFilters"} type={"button"}>
              {"Limpar filtros"}
            </button>
          </div>
        </div>
        <div className={"filters-grid"}>
          <label>
            {"De "}
            <input id={"installationDateStart"} type={"date"} />
          </label>
          <label>
            {"Até "}
            <input id={"installationDateEnd"} type={"date"} />
          </label>
          <label>
            {"Tipo de serviço "}
            <select id={"installationTypeFilter"}>
              <option value={"todos"}>
                {"Todos"}
              </option>
              <option value={"instalacao_projeto"}>
                {"Instalação de projeto"}
              </option>
              <option value={"ampliacao"}>
                {"Ampliação"}
              </option>
              <option value={"manutencao_preventiva"}>
                {"Manutenção preventiva"}
              </option>
              <option value={"manutencao_corretiva"}>
                {"Manutenção corretiva"}
              </option>
              <option value={"retrabalho"}>
                {"Retrabalho"}
              </option>
              <option value={"pos_venda"}>
                {"Pós venda"}
              </option>
              <option value={"modificacao_sistema"}>
                {"Modificação de sistema"}
              </option>
            </select>
          </label>
          <div className={"installation-status-filter-field"}>
            <span className={"installation-filter-label"}>Status</span>
            <details className={"installation-status-filter"} id={"installationStatusFilter"}>
              <summary id={"installationStatusFilterLabel"}>Todos os status</summary>
              <div className={"installation-status-options"} role={"group"} aria-label={"Selecionar um ou mais status"}>
                <label><input type={"checkbox"} data-installation-status-filter value={"sem_programacao"} /> Sem programação</label>
                <label><input type={"checkbox"} data-installation-status-filter value={"aguardando_projeto"} /> Aguardando projeto</label>
                <label><input type={"checkbox"} data-installation-status-filter value={"aguardando_material"} /> Aguardando material</label>
                <label><input type={"checkbox"} data-installation-status-filter value={"aguardando_cliente"} /> Aguardando cliente</label>
                <label><input type={"checkbox"} data-installation-status-filter value={"aguardando_concessionaria"} /> Aguardando concessionária</label>
                <label><input type={"checkbox"} data-installation-status-filter value={"aguardando_fabricante"} /> Aguardando fabricante</label>
                <label><input type={"checkbox"} data-installation-status-filter value={"aguardando_instalacao"} /> Aguardando instalação</label>
                <label><input type={"checkbox"} data-installation-status-filter value={"aguardando_entrega_tecnica"} /> Aguardando entrega técnica</label>
                <label><input type={"checkbox"} data-installation-status-filter value={"programada"} /> Programada</label>
                <label><input type={"checkbox"} data-installation-status-filter value={"em_andamento"} /> Em andamento</label>
                <label><input type={"checkbox"} data-installation-status-filter value={"concluida"} /> Concluída</label>
                <label><input type={"checkbox"} data-installation-status-filter value={"pendente"} /> Pendente</label>
                <label><input type={"checkbox"} data-installation-status-filter value={"cancelada"} /> Cancelada</label>
                <label><input type={"checkbox"} data-installation-status-filter value={"atrasada"} /> Atrasadas</label>
              </div>
            </details>
          </div>
          <label>
            {"Busca "}
            <input id={"installationSearch"} type={"search"} placeholder={"Cliente, projeto, equipe, status"} />
          </label>
        </div>
      </section>
      <section className={"panel installation-scheduler-page hidden"} id={"installationSchedulerPage"}>
        <div className={"installation-form-page-header full installation-scheduler-header"}>
          <div>
            <span className={"installation-scheduler-eyebrow"}>PLANEJAMENTO OPERACIONAL</span>
            <h2>Agendar serviço</h2>
            <small className={"muted"}>Escolha um serviço ou projeto, defina o dia e confirme se a data já está fechada.</small>
          </div>
          <button className={"secondary-btn"} id={"backFromInstallationSchedulerBtn"} type={"button"}>← Voltar para instalações</button>
        </div>
        <section className={"installation-inline-calendar panel"} aria-label={"Calendário de serviços"}>
          <div className={"installation-scheduler-section-title"}>
            <div><h3>Calendário de serviços</h3><small>Consulte os mesmos agendamentos da TV Mês e clique em um serviço para editar a data imediatamente.</small></div>
            <div className={"installation-calendar-month-actions"}><button type={"button"} className={"secondary-btn"} id={"installationCalendarPrev"} aria-label={"Mês anterior"}>‹</button><strong id={"installationCalendarMonth"}>Mês atual</strong><button type={"button"} className={"secondary-btn"} id={"installationCalendarNext"} aria-label={"Próximo mês"}>›</button><button type={"button"} className={"secondary-btn"} id={"installationCalendarToday"}>Hoje</button></div>
          </div>
          <div className={"installation-calendar-legend"}><span className={"scheduled"}>Data confirmada</span><span className={"uncertain"}>Data incerta</span><span className={"pending"}>Sem data</span></div>
          <div className={"installation-inline-calendar-grid"} id={"installationInlineCalendarGrid"}></div>
        </section>
        <div className={"installation-scheduler-layout"}>
          <section className={"installation-scheduler-picker"}>
            <div className={"installation-scheduler-section-title"}>
              <div><h3>1. Escolha o projeto ou serviço</h3><small>Selecione um item da lista para editar ou criar um agendamento.</small></div>
              <span id={"installationScheduleItemCount"}>0 itens</span>
            </div>
            <label className={"installation-scheduler-search-label"}>Buscar por projeto, cliente ou serviço
              <input id={"installationScheduleSearch"} type={"search"} placeholder={"Digite um nome para localizar..."} />
            </label>
            <div className={"installation-scheduler-items"} id={"installationScheduleItems"}>
              <div className={"installation-scheduler-empty"}>Carregando projetos e serviços...</div>
            </div>
          </section>
          <form className={"installation-scheduler-editor"} id={"installationSchedulerForm"}>
            <div className={"installation-scheduler-section-title"}>
              <div><h3>2. Defina a data</h3><small>As alterações serão salvas no registro do ERP.</small></div>
              <span className={"installation-scheduler-step"}>02</span>
            </div>
            <input type={"hidden"} id={"installationScheduleTargetId"} />
            <input type={"hidden"} id={"installationScheduleTargetKind"} />
            <div className={"installation-schedule-selected"} id={"installationScheduleSelected"}>
              <span className={"installation-schedule-selected-icon"}>✓</span>
              <div><strong>Nenhum item selecionado</strong><small>Escolha um serviço ou projeto na lista à esquerda.</small></div>
            </div>
            <label className={"installation-scheduler-date-label"}>Dia programado para execução
              <input id={"installationScheduleDate"} type={"date"} />
              <button className={"secondary-btn"} type={"button"} id={"addInstallationScheduleDateBtn"}>+ Adicionar data</button>
              <small>Adicione todos os dias em que a equipe trabalhará neste projeto. O mesmo serviço aparecerá em cada data selecionada.</small>
              <div id={"installationScheduleDatesList"} className={"installation-schedule-dates-list"} aria-live={"polite"}></div>
            </label>
            <label className={"installation-scheduler-observations"}>Observações do agendamento
              <textarea id={"installationScheduleObservations"} rows={4} maxLength={2000} placeholder={"Ex.: cliente pediu para chegar após as 9h, confirmar acesso ao telhado, levar equipamento específico..."} />
              <small>Registre detalhes importantes para a equipe. As observações serão salvas junto com o agendamento.</small>
            </label>
            <fieldset className={"installation-scheduler-certainty"}>
              <legend>3. Como está a definição dessa data?</legend>
              <label className={"installation-scheduler-certainty-option is-confirmed"}>
                <input type={"radio"} name={"installationScheduleCertaintyChoice"} value={"confirmada"} defaultChecked={true} />
                <span className={"installation-scheduler-certainty-mark"}>✓</span>
                <span><strong>Data confirmada</strong><small>O dia já foi combinado e está definido.</small></span>
              </label>
              <label className={"installation-scheduler-certainty-option is-uncertain"}>
                <input type={"radio"} name={"installationScheduleCertaintyChoice"} value={"incerta"} />
                <span className={"installation-scheduler-certainty-mark"}>?</span>
                <span><strong>Data incerta</strong><small>O dia é uma previsão e ainda pode mudar.</small></span>
              </label>
            </fieldset>
            <div className={"installation-scheduler-tip"}><strong>Dica</strong><span>Datas confirmadas aparecem em verde no calendário da TV; datas incertas aparecem em amarelo; itens sem data ficam em vermelho.</span></div>
            <div className={"installation-scheduler-actions"}>
              <button className={"installation-schedule-delete-btn"} type={"button"} id={"deleteInstallationScheduleBtn"} hidden>Excluir agendamento</button>
              <button className={"primary-btn"} type={"submit"} id={"saveInstallationScheduleBtn"}>Salvar agendamento</button>
            </div>
          </form>
        </div>
      </section>
      <div className={"project-layout installation-layout"}>
        <form className={"panel form-panel installation-form-panel hidden"} id={"installationForm"}>
          <div className={"installation-form-page-header full"}>
            <div>
              <h2 id={"installationFormTitle"}>
                {"Novo serviço / instalação"}
              </h2>
              <small className={"muted"}>Preencha os dados do serviço e salve para registrar as alterações.</small>
            </div>
            <button className={"secondary-btn"} id={"backToInstallationListBtn"} type={"button"}>
              {"← Voltar para instalações"}
            </button>
          </div>
          <input type={"hidden"} id={"installationId"} />
          <label className={"full"}>
            {"Projeto "}
            <select id={"installationProject"}></select>
          </label>
          <label>
            {"Número da proposta (LE/MN) "}
            <input id={"installationProposalReference"} type={"text"} placeholder={"Ex.: LE 1234 ou MN 5678"} maxLength={"80"} />
          </label>
          <label>
            {"Cliente "}
            <select id={"installationCustomer"}></select>
          </label>
          <label>
            {"Tipo de serviço "}
            <select id={"installationServiceType"}>
              <option value={"instalacao_projeto"}>
                {"Instalação de projeto"}
              </option>
              <option value={"ampliacao"}>
                {"Ampliação"}
              </option>
              <option value={"manutencao_preventiva"}>
                {"Manutenção preventiva"}
              </option>
              <option value={"manutencao_corretiva"}>
                {"Manutenção corretiva"}
              </option>
              <option value={"retrabalho"}>
                {"Retrabalho"}
              </option>
              <option value={"pos_venda"}>
                {"Pós venda"}
              </option>
              <option value={"modificacao_sistema"}>
                {"Modificação de sistema"}
              </option>
            </select>
          </label>
          <label>
            {"Categoria "}
            <select id={"installationCategory"} defaultValue={"projeto"}>
              <option value={"projeto"}>
                {"Projeto"}
              </option>
            </select>
          </label>
          <label>
            {"Tipo de equipe "}
            <select id={"installationTeamType"}>
              <option value={"interna"}>Equipe interna</option>
              <option value={"terceirizada"}>Equipe terceirizada</option>
            </select>
          </label>
          <label>
            {"Status "}
            <select id={"installationStatus"}>
              <option value={"sem_programacao"}>
                {"Sem programação"}
              </option>
              <option value={"aguardando_projeto"}>
                {"Aguardando projeto"}
              </option>
              <option value={"aguardando_material"}>
                {"Aguardando material"}
              </option>
              <option value={"aguardando_cliente"}>
                {"Aguardando cliente"}
              </option>
              <option value={"aguardando_concessionaria"}>
                {"Aguardando concessionária"}
              </option>
              <option value={"aguardando_fabricante"}>
                {"Aguardando fabricante"}
              </option>
              <option value={"aguardando_instalacao"}>
                {"Aguardando instalação"}
              </option>
              <option value={"aguardando_entrega_tecnica"}>
                {"Aguardando entrega técnica"}
              </option>
              <option value={"programada"}>
                {"Programada"}
              </option>
              <option value={"em_andamento"}>
                {"Em andamento"}
              </option>
              <option value={"concluida"}>
                {"Concluída"}
              </option>
              <option value={"pendente"}>
                {"Pendente"}
              </option>
              <option value={"cancelada"}>
                {"Cancelada"}
              </option>
            </select>
          </label>
          <label>
            {"Data de fechamento "}
            <input id={"installationClosedDate"} type={"date"} />
          </label>
          <label>
            {"Prazo contato pós-venda "}
            <input id={"installationPostSaleDueDate"} type={"date"} />
          </label>
          <label>
            {"Contato pós-venda realizado "}
            <input id={"installationPostSaleContactedAt"} type={"date"} />
          </label>
          <label>
            {"Prazo limite "}
            <input id={"installationDeadlineDate"} type={"date"} />
          </label>
          <label>
            {"Data prevista / agenda "}
            <input id={"installationScheduledDate"} type={"date"} />
          </label>
          <label>
            {"Situação da data "}
            <select id={"installationScheduleCertainty"} defaultValue={"confirmada"}>
              <option value={"confirmada"}>Data confirmada</option>
              <option value={"incerta"}>Data incerta / sujeita a alteração</option>
            </select>
          </label>
          <label>
            {"Data de conclusão "}
            <input id={"installationCompletedDate"} type={"date"} />
          </label>
          <label>
            {"Quantidade de placas "}
            <input id={"installationPanels"} type={"number"} min={"0"} step={"1"} placeholder={"0"} />
          </label>
          <label>
            {"Custo da mão de obra terceirizada / referência "}
            <input id={"installationOutsourcingCost"} type={"number"} min={"0"} step={"0.01"} placeholder={"Informe o valor em R$"} />
          </label>
          <label>
            {"Responsável pelo serviço "}
            <input id={"installationTeam"} maxLength={"120"} placeholder={"Técnico, parceiro ou responsável"} />
          </label>
          <section className={"full installation-labor-card"}>
            <div className={"panel-head tight"}>
              <h3>
                {"Custo dos funcionários no serviço"}
              </h3>
              <small>
                {"A eficiência compara o custo da mão de obra terceirizada com o custo da equipe interna."}
              </small>
            </div>
            <div className={"installation-worker-register"}>
              <input id={"installationWorkerName"} maxLength={"80"} placeholder={"Nome do técnico, ajudante ou engenheiro"} />
              <select id={"installationWorkerRole"}>
                <option value={"Técnico"}>
                  {"Técnico"}
                </option>
                <option value={"Ajudante"}>
                  {"Ajudante"}
                </option>
                <option value={"Engenheiro"}>
                  {"Engenheiro"}
                </option>
                <option value={"Eletricista"}>
                  {"Eletricista"}
                </option>
                <option value={"Auxiliar"}>
                  {"Auxiliar"}
                </option>
              </select>
              <input id={"installationWorkerDailyRate"} type={"number"} min={"0"} step={"0.01"} placeholder={"Diária R$"} />
              <button className={"secondary-btn"} id={"addInstallationWorkerBtn"} type={"button"}>
                {"Cadastrar funcionário"}
              </button>
            </div>
            <div className={"installation-worker-list"} id={"installationWorkerList"}></div>
            <div id={"installationLaborRows"} className={"installation-labor-rows"}></div>
          </section>
          <section className={"full installation-stock-card"}>
            <div className={"panel-head tight"}>
              <div><h3>Solicitação de materiais ao estoque</h3><small id={"installationMaterialSummary"}>0 materiais solicitados</small></div>
              <span className={"installation-stock-badge"}>Sem baixa automática</span>
            </div>
            <div className={"installation-stock-picker"}>
              <select id={"installationMaterialItem"}></select>
              <input id={"installationMaterialQuantity"} type={"number"} min={"0.01"} step={"0.01"} placeholder={"Quantidade"} />
              <button className={"secondary-btn"} id={"addInstallationMaterialBtn"} type={"button"}>Adicionar à solicitação</button>
            </div>
            <div id={"installationMaterialList"} className={"installation-material-list"}></div>
            <div className={"row-actions"}><button className={"primary-btn"} id={"sendInstallationMaterialRequestBtn"} type={"button"}>Enviar solicitação ao estoque</button><label className={"checkbox-line"}><input id={"installationNoMaterialRequired"} type={"checkbox"}/> Serviço não requer materiais</label></div>
            <div id={"installationMaterialRequestStatus"} className={"muted"}></div>
            <label className={"installation-material-notes"}>Observações da solicitação
              <textarea id={"installationMaterials"} rows={"2"} maxLength={"600"} placeholder={"Separação, lote, observações ou materiais não cadastrados"}></textarea>
            </label>
          </section>
          <label className={"full"}>
            {"Observações "}
            <textarea id={"installationNotes"} rows={"3"} maxLength={"600"}></textarea>
          </label>
          <label className={"full"}>
            {"Conclusão "}
            <textarea id={"installationConclusion"} rows={"3"} maxLength={"600"} placeholder={"Preencher após finalizar a instalação"}></textarea>
          </label>
          <section className={"full technical-report-card"}>
            <div className={"panel-head tight"}>
              <h3>
                {"Entrega técnica"}
              </h3>
              <small>
                {"Fotos guiadas para gerar PDF de entrega ao cliente."}
              </small>
            </div>
            <div className={"form-grid"}>
              <label>
                {"Início da garantia "}
                <input id={"technicalWarrantyStart"} type={"date"} />
              </label>
              <label>
                {"Técnico responsável "}
                <input id={"technicalTechnician"} maxLength={"80"} placeholder={"Nome do instalador"} />
              </label>
              <label>
                {"WhatsApp do cliente "}
                <input id={"technicalWhatsapp"} maxLength={"40"} placeholder={"(15) 99999-0000"} />
              </label>
              <label>
                {"E-mail do cliente "}
                <input id={"technicalEmail"} maxLength={"120"} placeholder={"cliente@email.com"} />
              </label>
            </div>
            <label className={"full"}>
              {"Resumo técnico "}
              <textarea id={"technicalSummary"} rows={"3"} maxLength={"800"} placeholder={"Resumo do serviço realizado, testes e observações de entrega"}></textarea>
            </label>
            <div className={"technical-photo-grid"} id={"technicalPhotoGrid"}></div>
            <div className={"modal-actions compact-actions"}>
              <button className={"secondary-btn"} id={"fillSampleTechnicalReportBtn"} type={"button"}>
                {"Inserir fotos teste"}
              </button>
              <button className={"secondary-btn"} id={"generateTechnicalReportBtn"} type={"button"}>
                {"Gerar PDF da entrega"}
              </button>
            </div>
          </section>
          <div className={"installation-efficiency-preview"} id={"installationEfficiencyPreview"}></div>
          <div className={"modal-actions installation-form-actions full"}>
            <button className={"primary-btn"} type={"submit"}>
              {"Salvar serviço"}
            </button>
            <button className={"secondary-btn danger-btn hidden"} id={"deleteInstallationBtn"} type={"button"}>
              {"Excluir serviço"}
            </button>
          </div>
        </form>
        <section className={"panel installation-list-panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Serviços programados"}
            </h2>
            <small id={"installationListSummary"}></small>
          </div>
          <div className={"table-wrap installation-table-wrap"}>
            <table className={"installation-table"}>
              <thead>
                <tr>
                  <th>
                    {"Prazo"}
                  </th>
                  <th>
                    {"Agenda"}
                  </th>
                  <th>
                    {"Tipo"}
                  </th>
                  <th>
                    {"Cliente / projeto"}
                  </th>
                  <th>
                    {"Status"}
                  </th>
                  <th>
                    {"Equipe"}
                  </th>
                  <th>
                    {"Eficiência"}
                  </th>
                  <th>
                    {"Custo / margem"}
                  </th>
                  <th>
                    {"Ações"}
                  </th>
                </tr>
              </thead>
              <tbody id={"installationList"}></tbody>
            </table>
          </div>
        </section>
      </div>
    </section>
  );
}
