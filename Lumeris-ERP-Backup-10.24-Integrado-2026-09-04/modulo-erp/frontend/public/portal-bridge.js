/* PORTAL UNIFICADO (8/12/2026) - ponte do Sistema 1 (Lumeris ERP / Financeiro).
   So age quando a tela esta aberta DENTRO do portal (?embed=1): esconde o menu lateral proprio (o menu e o do portal)
   e obedece ao portal quando ele pede outra tela. Aberto direto no navegador, nao muda nada.
   Para remover o portal: apague este arquivo e a linha <script src="./portal-bridge.js"> do index.html. */
(function () {
  var q = new URLSearchParams(location.search)
  if (window.self === window.top || q.get('embed') !== '1') return
  var st = document.createElement('style')
  st.textContent = '.app{grid-template-columns:1fr !important}.app>.side{display:none !important}.top-recolher{display:none !important}'
  document.head.appendChild(st)
  window.addEventListener('message', function (e) {
    var d = e.data
    if (e.source !== window.parent || !d || d.tipo !== 'lumeris:ir' || typeof d.destino !== 'string') return
    if (location.hash !== '#' + d.destino) location.hash = d.destino
  })
  window.parent.postMessage({ tipo: 'lumeris:pronto', sistema: 1 }, '*')
})()
