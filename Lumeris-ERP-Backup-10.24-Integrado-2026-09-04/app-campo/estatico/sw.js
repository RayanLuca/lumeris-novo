// Guarda a tela do app para abrir sem sinal na obra. O que vem de /api/ sempre vai à rede (nunca fica em cache).
const CACHE = 'campo-v4'
const TELA = ['/', '/app.js', '/app.css', '/icone.png', '/logo-lateral.png', '/manifest.webmanifest',
  '/montserrat-400.woff2', '/montserrat-600.woff2', '/montserrat-700.woff2', '/montserrat-800.woff2']
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(TELA))); self.skipWaiting() })
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))))
  self.clients.claim()
})
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return
  e.respondWith(fetch(e.request).then((r) => { const c = r.clone(); caches.open(CACHE).then((x) => x.put(e.request, c)); return r })
    .catch(() => caches.match(e.request).then((r) => r || caches.match('/'))))
})
