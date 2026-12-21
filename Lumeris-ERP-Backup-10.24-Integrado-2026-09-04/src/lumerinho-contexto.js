// Contexto de tela + alertas na abertura do Lumerinho (cobertura total),
// sem tocar no public/legacy/app.js: intercepta só as chamadas do agente.
// - comando: injeta { contexto: { tela, registro, nome } } se ainda não houver;
// - primeira abertura do painel: busca os alertas do dia e mostra no chat.
(function () {
  if (window.__lumerinhoContexto) return;
  window.__lumerinhoContexto = true;
  const fetchOriginal = window.fetch.bind(window);
  function contextoAtual() {
    const hash = location.hash || "";
    return {
      tela: hash || location.pathname,
      registro: decodeURIComponent(hash.split("/").filter(Boolean).pop() || ""),
      nome: document.title.replace(/\s*[-|].*$/, "").trim(),
    };
  }
  window.fetch = function (input, init) {
    try {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      if (url.includes("/api/v2/lumerinho/comando") && init && typeof init.body === "string") {
        const corpo = JSON.parse(init.body);
        if (corpo && !corpo.contexto) {
          corpo.contexto = contextoAtual();
          init = { ...init, body: JSON.stringify(corpo) };
        }
      }
    } catch (_) { /* nunca quebrar a chamada original */ }
    return fetchOriginal(input, init);
  };
  let alertasMostrados = false;
  function aoAbrirPainel() {
    if (alertasMostrados) return;
    const panel = document.getElementById("lumerinhoPanel");
    if (!panel || panel.classList.contains("hidden")) return;
    alertasMostrados = true;
    fetchOriginal("/api/v2/lumerinho/alertas", { credentials: "same-origin", headers: { "X-Lumeris": "1" } })
      .then((r) => r.json())
      .then((r) => {
        if (!r || !r.texto) return;
        const box = document.getElementById("kitChatbotMessages") || panel.querySelector("[class*='messages'],[class*='chat']");
        if (!box) return;
        const div = document.createElement("div");
        div.className = "kit-chat-bubble bot";
        div.textContent = r.texto;
        box.appendChild(div);
        box.scrollTop = box.scrollHeight;
      })
      .catch(() => {});
  }
  document.addEventListener("click", (e) => {
    if (e.target && e.target.closest && e.target.closest("#lumerinhoFab")) setTimeout(aoAbrirPainel, 350);
  }, true);
})();
