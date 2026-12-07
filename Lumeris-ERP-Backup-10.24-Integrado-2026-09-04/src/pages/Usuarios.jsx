import React from 'react';
import './Usuarios.css';

export default function UsuariosPage() {
  return (
    <section className={"view"} id={"usuarios"}>
      <div className={"split"}>
        <form className={"panel form-panel"} id={"userForm"}>
          <h2>
            {"Novo usuário"}
          </h2>
          <input type={"hidden"} id={"userId"} />
          <label>
            {"Nome "}
            <input id={"userName"} required maxLength={"80"} />
          </label>
          <label>
            {"Usuário/login "}
            <input id={"userUsername"} required maxLength={"40"} autoComplete={"off"} />
          </label>
          <div className={"user-avatar-editor"}>
            <span className={"user-avatar-editor-label"}>Foto de perfil</span>
            <div className={"user-avatar-editor-row"}>
              <div className={"user-avatar-preview"} id={"userAvatarPreview"} aria-label={"Prévia da foto de perfil"}>
                <span>Foto</span>
              </div>
              <div className={"user-avatar-actions"}>
                <input id={"userAvatarDataUrl"} type={"hidden"} />
                <label className={"user-avatar-upload"}>
                  {"Escolher foto"}
                  <input id={"userAvatarFile"} type={"file"} accept={"image/*"} />
                </label>
                <button className={"secondary-btn"} id={"removeUserAvatarBtn"} type={"button"}>Remover foto</button>
                <small className={"muted"}>JPG, PNG ou WebP. A imagem será reduzida para caber no cadastro e aparecerá no ranking de TV.</small>
              </div>
            </div>
          </div>
          <label>
            <span id={"userPasswordLabel"}>
              {"Senha"}
            </span>
            <div className={"password-edit-field"}>
              <input id={"userPassword"} type={"password"} maxLength={"120"} autoComplete={"new-password"} placeholder={"Deixe em branco para manter a atual"} />
              <button className={"secondary-btn"} id={"toggleUserPasswordBtn"} type={"button"} aria-pressed={"false"}>
                {"Mostrar"}
              </button>
            </div>
            <small className={"password-security-note"}>
              {"Novos usuários recebem a senha padrão Lumeris-2026. A senha atual é protegida; o master pode redefini-la pelo botão na lista."}
            </small>
          </label>
          <label>
            {"Perfil "}
            <select id={"userRole"}>
              <option value={"usuario"}>
                {"Usuário"}
              </option>
              <option value={"gerente_comercial"}>
                {"Gerente comercial"}
              </option>
              <option value={"administrador"}>
                {"Administrador"}
              </option>
            </select>
          </label>
          <fieldset className={"sector-access-box"}>
            <legend>
              {"Acessos por setor"}
            </legend>
            <label className={"checkbox-line"}>
              <input type={"checkbox"} data-user-sector={"financeiro"} defaultChecked />
              {" Financeiro "}
            </label>
            <label className={"checkbox-line"}>
              <input type={"checkbox"} data-user-sector={"comercial"} defaultChecked />
              {" Comercial "}
            </label>
            <label className={"checkbox-line"}>
              <input type={"checkbox"} data-user-sector={"vendas"} defaultChecked />
              {" Vendas "}
            </label>
            <label className={"checkbox-line"}>
              <input type={"checkbox"} data-user-sector={"projetos"} defaultChecked />
              {" Projetos "}
            </label>
            <label className={"checkbox-line"}>
              <input type={"checkbox"} data-user-sector={"instaladores"} defaultChecked />
              {" Instaladores "}
            </label>
            <label className={"checkbox-line"}>
              <input type={"checkbox"} data-user-sector={"presencas"} />
              {" Presença de equipe "}
            </label>
            <label className={"checkbox-line"}>
              <input type={"checkbox"} data-user-sector={"engenharia"} defaultChecked />
              {" Engenharia "}
            </label>
            <label className={"checkbox-line"}>
              <input type={"checkbox"} data-user-sector={"estoque"} defaultChecked />
              {" Estoque "}
            </label>
            <label className={"checkbox-line"}>
              <input type={"checkbox"} data-user-sector={"protocolos"} defaultChecked />
              {" Protocolos "}
            </label>
            <label className={"checkbox-line"}>
              <input type={"checkbox"} data-user-sector={"diretoria"} defaultChecked />
              {" Diretoria "}
            </label>
            <small className={"muted"}>
              {"O gerente comercial visualiza todas as oportunidades do time. O administrador acessa todos os setores automaticamente."}
            </small>
          </fieldset>
          <label className={"checkbox-line"}>
            <input id={"userActive"} type={"checkbox"} defaultChecked />
            {" Ativo "}
          </label>
          <button className={"primary-btn"} type={"submit"}>
            {"Salvar usuário"}
          </button>
        </form>
        <section className={"panel"}>
          <div className={"panel-head"}>
            <h2>
              {"Usuários cadastrados"}
            </h2>
          </div>
          <div className={"people-list"} id={"usersList"}></div>
        </section>
      </div>
    </section>
  );
}
