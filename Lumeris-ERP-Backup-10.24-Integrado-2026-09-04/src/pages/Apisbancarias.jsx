import React from 'react';
import './Apisbancarias.css';

export default function ApisbancariasPage() {
  return (
    <section className={"view"} id={"apisbancarias"}>
      <div className={"split"}>
        <form className={"panel form-panel"} id={"bankApiForm"}>
          <h2>
            {"Configuração de API bancária"}
          </h2>
          <input type={"hidden"} id={"bankApiConfigId"} />
          <label>
            {"Banco "}
            <select id={"bankApiProvider"}>
              <option value={"inter"}>
                {"Banco Inter"}
              </option>
              <option value={"santander"}>
                {"Santander"}
              </option>
            </select>
          </label>
          <label>
            {"Conta bancária "}
            <select id={"bankApiAccount"}></select>
          </label>
          <label className={"full"}>
            {"URL do backend seguro "}
            <input id={"bankApiEndpoint"} type={"url"} maxLength={"220"} placeholder={"https://seu-backend.exemplo.com"} required />
          </label>
          <label>
            {"Dias para buscar "}
            <input id={"bankApiLookbackDays"} type={"number"} min={"1"} max={"90"} step={"1"} defaultValue={"1"} />
          </label>
          <label className={"checkbox-line"}>
            <input id={"bankApiAutoDaily"} type={"checkbox"} checked />
            {" Baixar automaticamente 1 vez por dia ao abrir o ERP "}
          </label>
          <label className={"checkbox-line"}>
            <input id={"bankApiActive"} type={"checkbox"} checked />
            {" Integração ativa "}
          </label>
          <label className={"full"}>
            {"Observações "}
            <textarea id={"bankApiNotes"} rows={"3"} maxLength={"300"} placeholder={"Ex.: credenciais cadastradas no backend, certificado instalado, ambiente produção"}></textarea>
          </label>
          <p className={"muted full"}>
            {"As chaves secretas do banco não devem ficar no GitHub Pages. Cadastre client secret, certificado e token no backend seguro; aqui fica apenas a URL de conexão."}
          </p>
          <div className={"form-actions full"}>
            <button className={"secondary-btn"} id={"syncBankApiNowBtn"} type={"button"}>
              {"Baixar extrato agora"}
            </button>
            <button className={"primary-btn"} type={"submit"}>
              {"Salvar configuração"}
            </button>
          </div>
        </form>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Integrações configuradas"}
            </h2>
            <small className={"muted"}>
              {"Inter e Santander inicialmente; novos bancos podem seguir o mesmo padrão."}
            </small>
          </div>
          <div className={"report-list"} id={"bankApiConfigList"}></div>
        </section>
      </div>
    </section>
  );
}
