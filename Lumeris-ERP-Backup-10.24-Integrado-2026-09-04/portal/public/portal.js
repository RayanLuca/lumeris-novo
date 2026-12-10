(function () {
  'use strict'
  var $ = function (id) { return document.getElementById(id) }
  var menu, cfg, sessao, status = { oficial: false, erp: false }, frames = {}, atual = null, pendente = {}
  var NOMES = { oficial: 'ERP oficial', erp: 'ERP financeiro' }

  function origem(m) { return location.protocol + '//' + location.hostname + ':' + cfg[m].porta }
  function urlBase(m, destino, embutido) {
    var q = embutido ? '?embed=1' : ''
    return m === 'erp' ? origem(m) + '/' + q + '#' + destino : origem(m) + '/' + q + (q ? '&' : '?') + 'view=' + encodeURIComponent(destino)
  }
  function esc(t) { return String(t).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] }) }

  // quais telas do ERP financeiro esta pessoa pode ver (o ERP oficial decide as dele)
  function permitido(i) {
    var u = sessao.user || {}
    if (i.modulo !== 'erp' || u.role === 'administrador') return true
    if (i.somenteAdmin) return false
    var abas = []
    ;(u.sectors || []).forEach(function (s) { abas = abas.concat(menu.setorAbas[s] || []) })
    return abas.indexOf(i.destino === 'comercial' ? 'comercial' : i.destino) >= 0
  }

  function montarMenu(filtro) {
    var f = (filtro || '').trim().toLowerCase(), h = ''
    menu.grupos.forEach(function (g) {
      var its = menu.itens.filter(function (i) { return i.grupo === g && permitido(i) && (!f || i.rotulo.toLowerCase().indexOf(f) >= 0) })
      if (!its.length) return
      h += '<div class="grp' + (f ? '' : (localStorage.getItem('pg:' + g) === '0' ? ' fechado' : '')) + '" data-g="' + esc(g) + '"><button class="gt" type="button">' + esc(g) + '<span>' + its.length + '</span></button><div class="its">'
      its.forEach(function (i) {
        h += '<button class="it' + (atual && atual.id === i.id ? ' on' : '') + '" type="button" data-id="' + i.id + '"><span class="n">' + esc(i.rotulo) + '</span></button>'
      })
      h += '</div></div>'
    })
    $('menu').innerHTML = h || '<p style="color:#999;padding:10px">Nenhuma tela encontrada.</p>'
  }

  function frame(m) {
    if (frames[m]) return frames[m]
    var f = document.createElement('iframe')
    f.title = NOMES[m]; f.hidden = true
    f.setAttribute('allow', 'clipboard-write; fullscreen')
    f.addEventListener('load', function () { enviarPendente(m) })
    $('frames').appendChild(f)
    frames[m] = f
    return f
  }
  function enviarPendente(m) {
    if (pendente[m] == null || !frames[m] || !frames[m].src) return
    frames[m].contentWindow.postMessage({ tipo: 'lumeris:ir', destino: pendente[m] }, origem(m))
  }
  window.addEventListener('message', function (e) {
    var d = e.data
    if (!d || d.tipo !== 'lumeris:pronto') return
    var m = d.sistema === 1 ? 'erp' : 'oficial'
    if (e.origin === origem(m)) enviarPendente(m)
  })

  function mostrarAviso(m) {
    $('frames').hidden = true
    var a = $('aviso'); a.hidden = false
    a.innerHTML = '<h3>O ' + NOMES[m] + ' não está ligado</h3><p>Abra o <code>' + (m === 'erp' ? 'INICIAR-ERP.bat' : 'INICIAR-OFICIAL.bat') + '</code> (ou use o <code>INICIAR-TUDO.bat</code>), espere a janela terminar de subir e clique de novo na tela.</p>'
  }

  function abrir(item, semHistorico) {
    atual = item
    var m = item.modulo
    $('inicio').hidden = true
    if (!status[m]) mostrarAviso(m)
    else {
      $('aviso').hidden = true; $('frames').hidden = false
      var f = frame(m)
      pendente[m] = item.destino
      if (!f.src) f.src = urlBase(m, item.destino, true)
      else enviarPendente(m)
      Object.keys(frames).forEach(function (k) { frames[k].hidden = k !== m })
    }
    $('grupo').textContent = item.grupo
    $('titulo').textContent = item.rotulo
    $('nova').hidden = false
    if (!semHistorico) history.replaceState(null, '', '#' + item.id)
    document.querySelectorAll('.it').forEach(function (b) { b.classList.toggle('on', b.dataset.id === item.id) })
  }

  function atualizarStatus() {
    return fetch('/api/status', { cache: 'no-store' }).then(function (r) { return r.json() }).then(function (s) {
      var mudou = s.oficial !== status.oficial || s.erp !== status.erp
      status = s
      if (mudou && atual) abrir(atual, true)
    }).catch(function () {})
  }

  function entrar(sess) {
    sessao = sess
    $('login').hidden = true; $('app').hidden = false
    var u = sess.user || {}
    $('quem').innerHTML = '<b>' + esc(u.name || u.username || '') + '</b>' + esc(u.role || '')
    montarMenu('')
    $('resumo').textContent = menu.itens.filter(permitido).length + ' telas liberadas para você.'
    atualizarStatus().then(function () {
      var it = menu.itens.filter(function (i) { return i.id === location.hash.slice(1) && permitido(i) })[0]
      if (it) abrir(it, true)
    })
    setInterval(atualizarStatus, 5000)
  }
  function mostrarLogin(msg) {
    $('app').hidden = true; $('login').hidden = false
    if (msg) { $('erroLogin').textContent = msg; $('erroLogin').hidden = false }
  }

  function init() {
    Promise.all([fetch('menu.json', { cache: 'no-store' }).then(function (r) { return r.json() }), fetch('/api/config').then(function (r) { return r.json() })]).then(function (r) {
      menu = r[0]; cfg = r[1]
      fetch('/auth/session', { cache: 'no-store' }).then(function (x) { return x.ok ? x.json() : null }).then(function (s) {
        if (s && s.ok) entrar(s); else mostrarLogin()
      }).catch(function () { mostrarLogin('Não consegui falar com o ERP oficial. Ligue o INICIAR-OFICIAL.bat.') })
    })
    $('formLogin').addEventListener('submit', function (e) {
      e.preventDefault()
      $('erroLogin').hidden = true
      fetch('/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: $('u').value, password: $('p').value }) })
        .then(function (x) { return x.json().then(function (j) { return { st: x.status, j: j } }) })
        .then(function (r) {
          if (r.j && r.j.ok) { $('p').value = ''; location.reload(); return }
          mostrarLogin(r.st === 429 ? 'Muitas tentativas. Espere alguns minutos.' : r.st === 502 ? 'O ERP oficial está desligado.' : 'Usuário ou senha incorretos.')
        }).catch(function () { mostrarLogin('Não consegui falar com o servidor.') })
    })
    $('sair').addEventListener('click', function () {
      fetch('/auth/logout', { method: 'POST' }).finally(function () { history.replaceState(null, '', location.pathname); location.reload() })
    })
    $('menu').addEventListener('click', function (e) {
      var g = e.target.closest('.gt'), b = e.target.closest('.it')
      if (g) { var p = g.parentNode; p.classList.toggle('fechado'); localStorage.setItem('pg:' + p.dataset.g, p.classList.contains('fechado') ? '0' : '1'); return }
      if (b) abrir(menu.itens.filter(function (i) { return i.id === b.dataset.id })[0])
    })
    $('busca').addEventListener('input', function (e) { montarMenu(e.target.value) })
    $('recolher').addEventListener('click', function () { $('app').classList.toggle('mini') })
    $('nova').addEventListener('click', function () { if (atual) window.open(urlBase(atual.modulo, atual.destino, false), '_blank') })
  }
  init()
})()
