/* Visita Técnica — protótipo PWA
   Leaflet (mapa) · Dexie (IndexedDB, offline) · Turf (geometria) · pdfmake (PDF) */
{
  // ---------- Banco local ----------
  const db = new Dexie('agro-visitas');
  db.version(1).stores({
    fazendas: '++id',
    talhoes: '++id, fazendaId',
    visitas: '++id, fazendaId, status',
    ocorrencias: '++id, visitaId',
    kv: 'k'
  });

  const TIPOS = ['Praga', 'Doença', 'Planta daninha', 'Falha de stand', 'Nutricional', 'Outro'];
  const SEV = [['baixa', 'Baixa'], ['media', 'Média'], ['alta', 'Alta']];
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtData = d => new Date(d).toLocaleDateString('pt-BR');
  const fmtHora = d => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

  let ajustes = {};
  const st = { fazenda: null, visita: null, view: 'fazendas' };

  // returnValue antigo sobrevive a um fechamento por Esc; zera antes de abrir
  function abrirDlg(sel) { const d = $(sel); d.returnValue = ''; d.showModal(); }

  // acao opcional: { rotulo, fn } vira um botão dentro do aviso
  function toast(msg, ms = 2600, acao) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('on');
    t.classList.toggle('acao', !!acao);
    if (acao) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = acao.rotulo;
      b.addEventListener('click', () => { t.classList.remove('on', 'acao'); acao.fn(); });
      t.appendChild(b);
    }
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('on', 'acao'), ms);
  }

  // ---------- Navegação ----------
  function mostrar(view, titulo) {
    document.querySelectorAll('.view').forEach(v => v.hidden = v.id !== 'view-' + view);
    st.view = view;
    $('#titulo').textContent = titulo || 'Visita Técnica';
    $('#btn-voltar').hidden = !['fazenda', 'visita'].includes(view);
    document.body.classList.toggle('em-visita', view === 'visita');
    document.querySelectorAll('.tabbar button').forEach(b => b.classList.toggle('on', b.dataset.tab === (view === 'fazenda' ? 'fazendas' : view)));
    $('main').scrollTop = 0;
  }
  document.querySelectorAll('.tabbar button').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.tab === 'fazendas') abrirLista(); else mostrar('ajustes', 'Ajustes');
  }));
  $('#btn-voltar').addEventListener('click', () => {
    if (st.view === 'visita') sairDaVisita(); else abrirLista();
  });

  // ---------- Online / offline ----------
  function atualizarRede() {
    const n = $('#net'); n.textContent = navigator.onLine ? 'online' : 'offline'; n.classList.toggle('off', !navigator.onLine);
  }
  addEventListener('online', atualizarRede); addEventListener('offline', atualizarRede); atualizarRede();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW', e));
  }

  // ---------- Camadas de mapa (open source / dados abertos) ----------
  function camadas() {
    // mosaico próprio do Sentinel-2 (seca de 2026), hospedado no mesmo site: ver tools/mosaico/
    // z14 = 10 m/pixel, resolução nativa do Sentinel-2; acima disso o Leaflet amplia. Abaixo de z8 não há imagens.
    const sat = L.tileLayer('sat/{z}/{x}/{y}.jpg', {
      minNativeZoom: 8, maxNativeZoom: 14, maxZoom: 19,
      attribution: 'Contains modified <a href="https://dataspace.copernicus.eu">Copernicus Sentinel</a> data 2026'
    });
    const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19, crossOrigin: true, attribution: '© OpenStreetMap'
    });
    return { sat, osm };
  }
  function novoMapa(el) {
    const { sat, osm } = camadas();
    const m = L.map(el, { zoomControl: true, layers: [sat] }).setView([-13.83, -56.08], 11);
    L.control.layers({ 'Satélite (Sentinel-2)': sat, 'Mapa (OpenStreetMap)': osm }, null, { position: 'topright' }).addTo(m);
    return m;
  }
  function pinIcon(n, sev) {
    return L.divIcon({ className: '', html: `<div class="pin ${sev}"><b>${n}</b></div>`, iconSize: [30, 30], iconAnchor: [15, 30] });
  }
  const estiloTalhao = { color: '#f5e663', weight: 3, fillColor: '#c9e27a', fillOpacity: 0.15 };
  function desenharTalhoes(layer, talhoes) {
    layer.clearLayers();
    talhoes.forEach(t => {
      const g = L.geoJSON(t.geojson, { style: estiloTalhao }).addTo(layer);
      // o Leaflet trata texto do tooltip como HTML; o nome pode vir de um KML de terceiros
      g.bindTooltip(esc(t.nome), { permanent: true, direction: 'center', className: 'talhao-label' });
    });
  }

  // ---------- Lista de fazendas ----------
  async function abrirLista() {
    pararGPS();
    st.fazenda = null;
    mostrar('fazendas');
    const fazendas = await db.fazendas.toArray();
    const abertas = new Set((await db.visitas.where('status').equals('aberta').toArray()).map(v => v.fazendaId));
    $('#fazendas-vazio').hidden = fazendas.length > 0;
    $('#lista-fazendas').innerHTML = fazendas.map(f => `
      <li data-id="${f.id}"><div><strong>${esc(f.nome)}</strong>
        <span class="muted">${esc(f.produtor)}${f.municipio ? ' · ' + esc(f.municipio) : ''}</span></div>
        ${abertas.has(f.id) ? '<span class="pill aberta">visita aberta</span>' : '<span class="seta">›</span>'}</li>`).join('');
  }
  $('#lista-fazendas').addEventListener('click', e => {
    const li = e.target.closest('li'); if (li) abrirFazenda(Number(li.dataset.id));
  });

  // cadastro / edição
  let editandoFazenda = null;
  function dialogFazenda(f) {
    editandoFazenda = f || null;
    const form = $('#form-fazenda'); form.reset();
    if (f) ['produtor', 'nome', 'municipio'].forEach(k => form.elements[k].value = f[k] || '');
    abrirDlg('#dlg-fazenda');
  }
  $('#btn-nova-fazenda').addEventListener('click', () => dialogFazenda());
  $('#btn-editar-fazenda').addEventListener('click', () => dialogFazenda(st.fazenda));
  $('#dlg-fazenda').addEventListener('close', async () => {
    if ($('#dlg-fazenda').returnValue !== 'ok') return;
    const fd = new FormData($('#form-fazenda'));
    const dados = { produtor: fd.get('produtor').trim(), nome: fd.get('nome').trim(), municipio: fd.get('municipio').trim() };
    if (editandoFazenda) { await db.fazendas.update(editandoFazenda.id, dados); abrirFazenda(editandoFazenda.id); }
    else { const id = await db.fazendas.add({ ...dados, criadoEm: Date.now() }); abrirFazenda(id); }
  });

  // ---------- Fazenda ----------
  let mapaF = null, camadaTalhoesF = null;
  async function abrirFazenda(id) {
    const f = await db.fazendas.get(id); if (!f) return abrirLista();
    st.fazenda = f;
    mostrar('fazenda', f.nome);
    $('#faz-nome').textContent = f.nome;
    $('#faz-sub').textContent = [f.produtor, f.municipio].filter(Boolean).join(' · ');
    if (!mapaF) { mapaF = novoMapa('map-fazenda'); camadaTalhoesF = L.featureGroup().addTo(mapaF); mapaF.on('click', cliqueDesenho); }
    setTimeout(() => mapaF.invalidateSize(), 50);
    const talhoes = await db.talhoes.where('fazendaId').equals(id).toArray();
    desenharTalhoes(camadaTalhoesF, talhoes);
    if (talhoes.length) mapaF.fitBounds(camadaTalhoesF.getBounds(), { padding: [20, 20] });
    else posicaoAtual().then(p => p && mapaF.setView([p.lat, p.lng], 15));

    const areaTotal = talhoes.reduce((s, t) => s + (t.areaHa || 0), 0);
    $('#lista-talhoes').innerHTML = talhoes.length ? talhoes.map(t => `
      <li><div><strong>${esc(t.nome)}</strong><div class="meta">${esc(t.cultura || 'Cultura não informada')} · ${t.areaHa.toFixed(1)} ha</div></div>
      <button class="btn small ghost" data-del-talhao="${t.id}">Excluir</button></li>`).join('') +
      `<li class="vazio-li">Total: ${areaTotal.toFixed(1)} ha em ${talhoes.length} talhão(ões)</li>`
      : '<li class="vazio-li">Desenhe no mapa ou importe o KML do CAR.</li>';

    const visitas = await db.visitas.where('fazendaId').equals(id).reverse().sortBy('inicio');
    const contagens = await Promise.all(visitas.map(v => db.ocorrencias.where('visitaId').equals(v.id).count()));
    $('#lista-visitas').innerHTML = visitas.length ? visitas.map((v, i) => `
      <li><div><strong>${fmtData(v.inicio)}</strong> <span class="pill ${v.status === 'aberta' ? 'aberta' : 'ok'}">${v.status === 'aberta' ? 'em andamento' : 'concluída'}</span>
        <div class="meta">${fmtHora(v.inicio)} · ${contagens[i]} ocorrência(s)</div></div>
        <div>${v.status === 'aberta'
          ? `<button class="btn small primary" data-continuar="${v.id}">Continuar</button>`
          : `<button class="btn small" data-pdf="${v.id}">PDF</button>`}
          <button class="btn small ghost" data-del-visita="${v.id}">Excluir</button></div></li>`).join('')
      : '<li class="vazio-li">Nenhuma visita ainda.</li>';
    const aberta = visitas.find(v => v.status === 'aberta');
    $('#btn-nova-visita').textContent = aberta ? 'Continuar visita em andamento' : 'Iniciar visita';
    $('#offline-status').textContent = '';
  }

  $('#lista-talhoes').addEventListener('click', async e => {
    const id = Number(e.target.dataset.delTalhao); if (!id) return;
    if (!confirm('Excluir este talhão?')) return;
    await db.talhoes.delete(id); abrirFazenda(st.fazenda.id);
  });
  $('#lista-visitas').addEventListener('click', async e => {
    const d = e.target.dataset;
    if (d.continuar) abrirVisita(Number(d.continuar));
    if (d.pdf) gerarPDF(Number(d.pdf));
    if (d.delVisita && confirm('Excluir esta visita e suas ocorrências?')) {
      await db.ocorrencias.where('visitaId').equals(Number(d.delVisita)).delete();
      await db.visitas.delete(Number(d.delVisita)); abrirFazenda(st.fazenda.id);
    }
  });

  // ---------- Desenhar talhão ----------
  const desenho = { ativo: false, pts: [], linha: null, marcas: null };
  $('#btn-desenhar').addEventListener('click', () => {
    if (desenho.ativo) fimDesenho(); // segundo clique recomeça em vez de empilhar camadas
    desenho.ativo = true; desenho.pts = [];
    desenho.linha = L.polygon([], { ...estiloTalhao, dashArray: '6 6' }).addTo(mapaF);
    desenho.marcas = L.layerGroup().addTo(mapaF);
    $('#draw-bar').hidden = false; atualizarDesenho();
    toast('Toque nos cantos do talhão, em ordem');
  });
  function cliqueDesenho(e) {
    if (!desenho.ativo) return;
    desenho.pts.push([e.latlng.lat, e.latlng.lng]); atualizarDesenho();
  }
  function atualizarDesenho() {
    desenho.linha.setLatLngs(desenho.pts);
    desenho.marcas.clearLayers();
    desenho.pts.forEach(p => L.circleMarker(p, { radius: 6, color: '#fff', weight: 2, fillColor: '#f5e663', fillOpacity: 1 }).addTo(desenho.marcas));
    const ha = desenho.pts.length >= 3 ? areaHa(poligono(desenho.pts)) : 0;
    $('#draw-info').textContent = desenho.pts.length < 3 ? `${desenho.pts.length} ponto(s). Mínimo 3.` : `${desenho.pts.length} pontos · ${ha.toFixed(2)} ha`;
  }
  function fimDesenho() {
    desenho.ativo = false; $('#draw-bar').hidden = true;
    if (desenho.linha) mapaF.removeLayer(desenho.linha);
    if (desenho.marcas) mapaF.removeLayer(desenho.marcas);
  }
  $('#draw-undo').addEventListener('click', () => { desenho.pts.pop(); atualizarDesenho(); });
  $('#draw-cancel').addEventListener('click', fimDesenho);
  $('#draw-ok').addEventListener('click', () => {
    if (desenho.pts.length < 3) return toast('Marque pelo menos 3 pontos');
    const gj = poligono(desenho.pts);
    fimDesenho();
    pedirDadosTalhao([{ geojson: gj, nome: '' }]);
  });
  const poligono = pts => turf.polygon([[...pts.map(p => [p[1], p[0]]), [pts[0][1], pts[0][0]]]]);
  const areaHa = gj => turf.area(gj) / 10000;

  // fila de talhões aguardando nome (desenho ou importação)
  let filaTalhoes = [];
  function pedirDadosTalhao(lista) {
    filaTalhoes = lista;
    proximoTalhao();
  }
  function proximoTalhao() {
    const t = filaTalhoes[0]; if (!t) return abrirFazenda(st.fazenda.id);
    const form = $('#form-talhao'); form.reset();
    form.elements.nome.value = t.nome || '';
    $('#talhao-area').textContent = `${areaHa(t.geojson).toFixed(2)} ha` + (filaTalhoes.length > 1 ? ` · faltam ${filaTalhoes.length}` : '');
    abrirDlg('#dlg-talhao');
  }
  $('#dlg-talhao').addEventListener('close', async () => {
    const t = filaTalhoes.shift();
    if ($('#dlg-talhao').returnValue === 'ok' && t) {
      const fd = new FormData($('#form-talhao'));
      await db.talhoes.add({ fazendaId: st.fazenda.id, nome: fd.get('nome').trim(), cultura: fd.get('cultura').trim(), geojson: t.geojson, areaHa: areaHa(t.geojson) });
    }
    proximoTalhao();
  });

  // ---------- Importar KML (CAR) / GeoJSON ----------
  $('#inp-kml').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    try {
      const txt = await file.text();
      const lista = /\.kml$/i.test(file.name) || txt.trim().startsWith('<') ? lerKML(txt) : lerGeoJSON(JSON.parse(txt));
      if (!lista.length) return toast('Nenhum polígono encontrado no arquivo');
      toast(`${lista.length} polígono(s) encontrado(s)`);
      pedirDadosTalhao(lista);
    } catch (err) { console.error(err); toast('Não consegui ler esse arquivo'); }
  });
  function lerKML(txt) {
    const xml = new DOMParser().parseFromString(txt, 'application/xml');
    const out = [];
    if (xml.getElementsByTagName('parsererror').length) throw new Error('KML inválido');
    const tags = (el, n) => [...el.getElementsByTagNameNS('*', n)];
    tags(xml, 'Placemark').forEach(pm => {
      const nome = (tags(pm, 'name')[0] || {}).textContent || '';
      tags(pm, 'Polygon').forEach(pg => {
        const outer = tags(pg, 'outerBoundaryIs')[0] || pg;
        const coordEl = tags(outer, 'coordinates')[0]; if (!coordEl) return;
        const anel = coordEl.textContent.trim().split(/\s+/).map(s => s.split(',').map(Number)).filter(c => c.length >= 2 && !isNaN(c[0])).map(c => [c[0], c[1]]);
        if (anel.length < 3) return;
        if (anel[0][0] !== anel.at(-1)[0] || anel[0][1] !== anel.at(-1)[1]) anel.push(anel[0]);
        out.push({ nome: nome.trim(), geojson: turf.polygon([anel]) });
      });
    });
    return out;
  }
  function lerGeoJSON(gj) {
    const feats = gj.type === 'FeatureCollection' ? gj.features : [gj.type === 'Feature' ? gj : { type: 'Feature', geometry: gj, properties: {} }];
    const out = [];
    feats.forEach(f => {
      const g = f.geometry; if (!g) return;
      const nome = (f.properties && (f.properties.nome || f.properties.name || f.properties.NOME)) || '';
      if (g.type === 'Polygon') out.push({ nome, geojson: turf.polygon([g.coordinates[0]]) });
      if (g.type === 'MultiPolygon') g.coordinates.forEach(p => out.push({ nome, geojson: turf.polygon([p[0]]) }));
    });
    return out;
  }

  // ---------- Baixar mapa offline (pré-carrega tiles no cache do service worker) ----------
  $('#btn-offline').addEventListener('click', async () => {
    if (!navigator.onLine) return toast('Precisa de internet para baixar');
    const b = mapaF.getBounds();
    const urls = [];
    const tile = (lat, lng, z) => {
      const n = 2 ** z, x = Math.floor((lng + 180) / 360 * n);
      const r = lat * Math.PI / 180, y = Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n);
      return [x, y];
    };
    for (let z = 12; z <= 17; z++) {
      const [x0, y0] = tile(b.getNorth(), b.getWest(), z), [x1, y1] = tile(b.getSouth(), b.getEast(), z);
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
        urls.push(`https://tile.openstreetmap.org/${z}/${x}/${y}.png`);
        // satélite próprio só vai até z14 (acima disso o mapa amplia o z14); URL absoluta = mesma chave do cache
        if (z <= 14) urls.push(new URL(`sat/${z}/${x}/${y}.jpg`, location.href).href);
      }
    }
    if (urls.length > 2500) return toast('Área grande demais. Aproxime o mapa na fazenda e tente de novo.', 4000);
    const s = $('#offline-status'); let ok = 0;
    for (let i = 0; i < urls.length; i += 6) {
      await Promise.all(urls.slice(i, i + 6).map(u => fetch(u, { mode: 'cors' }).then(r => { if (r.ok) ok++; }).catch(() => {})));
      s.textContent = `Baixando mapa: ${Math.min(i + 6, urls.length)} de ${urls.length}…`;
    }
    s.textContent = `Mapa offline salvo: ${ok} de ${urls.length} imagens da área visível.`;
  });

  // ---------- GPS ----------
  const gps = { watch: null, ultimo: null, simulado: false };
  let wakeLock = null;
  function posicaoAtual() {
    if (gps.ultimo) return Promise.resolve(gps.ultimo);
    if (!navigator.geolocation) return Promise.resolve(null);
    return new Promise(res => navigator.geolocation.getCurrentPosition(
      p => res({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }), () => res(null), { enableHighAccuracy: true, timeout: 8000 }));
  }
  function iniciarGPS(onPos) {
    gps.simulado = !!ajustes.modoTeste || !navigator.geolocation;
    if (gps.simulado) { $('#hud-gps').textContent = 'Modo teste: toque no mapa'; return; }
    gps.watch = navigator.geolocation.watchPosition(
      p => onPos({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }),
      err => { $('#hud-gps').textContent = 'GPS indisponível: ' + (err.code === 1 ? 'permissão negada' : 'sem sinal'); },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  }
  function pararGPS() {
    if (gps.watch !== null) navigator.geolocation.clearWatch(gps.watch);
    gps.watch = null;
    if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
  }

  // ---------- Visita ----------
  let mapaV = null, cam = {};
  $('#btn-nova-visita').addEventListener('click', async () => {
    const aberta = await db.visitas.where({ fazendaId: st.fazenda.id }).filter(v => v.status === 'aberta').first();
    if (aberta) return abrirVisita(aberta.id);
    const id = await db.visitas.add({ fazendaId: st.fazenda.id, inicio: Date.now(), status: 'aberta', trilha: [] });
    abrirVisita(id);
  });

  async function abrirVisita(id) {
    const v = await db.visitas.get(id);
    st.visita = v;
    if (!st.fazenda || st.fazenda.id !== v.fazendaId) st.fazenda = await db.fazendas.get(v.fazendaId);
    mostrar('visita', 'Visita · ' + st.fazenda.nome);
    if (!mapaV) {
      mapaV = novoMapa('map-visita');
      cam.talhoes = L.featureGroup().addTo(mapaV);
      cam.trilha = L.polyline([], { color: '#4fb3ff', weight: 4, dashArray: '8 6' }).addTo(mapaV);
      cam.pins = L.layerGroup().addTo(mapaV);
      cam.prec = L.circle([0, 0], { radius: 1, color: '#1e7cf2', weight: 1, fillOpacity: 0.1 });
      cam.eu = L.marker([0, 0], { icon: L.divIcon({ className: '', html: '<div class="eu"></div>', iconSize: [18, 18] }) });
      mapaV.on('click', e => { if (gps.simulado) novaPosicao({ lat: e.latlng.lat, lng: e.latlng.lng, acc: 5 }); });
    }
    setTimeout(() => mapaV.invalidateSize(), 50);
    st.talhoes = await db.talhoes.where('fazendaId').equals(v.fazendaId).toArray();
    desenharTalhoes(cam.talhoes, st.talhoes);
    cam.trilha.setLatLngs((v.trilha || []).map(p => [p[0], p[1]]));
    await desenharPins();
    if (st.talhoes.length) mapaV.fitBounds(cam.talhoes.getBounds(), { padding: [30, 30] });
    else if (v.trilha && v.trilha.length) mapaV.setView(v.trilha.at(-1), 16);
    gps.ultimo = null;
    atualizarHud();
    iniciarGPS(novaPosicao);
    try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* opcional */ }
  }

  let primeiraPos = true, salvarTrilhaT = null;
  function novaPosicao(p) {
    const v = st.visita; if (!v) return;
    gps.ultimo = p;
    cam.eu.setLatLng([p.lat, p.lng]).addTo(mapaV);
    cam.prec.setLatLng([p.lat, p.lng]).setRadius(p.acc || 1).addTo(mapaV);
    if (primeiraPos && !st.talhoes.length) { mapaV.setView([p.lat, p.lng], 17); }
    primeiraPos = false;
    const ult = v.trilha.at(-1);
    // grava ponto se andou mais de 5 m e a precisão é aceitável
    if ((!ult || relatorio.haversine(ult, [p.lat, p.lng]) > 5) && (p.acc || 0) < 50) {
      v.trilha.push([p.lat, p.lng, Date.now()]);
      cam.trilha.addLatLng([p.lat, p.lng]);
      clearTimeout(salvarTrilhaT);
      salvarTrilhaT = setTimeout(() => db.visitas.update(v.id, { trilha: v.trilha }), 1500);
    }
    atualizarHud();
  }
  function atualizarHud() {
    const v = st.visita; if (!v) return;
    if (!gps.simulado) $('#hud-gps').textContent = gps.ultimo ? `GPS ±${Math.round(gps.ultimo.acc)} m` : 'GPS: aguardando…';
    const d = relatorio.distanciaM(v.trilha || []);
    $('#hud-trilha').textContent = (d >= 1000 ? (d / 1000).toFixed(2) + ' km' : Math.round(d) + ' m') + ' percorridos';
  }
  async function desenharPins() {
    const ocs = await db.ocorrencias.where('visitaId').equals(st.visita.id).sortBy('criadoEm');
    cam.pins.clearLayers();
    ocs.forEach((o, i) => L.marker([o.lat, o.lng], { icon: pinIcon(i + 1, o.gravidade) })
      .bindPopup(`<b>${i + 1}. ${esc(o.tipo)}</b><br>${esc(o.descricao || '')}`).addTo(cam.pins));
    $('#hud-ocor').textContent = `${ocs.length} ocorrência${ocs.length === 1 ? '' : 's'}`;
  }
  async function sairDaVisita() {
    pararGPS();
    if (st.visita) await db.visitas.update(st.visita.id, { trilha: st.visita.trilha });
    const fid = st.visita ? st.visita.fazendaId : null; st.visita = null; primeiraPos = true;
    fid ? abrirFazenda(fid) : abrirLista();
  }

  // ---------- Ocorrência ----------
  $('#chips-tipo').insertAdjacentHTML('beforeend', TIPOS.map((t, i) => `<label><input type="radio" name="tipo" value="${t}" ${i ? '' : 'checked'}><span>${t}</span></label>`).join(''));
  $('#chips-sev').insertAdjacentHTML('beforeend', SEV.map(([k, n], i) => `<label><input type="radio" name="gravidade" value="${k}" ${i === 1 ? 'checked' : ''}><span class="${k}">${n}</span></label>`).join(''));
  let fotosTemp = [], posOcorrencia = null;

  $('#btn-ocorrencia').addEventListener('click', () => {
    if (!gps.ultimo) return toast(gps.simulado ? 'Toque no mapa para definir sua posição' : 'Aguardando sinal do GPS…');
    posOcorrencia = { ...gps.ultimo };
    fotosTemp = []; renderThumbs();
    $('#form-ocorrencia').reset();
    const t = talhaoDe(posOcorrencia);
    $('#ocor-pos').textContent = `${posOcorrencia.lat.toFixed(6)}, ${posOcorrencia.lng.toFixed(6)} · ±${Math.round(posOcorrencia.acc)} m · ${t ? t.nome : 'fora dos talhões'}`;
    abrirDlg('#dlg-ocorrencia');
  });
  function talhaoDe(p) {
    return st.talhoes.find(t => { try { return turf.booleanPointInPolygon(turf.point([p.lng, p.lat]), t.geojson); } catch (e) { return false; } });
  }
  $('#inp-fotos').addEventListener('change', async e => {
    const files = [...e.target.files]; e.target.value = '';
    for (const f of files) { try { fotosTemp.push(await prepararFoto(f, posOcorrencia)); } catch (err) { toast('Não consegui ler uma das fotos'); } }
    renderThumbs();
  });
  function renderThumbs() {
    $('#thumbs').innerHTML = fotosTemp.map((f, i) => `<div><img src="${f}" alt="Foto ${i + 1}"><button type="button" data-rm="${i}" aria-label="Remover foto">×</button></div>`).join('');
  }
  $('#thumbs').addEventListener('click', e => { const i = e.target.dataset.rm; if (i !== undefined) { fotosTemp.splice(Number(i), 1); renderThumbs(); } });

  // reduz a foto e carimba data, hora e coordenadas
  async function prepararFoto(file, pos) {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
    const img = bmp || await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(file); });
    const max = 1280, k = Math.min(1, max / Math.max(img.width, img.height));
    const w = Math.round(img.width * k), h = Math.round(img.height * k);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const g = cv.getContext('2d'); g.drawImage(img, 0, 0, w, h);
    const fs = Math.max(14, Math.round(w / 45));
    const txt = `${new Date().toLocaleString('pt-BR')}  ·  ${pos.lat.toFixed(6)}, ${pos.lng.toFixed(6)}  ·  ±${Math.round(pos.acc)} m`;
    g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, h - fs * 1.9, w, fs * 1.9);
    g.fillStyle = '#fff'; g.font = `600 ${fs}px sans-serif`; g.textBaseline = 'middle'; g.fillText(txt, fs * 0.6, h - fs * 0.95);
    return cv.toDataURL('image/jpeg', 0.78);
  }
  $('#dlg-ocorrencia').addEventListener('close', async () => {
    if ($('#dlg-ocorrencia').returnValue !== 'ok') return;
    const fd = new FormData($('#form-ocorrencia'));
    const t = talhaoDe(posOcorrencia);
    await db.ocorrencias.add({
      visitaId: st.visita.id, talhaoId: t ? t.id : null, tipo: fd.get('tipo'), gravidade: fd.get('gravidade'),
      descricao: fd.get('descricao').trim(), lat: posOcorrencia.lat, lng: posOcorrencia.lng, precisao: posOcorrencia.acc,
      fotos: fotosTemp, criadoEm: Date.now()
    });
    fotosTemp = [];
    await desenharPins();
    toast('Ocorrência salva');
  });

  // ---------- Finalizar + assinatura ----------
  const ass = $('#assinatura'), gAss = ass.getContext('2d'); let assinou = false;
  (() => {
    let des = false;
    const pt = e => { const r = ass.getBoundingClientRect(); return [(e.clientX - r.left) * ass.width / r.width, (e.clientY - r.top) * ass.height / r.height]; };
    ass.addEventListener('pointerdown', e => { des = true; assinou = true; ass.setPointerCapture(e.pointerId); gAss.beginPath(); gAss.moveTo(...pt(e)); });
    ass.addEventListener('pointermove', e => { if (!des) return; gAss.lineTo(...pt(e)); gAss.lineWidth = 3; gAss.lineCap = 'round'; gAss.strokeStyle = '#123'; gAss.stroke(); });
    ass.addEventListener('pointerup', () => des = false);
  })();
  const limparAss = () => { gAss.clearRect(0, 0, ass.width, ass.height); assinou = false; };
  $('#btn-limpar-ass').addEventListener('click', limparAss);
  $('#btn-finalizar').addEventListener('click', () => {
    const f = $('#form-finalizar'); f.reset(); limparAss();
    f.elements.observacoes.value = st.visita.observacoes || '';
    f.elements.recomendacoes.value = st.visita.recomendacoes || '';
    abrirDlg('#dlg-finalizar');
  });
  $('#dlg-finalizar').addEventListener('close', async () => {
    if ($('#dlg-finalizar').returnValue !== 'ok') return;
    const fd = new FormData($('#form-finalizar'));
    const id = st.visita.id;
    await db.visitas.update(id, {
      observacoes: fd.get('observacoes').trim(), recomendacoes: fd.get('recomendacoes').trim(),
      assinatura: assinou ? ass.toDataURL('image/png') : null, fim: Date.now(), status: 'concluida', trilha: st.visita.trilha
    });
    await sairDaVisita();
    gerarPDF(id);
  });

  // ---------- PDF ----------
  async function gerarPDF(visitaId) {
    toast('Gerando relatório…', 8000);
    try {
      const visita = await db.visitas.get(visitaId);
      const fazenda = await db.fazendas.get(visita.fazendaId);
      const talhoes = await db.talhoes.where('fazendaId').equals(fazenda.id).toArray();
      const ocorrencias = await db.ocorrencias.where('visitaId').equals(visitaId).sortBy('criadoEm');
      const ant = (await db.visitas.where('fazendaId').equals(fazenda.id).toArray())
        .filter(v => v.status === 'concluida' && v.inicio < visita.inicio).sort((a, b) => b.inicio - a.inicio)[0];
      const anteriores = ant ? await db.ocorrencias.where('visitaId').equals(ant.id).toArray() : null;
      const { pdf, nomeArq, mapaIncompleto } = await relatorio.gerarRelatorio({ ajustes, fazenda, talhoes, visita, ocorrencias, anteriores });
      const blob = await relatorio.pdfParaBlob(pdf);
      const file = new File([blob], nomeArq, { type: 'application/pdf' });
      const aviso = mapaIncompleto ? ' (sem internet: parte do satélite não carregou)' : '';
      // menu de compartilhar só em telas de toque (celular/tablet); no computador, baixa o arquivo
      const toque = matchMedia('(pointer: coarse)').matches;
      if (toque && navigator.canShare && navigator.canShare({ files: [file] })) {
        const compartilhar = () => navigator.share({ files: [file], title: nomeArq });
        try { await compartilhar(); toast('Relatório pronto' + aviso); return; }
        catch (e) {
          if (e.name === 'AbortError') { toast('Relatório pronto' + aviso); return; }
          // o navegador só abre o menu logo após um toque; gerar o mapa pode passar desse prazo
          if (e.name === 'NotAllowedError') {
            toast('Relatório pronto' + aviso, 20000, { rotulo: 'Compartilhar', fn: () => compartilhar().catch(() => baixar(blob, nomeArq)) });
            return;
          }
        }
      }
      baixar(blob, nomeArq);
      toast('Relatório baixado' + aviso, aviso ? 5000 : 2600);
    } catch (err) { console.error(err); toast('Erro ao gerar o PDF: ' + err.message, 5000); }
  }
  function baixar(blob, nomeArq) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = nomeArq;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }

  // ---------- Ajustes ----------
  async function carregarAjustes() {
    ajustes = (await db.kv.get('ajustes'))?.v || {};
    const f = $('#form-ajustes');
    ['nome', 'crea', 'telefone'].forEach(k => f.elements[k].value = ajustes[k] || '');
    f.elements.modoTeste.checked = !!ajustes.modoTeste;
    $('#logo-preview').hidden = !ajustes.logo; if (ajustes.logo) $('#logo-preview').src = ajustes.logo;
  }
  $('#form-ajustes').addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target, file = f.elements.logo.files[0];
    if (file) ajustes.logo = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(file); });
    Object.assign(ajustes, { nome: f.elements.nome.value.trim(), crea: f.elements.crea.value.trim(), telefone: f.elements.telefone.value.trim(), modoTeste: f.elements.modoTeste.checked });
    await db.kv.put({ k: 'ajustes', v: ajustes });
    await carregarAjustes(); toast('Ajustes salvos');
  });

  // ---------- Backup ----------
  $('#btn-exportar').addEventListener('click', async () => {
    const dados = {}; for (const t of ['fazendas', 'talhoes', 'visitas', 'ocorrencias', 'kv']) dados[t] = await db[t].toArray();
    const blob = new Blob([JSON.stringify({ app: 'agro-visitas', versao: 1, em: Date.now(), dados })], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `backup-visitas-${new Date().toLocaleDateString('pt-BR').replace(/\//g, '-')}.json`;
    document.body.appendChild(a); a.click(); a.remove();
  });
  $('#inp-backup').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    try {
      const j = JSON.parse(await file.text()); if (j.app !== 'agro-visitas') throw new Error('arquivo não é um backup deste app');
      if (!confirm('Isso substitui todos os dados deste aparelho pelos do backup. Continuar?')) return;
      await db.transaction('rw', db.fazendas, db.talhoes, db.visitas, db.ocorrencias, db.kv, async () => {
        for (const t of ['fazendas', 'talhoes', 'visitas', 'ocorrencias', 'kv']) { await db[t].clear(); await db[t].bulkAdd(j.dados[t] || []); }
      });
      await carregarAjustes(); toast('Backup restaurado'); abrirLista();
    } catch (err) { toast('Erro: ' + err.message, 4000); }
  });

  // ---------- Dados de exemplo (para testar o PDF sem ir a campo) ----------
  $('#btn-demo').addEventListener('click', async () => {
    const c = [-13.745, -56.205]; // região rural de exemplo próxima a Nova Mutum - MT
    const fid = await db.fazendas.add({ produtor: 'João Exemplo', nome: 'Fazenda Santa Exemplo', municipio: 'Nova Mutum - MT', criadoEm: Date.now() });
    const ret = (lat, lng, dLat, dLng) => turf.polygon([[[lng, lat], [lng + dLng, lat], [lng + dLng, lat - dLat], [lng, lat - dLat], [lng, lat]]]);
    const t1 = ret(c[0], c[1], 0.009, 0.012), t2 = ret(c[0], c[1] + 0.0125, 0.009, 0.012);
    const id1 = await db.talhoes.add({ fazendaId: fid, nome: 'Talhão 01', cultura: 'Soja 25/26', geojson: t1, areaHa: areaHa(t1) });
    const id2 = await db.talhoes.add({ fazendaId: fid, nome: 'Talhão 02', cultura: 'Soja 25/26', geojson: t2, areaHa: areaHa(t2) });
    const foto = (cor, txt) => { const cv = document.createElement('canvas'); cv.width = 640; cv.height = 480; const g = cv.getContext('2d'); g.fillStyle = cor; g.fillRect(0, 0, 640, 480); g.fillStyle = '#fff'; g.font = 'bold 34px sans-serif'; g.fillText(txt, 40, 250); return cv.toDataURL('image/jpeg', 0.8); };
    const dia = 864e5, agora = Date.now();
    const criarVisita = async (inicio, ocs) => {
      const trilha = []; for (let i = 0; i <= 40; i++) trilha.push([c[0] - 0.001 - (i % 20) * 0.0004, c[1] + 0.002 + i * 0.00055, inicio + i * 60000]);
      const vid = await db.visitas.add({ fazendaId: fid, inicio, fim: inicio + 45 * 60000, status: 'concluida', trilha, observacoes: 'Lavoura em R1, bom estande geral.', recomendacoes: 'Monitorar percevejo nas bordaduras a cada 5 dias\nAplicação de fungicida preventivo no Talhão 02' });
      for (const o of ocs) await db.ocorrencias.add({ visitaId: vid, criadoEm: inicio + o.min * 60000, precisao: 4, fotos: [], descricao: '', ...o });
    };
    await criarVisita(agora - 15 * dia, [
      { talhaoId: id1, tipo: 'Praga', gravidade: 'baixa', lat: c[0] - 0.003, lng: c[1] + 0.004, min: 5, descricao: 'Percevejo-marrom, 1 por pano de batida.' }
    ]);
    await criarVisita(agora - dia, [
      { talhaoId: id1, tipo: 'Praga', gravidade: 'media', lat: c[0] - 0.003, lng: c[1] + 0.004, min: 5, descricao: 'Percevejo-marrom, 3 por pano de batida na bordadura.', fotos: [foto('#5b6b2f', 'Foto de exemplo 1')] },
      { talhaoId: id1, tipo: 'Planta daninha', gravidade: 'baixa', lat: c[0] - 0.006, lng: c[1] + 0.008, min: 14, descricao: 'Reboleira de buva, cerca de 20 m².' },
      { talhaoId: id2, tipo: 'Doença', gravidade: 'alta', lat: c[0] - 0.004, lng: c[1] + 0.017, min: 30, descricao: 'Sintomas iniciais de ferrugem-asiática no terço inferior.', fotos: [foto('#6b4f2f', 'Foto de exemplo 2'), foto('#3d5c3a', 'Foto de exemplo 3')] }
    ]);
    toast('Fazenda de exemplo criada'); abrirFazenda(fid);
  });

  window.__debug = { novaPosicao }; // usado em testes automatizados

  // ---------- Início ----------
  carregarAjustes().then(abrirLista);
}
