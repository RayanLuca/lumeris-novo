import React from 'react';
import './Notasfiscais.css';

export default function NotasfiscaisPage() {
  return (
    <section className={"view"} id={"notasfiscais"}>
      <div className={"toolbar invoice-kind-tabs"} id={"invoiceKindTabs"}>
        <button type={"button"} className={"chip-tab active"} data-invoice-kind={"servico"}>
          {"NF de Serviço emitida"}
        </button>
        <button type={"button"} className={"chip-tab"} data-invoice-kind={"material"}>
          {"NF de Material/Produto emitida"}
        </button>
        <button type={"button"} className={"chip-tab"} data-invoice-kind={"despesa"}>
          {"NF de despesa recebida"}
        </button>
        <button type={"button"} className={"chip-tab"} id={"openNfeLookupTab"}>
          {"Consulta Receita Federal"}
        </button>
        <label className={"secondary-btn file-btn invoice-xml-btn"} htmlFor={"invoiceXmlFile"}>
          {"Importar XML da NF"}
        </label>
        <input id={"invoiceXmlFile"} type={"file"} accept={".xml,text/xml,application/xml"} />
      </div>
      <div className={"invoice-filter-toolbar"} data-invoice-panel={"filters"}>
        <label>
          {"Empresa"}
          <select id={"invoiceCompanyFilter"} defaultValue={"todos"} aria-label={"Filtrar notas fiscais por empresa"}>
            <option value={"todos"}>{"Lumeris + Iluminar"}</option>
            <option value={"lumeris"}>{"Somente Lumeris"}</option>
            <option value={"iluminar"}>{"Somente Iluminar"}</option>
          </select>
        </label>
        <label>
          {"Período da emissão"}
          <select id={"invoicePeriodFilter"} defaultValue={"todos"} aria-label={"Filtrar notas fiscais por período"}>
            <option value={"semana"}>{"Esta semana"}</option>
            <option value={"mes"}>{"Este mês"}</option>
            <option value={"ano"}>{"Este ano"}</option>
            <option value={"especifico"}>{"Período específico"}</option>
          </select>
        </label>
        <label id={"invoicePeriodStartWrap"} className={"hidden"}>
          {"Data inicial"}
          <input id={"invoicePeriodStart"} type={"date"} />
        </label>
        <label id={"invoicePeriodEndWrap"} className={"hidden"}>
          {"Data final"}
          <input id={"invoicePeriodEnd"} type={"date"} />
        </label>
      </div>
      <div className={"split invoice-layout"} data-invoice-panel={"form"}>
        <form className={"panel form-panel"} id={"invoiceForm"}>
          <h2 id={"invoiceFormTitle"}>
            {"Nova NF de serviço"}
          </h2>
          <input type={"hidden"} id={"invoiceId"} />
          <input type={"hidden"} id={"invoiceKind"} defaultValue={"servico"} />
          <small className={"muted full"}>
            {"Use o XML para preencher NF de serviço, material/produto ou despesa. O projeto fica pendente para conciliação."}
          </small>
          <label>
            {"Número da NF "}
            <input id={"invoiceNumber"} required maxLength={"40"} />
          </label>
          <label>
            {"Série "}
            <input id={"invoiceSeries"} maxLength={"20"} />
          </label>
          <label id={"invoicePersonWrap"}>
            <span id={"invoicePersonLabel"}>
              {"Cliente"}
            </span>
            <select id={"invoicePerson"} required></select>
          </label>
          <label>
            {"CNPJ/CPF "}
            <input id={"invoiceDocument"} maxLength={"30"} />
          </label>
          <label>
            {"Data de emissão "}
            <input id={"invoiceIssueDate"} type={"date"} required />
          </label>
          <label>
            {"Empresa responsável pela NF "}
            <select id={"invoiceBusinessUnit"} defaultValue={"lumeris"} required>
              <option value={"lumeris"}>{"Lumeris"}</option>
              <option value={"iluminar"}>{"Iluminar"}</option>
            </select>
          </label>
          <label id={"invoiceCompetenceWrap"}>
            {"Data de competência "}
            <input id={"invoiceCompetenceDate"} type={"date"} />
          </label>
          <label id={"invoiceDueDateWrap"} className={"hidden"}>
            {"Data de vencimento "}
            <input id={"invoiceDueDate"} type={"date"} />
          </label>
          <label>
            {"Projeto / centro de custo "}
            <select id={"invoiceProject"}></select>
          </label>
          <label>
            {"Categoria "}
            <input id={"invoiceCategory"} maxLength={"60"} list={"categorySuggestions"} />
          </label>
          <label>
            {"Valor bruto "}
            <input id={"invoiceGrossAmount"} type={"number"} min={"0"} step={"0.01"} required />
          </label>
          <label>
            {"Impostos "}
            <input id={"invoiceTaxAmount"} type={"number"} min={"0"} step={"0.01"} defaultValue={"0"} />
          </label>
          <label>
            {"Valor contábil "}
            <input id={"invoiceAccountingValue"} type={"number"} min={"0"} step={"0.01"} />
          </label>
          <label>
            {"Status "}
            <select id={"invoiceStatus"}></select>
          </label>
          <label className={"full"}>
            {"Descrição "}
            <input id={"invoiceDescription"} maxLength={"200"} />
          </label>
          <label className={"full"}>
            {"Observações "}
            <textarea id={"invoiceNotes"} rows={"2"} maxLength={"300"}></textarea>
          </label>
          <button className={"primary-btn"} type={"submit"}>
            {"Salvar NF"}
          </button>
        </form>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Notas fiscais"}
            </h2>
            <input id={"invoiceSearch"} type={"search"} placeholder={"Buscar número, nome, descrição"} />
          </div>
          <div className={"people-list"} id={"invoiceList"}></div>
        </section>
      </div>
      <div className={"split invoice-layout hidden"} data-invoice-panel={"nfe-lookup"}>
        <section className={"panel form-panel"}>
          <h2>
            {"Consulta automática de NF - Receita Federal"}
          </h2>
          <small className={"muted full"}>
            {"Busca as notas fiscais emitidas e recebidas de um CNPJ direto na Receita Federal/SEFAZ (NF-e Distribuição DFe), usando certificado digital e-CNPJ. Ainda não configurada — veja o painel ao lado."}
          </small>
          <label>
            {"CNPJ para consulta "}
            <input id={"nfeLookupCnpj"} placeholder={"00.000.000/0000-00"} maxLength={"18"} />
          </label>
          <label>
            {"Data inicial "}
            <input id={"nfeLookupStart"} type={"date"} />
          </label>
          <label>
            {"Data final "}
            <input id={"nfeLookupEnd"} type={"date"} />
          </label>
          <button className={"primary-btn"} id={"nfeLookupSearchBtn"} type={"button"}>
            {"Buscar notas"}
          </button>
          <div className={"muted"} id={"nfeLookupStatus"}></div>
          <div className={"report-list"} id={"nfeLookupResults"}></div>
        </section>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Configuração da integração"}
            </h2>
          </div>
          <small className={"muted"}>
            {"O certificado digital (.pfx/.p12) e a senha ficam só no backend local (arquivo .env), nunca no navegador. Preencha depois de obter o certificado — veja "}
            <code>
              {"backend-integration/README.md"}
            </code>
            {"."}
          </small>
          <label>
            {"URL do backend "}
            <input id={"nfeLookupEndpoint"} placeholder={"http://localhost:8787"} />
          </label>
          <button className={"secondary-btn"} id={"saveNfeLookupConfigBtn"} type={"button"}>
            {"Salvar configuração"}
          </button>
        </section>
      </div>
    </section>
  );
}
