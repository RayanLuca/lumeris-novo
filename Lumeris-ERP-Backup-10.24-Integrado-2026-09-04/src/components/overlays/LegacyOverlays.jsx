import React from 'react';

export default function LegacyOverlays() {
  return (
    <>
      <dialog id={"maintenanceControlDialog"}>
        <form method={"dialog"} className={"modal"} id={"maintenanceControlForm"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <div>
              <h2>
                {"Manutenção do sistema"}
              </h2>
              <p className={"muted-text"}>
                {"Bloqueia o acesso e o salvamento dos demais usuários. O usuário adm continua liberado."}
              </p>
            </div>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <div className={"maintenance-control-status"} id={"maintenanceControlStatus"}></div>
          <label className={"full"}>
            {"Mensagem exibida aos usuários "}
            <textarea id={"maintenanceControlMessage"} rows={"4"} maxLength={"240"}>
              {"Estamos realizando ajustes no sistema. Por favor, aguarde a liberação do administrador."}
            </textarea>
          </label>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Cancelar"}
            </button>
            <button className={"primary-btn"} id={"maintenanceControlSubmit"} value={"save"} type={"submit"}>
              {"Ativar manutenção"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"transactionDialog"}>
        <form method={"dialog"} className={"modal"} id={"transactionForm"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <h2 id={"transactionTitle"}>
              {"Novo lançamento"}
            </h2>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <input type={"hidden"} id={"transactionId"} />
          <div className={"form-grid"}>
            <label>
              {"Tipo "}
              <select id={"transactionType"} required>
                <option value={"receber"}>
                  {"Conta a receber"}
                </option>
                <option value={"pagar"}>
                  {"Conta a pagar"}
                </option>
              </select>
            </label>
            <label>
              {"Empresa do lançamento "}
              <select id={"transactionBusinessUnit"} required>
                <option value={"lumeris"}>Lumeris</option>
                <option value={"iluminar"}>Iluminar</option>
              </select>
            </label>
            <label>
              {"Cliente/Fornecedor "}
              <div className={"inline-control"}>
                <select id={"transactionPerson"} required></select>
                <button className={"secondary-btn"} id={"newTransactionPersonBtn"} type={"button"}>
                  {"Novo cadastro"}
                </button>
              </div>
            </label>
            <label>
              {"Descrição "}
              <input id={"transactionDescription"} required maxLength={"120"} />
            </label>
            <label>
              {"Categoria "}
              <div className={"inline-control transaction-category-control"}>
                <select id={"transactionCategory"} required><option value={""}>Selecione uma categoria</option></select>
                <button className={"secondary-btn"} id={"newTransactionCategoryBtn"} type={"button"}>
                  {"Nova categoria"}
                </button>
              </div>
            </label>
            <label>
              {"Grupo DRE "}
              <select id={"transactionDreGroup"} required>
                <option value={"receita_bruta"}>
                  {"Receita bruta"}
                </option>
                <option value={"deducoes"}>
                  {"Deduções"}
                </option>
                <option value={"custos"}>
                  {"Custos"}
                </option>
                <option value={"despesas_operacionais"}>
                  {"Despesas operacionais"}
                </option>
                <option value={"despesas_financeiras"}>
                  {"Despesas financeiras"}
                </option>
                <option value={"impostos"}>
                  {"Impostos"}
                </option>
                <option value={"transitoria"}>
                  {"Transitória"}
                </option>
                <option value={"retirada"}>
                  {"Retirada"}
                </option>
                <option value={"outros"}>
                  {"Outros"}
                </option>
              </select>
            </label>
            <label>
              {"Vencimento "}
              <input id={"transactionDueDate"} type={"date"} required />
            </label>
            <label>
              {"Valor "}
              <input id={"transactionAmount"} type={"number"} min={"0.01"} step={"0.01"} required />
            </label>
            <label>
              {"Status "}
              <select id={"transactionStatus"} required></select>
            </label>
            <label>
              {"Data da baixa "}
              <input id={"transactionPaidDate"} type={"date"} />
            </label>
            <label>
              {"Vínculo com projeto "}
              <div className={"inline-control"}>
                <select id={"transactionProjectMode"}>
                  <option value={"none"}>
                    {"Sem projeto"}
                  </option>
                  <option value={"single"}>
                    {"Projeto único"}
                  </option>
                  <option value={"split"}>
                    {"Ratear entre projetos"}
                  </option>
                </select>
                <button className={"secondary-btn"} id={"newTransactionProjectBtn"} type={"button"}>
                  {"Novo projeto"}
                </button>
              </div>
            </label>
            <label id={"transactionProjectWrap"}>
              {"Projeto / centro de custo "}
              <div className={"inline-control"}>
                <select id={"transactionProject"}></select>
                <button className={"secondary-btn"} id={"newTransactionProjectFieldBtn"} type={"button"}>
                  {"Novo projeto"}
                </button>
              </div>
            </label>
            <label id={"transactionProjectClassWrap"}>
              {"Classe do projeto "}
              <select id={"transactionProjectClass"}>
                <option value={""}>Manter classificação atual</option>
                <option value={"LE"}>LE</option>
                <option value={"IE"}>IE</option>
                <option value={"LMN"}>LMN / MN</option>
                <option value={"LSS"}>LSS</option>
                <option value={"none"}>Sem classificação</option>
              </select>
              <small className={"muted-text"}>A classificação fica salva no projeto e aparece nos demais módulos do ERP.</small>
            </label>
            <label id={"transactionProjectFinancialStatusWrap"} className={"hidden"}>
              {"Status financeiro do projeto "}
              <select id={"transactionProjectFinancialStatus"}>
                <option value={""}>Manter status atual</option>
                <option value={"aberto"}>Em aberto</option>
                <option value={"novo"}>Novo</option>
                <option value={"encerrado"}>Encerrado</option>
              </select>
              <small className={"muted-text"}>Este status é independente de marcar a conta como paga ou em aberto.</small>
            </label>
            <label className={"checkbox-line"}>
              <input id={"transactionDirectProjectCost"} type={"checkbox"} />
              {" Custo direto do projeto "}
            </label>
            <div className={"allocation-box full"} id={"allocationBox"}>
              <div className={"panel-head compact-head"}>
                <h2>
                  {"Rateio por projeto"}
                </h2>
                <button className={"secondary-btn"} id={"addAllocationBtn"} type={"button"}>
                  {"Adicionar projeto"}
                </button>
              </div>
              <div id={"allocationRows"} className={"allocation-rows"}></div>
              <div className={"allocation-total"} id={"allocationTotal"}>
                {"Total rateado: R$ 0,00"}
              </div>
            </div>
            <section className={"allocation-box full"} id={"transactionInstallmentBox"}>
              <div className={"panel-head compact-head"}>
                <h2>
                  {"Parcelamento / previsão de recebíveis"}
                </h2>
              </div>
              <div className={"form-grid compact-form-grid"}>
                <label className={"checkbox-line"}>
                  <input id={"transactionUseInstallments"} type={"checkbox"} />
                  {" Gerar parcelas "}
                </label>
                <label>
                  {"Valor de entrada "}
                  <input id={"transactionEntryAmount"} type={"number"} min={"0"} step={"0.01"} defaultValue={"0"} />
                </label>
                <label>
                  {"Quantidade "}
                  <input id={"transactionInstallments"} type={"number"} min={"1"} max={"60"} step={"1"} defaultValue={"1"} />
                </label>
                <label>
                  {"Intervalo "}
                  <select id={"transactionInstallmentInterval"}>
                    <option value={"monthly"}>
                      {"Mensal"}
                    </option>
                    <option value={"weekly"}>
                      {"Semanal"}
                    </option>
                    <option value={"custom"}>
                      {"Dias corridos"}
                    </option>
                  </select>
                </label>
                <label id={"transactionCustomDaysWrap"}>
                  {"Dias corridos "}
                  <input id={"transactionCustomDays"} type={"number"} min={"1"} step={"1"} defaultValue={"30"} />
                </label>
              </div>
              <div className={"installment-preview"} id={"transactionInstallmentPreview"}></div>
            </section>
            <label className={"full"}>
              {"Observações "}
              <textarea id={"transactionNotes"} rows={"3"} maxLength={"300"}></textarea>
            </label>
          </div>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Cancelar"}
            </button>
            <button className={"primary-btn"} id={"saveTransactionBtn"} value={"default"} type={"submit"}>
              {"Salvar"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"quickPersonDialog"}>
        <form method={"dialog"} className={"modal"} id={"quickPersonForm"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <h2>
              {"Novo cadastro"}
            </h2>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <div className={"form-grid"}>
            <label>
              {"Tipo "}
              <select id={"quickPersonType"} required>
                <option value={"cliente"}>
                  {"Cliente"}
                </option>
                <option value={"fornecedor"}>
                  {"Fornecedor"}
                </option>
                <option value={"ambos"}>
                  {"Cliente e fornecedor"}
                </option>
              </select>
            </label>
            <label>
              {"Nome "}
              <input id={"quickPersonName"} required maxLength={"80"} />
            </label>
            <label>
              {"Telefone "}
              <input id={"quickPersonPhone"} type={"tel"} maxLength={"30"} />
            </label>
            <label>
              {"CPF "}
              <input id={"quickPersonCpf"} inputMode={"numeric"} maxLength={"14"} />
            </label>
            <label>
              {"CNPJ "}
              <input id={"quickPersonCnpj"} inputMode={"numeric"} maxLength={"18"} />
            </label>
            <label>
              {"Documento "}
              <input id={"quickPersonDocument"} maxLength={"30"} placeholder={"CPF, CNPJ ou identificação"} />
            </label>
            <label>
              {"Contato "}
              <input id={"quickPersonContact"} maxLength={"80"} placeholder={"E-mail ou outro contato"} />
            </label>
          </div>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Cancelar"}
            </button>
            <button className={"primary-btn"} value={"default"} type={"submit"}>
              {"Salvar cadastro"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"quickProjectDialog"}>
        <form method={"dialog"} className={"modal"} id={"quickProjectForm"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <h2>
              {"Novo projeto"}
            </h2>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <div className={"form-grid"}>
            <label className={"full"}>
              {"Nome do projeto "}
              <input id={"quickProjectName"} required maxLength={"200"} />
            </label>
            <label className={"full"}>
              {"Cliente "}
              <div className={"inline-control"}>
                <select id={"quickProjectCustomer"} required></select>
                <button className={"secondary-btn"} id={"newQuickProjectCustomerBtn"} type={"button"}>
                  {"Cadastrar cliente"}
                </button>
              </div>
            </label>
            <label>
              {"Status "}
              <select id={"quickProjectStatus"}>
                <option value={"ativo"}>
                  {"Ativo"}
                </option>
                <option value={"orcamento"}>
                  {"Orçamento"}
                </option>
                <option value={"homologacao"}>
                  {"Homologação"}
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
              <input id={"quickProjectStartDate"} type={"date"} />
            </label>
            <label>
              {"Fim previsto "}
              <input id={"quickProjectEndDate"} type={"date"} />
            </label>
            <label>
              {"Receita contratada "}
              <input id={"quickProjectContractValue"} type={"number"} min={"0"} step={"0.01"} defaultValue={"0"} />
            </label>
            <label>
              {"Margem mínima (%) "}
              <input id={"quickProjectTargetMargin"} type={"number"} min={"-100"} max={"100"} step={"0.1"} defaultValue={"20"} />
            </label>
            <label className={"full"}>
              {"Observações "}
              <textarea id={"quickProjectNotes"} rows={"3"} maxLength={"300"}></textarea>
            </label>
          </div>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Cancelar"}
            </button>
            <button className={"primary-btn"} value={"default"} type={"submit"}>
              {"Salvar projeto"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"opportunityTypeDialog"} className={"opportunity-type-dialog"}>
        <form method={"dialog"} className={"modal opportunity-type-modal"}>
          <div className={"modal-head"}>
            <div><div className={"opportunity-modal-kicker"}>CRM · NOVA OPORTUNIDADE</div><h2>Qual operação deseja cadastrar?</h2><p className={"muted"}>Selecione o tipo para abrir somente os campos específicos dessa operação.</p></div>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"}>×</button>
          </div>
          <div className={"opportunity-type-options"}>
            <button type={"button"} className={"opportunity-type-option"} data-create-opportunity-type={"LMN"}><span className={"opportunity-type-icon"}>MN</span><strong>LMN</strong><small>Manutenção e serviços</small><span className={"opportunity-type-arrow"}>→</span></button>
            <button type={"button"} className={"opportunity-type-option"} data-create-opportunity-type={"LE"}><span className={"opportunity-type-icon"}>☀</span><strong>LE</strong><small>Energia fotovoltaica</small><span className={"opportunity-type-arrow"}>→</span></button>
            <button type={"button"} className={"opportunity-type-option"} data-create-opportunity-type={"LSS"}><span className={"opportunity-type-icon"}>S</span><strong>LSS</strong><small>Seguro e monitoramento</small><span className={"opportunity-type-arrow"}>→</span></button>
          </div>
        </form>
      </dialog>
      <dialog id={"opportunityDialog"}>
        <form method={"dialog"} className={"modal large-modal opportunity-modal"} id={"opportunityForm"}>
          <div className={"modal-head opportunity-modal-head"}>
            <div>
              <div className={"opportunity-modal-kicker"}>CRM · OPORTUNIDADE</div>
              <h2 id={"opportunityTitle"}>{"Nova oportunidade"}</h2>
              <p className={"muted"}>Siga a ordem abaixo. A oportunidade e os dados da proposta são salvos juntos.</p>
            </div>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>×</button>
          </div>
          <input type={"hidden"} id={"opportunityId"} />
          <input id={"opportunityValue"} type={"hidden"} defaultValue={"0"} />
          <div className={"opportunity-wizard-shell"}>
          <aside className={"opportunity-flow-summary"} role={"navigation"} aria-label={"Etapas do preenchimento da oportunidade"}>
            <button type={"button"} data-opportunity-flow-step={"1"} data-wizard-status={"required"}><span>1</span><strong>Tipo do projeto</strong><small>Selecionar operação</small></button>
            <button type={"button"} data-opportunity-flow-step={"2"} data-wizard-status={"incomplete"}><span>2</span><strong>Dados do cliente</strong><small>Identificação</small></button>
            <button type={"button"} data-opportunity-flow-step={"3"} data-wizard-status={"incomplete"}><span>3</span><strong>Projeto</strong><small>Vínculo e local</small></button>
            <button type={"button"} data-opportunity-flow-step={"4"} data-wizard-status={"incomplete"}><span>4</span><strong>Dados da proposta</strong><small>Detalhes do modelo</small></button>
            <button type={"button"} data-opportunity-flow-step={"5"} data-wizard-status={"optional"}><span>5</span><strong>Anexos</strong><small>Arquivos e links</small></button>
            <button type={"button"} data-opportunity-flow-step={"6"} data-wizard-status={"incomplete"}><span>6</span><strong>Revisão</strong><small>Salvar oportunidade</small></button>
          </aside>
          <div className={"opportunity-wizard-content"}>

          <section className={"opportunity-wizard-type opportunity-wizard-panel"} data-opportunity-wizard-panel={"1"} id={"opportunitySectionType"}>
            <div className={"opportunity-wizard-page-head"}><span>Etapa 1 de 6</span><h3>Escolha o tipo do projeto</h3><p>Esta seleção define o modelo e os campos da proposta.</p></div>
            <div className={"opportunity-wizard-type-options"}>
              <button type={"button"} data-wizard-opportunity-type={"LMN"}><span className={"opportunity-wizard-type-icon"}>MN</span><strong>LMN</strong><small>Manutenção e serviços</small></button>
              <button type={"button"} data-wizard-opportunity-type={"LE"}><span className={"opportunity-wizard-type-icon"}>☀</span><strong>LE</strong><small>Energia fotovoltaica</small></button>
              <button type={"button"} data-wizard-opportunity-type={"LSS"}><span className={"opportunity-wizard-type-icon"}>S</span><strong>LSS</strong><small>Seguro e monitoramento</small></button>
            </div>
          </section>

          <details className={"opportunity-section opportunity-wizard-panel"} data-opportunity-wizard-panel={"2"} id={"opportunitySectionClient"} open>
            <div className={"opportunity-wizard-page-head"}><span>Etapa 2 de 6</span><h3>Dados do cliente</h3><p>Identifique o cliente e preencha os dados comerciais básicos.</p></div>
            <summary><span className={"section-number"}>1</span><div><strong>Cliente e oportunidade</strong><small>Comece por quem é o cliente e pelo cadastro comercial.</small></div></summary>
            <div className={"form-grid"}>
              <label>
                {"Cliente "}
                <div className={"inline-control"}>
                  <select id={"opportunityPerson"} required></select>
                  <button className={"secondary-btn"} id={"newOpportunityPersonBtn"} type={"button"}>{"Novo cliente"}</button>
                </div>
              </label>
              <label>{"Empresa "}<input id={"opportunityCompany"} maxLength={"120"} placeholder={"Opcional"} /></label>
              <label>{"Número da oportunidade "}<input id={"opportunityNumber"} maxLength={"40"} placeholder={"LE-1-0001-10-26"} readOnly title={"Gerado automaticamente pelo sistema"} /></label>
              <label>{"Código do projeto (manual) "}<input id={"opportunityProjectCode"} maxLength={"40"} placeholder={"Ex.: LE-12345"} title={"Informe o código LE manualmente enquanto a numeração automática não estiver implantada por completo."} /></label>
              <label>{"Unidade "}<select id={"opportunityUnit"}></select></label>
              <label>{"Pipeline "}<select id={"opportunityPipeline"}></select></label>
              <label>{"Etapa "}<select id={"opportunityStage"}></select></label>
              <label>{"Data de criação "}<input id={"opportunityCreatedDate"} type={"date"} readOnly title={"Data registrada automaticamente na criação da oportunidade."} /></label>
              <label id={"opportunityClosedDateField"} hidden>{"Data de fechamento "}<input id={"opportunityClosedDate"} type={"date"} /></label>
              <label>{"Responsável "}<select id={"opportunityOwner"}></select></label>
              <label>{"Telefone "}<input id={"opportunityPhone"} maxLength={"40"} placeholder={"(DDD) 99999-9999"} /></label>
              <label>{"E-mail "}<input id={"opportunityEmail"} type={"email"} maxLength={"120"} placeholder={"cliente@empresa.com"} /></label>
              <label className={"full"}>{"Tags "}<input id={"opportunityTags"} maxLength={"160"} placeholder={"PROPOSTA, INSTALAÇÃO, URGENTE"} /></label>
            </div>
          </details>

          <details className={"opportunity-section opportunity-wizard-panel"} data-opportunity-wizard-panel={"3"} id={"opportunitySectionProject"} open>
            <div className={"opportunity-wizard-page-head"}><span>Etapa 3 de 6</span><h3>Projeto e localização</h3><p>Vincule o projeto, informe o local e registre os próximos passos.</p></div>
            <summary><span className={"section-number"}>2</span><div><strong>Projeto, local e acompanhamento</strong><small>Vincule o projeto primeiro; depois confira localização e próximos passos.</small></div></summary>
            <div className={"form-grid"}>
              <label className={"full opportunity-primary-field"}>{"Projeto vinculado "}<select id={"opportunityProject"}></select><small>Este é o vínculo que conecta a oportunidade ao projeto financeiro/operacional.</small></label>
              <label className={"full"}>{"Link da localização "}<div className={"inline-control"}><input id={"opportunityAddress"} type={"url"} maxLength={"500"} placeholder={"https://maps.app.goo.gl/..."} /><button className={"secondary-btn"} id={"openOpportunityMapBtn"} type={"button"}>{"Visualizar no mapa"}</button></div></label>
              <label>{"Próxima atividade "}<input id={"opportunityNextActivity"} type={"date"} /></label>
              <label className={"checkbox-line"}><input id={"opportunityPendingActivity"} type={"checkbox"} />{" Possui atividade pendente "}</label>
              <label className={"full"}>{"Observações internas "}<textarea id={"opportunityNotes"} rows={"3"} maxLength={"600"} placeholder={"Próximos passos, pendências e orientações para a equipe."}></textarea></label>
            </div>
          </details>

          <section className={"panel embedded-panel opportunity-proposal-panel opportunity-wizard-panel"} data-opportunity-wizard-panel={"4"} id={"opportunityProposalPanel"}>
            <div className={"opportunity-wizard-page-head"}><span>Etapa 4 de 6</span><h3>Dados da proposta</h3><p>Preencha somente os dados do modelo selecionado.</p></div>
            <div className={"opportunity-model-step"} id={"opportunityModelStep"}>
              <span className={"opportunity-model-eyebrow"}>Modelo da proposta</span>
              <div className={"opportunity-model-card"}>
                <span className={"opportunity-model-badge"} id={"opportunityModelBadge"}>LE</span>
                <div><h3 id={"opportunityModelTitle"}>Energia fotovoltaica</h3><p id={"opportunityModelDescription"}>Dados técnicos, geração, equipamentos e precificação do sistema fotovoltaico.</p></div>
              </div>
            </div>
            <div className={"opportunity-section-title opportunity-proposal-heading"}>
              <div><span className={"section-number"}>3</span><div><strong>Proposta</strong><small>Operação selecionada para esta oportunidade.</small></div></div>
              <span className={"proposal-selected-operation"} id={"proposalSelectedOperation"}>LE</span>
            </div>
            <div className={"proposal-validation-summary"} id={"proposalValidationSummary"} role={"alert"} hidden></div>

            <div className={"proposal-section-block"} id={"proposalDataSection"}>
              <div className={"proposal-subhead"}><div><strong>Identificação da proposta</strong><small>Cliente, vendedor e localidade são preenchidos automaticamente a partir da oportunidade sempre que possível. Só altere aqui quando a proposta precisar de um dado diferente.</small></div></div>
              <div className={"form-grid"}>
                <label>{"Código da proposta "}<input id={"proposalCode"} maxLength={"40"} placeholder={"LE-1-0001-10-26"} readOnly title={"Gerado automaticamente pelo sistema"} /></label>
                <label>{"Data da proposta "}<input id={"proposalDate"} type={"date"} /></label>
                <label>{"Validade "}<input id={"proposalValidity"} maxLength={"80"} placeholder={"Ex.: 3 dias"} /></label>
                <label>{"Cidade "}<input id={"proposalCity"} maxLength={"120"} placeholder={"Ex.: Sorocaba"} /></label>
                <label className={"full"}>{"Endereço / local da instalação "}<input id={"proposalLocationAddress"} maxLength={"220"} placeholder={"Rua, número, bairro"} /></label>
                <label>{"Entrada de serviço "}<input id={"proposalServiceEntrance"} maxLength={"120"} placeholder={"Ex.: padrão existente"} /></label>
                <label>{"Latitude "}<input id={"proposalLatitude"} maxLength={"40"} placeholder={"Ex.: -23.5012"} /></label>
                <label className={"full"}>{"Observações da entrada de serviço "}<input id={"proposalServiceEntranceNotes"} maxLength={"220"} /></label>
                <label>{"Potência do inversor "}<input id={"proposalInverterPower"} maxLength={"80"} /></label>
                <label>{"Disponibilidade "}<input id={"proposalAvailability"} maxLength={"120"} /></label>
                <label className={"full"}>{"Escopo de instalação "}<textarea id={"proposalInstallationScope"} rows={"2"} placeholder={"O que será executado."}></textarea></label>
                <label className={"full"}>{"Não incluso "}<textarea id={"proposalNotIncluded"} rows={"2"} placeholder={"O que fica fora do escopo."}></textarea></label>
              </div>
            </div>

            <div className={"proposal-section-block"} data-proposal-solar-fields>
              <div className={"proposal-subhead"}><div><strong>Dados técnicos fotovoltaicos</strong><small>Use somente para LE. Comece pelo consumo e confira o dimensionamento.</small></div></div>
              <div className={"form-grid"}>
                <label>{"Consumo médio (kWh/mês) "}<input id={"proposalConsumption"} type={"number"} min={"0"} step={"0.01"} /><button className={"secondary-btn compact-btn"} id={"applyProposalConsumptionAverageBtn"} type={"button"}>{"Aplicar nos 12 meses"}</button></label>
                <label>{"Potência indicada (kWp) "}<input id={"proposalRecommendedPower"} type={"number"} readOnly /><button className={"secondary-btn compact-btn"} id={"applyProposalRecommendedPowerBtn"} type={"button"}>{"Usar potência indicada"}</button></label>
                <label>{"Geração estimada (kWh/mês) "}<input id={"proposalGeneration"} type={"number"} min={"0"} step={"0.01"} /></label>
                <label>{"Perda de geração (%) "}<input id={"proposalGenerationLossPercent"} type={"number"} min={"0"} max={"100"} step={"0.1"} defaultValue={"0"} /><small>Use 0% normalmente. Em locais com sombra, informe a perda estimada; o fator de geração padrão de 105 será mantido antes do desconto.</small></label>
                <section className={"full proposal-month-grid"}>
                  <div className={"panel-head tight"}><h3>{"Consumo e geração mês a mês"}</h3><small>{"Revise os 12 meses antes de gerar a proposta."}</small></div>
                  <div className={"proposal-month-table"} id={"proposalMonthlyRows"}></div>
                </section>
                <label>{"Potência do sistema (kWp) "}<input id={"proposalPower"} type={"number"} min={"0"} step={"0.001"} readOnly aria-readonly={"true"} title={"Calculada automaticamente: quantidade de placas × potência da placa (Wp) ÷ 1000."} /><small>Calculada automaticamente: placas × Wp ÷ 1000.</small></label>
                <label>{"Quantidade de placas "}<input id={"proposalModuleQuantity"} type={"number"} min={"0"} step={"1"} /></label>
                <label>{"Marca/modelo das placas "}<input id={"proposalModuleBrand"} maxLength={"100"} /></label>
                <label>{"Potência da placa (Wp) "}<input id={"proposalModulePower"} type={"number"} min={"0"} step={"1"} /></label>
                <label>{"Tipo de inversor "}<select id={"proposalInverterType"}><option value={"microinversor"}>{"Micro inversor"}</option><option value={"convencional"}>{"Inversor convencional"}</option><option value={"hibrido"}>{"Inversor híbrido"}</option></select></label>
                <label>{"Marca/modelo do inversor "}<input id={"proposalInverterBrand"} maxLength={"100"} /></label>
                <label>{"Quantidade de inversores "}<input id={"proposalInverterQuantity"} type={"number"} min={"0"} step={"1"} /></label>
                <label>{"Potência de cada inversor (kW) "}<input id={"proposalInverterPowerKw"} type={"number"} min={"0"} step={"0.01"} /></label>
                <label>{"Tipo de instalação "}<select id={"proposalRoofType"}><option value={"telha_colonial"}>{"Telha colonial"}</option><option value={"metalico"}>{"Metálico"}</option><option value={"fibrocimento"}>{"Fibrocimento"}</option><option value={"madeira"}>{"Madeira"}</option><option value={"laje"}>{"Laje"}</option><option value={"solo"}>{"Solo"}</option></select></label>
                <label>{"Baterias / ciclos "}<input id={"proposalBattery"} maxLength={"100"} placeholder={"Ex.: 6000 ciclos"} /></label>
                <label>{"Valor médio do kWh "}<input id={"proposalTariff"} type={"number"} min={"0"} step={"0.01"} placeholder={"Ex.: 0,95"} /></label>
              </div>
            </div>

            <div className={"proposal-section-block"}>
              <div className={"proposal-subhead"}><div><strong>Cliente e instalação da proposta</strong><small>Dados comerciais que podem ser usados pelos templates.</small></div></div>
              <div className={"form-grid"}>
                <label>{"CPF/CNPJ para a proposta "}<input id={"proposalClientDocument"} maxLength={"40"} placeholder={"Preenchido pelo cadastro do cliente"} /></label>
                <label>{"Contato do vendedor "}<input id={"proposalSellerContact"} maxLength={"80"} placeholder={"Telefone/WhatsApp"} /></label>
                <label className={"full"}>{"Endereço da instalação "}<input id={"proposalInstallationAddress"} maxLength={"220"} placeholder={"Rua, número, bairro"} /></label>
                <label>{"Cidade / UF "}<input id={"proposalCityState"} maxLength={"120"} placeholder={"Ex.: Sorocaba-SP"} /></label>
                <label>{"Padrão necessário "}<input id={"proposalElectricalStandard"} maxLength={"80"} placeholder={"Ex.: 2X63A / 3X63A"} /></label>
              </div>
            </div>

            <div className={"proposal-section-block proposal-model-data"}>
              <div className={"proposal-subhead"}><div><strong>Detalhes do modelo escolhido</strong><small>Os blocos abaixo aparecem conforme LE, LSS ou LMN.</small></div></div>
              <section className={"full panel embedded-panel lss-proposal-fields"} id={"proposalLssFields"} data-proposal-model={"LSS"}>
                <div className={"panel-head tight"}><div><h3>{"LSS · Seguro"}</h3><small>{"Os três preços abaixo alimentam diretamente os três círculos de preço do template oficial LSS."}</small></div></div>
                <div className={"form-grid"}>
                  <label>{"Preço 1 ano (R$) "}<input id={"proposalLssPrice1Year"} type={"number"} min={"0"} step={"0.01"} defaultValue={""} /></label>
                  <label>{"Preço 2 anos (R$) "}<input id={"proposalLssPrice2Years"} type={"number"} min={"0"} step={"0.01"} defaultValue={""} /></label>
                  <label>{"Preço 3 anos (R$) "}<input id={"proposalLssPrice3Years"} type={"number"} min={"0"} step={"0.01"} defaultValue={""} /></label>
                </div>
              </section>

              <section className={"full panel embedded-panel"} data-proposal-model={"LE"}>
                <div className={"panel-head tight"}><div><h3>{"LE · Fornecedores e ajustes"}</h3><small>{"Esses valores são gravados diretamente nas células do template oficial LE."}</small></div></div>
                <div className={"form-grid"}>
                  <label>{"Autotransformador "}<input id={"proposalLeAutotransformer"} maxLength={"120"} /></label>
                  {[1,2,3,4,5,6].map((n)=><React.Fragment key={`supplier-${n}`}><label>{`Fornecedor ${n} `}<input id={`proposalLeSupplier${n}Name`} maxLength={"100"} /></label><label>{"Valor (R$) "}<input id={`proposalLeSupplier${n}Value`} type={"number"} min={"0"} step={"0.01"} /></label><label className={"checkbox-line"}><input id={`proposalLeSupplier${n}Selected`} type={"checkbox"} />{"Selecionado"}</label></React.Fragment>)}
                </div>
              </section>

              <section className={"full panel embedded-panel"} data-proposal-model={"LMN"}>
                <div className={"panel-head tight"}><div><h3>{"LMN · Manutenção"}</h3><small>{"Cadastre primeiro os serviços, depois os materiais e por fim deslocamento/pagamentos."}</small></div></div>
                <h4>{"Serviços"}</h4>
                <div className={"form-grid"}>{[1,2,3,4,5,6].map((n)=><React.Fragment key={`service-${n}`}><label className={"full"}>{`Serviço ${n} `}<input id={`proposalLmnService${n}Description`} maxLength={"220"} /></label><label>{"Quantidade "}<input id={`proposalLmnService${n}Quantity`} type={"number"} min={"0"} step={"1"} /></label><label>{"Valor unitário (R$) "}<input id={`proposalLmnService${n}Value`} type={"number"} min={"0"} step={"0.01"} /></label></React.Fragment>)}</div>
                <h4>{"Materiais"}</h4>
                <div className={"form-grid"}>{[1,2,3,4,5,6,7].map((n)=><React.Fragment key={`material-${n}`}><label className={"full"}>{`Material ${n} `}<input id={`proposalLmnMaterial${n}Description`} maxLength={"220"} /></label><label>{"Quantidade "}<input id={`proposalLmnMaterial${n}Quantity`} type={"number"} min={"0"} step={"1"} /></label><label>{"Valor unitário (R$) "}<input id={`proposalLmnMaterial${n}Value`} type={"number"} min={"0"} step={"0.01"} /></label></React.Fragment>)}</div>
                <div className={"form-grid"}>
                  <label>{"Distância (km) "}<input id={"proposalLmnDistanceKm"} type={"number"} min={"0"} step={"0.01"} /></label>
                  <label>{"Quantidade de pedágios "}<input id={"proposalLmnTollQuantity"} type={"number"} min={"0"} step={"1"} /></label>
                  <label>{"Valor dos pedágios (R$) "}<input id={"proposalLmnTollValue"} type={"number"} min={"0"} step={"0.01"} /></label>
                  <label className={"full"}>{"Condição de pagamento LMN "}<select id={"proposalLmnPaymentMode"}><option value={"manual"}>{"Valores personalizados"}</option><option value={"single_payment"}>{"1x / À vista (somente 1º pagamento)"}</option><option value={"half_entry_half_final"}>{"50% de entrada + 50% após finalizar"}</option><option value={"full_after_finalize"}>{"100% após finalizar"}</option></select></label>
                  <label>{"1º pagamento (R$) "}<input id={"proposalLmnPayment1"} type={"number"} min={"0"} step={"0.01"} /></label>
                  <label>{"Descrição 1º pagamento "}<input id={"proposalLmnPayment1Label"} maxLength={"120"} defaultValue={"NO ACEITE DA PROPOSTA"} /></label>
                  <label>{"2º pagamento (R$) "}<input id={"proposalLmnPayment2"} type={"number"} min={"0"} step={"0.01"} /></label>
                  <label>{"Descrição 2º pagamento "}<input id={"proposalLmnPayment2Label"} maxLength={"120"} defaultValue={"APÓS FINALIZAR"} /></label>
                  <label className={"full"}>{"Observações LMN "}<textarea id={"proposalLmnNotes"} rows={"3"}></textarea></label>
                </div>
                <section className={"full proposal-pricing-grid proposal-lmn-total-panel"} id={"proposalLmnTotalPanel"} aria-live={"polite"}>
                  <div className={"panel-head tight"}><div><h3>{"Valor total da MN"}</h3><small>{"Soma automática de serviços e materiais (quantidade × valor unitário), deslocamento e pedágios."}</small></div><output id={"proposalLmnTotalValue"} className={"proposal-lmn-total-value"}>{"R$ 0,00"}</output></div>
                  <div className={"form-grid proposal-lmn-discount-grid"}>
                    <div className={"proposal-lmn-net-total"}><span>{"Total após desconto"}</span><output id={"proposalLmnNetTotalValue"} className={"proposal-lmn-total-value"}>{"R$ 0,00"}</output></div>
                  </div>
                  <p id={"proposalLmnPaymentValidation"} className={"proposal-lmn-payment-validation"} role={"status"} aria-live={"polite"}></p>
                </section>
              </section>
            </div>

            <div className={"proposal-section-block"}>
              <div className={"proposal-subhead"}><div><strong>Preço, prazo e fechamento</strong><small>Para LE, o cálculo abaixo mostra preço mínimo, sugerido e margem.</small></div></div>
              <div className={"form-grid"}>
                <label>{"Forma de pagamento "}<input id={"proposalPaymentTerms"} maxLength={"160"} placeholder={"Ex.: 50% + 50% / entrada + parcelas"} /></label>
                <label>{"Prazo de entrega "}<input id={"proposalDeliveryDeadline"} maxLength={"160"} placeholder={"Ex.: até 20 dias úteis"} /></label>
                <label>{"Investimento "}<input id={"proposalInvestment"} type={"number"} min={"0"} step={"0.01"} /></label>
                <label>{"Desconto aplicado (R$) "}<input id={"proposalLmnDiscount"} type={"number"} min={"0"} step={"0.01"} defaultValue={"0"} /></label>
              </div>
              <section className={"full proposal-pricing-grid"} id={"proposalPricingPanel"} data-proposal-pricing-model={"LE"}>
                <div className={"panel-head tight"}><div><h3 id={"proposalPricingTitle"}>{"Precificação da proposta"}</h3><small id={"proposalPricingDescription"}>{"Informe kit, distância e custos. O sistema calcula preço mínimo e sugerido."}</small></div></div>
                <div className={"form-grid"}>
                  <label>{"Fornecedor / kit "}<input id={"proposalKitProvider"} maxLength={"120"} placeholder={"Ex.: BEL MICRO"} /></label>
                  <label>{"Valor do kit "}<input id={"proposalKitValue"} type={"number"} min={"0"} step={"0.01"} /></label>
                  <label>{"Distância (km) "}<input id={"proposalDistanceKm"} type={"number"} min={"0"} step={"0.01"} defaultValue={"100"} /></label>
                  <label>{"Material de instalação "}<input id={"proposalInstallMaterialCost"} type={"number"} min={"0"} step={"0.01"} /></label>
                  <label>{"Ajuste sobre sugerido (%) "}<input id={"proposalPriceAdjustmentPercent"} type={"number"} step={"0.01"} defaultValue={"0"} /></label>
                  <label data-proposal-manager-only>{"Custo extra do projeto "}<input id={"proposalProjectExtraCost"} type={"number"} min={"0"} step={"0.01"} /></label>
                </div>
                <small className={"muted full"} id={"proposalPricingPolicyNotice"}></small><div className={"pricing-result"} id={"proposalPricingResult"}></div>
              </section>
            </div>

            <div className={"proposal-section-block"}>
              <div className={"proposal-subhead"}><div><strong>Itens adicionais e aceite</strong><small>Informações finais que devem ficar registradas junto à oportunidade.</small></div></div>
              <section className={"full panel embedded-panel proposal-extra-equipment"}>
                <div className={"form-grid"}>
                  <label>{"Item 1 "}<input id={"proposalExtraItem1Name"} maxLength={"100"} /></label><label>{"Detalhe "}<input id={"proposalExtraItem1Detail"} maxLength={"100"} /></label><label>{"Extra "}<input id={"proposalExtraItem1Extra"} maxLength={"60"} /></label><label>{"Quantidade "}<input id={"proposalExtraItem1Quantity"} maxLength={"30"} /></label>
                  <label>{"Item 2 "}<input id={"proposalExtraItem2Name"} maxLength={"100"} /></label><label>{"Detalhe "}<input id={"proposalExtraItem2Detail"} maxLength={"100"} /></label><label>{"Extra "}<input id={"proposalExtraItem2Extra"} maxLength={"60"} /></label><label>{"Quantidade "}<input id={"proposalExtraItem2Quantity"} maxLength={"30"} /></label>
                </div>
              </section>
              <label className={"full"}>{"Dados do cliente para aceite "}<input id={"proposalAcceptanceData"} maxLength={"240"} placeholder={"Nome, CPF/CNPJ, endereço ou responsável pela assinatura"} /></label>
              <label className={"full"}>{"Observações da proposta "}<textarea id={"proposalNotes"} rows={"3"} maxLength={"2400"} placeholder={"Texto final que deverá acompanhar a proposta."}></textarea></label>
            </div>
          </section>

          <details className={"opportunity-section opportunity-wizard-panel"} data-opportunity-wizard-panel={"5"} id={"opportunitySectionAttachments"}>
            <div className={"opportunity-wizard-page-head"}><span>Etapa 5 de 6</span><h3>Anexos e arquivos</h3><p>Inclua documentos, fotos ou links relacionados à oportunidade.</p></div>
            <summary><span className={"section-number"}>4</span><div><strong>Anexos e mídia</strong><small>Centralize documentos, fotos e links da oportunidade.</small></div></summary>
            <section className={"panel embedded-panel"}>
              <div className={"panel-head"}>
                <div><h2>{"Arquivos e links"}</h2><small>{"Os arquivos serão enviados para a pasta oficial Oportunidades do Google Drive, em uma subpasta com o cliente e o número da oportunidade."}</small></div>
                <div className={"row-actions"}>
                  <button className={"secondary-btn"} id={"createOpportunityDriveFolderBtn"} type={"button"}>{"Criar pasta"}</button>
                  <button className={"secondary-btn"} id={"pickOpportunityFilesBtn"} type={"button"}>{"Selecionar arquivos"}</button>
                  <button className={"secondary-btn"} id={"addOpportunityAttachmentBtn"} type={"button"}>{"Adicionar link"}</button>
                </div>
              </div>
              <label className={"full"}>{"Pasta da oportunidade no Google Drive "}<input id={"opportunityDriveFolder"} type={"url"} maxLength={"300"} placeholder={"https://drive.google.com/drive/folders/..."} /></label>
              <input className={"hidden"} id={"opportunityFileInput"} type={"file"} multiple accept={"image/*,.pdf,.xlsx,.xls,.csv,.doc,.docx,.txt"} />
              <div className={"attachment-dropzone"} id={"opportunityAttachmentDropzone"}>{"Arraste aqui fotos, PDFs, planilhas, contas de energia ou links do Google Drive."}</div>
              <small className={"muted"} id={"opportunityAttachmentStatus"}>{"Arquivos grandes dependem do limite do Google Apps Script. Para lotes pesados, envie direto no Drive e arraste o link aqui."}</small>
              <div className={"attachment-list"} id={"opportunityAttachmentRows"}></div>
            </section>
          </details>

          <details className={"opportunity-section opportunity-wizard-panel opportunity-wizard-hidden"} id={"opportunitySectionHistory"}>
            <summary><span className={"section-number"}>5</span><div><strong>Histórico</strong><small>Use para acompanhar o que já aconteceu com a oportunidade.</small></div></summary>
            <div id={"opportunityHistory"} className={"report-list"}></div>
          </details>

          <section className={"opportunity-review opportunity-wizard-panel"} data-opportunity-wizard-panel={"6"} id={"opportunityReviewStep"}>
            <div className={"opportunity-review-head"}>
              <span className={"section-number"}>6</span>
              <div><strong>Revisão e confirmação</strong><small>Confira os principais dados antes de salvar.</small></div>
            </div>
            <div className={"opportunity-review-grid"} id={"opportunityReviewGrid"}></div>
          </section>

          </div>
          </div>

          <menu className={"modal-actions opportunity-modal-actions"}>
            <button className={"danger-btn modal-delete-action"} id={"deleteOpportunityBtn"} type={"button"} hidden>{"Excluir proposta"}</button>
            <button className={"secondary-btn opportunity-wizard-back"} id={"opportunityWizardBack"} type={"button"}>{"← Voltar"}</button>
            <button className={"primary-btn opportunity-wizard-next"} id={"opportunityWizardNext"} type={"button"}>{"Continuar →"}</button>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>{"Fechar sem salvar"}</button>
            <button className={"secondary-btn opportunity-generate-proposal-btn"} id={"generateOpportunityProposalBtn"} type={"button"}>{"Gerar / visualizar proposta"}</button>
            <button className={"primary-btn"} value={"default"} type={"submit"}>{"Salvar oportunidade e proposta"}</button>
          </menu>
        </form>
      </dialog>
      <dialog id={"crmMapDialog"}>
        <form method={"dialog"} className={"modal large-modal"}>
          <div className={"modal-head"}>
            <h2>
              {"Mapa de leads"}
            </h2>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <p className={"muted"}>
            {"Lista os leads com endereço ou coordenadas. Use os botões para abrir no Google Maps e montar rotas."}
          </p>
          <div className={"map-actions"}>
            <button className={"secondary-btn"} id={"openCrmRouteBtn"} type={"button"}>
              {"Abrir rota com leads visíveis"}
            </button>
          </div>
          <div className={"map-lead-list"} id={"crmMapList"}></div>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Fechar"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"saleDialog"}>
        <form method={"dialog"} className={"modal"} id={"saleForm"}>
          <input id={"saleOpportunityId"} type={"hidden"} />
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <h2>
              {"Cadastrar venda parcelada"}
            </h2>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <div className={"form-grid"}>
            <label>
              {"Cliente "}
              <select id={"salePerson"} required></select>
            </label>
            <label>
              {"Data da venda "}
              <input id={"saleDate"} type={"date"} required />
            </label>
            <label>
              {"Descrição "}
              <input id={"saleDescription"} required maxLength={"120"} />
            </label>
            <label>
              {"Categoria "}
              <input id={"saleCategory"} required maxLength={"60"} list={"categorySuggestions"} defaultValue={"Vendas"} />
            </label>
            <label>
              {"Projeto / centro de custo "}
              <select id={"saleProject"}></select>
            </label>
            <label>
              {"Valor total "}
              <input id={"saleTotal"} type={"number"} min={"0.01"} step={"0.01"} required />
            </label>
            <label>
              {"Valor da entrada (opcional) "}
              <input id={"saleEntryAmount"} type={"number"} min={"0"} step={"0.01"} defaultValue={"0"} />
            </label>
            <label>
              {"Parcelas do saldo "}
              <input id={"saleInstallments"} type={"number"} min={"1"} max={"60"} step={"1"} defaultValue={"1"} required />
            </label>
            <label>
              {"Data da entrada / primeiro vencimento "}
              <input id={"saleFirstDueDate"} type={"date"} required />
            </label>
            <label>
              {"Intervalo "}
              <select id={"saleInterval"}>
                <option value={"monthly"}>
                  {"Mensal"}
                </option>
                <option value={"weekly"}>
                  {"Semanal"}
                </option>
                <option value={"custom"}>
                  {"Dias corridos"}
                </option>
              </select>
            </label>
            <label id={"saleCustomDaysWrap"}>
              {"Dias entre parcelas "}
              <input id={"saleCustomDays"} type={"number"} min={"1"} max={"365"} defaultValue={"30"} />
            </label>
            <label>
              {"Grupo DRE "}
              <select id={"saleDreGroup"} required>
                <option value={"receita_bruta"}>
                  {"Receita bruta"}
                </option>
                <option value={"transitoria"}>
                  {"Transitória"}
                </option>
                <option value={"retirada"}>
                  {"Retirada"}
                </option>
                <option value={"outros"}>
                  {"Outros"}
                </option>
              </select>
            </label>
            <label className={"full"}>
              {"Observações "}
              <textarea id={"saleNotes"} rows={"3"} maxLength={"300"}></textarea>
            </label>
          </div>
          <div className={"installment-preview"} id={"installmentPreview"}></div>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Cancelar"}
            </button>
            <button className={"primary-btn"} value={"default"} type={"submit"}>
              {"Gerar parcelas"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"saleInstallmentsDialog"}>
        <form method={"dialog"} className={"modal large-modal"} id={"saleInstallmentsForm"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <div>
              <h2>
                {"Parcelas da venda"}
              </h2>
              <small className={"muted"}>
                {"As alterações são aplicadas nos mesmos lançamentos do A Receber."}
              </small>
            </div>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <input id={"saleInstallmentsSaleId"} type={"hidden"} />
          <div className={"sale-installments-summary"} id={"saleInstallmentsSummary"}></div>
          <div className={"sale-installments-editor"} id={"saleInstallmentsEditor"}></div>
          <div className={"sale-installments-footer"}>
            <button className={"secondary-btn"} id={"addSaleInstallmentBtn"} type={"button"}>
              {"Adicionar parcela"}
            </button>
            <strong id={"saleInstallmentsTotal"}>
              {"Total das parcelas: R$ 0,00"}
            </strong>
          </div>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} id={"openSaleReceivablesBtn"} type={"button"}>
              {"Abrir no A Receber"}
            </button>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Cancelar"}
            </button>
            <button className={"primary-btn"} value={"save"} type={"submit"}>
              {"Salvar alterações"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"bankDialog"}>
        <form method={"dialog"} className={"modal"} id={"bankForm"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <h2>
              {"Classificar movimento bancario"}
            </h2>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <input type={"hidden"} id={"bankMovementId"} />
          <div className={"bank-movement-summary"} id={"bankMovementSummary"}></div>
          <div className={"form-grid"}>
            <label>
              {"Categoria "}
              <input id={"bankCategory"} maxLength={"60"} list={"categorySuggestions"} required />
            </label>
            <label>
              {"Grupo DRE "}
              <select id={"bankDreGroup"} required>
                <option value={"receita_bruta"}>
                  {"Receita bruta"}
                </option>
                <option value={"deducoes"}>
                  {"Deduções"}
                </option>
                <option value={"custos"}>
                  {"Custos"}
                </option>
                <option value={"despesas_operacionais"}>
                  {"Despesas operacionais"}
                </option>
                <option value={"despesas_financeiras"}>
                  {"Despesas financeiras"}
                </option>
                <option value={"impostos"}>
                  {"Impostos"}
                </option>
                <option value={"transitoria"}>
                  {"Transitória"}
                </option>
                <option value={"retirada"}>
                  {"Retirada"}
                </option>
                <option value={"outros"}>
                  {"Outros"}
                </option>
              </select>
            </label>
            <label>
              {"Projeto / centro de custo "}
              <div className={"inline-control"}>
                <select id={"bankProject"}></select>
                <button className={"secondary-btn"} id={"newBankProjectBtn"} type={"button"}>
                  {"Novo projeto"}
                </button>
              </div>
            </label>
            <section className={"allocation-box full"}>
              <div className={"panel-head compact-head"}>
                <div>
                  <h2>
                    {"Rateio entre projetos"}
                  </h2>
                  <small className={"muted"}>
                    {"Opcional. Use quando o mesmo pagamento/recebimento pertence a mais de um projeto."}
                  </small>
                </div>
                <button className={"secondary-btn"} id={"addBankAllocationBtn"} type={"button"}>
                  {"Adicionar rateio"}
                </button>
              </div>
              <div id={"bankAllocationRows"} className={"allocation-rows"}></div>
              <div className={"allocation-total"} id={"bankAllocationTotal"}>
                {"Total rateado: R$ 0,00"}
              </div>
            </section>
            <label className={"full"}>
              {"Conciliar com conta "}
              <select id={"bankMatchTransaction"}></select>
            </label>
            <label className={"full"}>
              {"Conciliar com nota fiscal "}
              <div className={"inline-control"}>
                <select id={"bankMatchInvoice"}></select>
                <button className={"secondary-btn"} id={"quickBankInvoiceBtn"} type={"button"}>{"Nova nota fiscal"}</button>
              </div>
            </label>
            <label className={"full"}>
              {"Foto / comprovante da nota fiscal "}
              <input id={"bankInvoicePhoto"} type={"file"} accept={"image/*"} capture={"environment"} />
              <small className={"muted"} id={"bankInvoicePhotoStatus"}>Opcional. A imagem será vinculada ao movimento conciliado.</small>
            </label>
            <label className={"full"}>
              {"Observacoes "}
              <textarea id={"bankNotes"} rows={"3"} maxLength={"300"}></textarea>
            </label>
          </div>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Cancelar"}
            </button>
            <button className={"primary-btn"} value={"default"} type={"submit"}>
              {"Salvar conciliacao"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"projectBankReconciledDialog"}>
        <form method={"dialog"} className={"modal project-bank-reconciled-modal"} id={"projectBankReconciledForm"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <div>
              <span className={"muted"}>Financeiro · Projeto</span>
              <h2 id={"projectBankReconciledTitle"}>Extrato conciliado do projeto</h2>
              <p className={"muted"} id={"projectBankReconciledHint"}>Somente entradas e saídas já conciliadas com este projeto.</p>
            </div>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <div className={"project-bank-reconciled-tabs"} role={"tablist"} aria-label={"Movimentos conciliados"}>
            <button className={"secondary-btn active"} id={"projectBankReconciledTabIn"} type={"button"} role={"tab"} aria-selected={"true"}>Entradas</button>
            <button className={"secondary-btn"} id={"projectBankReconciledTabOut"} type={"button"} role={"tab"} aria-selected={"false"}>Saídas</button>
          </div>
          <div className={"project-bank-reconciled-summary"} id={"projectBankReconciledSummary"}></div>
          <div className={"project-bank-reconciled-list"} id={"projectBankReconciledList"}></div>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>Fechar</button>
          </menu>
        </form>
      </dialog>
      <dialog id={"bankAccountDialog"}>
        <form method={"dialog"} className={"modal"} id={"bankAccountForm"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <div>
              <h2>
                {"Dados da conta bancária"}
              </h2>
              <p className={"muted bank-account-dialog-subtitle"}>
                {"Preencha quando os dados da nova conta estiverem disponíveis."}
              </p>
            </div>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <input type={"hidden"} id={"bankAccountOriginalKey"} />
          <input type={"hidden"} id={"bankAccountSlotId"} />
          <div className={"form-grid"}>
            <label className={"full"}>
              {"CNPJ responsável "}
              <select id={"bankAccountCnpjGroup"} required>
                <option value={"iluminar"}>
                  {"CNPJ Iluminar"}
                </option>
                <option value={"lumeris"}>
                  {"CNPJ Lumeris"}
                </option>
              </select>
            </label>
            <p className={"muted full bank-account-group-hint"} id={"bankAccountGroupHint"}></p>
            <label>
              {"Código do banco "}
              <input id={"bankAccountBankId"} maxLength={"20"} placeholder={"Ex.: 077"} required />
            </label>
            <label>
              {"Agência "}
              <input id={"bankAccountAgency"} maxLength={"30"} placeholder={"Ex.: 0001"} />
            </label>
            <label>
              {"Conta "}
              <input id={"bankAccountAccountId"} maxLength={"40"} placeholder={"Número da conta"} required />
            </label>
            <label>
              {"Identificação da conta "}
              <input id={"bankAccountDisplayName"} maxLength={"80"} placeholder={"Ex.: Conta corrente principal"} />
            </label>
            <label>
              {"Saldo inicial da conta (R$) "}
              <input id={"bankAccountInitialBalance"} type={"number"} step={"0.01"} defaultValue={"0"} />
            </label>
            <label>
              {"Data do saldo "}
              <input id={"bankAccountBalanceDate"} type={"date"} />
            </label>
          </div>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Cancelar"}
            </button>
            <button className={"primary-btn"} value={"default"} type={"submit"}>
              {"Salvar conta"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"bankSyncDialog"}>
        <form method={"dialog"} className={"modal"} id={"bankSyncForm"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <h2 id={"bankSyncTitle"}>
              {"Sincronizar extrato"}
            </h2>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <input type={"hidden"} id={"bankSyncAccountKey"} />
          <div className={"form-grid"}>
            <label>
              {"Provedor "}
              <select id={"bankSyncProvider"}>
                <option value={"mock"}>
                  {"Simulado (dados de teste)"}
                </option>
                <option value={"inter"}>
                  {"Banco Inter (API real via backend)"}
                </option>
                <option value={"santander"}>
                  {"Santander (API real via backend)"}
                </option>
              </select>
            </label>
            <label>
              {"Data inicial "}
              <input id={"bankSyncStart"} type={"date"} required />
            </label>
            <label>
              {"Data final "}
              <input id={"bankSyncEnd"} type={"date"} required />
            </label>
            <label className={"full hidden"} id={"bankSyncEndpointWrap"}>
              {"URL do backend de integração "}
              <input id={"bankSyncEndpoint"} placeholder={"https://seu-backend.exemplo.com"} maxLength={"200"} />
            </label>
          </div>
          <p className={"muted bank-sync-hint"} id={"bankSyncHint"}></p>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Cancelar"}
            </button>
            <button className={"primary-btn"} id={"bankSyncSubmit"} value={"default"} type={"submit"}>
              {"Buscar extrato"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"bankBulkImportDialog"}>
        <form method={"dialog"} className={"modal"} id={"bankBulkImportForm"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <h2>
              {"Importar classificações em massa"}
            </h2>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <div className={"form-grid"}>
            <label className={"full"}>
              {"Banco / conta "}
              <select id={"bankBulkImportAccount"} required></select>
            </label>
            <label className={"full"}>
              {"Planilha de classificações "}
              <input id={"bankBulkImportFile"} type={"file"} accept={".xlsx,.xls,.csv,text/csv"} required />
            </label>
            <p className={"muted full"}>
              {" Use o modelo com as abas Classificacoes e Rateios. O sistema localiza os movimentos pelo ID_MOVIMENTO ou por data, valor, conta e histórico. "}
            </p>
            <div className={"full report-list"} id={"bankBulkImportPreview"}></div>
          </div>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Cancelar"}
            </button>
            <button className={"primary-btn"} id={"bankBulkImportSubmit"} value={"default"} type={"submit"}>
              {"Aplicar importação"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"quickBankInvoiceDialog"}>
        <form method={"dialog"} className={"modal"} id={"quickBankInvoiceForm"}>
          <div className={"modal-head"}>
            <h2>{"Nova nota fiscal do projeto"}</h2>
            <button className={"icon-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>{"×"}</button>
          </div>
          <div className={"form-grid"}>
            <label>{"Número da NF "}<input id={"quickBankInvoiceNumber"} required maxLength={"40"} /></label>
            <label>{"Data de emissão "}<input id={"quickBankInvoiceDate"} type={"date"} required /></label>
            <label>{"Fornecedor / pessoa "}<select id={"quickBankInvoicePerson"} required></select></label>
            <label>{"Valor (R$) "}<input id={"quickBankInvoiceAmount"} type={"number"} min={"0.01"} step={"0.01"} required /></label>
            <label className={"full"}>{"Projeto "}<select id={"quickBankInvoiceProject"} required></select></label>
            <label className={"full"}>{"Descrição "}<input id={"quickBankInvoiceDescription"} maxLength={"160"} /></label>
          </div>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>{"Cancelar"}</button>
            <button className={"primary-btn"} value={"default"} type={"submit"}>{"Adicionar NF e vincular"}</button>
          </menu>
        </form>
      </dialog>
      <dialog id={"invoiceLinkDialog"}>
        <form method={"dialog"} className={"modal"} id={"invoiceLinkForm"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <h2 id={"invoiceLinkTitle"}>
              {"Vincular NF a lançamentos"}
            </h2>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <input type={"hidden"} id={"invoiceLinkId"} />
          <p className={"muted"} id={"invoiceLinkSummary"}></p>
          <label>
            {"Projeto / centro de custo "}
            <select id={"invoiceLinkProject"}></select>
          </label>
          <div className={"people-list"} id={"invoiceLinkList"}></div>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Cancelar"}
            </button>
            <button className={"primary-btn"} value={"default"} type={"submit"}>
              {"Salvar vínculo"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"stockMovementDialog"}>
        <form method={"dialog"} className={"modal"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <h2 id={"stockMovementTitle"}>
              {"Detalhes da saída"}
            </h2>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <div className={"detail-grid"} id={"stockMovementDetails"}></div>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Fechar"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"opportunityDialogLegacyUnused"}>
        <form method={"dialog"} className={"modal"} id={"opportunityFormLegacyUnused"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <h2 id={"opportunityFormTitle"}>
              {"Nova oportunidade"}
            </h2>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <input type={"hidden"} id={"opportunityIdLegacyUnused"} />
          <div className={"form-grid"}>
            <label className={"full"}>
              {"Título "}
              <input id={"opportunityTitleLegacyUnused"} required maxLength={"120"} />
            </label>
            <label className={"full"}>
              {"Cliente/Lead "}
              <input id={"opportunityPersonName"} required maxLength={"120"} list={"opportunityPersonSuggestions"} placeholder={"Digite um cliente existente ou um novo lead"} />
              <datalist id={"opportunityPersonSuggestions"}></datalist>
            </label>
            <label>
              {"Valor estimado "}
              <input id={"opportunityValueLegacyUnused"} type={"number"} min={"0"} step={"0.01"} required />
            </label>
            <label>
              {"Probabilidade (%) "}
              <input id={"opportunityProbability"} type={"number"} min={"0"} max={"100"} step={"1"} defaultValue={"20"} />
            </label>
            <label>
              {"Data prevista de fechamento "}
              <input id={"opportunityExpectedCloseDate"} type={"date"} />
            </label>
            <label>
              {"Vendedor "}
              <select id={"opportunitySeller"}></select>
            </label>
            <label>
              {"Estágio "}
              <select id={"opportunityStageLegacyUnused"}>
                <option value={"prospeccao"}>
                  {"Prospecção"}
                </option>
                <option value={"contato"}>
                  {"Contato"}
                </option>
                <option value={"proposta"}>
                  {"Proposta"}
                </option>
                <option value={"negociacao"}>
                  {"Negociação"}
                </option>
                <option value={"ganho"}>
                  {"Ganho"}
                </option>
                <option value={"perdido"}>
                  {"Perdido"}
                </option>
              </select>
            </label>
          </div>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Cancelar"}
            </button>
            <button className={"primary-btn"} value={"default"} type={"submit"}>
              {"Salvar oportunidade"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"interactionDialog"}>
        <form method={"dialog"} className={"modal"} id={"interactionForm"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <h2 id={"interactionDialogTitle"}>
              {"Registrar contato"}
            </h2>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <input type={"hidden"} id={"interactionOpportunityId"} />
          <div className={"form-grid"}>
            <label>
              {"Tipo de contato "}
              <select id={"interactionType"}>
                <option value={"ligacao"}>
                  {"Ligação"}
                </option>
                <option value={"email"}>
                  {"E-mail"}
                </option>
                <option value={"reuniao"}>
                  {"Reunião"}
                </option>
                <option value={"whatsapp"}>
                  {"WhatsApp"}
                </option>
                <option value={"outro"}>
                  {"Outro"}
                </option>
              </select>
            </label>
            <label>
              {"Data do contato "}
              <input id={"interactionDate"} type={"date"} required />
            </label>
            <label className={"full"}>
              {"Notas "}
              <textarea id={"interactionNotes"} rows={"3"} maxLength={"400"}></textarea>
            </label>
            <label>
              {"Próximo follow-up "}
              <input id={"interactionNextFollowUpDate"} type={"date"} />
            </label>
          </div>
          <section className={"interaction-history-panel"}>
            <h3>{"Histórico de contatos"}</h3>
            <div id={"interactionHistory"} className={"interaction-history-list"}>
              <span className={"muted"}>{"Nenhum contato registrado para esta oportunidade."}</span>
            </div>
          </section>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Cancelar"}
            </button>
            <button className={"primary-btn"} value={"default"} type={"submit"}>
              {"Salvar contato"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"taskDialog"}>
        <form method={"dialog"} className={"modal"} id={"taskForm"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <h2>
              {"Nova tarefa"}
            </h2>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <input type={"hidden"} id={"taskId"} />
          <div className={"form-grid"}>
            <label className={"full"}>
              {"Título "}
              <input id={"taskTitle"} required maxLength={"120"} />
            </label>
            <label className={"full"}>
              {"Descrição "}
              <textarea id={"taskDescription"} rows={"2"} maxLength={"300"}></textarea>
            </label>
            <label>
              {"Prazo "}
              <input id={"taskDueDate"} type={"date"} required />
            </label>
            <label>
              {"Vendedor responsável "}
              <select id={"taskSeller"}></select>
            </label>
            <label>
              {"Oportunidade (opcional) "}
              <select id={"taskOpportunity"}></select>
            </label>
            <label>
              {"Cliente (opcional) "}
              <select id={"taskPerson"}></select>
            </label>
          </div>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Cancelar"}
            </button>
            <button className={"primary-btn"} value={"default"} type={"submit"}>
              {"Salvar tarefa"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"protocolDialog"}>
        <form method={"dialog"} className={"modal"} id={"protocolForm"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <h2 id={"protocolDialogTitle"}>
              {"Novo protocolo"}
            </h2>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <input type={"hidden"} id={"protocolId"} />
          <div className={"form-grid"}>
            <label>
              {"Número interno "}
              <input id={"protocolInternalNumber"} readOnly />
            </label>
            <label>
              {"Número do protocolo na concessionária "}
              <input id={"protocolNumber"} maxLength={"15"} placeholder={"Até 15 caracteres"} />
            </label>
            <label>
              {"Tipo de atividade "}
              <select id={"protocolActivityType"}></select>
            </label>
            <label>
              {"Concessionária "}
              <select id={"protocolUtility"}></select>
            </label>
            <label>
              {"Cliente "}
              <div className={"inline-control"}>
                <select id={"protocolCustomer"}></select>
                <button className={"secondary-btn"} id={"newProtocolCustomerBtn"} type={"button"}>
                  {"Novo cliente"}
                </button>
              </div>
            </label>
            <label>
              {"Cidade "}
              <input id={"protocolCity"} maxLength={"80"} />
            </label>
            <label>
              {"UC (Unidade Consumidora) "}
              <input id={"protocolConsumerUnit"} maxLength={"40"} />
            </label>
            <label>
              {"Projeto vinculado (opcional) "}
              <select id={"protocolProject"}></select>
            </label>
            <label>
              {"Condição "}
              <select id={"protocolCondition"}>
                <option value={"aberto"}>{"Aberto"}</option>
                <option value={"atrasado"}>{"Em atraso"}</option>
                <option value={"cancelado"}>{"Cancelado"}</option>
                <option value={"fechado"}>{"Fechado"}</option>
              </select>
            </label>
            <label>
              {"Status "}
              <select id={"protocolStatus"}></select>
            </label>
            <label>
              {"Responsável "}
              <select id={"protocolResponsible"}></select>
            </label>
            <label>
              {"Prioridade "}
              <select id={"protocolPriority"}>
                <option value={"baixa"}>
                  {"Baixa"}
                </option>
                <option value={"media"} selected>
                  {"Média"}
                </option>
                <option value={"alta"}>
                  {"Alta"}
                </option>
              </select>
            </label>
            <label>
              {"Data de abertura "}
              <input id={"protocolOpenedAt"} type={"date"} />
            </label>
            <label>
              {"Prazo informado pela concessionária "}
              <input id={"protocolDeadline"} type={"date"} />
            </label>
            <label>
              {"Data prevista "}
              <input id={"protocolExpectedDate"} type={"date"} />
            </label>
            <label className={"full"}>
              {"Observações "}
              <textarea id={"protocolNotes"} rows={"3"} maxLength={"400"}></textarea>
            </label>
          </div>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Cancelar"}
            </button>
            <button className={"primary-btn"} value={"default"} type={"submit"}>
              {"Salvar protocolo"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"protocolSettingsDialog"}>
        <form method={"dialog"} className={"modal"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <h2>
              {"Concessionárias e tipos de atividade"}
            </h2>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <div className={"form-grid"}>
            <section className={"full"}>
              <h3>
                {"Concessionárias"}
              </h3>
              <div className={"inline-control"}>
                <input type={"text"} id={"utilityCompanyNameInput"} placeholder={"Nome da concessionária"} maxLength={"80"} />
                <button className={"secondary-btn"} id={"addUtilityCompanyBtn"} type={"button"}>
                  {"Adicionar"}
                </button>
              </div>
              <div className={"people-list"} id={"utilityCompanyList"}></div>
            </section>
            <section className={"full"}>
              <h3>
                {"Tipos de atividade"}
              </h3>
              <div className={"inline-control"}>
                <input type={"text"} id={"activityTypeNameInput"} placeholder={"Nome do tipo de atividade"} maxLength={"80"} />
                <button className={"secondary-btn"} id={"addActivityTypeBtn"} type={"button"}>
                  {"Adicionar"}
                </button>
              </div>
              <div className={"people-list"} id={"activityTypeList"}></div>
            </section>
          </div>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Fechar"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"opportunityLostDialog"}>
        <form method={"dialog"} className={"modal"} id={"opportunityLostForm"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <h2>
              {"Motivo da perda"}
            </h2>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <input type={"hidden"} id={"opportunityLostId"} />
          <label className={"full"}>
            {"Motivo "}
            <textarea id={"opportunityLostReason"} rows={"3"} maxLength={"300"} required></textarea>
          </label>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Cancelar"}
            </button>
            <button className={"primary-btn"} value={"default"} type={"submit"}>
              {"Confirmar perda"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"opportunityWonDialog"} className={"opportunity-won-dialog"}>
        <form method={"dialog"} className={"modal"} id={"opportunityWonForm"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <div>
              <small className={"eyebrow"}>
                {"Fluxo de pós-venda"}
              </small>
              <h2>
                {"Concluir ganho e enviar aos setores"}
              </h2>
            </div>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <p className={"muted"} id={"opportunityWonSummary"}></p>
          <section className={"won-flow-grid"} aria-label={"Destinos automáticos do ganho"}>
            <article>
              <span>
                {"Contrato"}
              </span>
              <strong id={"opportunityWonContractStatus"}>
                {"Pronto para preparar"}
              </strong>
            </article>
            <article>
              <span>
                {"Instalações"}
              </span>
              <strong>
                {"Pendente de programação"}
              </strong>
            </article>
            <article>
              <span>
                {"Protocolos"}
              </span>
              <strong id={"opportunityWonProtocolStatus"}>
                {"Nova atividade"}
              </strong>
            </article>
            <article>
              <span>
                {"Financeiro"}
              </span>
              <strong>
                {"Contas a receber"}
              </strong>
            </article>
          </section>
          <div className={"form-grid"}>
            <label>
              {"Data do fechamento / contrato "}
              <input id={"opportunityWonClosedDate"} type={"date"} required />
            </label>
            <label>
              {"Empresa responsável pela proposta / projeto "}
              <select id={"opportunityWonBusinessUnit"} defaultValue={"lumeris"}>
                <option value={"lumeris"}>Lumeris (padrão)</option>
                <option value={"iluminar"}>Iluminar</option>
              </select>
            </label>
            <label>
              {"Tipo de serviço para instalações "}
              <select id={"opportunityWonServiceType"}>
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
                <option value={"projeto"}>
                  {"Projeto"}
                </option>
              </select>
            </label>
            <label className={"full checkbox-line"}>
              <input id={"opportunityWonCreateProject"} type={"checkbox"} />
              {" Criar o projeto agora e vinculá-lo ao fluxo "}
            </label>
            <label className={"full checkbox-line"}>
              <input id={"opportunityWonProtocolApplies"} type={"checkbox"} />
              {" Exige trâmite com a concessionária "}
            </label>
            <label>
              {"Valor da entrada (R$) "}
              <input id={"opportunityWonEntryAmount"} type={"number"} min={"0"} step={"0.01"} defaultValue={"0"} />
            </label>
            <label>
              {"Quantidade de parcelas do saldo "}
              <input id={"opportunityWonInstallments"} type={"number"} min={"1"} max={"120"} step={"1"} defaultValue={"1"} required />
            </label>
            <label>
              {"Primeiro vencimento "}
              <input id={"opportunityWonFirstDueDate"} type={"date"} required />
            </label>
            <section className={"full won-payment-plan"} aria-labelledby={"opportunityWonPaymentPlanTitle"}>
              <div>
                <strong id={"opportunityWonPaymentPlanTitle"}>
                  {"Valores das parcelas"}
                </strong>
                <small>
                  {"A entrada vence na data do fechamento. Edite abaixo o vencimento e o valor de cada parcela."}
                </small>
              </div>
              <div className={"editable-installments"} id={"opportunityWonInstallmentPlan"}></div>
              <small className={"allocation-total"} id={"opportunityWonPaymentTotal"}></small>
            </section>
          </div>
          <div className={"won-flow-note"} id={"opportunityWonFlowNote"}>
            {" Todos os ganhos geram pendência em Instalações, atividade em Protocolos e valores em Contas a Receber. Quando não houver trâmite com a concessionária, o protocolo será registrado como "}
            <strong>
              {"Não se aplica"}
            </strong>
            {". "}
          </div>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Fechar e concluir depois"}
            </button>
            <button className={"secondary-btn"} id={"opportunityWonContractBtn"} type={"button"}>
              {"Assinar / gerar contrato"}
            </button>
            <button className={"primary-btn"} value={"complete"} type={"submit"}>
              {"Confirmar ganho e enviar aos setores"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"sellerDialog"}>
        <form method={"dialog"} className={"modal"} id={"sellerForm"}>
          <button type={"submit"} className={"hidden"} tabIndex={"-1"} aria-hidden={"true"}></button>
          <div className={"modal-head"}>
            <h2>
              {"Vendedores"}
            </h2>
            <button className={"icon-btn"} value={"cancel"} aria-label={"Fechar"} type={"submit"} formnovalidate={""}>
              {"×"}
            </button>
          </div>
          <div className={"form-grid"}>
            <label className={"full"}>
              {"Nome do vendedor "}
              <input id={"sellerName"} maxLength={"80"} />
            </label>
          </div>
          <div className={"people-list"} id={"sellerList"}></div>
          <menu className={"modal-actions"}>
            <button className={"secondary-btn"} value={"cancel"} type={"submit"} formnovalidate={""}>
              {"Fechar"}
            </button>
            <button className={"primary-btn"} id={"addSellerBtn"} value={"add"} type={"submit"}>
              {"Adicionar vendedor"}
            </button>
          </menu>
        </form>
      </dialog>
      <dialog id={"financialProjectMetadataDialog"} className={"workflow-status-dialog financial-project-metadata-dialog"}>
        <form className={"modal"} id={"financialProjectMetadataForm"}>
          <input type={"hidden"} id={"financialProjectMetadataId"} />
          <div className={"modal-head"}>
            <div>
              <h2>{"Classificação do projeto"}</h2>
              <small id={"financialProjectMetadataSubtitle"} className={"muted"}></small>
            </div>
            <button className={"icon-btn"} type={"button"} data-close-financial-project-metadata aria-label={"Fechar"}>{"×"}</button>
          </div>
          <div className={"workflow-dialog-grid financial-project-metadata-grid"}>
            <label>
              {"Status do projeto"}
              <select id={"financialProjectMetadataStatus"} required>
                <option value={"aberto"}>{"Em aberto"}</option>
                <option value={"novo"}>{"Novo"}</option>
                <option value={"encerrado"}>{"Encerrado"}</option>
              </select>
            </label>
            <label>
              {"Classe do projeto"}
              <select id={"financialProjectMetadataClass"} required>
                <option value={""}>{"Não classificado"}</option>
                <option value={"LMN"}>{"LMN"}</option>
                <option value={"LSS"}>{"LSS"}</option>
                <option value={"LE"}>{"LE"}</option>
                <option value={"IE"}>{"IE (cadastro legado)"}</option>
              </select>
            </label>
          </div>
          <div className={"dialog-actions"}>
            <button className={"secondary-btn"} type={"button"} data-close-financial-project-metadata>{"Cancelar"}</button>
            <button className={"primary-btn"} type={"submit"}>{"Salvar classificação"}</button>
          </div>
        </form>
      </dialog>
      <datalist id={"categorySuggestions"}>
        <option value={"Vendas"}></option>
        <option value={"Serviços"}></option>
        <option value={"Mensalidade"}></option>
        <option value={"Impostos"}></option>
        <option value={"Fornecedores"}></option>
        <option value={"Folha"}></option>
        <option value={"Marketing"}></option>
        <option value={"Operacional"}></option>
        <option value={"Financeiro"}></option>
      </datalist>
      <div className={"toast"} id={"toast"} role={"status"} aria-live={"polite"}></div>
    </>
  );
}
