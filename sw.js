/* Service worker: deixa o app abrir sem internet e guarda os mapas já vistos. */
const VERSAO = 'v11'; // aumente a cada mudança nos arquivos do app, senão o celular continua com a versão antiga
const APP = 'app-' + VERSAO;
const TILES = 'tiles-v1';
const ARQUIVOS = [
  './', 'index.html', 'styles.css', 'app.js', 'mapimage.js', 'relatorio.js', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css',
  'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js',
  'https://cdn.jsdelivr.net/npm/dexie@4.0.8/dist/dexie.min.js',
  'https://cdn.jsdelivr.net/npm/@turf/turf@7.1.0/turf.min.js',
  'https://cdn.jsdelivr.net/npm/pdfmake@0.2.10/build/pdfmake.min.js',
  'https://cdn.jsdelivr.net/npm/pdfmake@0.2.10/build/vfs_fonts.js'
];
const eTile = url => url.hostname === 'tile.openstreetmap.org' || url.hostname === 'tiles.maps.eox.at';

// Limite do cache de mapas (~50 MB). Cabe o "Baixar mapa offline" (até 2.500 imagens) com folga.
// O cache guarda em ordem de uso: cada imagem usada é regravada no fim, e as menos usadas saem primeiro.
const LIMITE_TILES = 3000;
let gravacoes = 0;
async function apararTiles(c) {
  const ks = await c.keys();
  if (ks.length > LIMITE_TILES) await Promise.all(ks.slice(0, ks.length - LIMITE_TILES).map(k => c.delete(k)));
}

self.addEventListener('install', e => {
  // cache: 'reload' ignora o cache HTTP do navegador; sem isso a versão nova pode ser preenchida com arquivos antigos
  e.waitUntil(caches.open(APP).then(c => c.addAll(ARQUIVOS.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== APP && k !== TILES).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);

  // Tiles: cache primeiro (funciona offline), rede depois
  if (eTile(url)) {
    e.respondWith(caches.open(TILES).then(async c => {
      const hit = await c.match(e.request.url);
      if (hit) { e.waitUntil(c.put(e.request.url, hit.clone())); return hit; } // regrava no fim: marca como usada
      try {
        const r = await fetch(e.request.url, { mode: 'cors' });
        if (r.ok) e.waitUntil(c.put(e.request.url, r.clone()).then(() => { if (++gravacoes % 50 === 0) return apararTiles(c); }));
        return r;
      } catch (err) {
        return new Response('', { status: 504 });
      }
    }));
    return;
  }

  // App e bibliotecas: cache primeiro, atualiza em segundo plano
  e.respondWith(caches.open(APP).then(async c => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    const rede = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => null);
    return hit || (await rede) || new Response('Offline', { status: 503 });
  }));
});
