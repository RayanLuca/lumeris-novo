import React from 'react';
import './Projetos.css';

export default function ProjetosPage() {
  return (
    <section className={"view"} id={"projetos"}>
      <div className={"project-layout"}>
        <form className={"panel form-panel"} id={"projectForm"}>
          <h2>
            {"Novo projeto"}
          </h2>
          <input type={"hidden"} id={"projectId"} />
          <label>
            {"Nome do projeto "}
            <input id={"projectName"} required maxLength={"200"} />
          </label>
          <label>
            {"Cliente "}
            <div className={"inline-control"}>
              <select id={"projectCustomer"}></select>
              <button className={"secondary-btn"} id={"newProjectCustomerBtn"} type={"button"}>
                {"Novo cliente"}
              </button>
            </div>
          </label>
          <label>
            {"Status "}
            <select id={"projectStatus"}>
              <option value={"ativo"}>
                {"Ativo"}
              </option>
              <option value={"orcamento"}>
                {"Orçamento"}
              </option>
              <option value={"homologacao"}>
                {"Homologação"}
              </option>
              <option value={"liberado_instalacao"}>
                {"Liberado para instalação"}
              </option>
              <option value={"concluido"}>
                {"Concluído"}
              </option>
              <option value={"pausado"}>
                {"Pausado"}
              </option>
            </select>
          </label>
          <label>
            {"Início "}
            <input id={"projectStartDate"} type={"date"} />
          </label>
          <label>
            {"Fim previsto "}
            <input id={"projectEndDate"} type={"date"} />
          </label>
          <label>
            {"Receita contratada "}
            <input id={"projectContractValue"} type={"number"} min={"0"} step={"0.01"} defaultValue={"0"} />
          </label>
          <label>
            {"Custos previstos "}
            <input id={"projectExpectedCosts"} type={"number"} min={"0"} step={"0.01"} defaultValue={"0"} />
          </label>
          <label>
            {"Margem mínima (%) "}
            <input id={"projectTargetMargin"} type={"number"} min={"-100"} max={"100"} step={"0.1"} defaultValue={"20"} />
          </label>
          <label className={"full"}>
            {"Observações "}
            <textarea id={"projectNotes"} rows={"3"} maxLength={"300"}></textarea>
          </label>
          <button className={"primary-btn"} type={"submit"}>
            {"Salvar projeto"}
          </button>
        </form>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Projetos"}
            </h2>
            <input id={"projectSearch"} type={"search"} placeholder={"Buscar projeto ou cliente"} />
          </div>
          <div className={"people-list"} id={"projectList"}></div>
        </section>
      </div>
      <section className={"panel project-flow-planning"}>
        <div className={"panel-head"}>
          <div>
            <h2>{"Planejamento de materiais e custos do projeto"}</h2>
            <small className={"muted"}>{"Defina o que será usado do estoque, o que precisa ser comprado e envie custos adicionais ao Financeiro."}</small>
          </div>
        </div>
        <div className={"project-flow-selector"}>
          <label>
            {"Projeto em aberto "}
            <select id={"projectFlowSelect"}></select>
          </label>
          <div className={"project-flow-summary"} id={"projectFlowSummary"}></div>
        </div>
        <div className={"project-flow-grid"}>
          <form className={"project-flow-box"} id={"projectMaterialPlanForm"}>
            <h3>{"Materiais previstos"}</h3>
            <label>
              {"Material "}
              <select id={"projectMaterialItem"} required></select>
            </label>
            <label>
              {"Quantidade prevista "}
              <input id={"projectMaterialQuantity"} type={"number"} min={"0.01"} step={"0.01"} required />
            </label>
            <label>
              {"Origem "}
              <select id={"projectMaterialSource"}>
                <option value={"auto"}>{"Automático conforme estoque"}</option>
                <option value={"estoque"}>{"Separar do estoque"}</option>
                <option value={"comprar"}>{"Precisa comprar"}</option>
              </select>
            </label>
            <button className={"primary-btn"} type={"submit"}>{"Adicionar material"}</button>
          </form>
          <form className={"project-flow-box"} id={"projectAdditionalCostForm"}>
            <h3>{"Custo adicional"}</h3>
            <label>
              {"Descrição "}
              <input id={"projectAdditionalCostDescription"} maxLength={"160"} required />
            </label>
            <label>
              {"Valor "}
              <input id={"projectAdditionalCostAmount"} type={"number"} min={"0.01"} step={"0.01"} required />
            </label>
            <label>
              {"Vencimento "}
              <input id={"projectAdditionalCostDueDate"} type={"date"} />
            </label>
            <button className={"primary-btn"} type={"submit"}>{"Enviar para o Financeiro"}</button>
          </form>
        </div>
        <div className={"project-material-plan-list"} id={"projectMaterialPlanList"}></div>
      </section>
      <section className={"panel project-command-center"}>
        <div className={"panel-head"}>
          <div>
            <h2>
              {"Dashboard gerencial de projetos"}
            </h2>
            <small className={"muted"}>
              {"Visão operacional, financeira e de instalação"}
            </small>
          </div>
          <div className={"row-actions"}>
            <button className={"secondary-btn"} id={"exportProjectDashboardCsv"} type={"button"}>
              {"Exportar CSV"}
            </button>
            <button className={"secondary-btn"} id={"printProjectDashboard"} type={"button"}>
              {"Imprimir"}
            </button>
          </div>
        </div>
        <div className={"project-filters"}>
          <label>
            {"Status "}
            <select id={"projectFilterStatus"}>
              <option value={"todos"}>
                {"Todos"}
              </option>
              <option value={"negociacao"}>
                {"Em negociação"}
              </option>
              <option value={"contrato_assinado"}>
                {"Contrato assinado"}
              </option>
              <option value={"aguardando_documentacao"}>
                {"Aguardando documentação"}
              </option>
              <option value={"homologacao"}>
                {"Em homologação"}
              </option>
              <option value={"aguardando_instalacao"}>
                {"Aguardando instalação"}
              </option>
              <option value={"liberado_instalacao"}>
                {"Liberado para instalação"}
              </option>
              <option value={"instalacao_agendada"}>
                {"Instalação agendada"}
              </option>
              <option value={"em_instalacao"}>
                {"Em instalação"}
              </option>
              <option value={"aguardando_vistoria"}>
                {"Aguardando vistoria"}
              </option>
              <option value={"aguardando_faturamento"}>
                {"Aguardando faturamento"}
              </option>
              <option value={"concluido"}>
                {"Concluído"}
              </option>
              <option value={"cancelado"}>
                {"Cancelado"}
              </option>
              <option value={"ativo"}>
                {"Ativo"}
              </option>
              <option value={"orcamento"}>
                {"Orçamento"}
              </option>
              <option value={"pausado"}>
                {"Pausado"}
              </option>
            </select>
          </label>
          <label>
            {"Situação financeira "}
            <select id={"projectFilterFinance"}>
              <option value={"todos"}>
                {"Todos"}
              </option>
              <option value={"parcelas_vencidas"}>
                {"Parcelas vencidas"}
              </option>
              <option value={"recebimento_em_dia"}>
                {"Recebimento em dia"}
              </option>
              <option value={"pagamentos_pendentes"}>
                {"Pagamentos pendentes"}
              </option>
              <option value={"custos_pendentes"}>
                {"Custos pendentes"}
              </option>
              <option value={"lucro_negativo"}>
                {"Lucro negativo"}
              </option>
              <option value={"margem_abaixo_meta"}>
                {"Margem abaixo da meta"}
              </option>
            </select>
          </label>
          <label>
            {"Instalação "}
            <select id={"projectFilterInstall"}>
              <option value={"todos"}>
                {"Todos"}
              </option>
              <option value={"nao_iniciado"}>
                {"Não iniciado"}
              </option>
              <option value={"prioridade_alta"}>
                {"Prioridade alta"}
              </option>
              <option value={"prioridade_media"}>
                {"Prioridade média"}
              </option>
              <option value={"prioridade_baixa"}>
                {"Prioridade baixa"}
              </option>
              <option value={"em_andamento"}>
                {"Em andamento"}
              </option>
              <option value={"atrasado"}>
                {"Atrasado"}
              </option>
              <option value={"finalizado"}>
                {"Finalizado"}
              </option>
            </select>
          </label>
          <label>
            {"Período "}
            <select id={"projectFilterPeriod"}>
              <option value={"todos"}>
                {"Todos"}
              </option>
              <option value={"hoje"}>
                {"Hoje"}
              </option>
              <option value={"ontem"}>
                {"Ontem"}
              </option>
              <option value={"7dias"}>
                {"Últimos 7 dias"}
              </option>
              <option value={"30dias"}>
                {"Últimos 30 dias"}
              </option>
              <option value={"mes_atual"}>
                {"Este mês"}
              </option>
              <option value={"mes_passado"}>
                {"Mês passado"}
              </option>
              <option value={"trimestre"}>
                {"Este trimestre"}
              </option>
              <option value={"ano"}>
                {"Este ano"}
              </option>
            </select>
          </label>
          <label>
            {"Data considerada "}
            <select id={"projectFilterDateField"}>
              <option value={"sale"}>
                {"Data da venda"}
              </option>
              <option value={"installation"}>
                {"Data prevista da instalação"}
              </option>
              <option value={"conclusion"}>
                {"Data da conclusão"}
              </option>
            </select>
          </label>
          <label>
            {"Valor "}
            <select id={"projectFilterValue"}>
              <option value={"todos"}>
                {"Todos"}
              </option>
              <option value={"ate_20000"}>
                {"Até R$ 20.000"}
              </option>
              <option value={"20000_50000"}>
                {"R$ 20.000 a R$ 50.000"}
              </option>
              <option value={"50000_100000"}>
                {"R$ 50.000 a R$ 100.000"}
              </option>
              <option value={"100000_300000"}>
                {"R$ 100.000 a R$ 300.000"}
              </option>
              <option value={"acima_300000"}>
                {"Acima de R$ 300.000"}
              </option>
            </select>
          </label>
          <label>
            {"Cliente "}
            <input id={"projectFilterClient"} type={"search"} placeholder={"Buscar cliente"} />
          </label>
          <label>
            {"Cidade "}
            <input id={"projectFilterCity"} type={"search"} placeholder={"Buscar cidade"} />
          </label>
          <label>
            {"Responsável "}
            <input id={"projectFilterResponsible"} type={"search"} placeholder={"Vendedor, supervisor, equipe"} />
          </label>
          <label>
            {"Ordenar por "}
            <select id={"projectSort"}>
              <option value={"maior_receita"}>
                {"Maior receita"}
              </option>
              <option value={"menor_receita"}>
                {"Menor receita"}
              </option>
              <option value={"maior_lucro"}>
                {"Maior lucro"}
              </option>
              <option value={"menor_lucro"}>
                {"Menor lucro"}
              </option>
              <option value={"maior_custo"}>
                {"Maior custo"}
              </option>
              <option value={"menor_custo"}>
                {"Menor custo"}
              </option>
              <option value={"maior_margem"}>
                {"Maior margem"}
              </option>
              <option value={"menor_margem"}>
                {"Menor margem"}
              </option>
              <option value={"mais_atrasado"}>
                {"Mais atrasado"}
              </option>
              <option value={"mais_recente"}>
                {"Mais recente"}
              </option>
              <option value={"mais_antigo"}>
                {"Mais antigo"}
              </option>
              <option value={"maior_prioridade"}>
                {"Maior prioridade"}
              </option>
              <option value={"maior_execucao"}>
                {"Maior percentual executado"}
              </option>
            </select>
          </label>
          <button className={"secondary-btn"} id={"clearProjectDashboardFilters"} type={"button"}>
            {"Limpar filtros"}
          </button>
        </div>
        <div className={"kpi-grid project-dashboard-kpis"} id={"projectDashboardKpis"}></div>
        <div className={"project-quick-panels"}>
          <section>
            <h3>
              {"Supervisor de instalação"}
            </h3>
            <div className={"project-chip-row"} id={"projectSupervisorChips"}></div>
          </section>
          <section>
            <h3>
              {"Financeiro"}
            </h3>
            <div className={"project-chip-row"} id={"projectFinanceChips"}></div>
          </section>
        </div>
        <div className={"project-charts-grid"}>
          <section>
            <h3>
              {"Receita por projeto"}
            </h3>
            <div className={"project-bars"} id={"projectRevenueChart"}></div>
          </section>
          <section>
            <h3>
              {"Lucro por projeto"}
            </h3>
            <div className={"project-bars"} id={"projectProfitChart"}></div>
          </section>
          <section>
            <h3>
              {"Margem por projeto"}
            </h3>
            <div className={"project-bars"} id={"projectMarginChart"}></div>
          </section>
          <section>
            <h3>
              {"Custos por projeto"}
            </h3>
            <div className={"project-bars"} id={"projectCostChart"}></div>
          </section>
        </div>
        <div className={"table-wrap project-dashboard-table-wrap"}>
          <table className={"project-dashboard-table"}>
            <thead>
              <tr>
                <th>
                  {"Projeto"}
                </th>
                <th>
                  {"Cliente"}
                </th>
                <th>
                  {"Cidade"}
                </th>
                <th>
                  {"Responsável"}
                </th>
                <th className={"money"}>
                  {"Venda"}
                </th>
                <th className={"money"}>
                  {"Recebido"}
                </th>
                <th className={"money"}>
                  {"A receber"}
                </th>
                <th className={"money"}>
                  {"Custos previstos"}
                </th>
                <th className={"money"}>
                  {"Custos realizados"}
                </th>
                <th className={"money"}>
                  {"Lucro"}
                </th>
                <th>
                  {"Margem"}
                </th>
                <th>
                  {"Execução"}
                </th>
                <th>
                  {"Instalação"}
                </th>
                <th>
                  {"Status"}
                </th>
                <th>
                  {"Prioridade"}
                </th>
                <th>
                  {"Saúde"}
                </th>
                <th>
                  {"Atualização"}
                </th>
              </tr>
            </thead>
            <tbody id={"projectDashboardTable"}></tbody>
          </table>
        </div>
      </section>
      <div className={"toolbar project-toolbar"}>
        <label>
          {"Projeto analisado "}
          <select id={"projectReportSelect"}></select>
        </label>
        <button className={"secondary-btn"} id={"exportProjectCsv"} type={"button"}>
          {"Exportar projetos"}
        </button>
      </div>
      <div className={"kpi-grid project-kpis"}>
        <article className={"kpi"}>
          <span>
            {"Receita contratada"}
          </span>
          <strong id={"projectContracted"}>
            {"R$ 0,00"}
          </strong>
          <small>
            {"Valor previsto do contrato"}
          </small>
        </article>
        <article className={"kpi"}>
          <span>
            {"Receita faturada"}
          </span>
          <strong id={"projectInvoiced"}>
            {"R$ 0,00"}
          </strong>
          <small id={"projectReceivedSmall"}>
            {"R$ 0,00 recebido"}
          </small>
        </article>
        <article className={"kpi"}>
          <span>
            {"Custos realizados"}
          </span>
          <strong id={"projectCosts"}>
            {"R$ 0,00"}
          </strong>
          <small id={"projectPaidSmall"}>
            {"R$ 0,00 pago"}
          </small>
        </article>
        <article className={"kpi"}>
          <span>
            {"Resultado bruto"}
          </span>
          <strong id={"projectGrossResult"}>
            {"R$ 0,00"}
          </strong>
          <small id={"projectMarginSmall"}>
            {"0,0% de margem"}
          </small>
        </article>
      </div>
      <div className={"project-report-grid"}>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Resultado do projeto"}
            </h2>
          </div>
          <div id={"projectResultReport"} className={"dre-list"}></div>
        </section>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Custos por categoria"}
            </h2>
          </div>
          <div id={"projectCategoryCosts"} className={"report-list"}></div>
        </section>
        <section className={"panel full-panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Comparação entre projetos"}
            </h2>
          </div>
          <div className={"table-wrap compact-table"}>
            <table>
              <thead>
                <tr>
                  <th>
                    {"Projeto"}
                  </th>
                  <th className={"money"}>
                    {"Receita"}
                  </th>
                  <th className={"money"}>
                    {"Custos"}
                  </th>
                  <th className={"money"}>
                    {"Resultado"}
                  </th>
                  <th>
                    {"Margem"}
                  </th>
                  <th>
                    {"Status"}
                  </th>
                </tr>
              </thead>
              <tbody id={"projectComparisonTable"}></tbody>
            </table>
          </div>
        </section>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Projetos mais lucrativos"}
            </h2>
          </div>
          <div id={"profitableProjects"} className={"report-list"}></div>
        </section>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Margem abaixo do esperado"}
            </h2>
          </div>
          <div id={"lowMarginProjects"} className={"report-list"}></div>
        </section>
        <section className={"panel full-panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Despesas sem projeto"}
            </h2>
          </div>
          <div id={"unallocatedExpenses"} className={"report-list"}></div>
        </section>
      </div>
      <aside className={"project-drawer"} id={"projectDrawer"} aria-hidden={"true"}>
        <div className={"project-drawer-backdrop"} data-close-project-drawer={""}></div>
        <section className={"project-drawer-panel"} role={"dialog"} aria-modal={"true"} aria-labelledby={"projectDrawerTitle"}>
          <button className={"icon-btn drawer-close"} type={"button"} data-close-project-drawer={""}>
            {"×"}
          </button>
          <div id={"projectDrawerContent"}></div>
        </section>
      </aside>
    </section>
  );
}
