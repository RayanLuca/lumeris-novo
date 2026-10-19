(function () {
  "use strict";
  const token = new URLSearchParams(window.location.search).get("token") || "";
  const feedback = document.getElementById("et-feedback");
  const main = document.getElementById("et-main");
  const title = document.getElementById("page-title");
  const description = document.getElementById("page-description");
  const CHECKS = [
    ["materials", "Conferência dos materiais e equipamentos"],
    ["installation", "Verificação da instalação"],
    ["function", "Testes de funcionamento"],
    ["photoRecord", "Registro fotográfico da entrega"],
    ["clientGuidance", "Orientação ao cliente"],
    ["handoverTerm", "Assinatura do termo de entrega"],
  ];
  const COMPLETE_FIELDS = [
    ["roofBefore", "Telhado antes da instalação", "Registre o estado do telhado antes de iniciar."],
    ["supports", "Suportes das placas instalados", "Mostre os pontos de fixação e a estrutura."],
    ["panels", "Placas instaladas", "Fotografe a disposição final dos módulos."],
    ["inverters", "Inversores instalados", "Mostre o local e a instalação dos inversores."],
    ["generation", "Geração do sistema", "Anexe imagem ou vídeo que comprove o funcionamento."],
    ["serialNumbers", "Seriais dos inversores", "Garanta que os números de série estejam legíveis."],
  ];
  const BA_GROUPS = [
    ["panels", "Placas fotovoltaicas"],
    ["inverters", "Inversores"],
    ["mn", "Minis e acessórios (MN)"],
  ];
  let inspection = null;
  let maxUploadBytes = 3 * 1024 * 1024;
  let attachments = [];
  let saveTimer = null;
  let isSaving = false;
  let saveQueued = false;
  let submitted = false;

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (char) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[char]));
  }
  function humanBytes(bytes) {
    if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  function showFeedback(message, type = "") {
    feedback.textContent = message;
    feedback.className = `et-feedback${type ? ` is-${type}` : ""}`;
  }
  async function api(path, body) {
    const response = await fetch(path, {
      method: "POST", credentials: "same-origin", cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, ...(body || {}) }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) {
      const error = new Error(result.message || result.error || `Falha HTTP ${response.status}`);
      error.status = response.status; error.data = result; throw error;
    }
    return result;
  }
  function getCurrentData() {
    const checks = {};
    const observations = {};
    main.querySelectorAll("[data-check]").forEach((input) => { checks[input.dataset.check] = input.checked; });
    main.querySelectorAll("[data-observation]").forEach((input) => { observations[input.dataset.observation] = input.value; });
    return {
      inspectionDate: main.querySelector("[name='inspectionDate']")?.value || "",
      responsible: main.querySelector("[name='responsible']")?.value.trim() || "",
      checks, observations,
      notes: main.querySelector("[name='notes']")?.value || "",
    };
  }
  async function saveNow(silent = true) {
    if (submitted || !inspection) return;
    if (isSaving) { saveQueued = true; return; }
    isSaving = true;
    if (!silent) showFeedback("Salvando rascunho…", "loading");
    try {
      await api("/api/public/technical-inspections/save", { data: getCurrentData() });
      if (!silent) showFeedback("Rascunho salvo. Você pode voltar por este mesmo link.", "success");
    } catch (error) {
      showFeedback(error.message || "Não foi possível salvar o rascunho. Verifique sua conexão.", "error");
    } finally {
      isSaving = false;
      if (saveQueued) { saveQueued = false; saveNow(true); }
    }
  }
  function scheduleSave() {
    if (submitted) return;
    window.clearTimeout(saveTimer);
    showFeedback("Alterações pendentes de salvamento…", "loading");
    saveTimer = window.setTimeout(() => saveNow(false), 650);
  }
  function photoCard(fieldKey, label, help, badge = "") {
    const files = attachments.filter((item) => item.fieldKey === fieldKey);
    return `<article class="et-photo-card" data-photo-card="${escapeHtml(fieldKey)}">
      <div class="et-photo-card-head"><span class="et-photo-icon" aria-hidden="true">▧</span><div><h3>${escapeHtml(label)}</h3><p>${escapeHtml(help)}</p></div></div>
      ${badge ? `<span class="et-before-after-label${badge === "DEPOIS" ? " after" : ""}">${badge}</span>` : ""}
      <label class="et-upload-target"><span aria-hidden="true">⇧</span><strong>Adicionar fotos ou vídeos</strong><small>Selecione da galeria ou use a câmera do celular. Até ${Math.floor(maxUploadBytes / (1024 * 1024)) || 1} MB por arquivo.</small><input type="file" accept="image/*,video/*,application/pdf" multiple data-upload-field="${escapeHtml(fieldKey)}" ${submitted ? "disabled" : ""}></label>
      <div class="et-upload-status" data-upload-status="${escapeHtml(fieldKey)}"></div>
      <div class="et-file-list" data-upload-list="${escapeHtml(fieldKey)}">${renderFiles(files)}</div>
      <label class="et-field"><span class="et-label">Observações deste item</span><textarea class="et-observation" data-observation="${escapeHtml(fieldKey)}" placeholder="Descreva a condição encontrada, modelo ou pendência…" ${submitted ? "disabled" : ""}></textarea></label>
    </article>`;
  }
  function renderFiles(files) {
    if (!files.length) return '<div class="et-upload-status">Nenhum arquivo enviado.</div>';
    return files.map((file) => `<div class="et-file-item"><span aria-hidden="true">✓</span><span>${escapeHtml(file.fileName || file.name || "Evidência")}<small>${escapeHtml(humanBytes(Number(file.size || 0)))} · salvo no Google Drive</small></span><span class="et-file-state">ENVIADO</span></div>`).join("");
  }
  function checkListHtml() {
    return `<section class="et-card"><div class="et-card-heading"><div><h2>Checklist de verificação</h2><p>Marque cada etapa depois de realizá-la. Todos os itens precisam estar confirmados para enviar a entrega.</p></div><span class="et-required">Obrigatório</span></div><div class="et-checklist">${CHECKS.map(([key,label]) => `<div class="et-check-row"><label class="et-check-label"><input type="checkbox" data-check="${key}" ${submitted ? "disabled" : ""}><span>${label}</span></label><textarea class="et-observation" data-observation="check-${key}" placeholder="Observações desta etapa (opcional)" ${submitted ? "disabled" : ""}></textarea></div>`).join("")}</div></section>`;
  }
  function completeTemplate() {
    return `<section class="et-card"><div class="et-card-heading"><div><h2>Fotos da instalação</h2><p>Envie pelo menos uma foto ou vídeo para cada item obrigatório. Você pode anexar mais de um arquivo.</p></div><span class="et-required">6 evidências obrigatórias</span></div><div class="et-photo-grid">${COMPLETE_FIELDS.map(([key,label,help]) => photoCard(key,label,help)).join("")}</div></section>`;
  }
  function beforeAfterTemplate() {
    return `<section class="et-card"><div class="et-card-heading"><div><h2>Registro comparativo — antes e depois</h2><p>Adicione evidências anteriores e posteriores de cada grupo, com fotos ou vídeos para comparar a condição inicial e o resultado da instalação.</p></div><span class="et-required">6 evidências obrigatórias</span></div><div class="et-photo-grid">${BA_GROUPS.map(([key,label]) => `<section class="et-photo-card"><div class="et-photo-card-head"><span class="et-photo-icon" aria-hidden="true">▧</span><div><h3>${escapeHtml(label)}</h3><p>Registre a condição de instalação.</p></div></div><div class="et-before-after">${photoCard(`${key}Before`, `${label} — Antes`, "Estado antes de instalar.", "ANTES")}${photoCard(`${key}After`, `${label} — Depois`, "Estado após a instalação.", "DEPOIS")}</div></section>`).join("")}</div></section>`;
  }
  function renderForm() {
    const isBeforeAfter = inspection.template === "before-after";
    title.textContent = isBeforeAfter ? "Entrega técnica — Antes e depois" : "Entrega técnica — Inspeção completa";
    description.textContent = isBeforeAfter ? "Documente a condição inicial e o resultado final das placas, dos inversores e dos minis e acessórios (MN)." : "Registre os principais pontos da instalação e anexe as evidências fotográficas e em vídeo.";
    main.innerHTML = `
      <div class="et-summary"><div class="et-meta"><span>Projeto</span><strong>${escapeHtml(inspection.projectName)}</strong></div><div class="et-meta"><span>Cliente</span><strong>${escapeHtml(inspection.customerName || "Não informado")}</strong></div><div class="et-meta"><span>Modelo do checklist</span><strong>${escapeHtml(inspection.templateLabel)}</strong></div></div>
      <section class="et-card"><div class="et-card-heading"><div><h2>Identificação da inspeção</h2><p>Informe quem realizou a verificação e a data da visita técnica.</p></div><span class="et-required">Obrigatório</span></div><div class="et-field-grid"><label class="et-field"><span>Data da inspeção *</span><input type="date" name="inspectionDate" required ${submitted ? "disabled" : ""}></label><label class="et-field"><span>Nome do responsável *</span><input type="text" name="responsible" maxlength="160" placeholder="Nome completo do técnico" required ${submitted ? "disabled" : ""}></label></div></section>
      ${isBeforeAfter ? beforeAfterTemplate() : completeTemplate()}
      ${checkListHtml()}
      <section class="et-card"><div class="et-card-heading"><div><h2>Observações gerais</h2><p>Registre pendências, recomendações, ocorrências ou informações relevantes para o cliente e para a equipe Lumeris.</p></div></div><label class="et-main-notes"><span class="et-label">Observações</span><textarea name="notes" class="et-observation" placeholder="Descreva ocorrências, pendências ou recomendações…" ${submitted ? "disabled" : ""}></textarea></label></section>
      <section class="et-card et-actions"><div class="et-actions-note">O rascunho é salvo automaticamente. Você pode voltar a este link para terminar depois. Depois de enviar para revisão, o formulário ficará bloqueado para edição.</div><div class="et-action-buttons">${submitted ? "" : '<button type="button" class="et-button et-button-secondary" id="et-save-button">Salvar rascunho</button><button type="button" class="et-button et-button-primary" id="et-submit-button">Enviar entrega técnica ↗</button>'}</div></section>
      <div id="et-submit-errors"></div>`;
    hydrateForm(inspection.data || {});
    renderAllFileLists();
    if (submitted) {
      main.querySelectorAll("input,textarea,button").forEach((element) => { element.disabled = true; });
      const panel = document.createElement("section"); panel.className = "et-success-panel";
      panel.innerHTML = '<div class="check" aria-hidden="true">✓</div><h2>Entrega técnica enviada</h2><p>Esta inspeção já foi enviada para revisão pela equipe Lumeris. As respostas e evidências permanecem vinculadas ao projeto.</p>';
      main.prepend(panel);
      showFeedback("Esta entrega já foi enviada. O formulário está em modo de consulta.", "success");
    } else {
      main.querySelectorAll("input,textarea").forEach((element) => {
        element.addEventListener("change", scheduleSave);
        if (element.tagName === "TEXTAREA" || element.type === "text") element.addEventListener("input", scheduleSave);
      });
      main.querySelectorAll("[data-upload-field]").forEach((input) => input.addEventListener("change", () => handleFiles(input)));
      document.getElementById("et-save-button")?.addEventListener("click", () => { window.clearTimeout(saveTimer); saveNow(false); });
      document.getElementById("et-submit-button")?.addEventListener("click", submitForm);
    }
    main.hidden = false;
  }
  function hydrateForm(data) {
    const date = main.querySelector("[name='inspectionDate']"); if (date) date.value = data.inspectionDate || "";
    const responsible = main.querySelector("[name='responsible']"); if (responsible) responsible.value = data.responsible || "";
    const notes = main.querySelector("[name='notes']"); if (notes) notes.value = data.notes || "";
    main.querySelectorAll("[data-check]").forEach((input) => { input.checked = data.checks?.[input.dataset.check] === true; });
    main.querySelectorAll("[data-observation]").forEach((input) => { input.value = data.observations?.[input.dataset.observation] || ""; });
  }
  function renderAllFileLists() {
    main.querySelectorAll("[data-upload-list]").forEach((list) => {
      const files = attachments.filter((item) => item.fieldKey === list.dataset.uploadList);
      list.innerHTML = renderFiles(files);
    });
  }
  async function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || "").split(",")[1] || "");
      reader.onerror = () => reject(new Error(`Não foi possível ler o arquivo ${file.name}.`));
      reader.readAsDataURL(file);
    });
  }
  async function handleFiles(input) {
    const files = Array.from(input.files || []);
    const fieldKey = input.dataset.uploadField;
    input.value = "";
    if (!files.length) return;
    const status = main.querySelector(`[data-upload-status="${CSS.escape(fieldKey)}"]`);
    input.disabled = true;
    try {
      for (let index = 0; index < files.length; index++) {
        const file = files[index];
        if (file.size > maxUploadBytes) throw new Error(`O arquivo “${file.name}” tem ${humanBytes(file.size)}. O limite por arquivo deste servidor é ${humanBytes(maxUploadBytes)}. Comprima o vídeo e tente novamente.`);
        if (!/^(image\/|video\/|application\/pdf$)/i.test(file.type || "")) throw new Error(`O arquivo “${file.name}” não é uma foto, vídeo ou PDF aceito.`);
        if (status) status.textContent = `Enviando ${index + 1} de ${files.length}: ${file.name}`;
        const base64 = await fileToBase64(file);
        const result = await api("/api/public/technical-inspections/upload", {
          fieldKey, fileName: file.name, mimeType: file.type || "application/octet-stream", base64,
        });
        attachments.push(result.attachment);
        const list = main.querySelector(`[data-upload-list="${CSS.escape(fieldKey)}"]`);
        if (list) list.innerHTML = renderFiles(attachments.filter((item) => item.fieldKey === fieldKey));
      }
      if (status) status.textContent = `${files.length} arquivo(s) enviado(s) e salvo(s) no Google Drive.`;
      showFeedback("Upload concluído. As evidências estão salvas no Google Drive e vinculadas ao projeto.", "success");
    } catch (error) {
      if (status) status.textContent = error.message || "Falha ao enviar arquivo.";
      showFeedback(error.message || "Não foi possível enviar o arquivo.", "error");
    } finally { input.disabled = false; }
  }
  function mapMissing(missing) {
    const map = {
      "Data da inspeção":"Informe a data da inspeção.", "Nome do responsável":"Informe o nome do responsável.",
      "Checklist: materials":"Confirme a conferência dos materiais e equipamentos.",
      "Checklist: installation":"Confirme a verificação da instalação.", "Checklist: function":"Confirme os testes de funcionamento.",
      "Checklist: photoRecord":"Confirme o registro fotográfico.", "Checklist: clientGuidance":"Confirme a orientação ao cliente.",
      "Checklist: handoverTerm":"Confirme a assinatura do termo de entrega.",
    };
    const labels = {};
    COMPLETE_FIELDS.forEach(([key,label])=>labels[`Evidência: ${key}`]=`Anexe uma foto ou vídeo em “${label}”.`);
    BA_GROUPS.forEach(([key,label])=>{labels[`Evidência: ${key}Before`]=`Anexe a evidência ANTES em “${label}”.`;labels[`Evidência: ${key}After`]=`Anexe a evidência DEPOIS em “${label}”.`;});
    return missing.map((key)=>map[key] || labels[key] || key);
  }
  async function submitForm() {
    window.clearTimeout(saveTimer);
    const button = document.getElementById("et-submit-button");
    const errors = document.getElementById("et-submit-errors");
    if (!button || submitted) return;
    const current = getCurrentData();
    const localMissing = [];
    if (!current.inspectionDate) localMissing.push("Informe a data da inspeção.");
    if (!current.responsible) localMissing.push("Informe o nome do responsável.");
    CHECKS.forEach(([key,label])=>{if(current.checks[key]!==true)localMissing.push(`Marque como verificado: ${label}.`);});
    const requiredFields = inspection.template === "before-after" ? BA_GROUPS.flatMap(([key])=>[`${key}Before`,`${key}After`]) : COMPLETE_FIELDS.map(([key])=>key);
    requiredFields.forEach((key)=>{if(!attachments.some((item)=>item.fieldKey===key && /^(image\/|video\/)/i.test(String(item.mimeType || "")))){const label = inspection.template === "before-after" ? BA_GROUPS.find(([group])=>key.startsWith(group))?.[1] || key : COMPLETE_FIELDS.find(([field])=>field===key)?.[1] || key;localMissing.push(`Anexe pelo menos uma evidência em “${label}${key.endsWith("Before")?" — Antes":key.endsWith("After")?" — Depois":""}”.`);}});
    if (localMissing.length) {
      errors.innerHTML = `<div class="et-error-list"><strong>Antes de enviar, confira:</strong><ul>${localMissing.map((text)=>`<li>${escapeHtml(text)}</li>`).join("")}</ul></div>`;
      showFeedback("Existem itens obrigatórios pendentes.", "error");
      errors.scrollIntoView({behavior:"smooth",block:"center"}); return;
    }
    const confirmed = window.confirm("Enviar a entrega técnica para revisão? Depois do envio, o formulário ficará bloqueado para edição.");
    if (!confirmed) return;
    button.disabled = true; button.textContent = "Enviando entrega…";
    showFeedback("Salvando respostas e enviando a entrega para revisão…", "loading");
    try {
      const result = await api("/api/public/technical-inspections/submit", {data: current});
      submitted = true;
      showFeedback("Entrega técnica enviada com sucesso.", "success");
      renderForm();
      if (result.submittedAt) {
        const extra = document.createElement("p"); extra.textContent = `Data de envio: ${new Date(result.submittedAt).toLocaleString("pt-BR")}`;
        main.querySelector(".et-success-panel")?.appendChild(extra);
      }
    } catch (error) {
      const missing = error.data?.missing;
      if (Array.isArray(missing)) errors.innerHTML = `<div class="et-error-list"><strong>Não foi possível enviar. Revise:</strong><ul>${mapMissing(missing).map((text)=>`<li>${escapeHtml(text)}</li>`).join("")}</ul></div>`;
      else errors.innerHTML = `<div class="et-error-list">${escapeHtml(error.message || "Falha ao enviar.")}</div>`;
      showFeedback(error.message || "Não foi possível concluir o envio.", "error");
      button.disabled = false; button.textContent = "Enviar entrega técnica ↗";
      errors.scrollIntoView({behavior:"smooth",block:"center"});
    }
  }
  async function init() {
    if (!token || token.length < 40) {
      showFeedback("Este link de entrega técnica está incompleto. Solicite um novo link à equipe Lumeris.", "error");
      main.hidden = false; main.innerHTML = '<div class="et-empty"><strong>Link não encontrado</strong><br>Abra o endereço completo recebido pelo responsável do projeto.</div>';
      return;
    }
    try {
      const result = await api("/api/public/technical-inspections/access", {});
      inspection = result.inspection;
      maxUploadBytes = Number(result.maxUploadBytes) || maxUploadBytes;
      attachments = Array.isArray(inspection.attachments) ? inspection.attachments : [];
      submitted = inspection.status === "submitted";
      renderForm();
      if (!submitted) showFeedback("Link validado. Preencha os campos; suas alterações serão salvas automaticamente.", "success");
    } catch (error) {
      showFeedback(error.message || "Não foi possível validar este link.", "error");
      main.hidden = false; main.innerHTML = `<div class="et-empty"><strong>Não foi possível abrir o checklist</strong><br>${escapeHtml(error.message || "Solicite à equipe Lumeris que verifique o link.")}</div>`;
    }
  }
  init();
})();
