/* Service worker: deixa o app abrir sem internet e guarda os mapas já vistos.
   © 2026 Kauê Moreira · (65) 99251-2476 — todos os direitos reservados. */
const VERSAO = 'v21'; // aumente a cada mudança nos arquivos do app, senão o celular continua com a versão antiga
const APP = 'app-' + VERSAO;
// aumente também ao publicar um mosaico novo em sat/: os tiles ficam no cache para sempre e
// misturariam o mosaico antigo com o novo (o cache antigo é apagado ao ativar; o mapa offline precisa ser baixado de novo)
const TILES = 'tiles-v2';
// bibliotecas ficam em vendor/ (mesmo site): CDN externo pode estar bloqueado na rede do celular
const ARQUIVOS = [
  './', 'index.html', 'styles.css', 'app.js', 'mapimage.js', 'relatorio.js', 'marca.js', 'manifest.webmanifest',
  'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png', 'icons/apple-touch-icon.png',
  'vendor/leaflet/leaflet.css', 'vendor/leaflet/leaflet.js',
  'vendor/leaflet/images/layers.png', 'vendor/leaflet/images/layers-2x.png',
  'vendor/leaflet/images/marker-icon.png', 'vendor/leaflet/images/marker-icon-2x.png', 'vendor/leaflet/images/marker-shadow.png',
  'vendor/dexie.min.js', 'vendor/turf.min.js', 'vendor/pdfmake.min.js', 'vendor/vfs_fonts.js',
  'vendor/fonts/manrope-latin.woff2'
];
// mapas: OpenStreetMap e o satélite próprio (/sat/ no mesmo site), todos no cache de mapas com limite de tamanho
const eTile = url => url.hostname === 'tile.openstreetmap.org' || (url.origin === self.location.origin && url.pathname.includes('/sat/'));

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
