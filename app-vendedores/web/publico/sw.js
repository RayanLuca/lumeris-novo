// Guarda só as telas do app para abrir rápido e sem sinal. Dado de cliente e resposta do ERP nunca entram aqui.
const CAIXA = 'telas-1'
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CAIXA).map((k) => caches.delete(k)))).then(() => self.clients.claim())))
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return
  const chave = e.request.mode === 'navigate' ? '/' : e.request
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copia = r.clone(); e.waitUntil(caches.open(CAIXA).then((c) => c.put(chave, copia))) }
    return r
  }).catch(async () => (await caches.match(chave)) || Response.error()))
})
