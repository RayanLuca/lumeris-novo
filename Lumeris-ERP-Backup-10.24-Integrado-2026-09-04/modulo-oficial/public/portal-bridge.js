/* PORTAL UNIFICADO (8/12/2026) - ponte do Sistema 2 (ERP oficial).
   So age quando a tela esta aberta DENTRO do portal (?embed=1): esconde o menu lateral proprio (o menu e o do portal)
   e, quando o portal pede uma tela, clica no botao de menu correspondente (data-view) assim que o usuario estiver logado.
   Aberto direto no navegador, nao muda nada.
   Para remover o portal: apague este arquivo e a linha <script src="/portal-bridge.js"> do index.html. */
(function () {
  var q = new URLSearchParams(location.search)
  if (window.self === window.top || q.get('embed') !== '1') return
  // esconde o menu lateral do próprio sistema (o menu é o do portal). Estilo direto no elemento (vence qualquer CSS).
  function esconderMenu() {
    var sb = document.querySelector('#appShell .sidebar'), sh = document.getElementById('appShell')
    if (sb) sb.style.setProperty('display', 'none', 'important')
    if (sh) sh.style.setProperty('grid-template-columns', 'minmax(0,1fr)', 'important')
  }
  new MutationObserver(esconderMenu).observe(document.documentElement, { childList: true, subtree: true })
  esconderMenu()
  var pendente = q.get('view') || ''
  var timer = null
  function tentar() {
    if (!pendente) return true
    var shell = document.getElementById('appShell')
    if (!shell || shell.classList.contains('hidden')) return false       // ainda na tela de login
    var btn = document.querySelector('[data-view="' + pendente.replace(/"/g, '') + '"]')
    if (!btn) return false
    btn.click()
    pendente = ''
    return true
  }
  function agenda() {
    clearInterval(timer)
    var n = 0
    timer = setInterval(function () { if (tentar() || ++n > 300) clearInterval(timer) }, 400)
  }
  window.addEventListener('message', function (e) {
    var d = e.data
    if (e.source !== window.parent || !d || d.tipo !== 'lumeris:ir' || typeof d.destino !== 'string') return
    pendente = d.destino
    agenda()
  })
  agenda()
  window.parent.postMessage({ tipo: 'lumeris:pronto', sistema: 2 }, '*')
})()
