// Guarda la cáscara de la app (HTML, JS, CSS, ícono) para abrirla sin señal.
// Las llamadas a /api (MCP), /eve y /.well-known (agente) nunca se guardan: siempre van a la red.
const CACHE = 'finca-cascara-v2';
const BASE = ['/', '/index.html', '/manifest.webmanifest', '/icono.svg', '/apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((llaves) => Promise.all(llaves.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const nuncaGuardar = (url) => url.origin !== self.location.origin
  || url.pathname.startsWith('/api/') || url.pathname.startsWith('/eve/') || url.pathname.startsWith('/.well-known/');

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (nuncaGuardar(url)) return;

  // Páginas: primero la red (para tener la versión nueva); sin señal, la última guardada.
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((r) => {
          const copia = r.clone();
          caches.open(CACHE).then((c) => c.put('/index.html', copia));
          return r;
        })
        .catch(() => caches.match('/index.html')),
    );
    return;
  }

  // JS, CSS e íconos (llevan huella en el nombre): primero lo guardado.
  e.respondWith(
    caches.match(req).then((guardado) => guardado || fetch(req).then((r) => {
      if (r.ok) {
        const copia = r.clone();
        caches.open(CACHE).then((c) => c.put(req, copia));
      }
      return r;
    })),
  );
});
