// App de campo da entrega técnica · Lumeris Engenharia (2/12/2026)
// Login → projetos liberados → fotos por seção e vídeos. Sem sinal na obra: guarda no celular e envia quando voltar.
'use strict'

const tela = document.getElementById('tela')
const filaEl = document.getElementById('fila')
const VIDEO_MAX_SEG = 120
const FOTO_LADO = 1920
let gps = null
let atual = null            // { ref } do projeto aberto

// ------------------------------------------------------------------ utilitários
function h(tag, attrs, ...filhos) {
  const el = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v)
    else if (k === 'class') el.className = v
    else el.setAttribute(k, v === true ? '' : v)
  }
  for (const f of filhos.flat()) if (f !== null && f !== undefined && f !== false) el.append(f instanceof Node ? f : String(f))
  return el
}
function mostrar(...els) { tela.replaceChildren(...els.filter((e) => e !== null && e !== undefined && e !== false)); window.scrollTo(0, 0) }
const dataBR = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)} ${s.slice(11, 16)}` : '')

async function api(caminho, { method = 'GET', body, bruto, headers } = {}) {
  const r = await fetch('/api/' + caminho, {
    method, credentials: 'same-origin',
    headers: { 'X-Campo': '1', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(headers || {}) },
    body: bruto !== undefined ? bruto : body !== undefined ? JSON.stringify(body) : undefined,
  })
  let d = {}
  try { d = await r.json() } catch { /* sem corpo */ }
  if (!r.ok) { const e = new Error(d.erro || `Erro ${r.status}`); e.status = r.status; throw e }
  return d
}

// ------------------------------------------------------------------ fila no celular (IndexedDB)
function banco() {
  return new Promise((ok, falha) => {
    const req = indexedDB.open('campo', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('fila', { keyPath: 'cid' })
    req.onsuccess = () => ok(req.result)
    req.onerror = () => falha(req.error)
  })
}
async function filaOp(modo, fn) {
  const db = await banco()
  return new Promise((ok, falha) => {
    const t = db.transaction('fila', modo)
    const r = fn(t.objectStore('fila'))
    t.oncomplete = () => ok(r && r.result)
    t.onerror = () => falha(t.error)
  })
}
const filaTodos = () => filaOp('readonly', (s) => s.getAll())
const filaPor = (item) => filaOp('readwrite', (s) => s.put(item))
const filaTira = (cid) => filaOp('readwrite', (s) => s.delete(cid))

let enviando = false, ultimoErro = ''
async function processarFila() {
  if (enviando) return
  enviando = true
  let mudou = false
  try {
    for (const it of await filaTodos()) {
      mudou = true
      if (!navigator.onLine) break
      const qs = new URLSearchParams({ projeto: it.projeto, secao: it.secao, item: it.item || '', tipo: it.tipo, cid: it.cid, quando: it.quando || '',
        ...(it.lat != null ? { lat: it.lat, lon: it.lon } : {}) })
      try {
        await api('enviar?' + qs, { method: 'POST', bruto: it.blob, headers: { 'Content-Type': it.blob.type || 'application/octet-stream' } })
        await filaTira(it.cid)
        ultimoErro = ''
      } catch (e) {
        if (e.status === 401) { ultimoErro = 'Entre de novo para continuar enviando.'; break }
        if (e.status && e.status < 500 && e.status !== 429) { await filaTira(it.cid); ultimoErro = `Um arquivo não foi aceito: ${e.message}` }
        else { ultimoErro = 'Sem conexão com o servidor. Tento de novo sozinho.'; break }
      }
    }
  } finally {
    enviando = false
    await atualizarFila()
    if (mudou && atual && !atual.conferencia) desenharProjeto(atual.ref, true)      // só redesenha se havia algo na fila (não apaga a observação digitada)
  }
}
async function atualizarFila() {
  const n = (await filaTodos()).length
  filaEl.hidden = !n && !ultimoErro
  filaEl.className = 'fila' + (ultimoErro && !navigator.onLine ? '' : ultimoErro ? ' erro-fila' : '')
  filaEl.textContent = n ? `${n} arquivo(s) esperando envio${navigator.onLine ? '…' : ' · sem sinal, envio quando voltar'}${ultimoErro ? ' · ' + ultimoErro : ''}` : ultimoErro
}
window.addEventListener('online', processarFila)
setInterval(processarFila, 30000)

// ------------------------------------------------------------------ foto e vídeo
async function reduzirFoto(arquivo) {
  const img = await createImageBitmap(arquivo, { imageOrientation: 'from-image' })
  const k = Math.min(1, FOTO_LADO / Math.max(img.width, img.height))
  const c = document.createElement('canvas')
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k)
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
  return new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.82))
}
function duracaoVideo(arquivo) {
  return new Promise((ok) => {
    const v = document.createElement('video')
    v.preload = 'metadata'
    v.onloadedmetadata = () => { URL.revokeObjectURL(v.src); ok(v.duration) }
    v.onerror = () => ok(NaN)
    v.src = URL.createObjectURL(arquivo)
  })
}
function pegarGps() {
  if (!navigator.geolocation) return
  navigator.geolocation.getCurrentPosition((p) => { gps = { lat: p.coords.latitude.toFixed(6), lon: p.coords.longitude.toFixed(6) } },
    () => {}, { enableHighAccuracy: true, timeout: 15000, maximumAge: 300000 })
}
const novoId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 12))

async function adicionar(ref, secao, item, tipo, arquivos, aviso) {
  let n = 0
  for (const a of arquivos) {
    try {
      let blob = a
      if (tipo === 'foto') blob = await reduzirFoto(a)
      else {
        const d = await duracaoVideo(a)
        if (d > VIDEO_MAX_SEG + 1) { aviso(`O vídeo “${a.name}” tem ${Math.round(d)} s. O limite é 2 minutos.`); continue }
        if (a.size > 300 * 1024 * 1024) { aviso('Vídeo grande demais (máximo 300 MB).'); continue }
      }
      await filaPor({ cid: novoId(), projeto: ref, secao, item: item || '', tipo, blob, quando: new Date().toISOString(), lat: gps?.lat ?? null, lon: gps?.lon ?? null })
      n++
    } catch (e) { aviso('Não consegui preparar um arquivo: ' + e.message) }
  }
  await atualizarFila()
  processarFila()
  return n
}

// ------------------------------------------------------------------ telas
const progEl = document.getElementById('progresso')
let euNome = ''                    // nome de quem entrou (vai como responsável pela entrega)

function modoEntrada(sim) {
  document.body.classList.toggle('entrada', sim)
  document.documentElement.classList.toggle('entrada', sim)      // o fundo preto cobre a tela inteira
  if (sim) progEl.hidden = true
}
// moldura da entrada, igual à do ERP: cartão em duas partes sobre fundo preto, arco e letras do logo
function moldura(form) {
  const NS = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(NS, 'svg'), filtro = document.createElementNS(NS, 'filter'), m = document.createElementNS(NS, 'feColorMatrix')
  svg.setAttribute('class', 'entrada-filtro'); svg.setAttribute('aria-hidden', 'true')
  filtro.setAttribute('id', 'logo-escuro'); filtro.setAttribute('color-interpolation-filters', 'sRGB')
  m.setAttribute('type', 'matrix'); m.setAttribute('values', '1 0 -1 0 0  0 1 -1 0 0  0 0 0 0 0  0 0 0 1 0')   // letras brancas viram pretas; o amarelo fica
  filtro.append(m); svg.append(filtro)
  return h('div', { class: 'entrada-tela' }, svg,
    h('div', { class: 'entrada-arco', 'aria-hidden': 'true' }),
    h('div', { class: 'entrada-palco' },
      h('div', { class: 'entrada-letras', 'aria-hidden': 'true' }, h('span', {}, 'LU'), h('span', {}, 'ME'), h('span', {}, 'RIS')),
      h('div', { class: 'entrada-lua', 'aria-hidden': 'true' }),
      h('div', { class: 'entrada-cartao' },
        h('div', { class: 'entrada-marca' }, h('img', { src: '/logo-lateral.png', alt: 'Lumeris Engenharia' }), h('div', { class: 'entrada-gestao' }, 'ENTREGA TÉCNICA')),
        h('div', { class: 'entrada-form' }, h('div', { class: 'entrada-selo' }, 'APP DE CAMPO'), form)),
      h('div', { class: 'entrada-eng', 'aria-hidden': 'true' }, 'ENGENHARIA')),
    h('div', { class: 'entrada-rodape' }, '© Lumeris Engenharia'))
}
const cabecalho = (titulo, sub) => [h('h1', {}, titulo), h('div', { class: 'entrada-sub' }, sub), h('div', { class: 'entrada-traco' })]
function erroEntrada() {
  const e = h('div', { class: 'entrada-erro oculto', role: 'alert' })
  return { el: e, mostra: (t) => { e.textContent = t; e.classList.remove('oculto') }, esconde: () => e.classList.add('oculto') }
}

function telaLogin(msg) {
  atual = null
  modoEntrada(true)
  document.getElementById('btn-sair').hidden = true
  document.getElementById('quem').textContent = 'Lumeris Engenharia'
  const erro = erroEntrada()
  const login = h('input', { id: 'ent-usuario', autocomplete: 'username', autocapitalize: 'none', autocorrect: 'off', spellcheck: 'false', placeholder: 'Digite seu usuário', required: true })
  const senha = h('input', { id: 'ent-senha', type: 'password', autocomplete: 'current-password', placeholder: 'Digite sua senha', required: true })
  const btn = h('button', { class: 'entrada-btn', type: 'submit' }, 'Entrar')
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault(); btn.disabled = true; btn.textContent = 'Entrando…'; erro.esconde()
    try { await api('login', { method: 'POST', body: { login: login.value.trim(), senha: senha.value } }); iniciar() }
    catch (x) { erro.mostra(x.message); btn.disabled = false; btn.textContent = 'Entrar' }
  } }, cabecalho('Entrar', 'Acesse sua conta para continuar'), msg ? h('div', { class: 'entrada-aviso' }, msg) : null,
  h('label', { for: 'ent-usuario' }, 'Usuário'), login, h('label', { for: 'ent-senha' }, 'Senha'), senha, erro.el, btn)
  mostrar(moldura(form))
}

function telaSenha(eu) {
  modoEntrada(true)
  const erro = erroEntrada()
  const a = h('input', { id: 'ent-atual', type: 'password', autocomplete: 'current-password', placeholder: 'Digite a senha que recebeu' })
  const n = h('input', { id: 'ent-nova', type: 'password', autocomplete: 'new-password', minlength: 8, placeholder: 'Pelo menos 8 caracteres' })
  const n2 = h('input', { id: 'ent-conf', type: 'password', autocomplete: 'new-password', placeholder: 'Digite de novo' })
  const btn = h('button', { class: 'entrada-btn', type: 'submit' }, 'Salvar senha')
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault(); erro.esconde()
    if (n.value !== n2.value) { erro.mostra('A confirmação não é igual à senha nova.'); return }
    btn.disabled = true; btn.textContent = 'Salvando…'
    try { await api('senha', { method: 'POST', body: { atual: a.value, nova: n.value } }); iniciar() }
    catch (x) { erro.mostra(x.message); btn.disabled = false; btn.textContent = 'Salvar senha' }
  } }, cabecalho('Crie a sua senha', `${eu.nome}, troque a senha provisória pela sua`),
  h('label', { for: 'ent-atual' }, 'Senha provisória'), a, h('label', { for: 'ent-nova' }, 'Senha nova'), n,
  h('label', { for: 'ent-conf' }, 'Repita a senha nova'), n2,
  h('div', { class: 'entrada-dica' }, 'Pelo menos 8 caracteres. Evite sequências como 12345678.'), erro.el, btn,
  h('button', { class: 'entrada-voltar', type: 'button', onclick: async () => { try { await api('sair', { method: 'POST' }) } catch { /* já saiu */ } telaLogin() } }, 'Sair'))
  mostrar(moldura(form))
}

async function telaProjetos() {
  atual = null
  modoEntrada(false)
  progEl.hidden = true
  let lista
  try { lista = await api('projetos') } catch (e) { return tratar(e) }
  const cards = lista.map((p) => h('div', { class: 'card projeto' + (p.concluido_em ? ' pronto' : ''), onclick: () => desenharProjeto(p.ref) },
    h('h2', {}, `${p.codigo} · ${p.cliente}`),
    h('div', { class: 'sub' }, [p.endereco, p.cidade].filter(Boolean).join(' · ')),
    h('div', { class: 'prog-txt' }, p.concluido_em ? `Entrega concluída em ${dataBR(p.concluido_em)}`
      : p.fotos || p.videos ? `${p.fotos} foto(s)${p.videos ? ` · ${p.videos} vídeo(s)` : ''} enviada(s)` : 'Nenhuma foto ainda')))
  mostrar(h('h1', {}, 'Meus projetos'), ...(cards.length ? cards : [h('div', { class: 'card' }, 'Nenhum projeto liberado para você agora. Quando o escritório liberar, ele aparece aqui.')]))
}

// entrada de arquivo escondida: câmera (uma foto por vez) ou galeria (várias)
function entradaArquivo(video, captura, aoEscolher) {
  const i = h('input', { type: 'file', accept: video ? 'video/*' : 'image/*', class: 'oculto', multiple: !captura || null, capture: captura ? 'environment' : null })
  i.addEventListener('change', () => { if (i.files.length) aoEscolher([...i.files]) })
  return i
}

function miniatura(a, s, ref, aviso) {
  return h('div', { class: 'mini' + (a.tipo === 'video' ? ' video' : '') },
    a.tipo === 'foto' ? h('img', { src: '/api/foto/' + a.id, alt: s.titulo, loading: 'lazy' }) : 'vídeo',
    h('span', { class: 'rot' }, a.baixado_em ? 'no escritório' : 'enviado'),
    a.meu && !a.baixado_em ? h('button', { class: 'x', 'aria-label': 'Apagar', onclick: async () => {
      if (!confirm('Apagar este arquivo?')) return
      try { await api('apagar/' + a.id, { method: 'POST' }); desenharProjeto(ref, true) } catch (e) { aviso(e.message) }
    } }, '×') : null)
}
function miniaturaEspera(x) {
  return h('div', { class: 'mini' + (x.tipo === 'video' ? ' video' : '') },
    x.tipo === 'foto' ? h('img', { src: URL.createObjectURL(x.blob), alt: 'aguardando envio' }) : 'vídeo',
    h('span', { class: 'rot espera' }, 'aguardando envio'))
}

async function desenharProjeto(ref, silencioso) {
  const mesmo = atual && atual.ref === ref && !atual.conferencia
  atual = { ref }
  modoEntrada(false)
  let d
  try { d = await api('projeto/' + encodeURIComponent(ref)) } catch (e) { if (!silencioso) tratar(e); return }
  if (!atual || atual.ref !== ref || atual.conferencia) return
  const pendentes = (await filaTodos()).filter((x) => x.projeto === ref)
  const msgs = h('div', {})
  const aviso = (t) => msgs.append(h('div', { class: 'aviso' }, t))
  const doItem = (sc, ic) => [d.arquivos.filter((a) => a.secao === sc && (a.item || '') === ic), pendentes.filter((x) => x.secao === sc && (x.item || '') === ic)]
  const daSecao = (sc) => d.arquivos.filter((a) => a.secao === sc).length + pendentes.filter((x) => x.secao === sc).length
  const nFotos = d.arquivos.filter((a) => a.tipo === 'foto').length + pendentes.filter((x) => x.tipo === 'foto').length
  const nVideos = d.arquivos.filter((a) => a.tipo === 'video').length + pendentes.filter((x) => x.tipo === 'video').length
  const enviar = (s, item, video) => async (arqs) => { await adicionar(ref, s.chave, item, video ? 'video' : 'foto', arqs, aviso); desenharProjeto(ref, true) }

  let n = 0
  const secoes = d.secoes.map((s) => {
    const video = s.chave === 'videos'
    const numero = s.obrigatoria ? String(++n) : '▶︎'
    const [extEnv, extEsp] = doItem(s.chave, '')
    const qtd = daSecao(s.chave)
    const completa = qtd > 0
    const selo = h('span', { class: 'selo' }, qtd ? `${qtd} ${video ? 'vídeo(s)' : 'foto(s)'}` : 'nenhuma ainda')

    // lembretes do que fotografar: cada um com o seu botão e as suas miniaturas (nenhum é obrigatório)
    const itens = s.itens.map((i) => {
      const [env, esp] = doItem(s.chave, i.chave)
      const ok = env.length + esp.length > 0
      const cam = entradaArquivo(false, true, enviar(s, i.chave)), gal = entradaArquivo(false, false, enviar(s, i.chave))
      return h('div', { class: 'item' + (ok ? ' ok' : '') },
        h('div', { class: 'item-cab' }, h('span', { class: 'marca-item', 'aria-hidden': 'true' }, ok ? '✓' : ''),
          h('span', { class: 'item-tit' }, i.titulo),
          h('button', { class: 'btn ' + (ok ? '' : 'preto') + ' item-btn', onclick: () => cam.click() }, ok ? 'Outra' : 'Tirar foto'),
          h('button', { class: 'btn item-gal', 'aria-label': 'Escolher da galeria', onclick: () => gal.click() }, 'Galeria')),
        cam, gal,
        env.length + esp.length ? h('div', { class: 'galeria' }, env.map((a) => miniatura(a, s, ref, aviso)), esp.map(miniaturaEspera)) : null)
    })
    // fotos a mais da etapa (ou os vídeos)
    const cam = entradaArquivo(video, true, enviar(s, '', video)), gal = entradaArquivo(video, false, enviar(s, '', video))
    const extras = h('div', { class: 'extras' },
      s.itens.length ? h('div', { class: 'extras-tit' }, 'Mais fotos desta etapa') : null,
      h('div', { class: 'acoes' },
        h('button', { class: 'btn ' + (s.itens.length ? '' : 'preto'), onclick: () => cam.click() }, video ? 'Gravar vídeo' : 'Mais uma foto'),
        h('button', { class: 'btn', onclick: () => gal.click() }, 'Da galeria')),
      cam, gal,
      extEnv.length + extEsp.length ? h('div', { class: 'galeria' }, extEnv.map((a) => miniatura(a, s, ref, aviso)), extEsp.map(miniaturaEspera)) : null)

    return h('div', { class: 'card secao' + (completa ? ' feita' : '') },
      h('div', { class: 'secao-cab' }, h('div', { class: 'num', 'aria-hidden': 'true' }, completa ? '✓' : numero),
        h('div', { class: 'tit' }, h('h2', {}, s.titulo)), selo),
      s.dica ? h('div', { class: 'sub' }, s.dica) : null,
      itens.length ? h('div', { class: 'itens' }, itens) : null,
      extras)
  })

  // contagem no topo
  progEl.replaceChildren(h('div', { class: 'linha-prog' }, h('b', {}, `${d.projeto.codigo}`),
    h('span', {}, nFotos || nVideos ? `${nFotos} foto(s)${nVideos ? ` · ${nVideos} vídeo(s)` : ''}` : 'Nenhuma foto ainda')))
  progEl.hidden = false

  // rodapé: sem foto ou com envio pendente o botão diz o quê; depois leva à conferência
  const rotulo = !nFotos ? 'Tire pelo menos uma foto'
    : pendentes.length ? `Enviando ${pendentes.length} arquivo(s)…`
      : d.conclusao ? 'Conferir e assinar de novo' : 'Conferir e assinar'
  const btn = h('button', { class: 'btn amarelo', disabled: !nFotos || pendentes.length > 0 || null,
    onclick: () => telaConferencia(ref, d) }, rotulo)

  const rolagem = mesmo ? window.scrollY : 0
  mostrar(
    h('button', { class: 'link voltar', onclick: telaProjetos }, '‹ Meus projetos'),
    h('h1', {}, `${d.projeto.codigo} · ${d.projeto.cliente}`),
    h('div', { class: 'sub' }, [d.projeto.endereco, d.projeto.cidade].filter(Boolean).join(' · ')),
    h('div', { class: 'sub' }, ' '), msgs,
    d.conclusao ? h('div', { class: 'ok-msg' }, `Entrega concluída em ${dataBR(d.conclusao.em)}${d.conclusao.ausente ? ' (cliente ausente)' : d.conclusao.cliente_nome ? `, assinada por ${d.conclusao.cliente_nome}` : ''}.`) : null,
    ...secoes,
    h('div', { class: 'rodape' }, btn))
  if (rolagem) window.scrollTo(0, rolagem)          // ao redesenhar o mesmo projeto, não volta para o topo
}

// ------------------------------------------------------------------ assinatura com o dedo
function quadroAssinatura() {
  const c = h('canvas', { class: 'assin-canvas', 'aria-label': 'Assine aqui com o dedo' })
  let vazio = true, desenhando = false, ult = null, linhas = []
  const ctx = () => c.getContext('2d')
  function ajustar() {
    const r = c.getBoundingClientRect(), k = window.devicePixelRatio || 1
    if (!r.width) return
    c.width = Math.round(r.width * k); c.height = Math.round(r.height * k)
    const g = ctx(); g.setTransform(k, 0, 0, k, 0, 0); g.lineCap = 'round'; g.lineJoin = 'round'; g.lineWidth = 2.6; g.strokeStyle = '#0D0C0A'
    for (const l of linhas) { g.beginPath(); l.forEach((p, j) => (j ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.stroke() }
  }
  const ponto = (e) => { const r = c.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  c.addEventListener('pointerdown', (e) => { e.preventDefault(); c.setPointerCapture(e.pointerId); desenhando = true; ult = ponto(e); linhas.push([ult]) })
  c.addEventListener('pointermove', (e) => {
    if (!desenhando) return
    const p = ponto(e), g = ctx()
    g.beginPath(); g.moveTo(ult.x, ult.y); g.lineTo(p.x, p.y); g.stroke()
    linhas[linhas.length - 1].push(p); ult = p
    if (vazio) { vazio = false; fundo.classList.add('com-traco') }
  })
  const parar = () => { desenhando = false }
  c.addEventListener('pointerup', parar); c.addEventListener('pointercancel', parar)
  window.addEventListener('resize', ajustar)
  const limpar = () => { linhas = []; vazio = true; fundo.classList.remove('com-traco'); ajustar() }
  const fundo = h('div', { class: 'assin' }, c, h('div', { class: 'assin-linha' }), h('span', { class: 'assin-dica' }, 'Assine aqui com o dedo'))
  requestAnimationFrame(ajustar)
  return {
    el: h('div', {}, fundo, h('button', { class: 'link', type: 'button', onclick: limpar }, 'Limpar e assinar de novo')),
    // em branco ou só um toque: menos de 40 px de traço somado
    vazio: () => vazio || linhas.reduce((s, l) => s + l.reduce((t, p, j) => (j ? t + Math.hypot(p.x - l[j - 1].x, p.y - l[j - 1].y) : 0), 0), 0) < 40,
    jpeg() {                                         // fundo branco, até 900 px de largura
      const k = Math.min(1, 900 / c.width), o = document.createElement('canvas')
      o.width = Math.round(c.width * k); o.height = Math.round(c.height * k)
      const g = o.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, o.width, o.height); g.drawImage(c, 0, 0, o.width, o.height)
      return o.toDataURL('image/jpeg', 0.85)
    },
  }
}

// ------------------------------------------------------------------ conferência e aceite
function telaConferencia(ref, d) {
  atual = { ref, conferencia: true }
  progEl.hidden = true
  const erro = h('div', { class: 'erro oculto' })
  const falhar = (t) => { erro.textContent = t; erro.classList.remove('oculto'); erro.scrollIntoView({ behavior: 'smooth', block: 'center' }) }

  const resumo = d.secoes.map((s) => {
    const arqs = d.arquivos.filter((a) => a.secao === s.chave)
    if (!arqs.length) return null
    const fotos = arqs.filter((a) => a.tipo === 'foto'), videos = arqs.length - fotos.length
    return h('div', { class: 'conf-secao' },
      h('div', { class: 'conf-cab' }, h('b', {}, s.titulo), h('span', {}, [fotos.length && `${fotos.length} foto(s)`, videos && `${videos} vídeo(s)`].filter(Boolean).join(' · '))),
      fotos.length ? h('div', { class: 'conf-fotos' }, fotos.map((a) => h('img', { src: '/api/foto/' + a.id, alt: s.titulo, loading: 'lazy' }))) : null)
  })

  const nomeCli = h('input', { value: d.projeto.cliente || '', autocomplete: 'off', maxlength: 120 })
  const assinCli = quadroAssinatura()
  const motivo = h('textarea', { placeholder: 'Ex.: cliente viajando; entrega acompanhada pelo zelador', maxlength: 500 })
  const blocoPresente = h('div', {}, h('label', { class: 'campo' }, 'Nome de quem está recebendo', nomeCli), assinCli.el)
  const blocoAusente = h('div', { class: 'oculto' }, h('label', { class: 'campo' }, 'Motivo de a cliente não estar presente', motivo))
  const ausente = h('input', { type: 'checkbox' })
  ausente.addEventListener('change', () => { blocoPresente.classList.toggle('oculto', ausente.checked); blocoAusente.classList.toggle('oculto', !ausente.checked) })

  const nomeTec = h('input', { value: euNome || '', autocomplete: 'off', maxlength: 120 })
  const assinTec = quadroAssinatura()
  const obs = h('textarea', { placeholder: 'Observação para o escritório (opcional)', maxlength: 1000 })

  const btn = h('button', { class: 'btn amarelo', onclick: async () => {
    erro.classList.add('oculto')
    const corpo = { projeto: ref, obs: obs.value, ausente: ausente.checked, tecnico_nome: nomeTec.value.trim() }
    if (ausente.checked) {
      if (motivo.value.trim().length < 5) return falhar('Escreva o motivo de a cliente não estar presente.')
      corpo.motivo = motivo.value.trim()
    } else {
      if (nomeCli.value.trim().length < 3) return falhar('Escreva o nome de quem está recebendo.')
      if (assinCli.vazio()) return falhar('Falta a assinatura da cliente.')
      corpo.cliente_nome = nomeCli.value.trim(); corpo.assin_cliente = assinCli.jpeg()
    }
    if (assinTec.vazio()) return falhar('Falta a sua assinatura.')
    corpo.assin_tecnico = assinTec.jpeg()
    if (!confirm('Concluir a entrega e avisar o escritório?')) return
    btn.disabled = true; btn.textContent = 'Enviando…'
    try {
      await api('concluir', { method: 'POST', body: corpo })
      atual = null
      await desenharProjeto(ref)
      window.scrollTo(0, 0)
    } catch (e) { btn.disabled = false; btn.textContent = 'Concluir entrega'; falhar(e.message) }
  } }, 'Concluir entrega')

  mostrar(
    h('button', { class: 'link voltar', onclick: () => { atual = null; desenharProjeto(ref) } }, '‹ Voltar às fotos'),
    h('h1', {}, 'Conferência'),
    h('div', { class: 'sub' }, `${d.projeto.codigo} · ${d.projeto.cliente}`),
    h('div', { class: 'sub' }, ' '),
    h('div', { class: 'card' }, h('h2', {}, 'O que foi registrado'), h('div', { class: 'sub' }, 'Confira com a cliente antes de assinar.'), resumo),
    h('div', { class: 'card' }, h('h2', {}, 'Aceite da cliente'),
      h('p', { class: 'declaracao' }, d.declaracao),
      blocoPresente,
      h('label', { class: 'check' }, ausente, 'Cliente ausente na entrega'), blocoAusente),
    h('div', { class: 'card' }, h('h2', {}, 'Responsável pela entrega'),
      h('label', { class: 'campo' }, 'Seu nome', nomeTec), assinTec.el),
    h('div', { class: 'card' }, h('h2', {}, 'Observação'), h('div', { class: 'sub' }, 'Algo que o escritório precisa saber sobre esta entrega.'), h('br'), obs),
    erro,
    h('div', { class: 'rodape' }, btn))
}

function tratar(e) {
  if (e.status === 401) return telaLogin('Entre de novo.')
  if (e.status === 403 && /senha provis/i.test(e.message)) return iniciar()
  mostrar(h('div', { class: 'erro' }, e.message), h('button', { class: 'btn cheio', onclick: iniciar }, 'Tentar de novo'))
}

async function iniciar() {
  let eu
  try { eu = await api('eu') } catch (e) { if (e.status === 401) return telaLogin(); return tratar(e) }
  document.getElementById('quem').textContent = eu.nome
  euNome = eu.nome || ''
  document.getElementById('btn-sair').hidden = false
  if (eu.trocar_senha) return telaSenha(eu)
  pegarGps()
  telaProjetos()
  processarFila()
}

document.getElementById('btn-sair').addEventListener('click', async () => {
  const n = (await filaTodos()).length
  if (n && !confirm(`Ainda há ${n} arquivo(s) esperando envio neste celular. Sair mesmo assim? Eles continuam guardados aqui.`)) return
  try { await api('sair', { method: 'POST' }) } catch { /* ok */ }
  telaLogin()
})

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {})
atualizarFila()
iniciar()
