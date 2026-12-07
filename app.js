/* Visita Técnica — protótipo PWA
   © 2026 Kauê Moreira · (65) 99251-2476 — todos os direitos reservados.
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
  console.log('%c' + MARCA.nome + '%c desenvolvido por Kauê Moreira · (65) 99251-2476', 'background:#1d3b2a;color:#cbe86b;font-weight:700;padding:2px 6px;border-radius:4px', 'color:#56615a');
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmtData = d => new Date(d).toLocaleDateString('pt-BR');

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

  const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
  const fmtHa = ha => ha >= 100 ? Math.round(ha).toLocaleString('pt-BR') : ha.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  function fmtDur(ms) {
    const min = Math.max(0, Math.round(ms / 60000));
    return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
  }
  // "hoje", "ontem", "há 9 dias" ou a data
  function quando(ts) {
    const dia = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x.getTime(); };
    const n = Math.round((dia(Date.now()) - dia(ts)) / 864e5);
    return n <= 0 ? 'Hoje' : n === 1 ? 'Ontem' : n < 60 ? `Há ${n} dias` : fmtData(ts);
  }
  const ORDEM_SEV = { alta: 3, media: 2, baixa: 1 };
  const NOME_SEV = { alta: 'alta', media: 'média', baixa: 'baixa' };
  const contarSev = ocs => ['alta', 'media', 'baixa'].map(k => [k, ocs.filter(o => o.gravidade === k).length]).filter(([, n]) => n);
  const ic = nome => `<svg class="ic"><use href="#i-${nome}"/></svg>`;

  // ---------- Navegação ----------
  function mostrar(view) {
    // trocar de tela no meio de um desenho descarta o desenho (senão a barra e o traço ficam órfãos)
    if (desenho.ativo && view !== st.view) fimDesenho();
    document.querySelectorAll('.view').forEach(v => v.hidden = v.id !== 'view-' + view);
    st.view = view;
    document.body.classList.toggle('em-visita', view === 'visita');
    document.body.classList.toggle('na-fazenda', view === 'fazenda');
    document.querySelectorAll('.tabbar button').forEach(b => {
      const on = b.dataset.tab === view;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    scrollTo(0, 0);
  }
  document.querySelectorAll('.tabbar button').forEach(b => b.addEventListener('click', () => {
    if (b.dataset.tab === 'fazendas') abrirLista(); else { mostrar('ajustes'); atualizarStatusDados(); }
  }));
  document.querySelectorAll('[data-voltar]').forEach(b => b.addEventListener('click', () => {
    if (st.view === 'visita') sairDaVisita(); else abrirLista();
  }));

  // ---------- Online / offline ----------
  function atualizarRede() {
    document.querySelectorAll('.net').forEach(n => { n.textContent = navigator.onLine ? 'Online' : 'Offline'; n.classList.toggle('off', !navigator.onLine); });
    $('#hud-offline').hidden = navigator.onLine;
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
  // sem botões de zoom (no celular é com dois dedos); camada trocada pelo botão redondo [data-camada]
  function novoMapa(el) {
    const { sat, osm } = camadas();
    const m = L.map(el, { zoomControl: false, layers: [sat] }).setView([-13.83, -56.08], 11);
    m.trocarCamada = () => {
      const paraRuas = m.hasLayer(sat);
      m.removeLayer(paraRuas ? sat : osm); m.addLayer(paraRuas ? osm : sat);
      toast(paraRuas ? 'Mapa de ruas (OpenStreetMap)' : 'Satélite (Sentinel-2)');
    };
    return m;
  }
  document.querySelectorAll('[data-camada]').forEach(b => b.addEventListener('click', () => {
    const m = st.view === 'visita' ? mapaV : mapaF; if (m) m.trocarCamada();
  }));
  function pinIcon(n, sev) {
    return L.divIcon({ className: '', html: `<div class="pin ${sev}">${n}</div>`, iconSize: [30, 30], iconAnchor: [15, 15] });
  }
  const estiloTalhao = { color: '#e4f59a', weight: 2.5, fillColor: '#cbe86b', fillOpacity: 0.2 };
  function desenharTalhoes(layer, talhoes) {
    layer.clearLayers();
    talhoes.forEach(t => {
      const g = L.geoJSON(t.geojson, { style: estiloTalhao }).addTo(layer);
      // o Leaflet trata texto do tooltip como HTML; o nome pode vir de um KML de terceiros
      const sub = [fmtHa(t.areaHa || 0) + ' ha', t.cultura].filter(Boolean).join(' · ');
      g.bindTooltip(`${esc(t.nome)}<small>${esc(sub)}</small>`, { permanent: true, direction: 'center', className: 'talhao-label' });
    });
  }
  // recorte do satélite próprio (z13) centrado na fazenda, para a miniatura da lista
  function miniatura(talhoes) {
    if (!talhoes.length) return '';
    const [w, s, e, n] = turf.bbox(turf.featureCollection(talhoes.map(t => t.geojson)));
    const lat = (s + n) / 2, lng = (w + e) / 2, z = 13, tam = 256 * 2 ** z, r = lat * Math.PI / 180;
    const px = (lng + 180) / 360 * tam, py = (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * tam;
    const tx = Math.floor(px / 256), ty = Math.floor(py / 256);
    const lim = v => Math.max(-(256 - 84), Math.min(0, v)); // janela de 84 px dentro do tile
    return `background-image:url(sat/${z}/${tx}/${ty}.jpg);background-position:${lim(42 - (px - tx * 256))}px ${lim(42 - (py - ty * 256))}px`;
  }

  // ---------- Lista de fazendas ----------
  // resumo de cada fazenda: área, talhões, visita aberta, última visita e o alerta mais grave dela
  let resumos = [], filtro = 'todas';
  async function abrirLista() {
    pararGPS();
    st.fazenda = null;
    mostrar('fazendas');
    const [fazendas, talhoes, visitas] = await Promise.all([db.fazendas.toArray(), db.talhoes.toArray(), db.visitas.toArray()]);
    resumos = await Promise.all(fazendas.map(async f => {
      const ts = talhoes.filter(t => t.fazendaId === f.id);
      const vs = visitas.filter(v => v.fazendaId === f.id);
      const ultima = vs.filter(v => v.status === 'concluida').sort((a, b) => b.inicio - a.inicio)[0];
      const ocs = ultima ? await db.ocorrencias.where('visitaId').equals(ultima.id).toArray() : [];
      const pior = ocs.slice().sort((a, b) => (ORDEM_SEV[b.gravidade] || 0) - (ORDEM_SEV[a.gravidade] || 0))[0];
      return {
        f, ts, ultima, aberta: vs.some(v => v.status === 'aberta'),
        ha: ts.reduce((s, t) => s + (t.areaHa || 0), 0),
        alerta: pior && pior.gravidade === 'alta' ? pior : null,
        semVisita: !ultima || Date.now() - ultima.inicio > 30 * 864e5
      };
    }));
    $('#fazendas-vazio').hidden = fazendas.length > 0;
    renderLista();
  }
  function renderLista() {
    const q = $('#busca').value.trim().toLowerCase();
    const passa = { todas: () => true, alerta: r => !!r.alerta, semvisita: r => r.semVisita };
    $('#filtros').querySelectorAll('button').forEach(b => {
      b.setAttribute('aria-pressed', b.dataset.filtro === filtro);
      b.querySelector('span').textContent = resumos.filter(passa[b.dataset.filtro]).length;
    });
    const lista = resumos.filter(passa[filtro])
      .filter(r => !q || [r.f.nome, r.f.produtor, r.f.municipio].join(' ').toLowerCase().includes(q));
    $('#lista-fazendas').innerHTML = lista.map(({ f, ts, ha, ultima, aberta, alerta }) => {
      const etqs = [];
      if (ts.length) etqs.push(`<span class="etq">${fmtHa(ha)} ha · ${plural(ts.length, 'talhão', 'talhões')}</span>`);
      if (aberta) etqs.push('<span class="etq aviso">Visita em andamento</span>');
      if (alerta) etqs.push(`<span class="etq alta">${esc(alerta.tipo)} · alta</span>`);
      else if (ultima) etqs.push(`<span class="etq">Visita ${quando(ultima.inicio).toLowerCase()}</span>`);
      else if (!aberta) etqs.push('<span class="etq aviso">Sem visitas</span>');
      return `<li><button type="button" data-id="${f.id}">
        <span class="miniatura" style="${miniatura(ts)}" aria-hidden="true">${ts.length ? '' : ic('talhao')}</span>
        <span class="info"><span class="nome">${esc(f.nome)}</span>
          <span class="sub">${esc([f.produtor, f.municipio].filter(Boolean).join(' · '))}</span>
          <span class="etiquetas">${etqs.join('')}</span></span>
        <svg class="ic" style="color:var(--muted)"><use href="#i-seta"/></svg></button></li>`;
    }).join('') || (resumos.length ? '<li class="vazio">Nenhuma fazenda encontrada.</li>' : '');
  }
  $('#busca').addEventListener('input', renderLista);
  $('#filtros').addEventListener('click', e => {
    const b = e.target.closest('[data-filtro]'); if (!b) return;
    filtro = b.dataset.filtro; renderLista();
  });
  $('#lista-fazendas').addEventListener('click', e => {
    const b = e.target.closest('[data-id]'); if (b) abrirFazenda(Number(b.dataset.id));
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
    mostrar('fazenda');
    $('#faz-nome').textContent = f.nome;
    $('#faz-sub').textContent = [f.produtor, f.municipio].filter(Boolean).join(' · ');
    if (!mapaF) { mapaF = novoMapa('map-fazenda'); camadaTalhoesF = L.featureGroup().addTo(mapaF); mapaF.on('click', cliqueDesenho); }
    setTimeout(() => mapaF.invalidateSize(), 50);
    const talhoes = await db.talhoes.where('fazendaId').equals(id).toArray();
    st.talhoesF = talhoes;
    desenharTalhoes(camadaTalhoesF, talhoes);
    // folga embaixo: a folha cobre a parte de baixo do mapa
    if (talhoes.length) mapaF.fitBounds(camadaTalhoesF.getBounds(), { paddingTopLeft: [20, 80], paddingBottomRight: [20, 50] });
    else posicaoAtual().then(p => p && mapaF.setView([p.lat, p.lng], 15));

    const visitas = await db.visitas.where('fazendaId').equals(id).reverse().sortBy('inicio');
    const ocsPorVisita = await Promise.all(visitas.map(v => db.ocorrencias.where('visitaId').equals(v.id).toArray()));
    const areaTotal = talhoes.reduce((s, t) => s + (t.areaHa || 0), 0);
    $('#faz-ha').textContent = fmtHa(areaTotal);
    $('#faz-nt').textContent = talhoes.length;
    $('#faz-nv').textContent = visitas.length;
    $('#talhoes-resumo').textContent = talhoes.length ? `${talhoes.length} · ${fmtHa(areaTotal)} ha` : '';

    // ocorrências da última visita concluída, por talhão
    const iUlt = visitas.findIndex(v => v.status === 'concluida');
    const ocsUlt = iUlt >= 0 ? ocsPorVisita[iUlt] : [];
    $('#lista-talhoes').innerHTML = talhoes.length ? talhoes.map(t => {
      const ocs = ocsUlt.filter(o => o.talhaoId === t.id), altas = ocs.filter(o => o.gravidade === 'alta').length;
      const etq = altas ? `<span class="etq alta">${plural(altas, 'alta', 'altas')}</span>` : ocs.length ? `<span class="etq aviso">${ocs.length} ocorr.</span>` : '';
      return `<li><button type="button" class="principal" data-ver-talhao="${t.id}">
          <span class="quadro">${ic('talhao')}</span>
          <span class="textos"><b>${esc(t.nome)}</b><span>${esc(t.cultura || 'Cultura não informada')} · ${fmtHa(t.areaHa || 0)} ha</span></span>${etq}</button>
        <button type="button" class="icone-btn" data-del-talhao="${t.id}" aria-label="Excluir ${esc(t.nome)}">${ic('lixo')}</button></li>`;
    }).join('') : '<li class="vazio-li">Desenhe no mapa ou importe o KML do CAR.</li>';

    $('#lista-visitas').innerHTML = visitas.length ? visitas.map((v, i) => {
      const aberta = v.status === 'aberta', ocs = ocsPorVisita[i];
      const pontos = ocs.length ? contarSev(ocs).map(([k, n]) => `<span><i class="${k}"></i>${n} ${NOME_SEV[k]}</span>`).join('') : '<span>Sem ocorrências</span>';
      return `<li><span class="textos"><b>${quando(v.inicio)} · ${aberta ? 'em andamento' : fmtDur((v.fim || v.inicio) - v.inicio)}</b>
          <span class="pontos">${pontos}</span></span>
        ${aberta ? `<button type="button" class="btn-pdf escuro" data-continuar="${v.id}">Continuar</button>`
                 : `<button type="button" class="btn-pdf" data-pdf="${v.id}">${ic('pdf')}PDF</button>`}
        <button type="button" class="icone-btn" data-del-visita="${v.id}" aria-label="Excluir visita de ${fmtData(v.inicio)}">${ic('lixo')}</button></li>`;
    }).join('') : '<li class="vazio-li">Nenhuma visita ainda.</li>';
    const aberta = visitas.find(v => v.status === 'aberta');
    $('#txt-nova-visita').textContent = aberta ? 'Continuar visita' : 'Iniciar visita';
    $('#offline-status').textContent = '';
  }

  $('#lista-talhoes').addEventListener('click', async e => {
    const ver = e.target.closest('[data-ver-talhao]');
    if (ver) {
      const t = st.talhoesF.find(x => x.id === Number(ver.dataset.verTalhao));
      if (t) { scrollTo({ top: 0, behavior: 'smooth' }); mapaF.fitBounds(L.geoJSON(t.geojson).getBounds(), { paddingTopLeft: [30, 90], paddingBottomRight: [30, 60] }); }
      return;
    }
    const del = e.target.closest('[data-del-talhao]'); if (!del) return;
    if (!confirm('Excluir este talhão?')) return;
    await db.talhoes.delete(Number(del.dataset.delTalhao)); abrirFazenda(st.fazenda.id);
  });
  $('#lista-visitas').addEventListener('click', async e => {
    const alvo = e.target.closest('button'); if (!alvo) return;
    const d = alvo.dataset;
    if (d.continuar) abrirVisita(Number(d.continuar));
    if (d.pdf) gerarPDF(Number(d.pdf));
    if (d.delVisita && confirm('Excluir esta visita e suas ocorrências?')) {
      await db.ocorrencias.where('visitaId').equals(Number(d.delVisita)).delete();
      await db.visitas.delete(Number(d.delVisita)); abrirFazenda(st.fazenda.id);
    }
  });

  // ---------- Desenhar talhão ----------
  // funciona no mapa da fazenda e no da visita em andamento (a barra muda de lugar)
  const desenho = { ativo: false, pts: [], linha: null, marcas: null, mapa: null };
  function iniciarDesenho(mapa, onde) {
    if (desenho.ativo) fimDesenho(); // segundo clique recomeça em vez de empilhar camadas
    desenho.ativo = true; desenho.pts = []; desenho.mapa = mapa;
    desenho.linha = L.polygon([], { ...estiloTalhao, dashArray: '6 6' }).addTo(mapa);
    desenho.marcas = L.layerGroup().addTo(mapa);
    const bar = $('#draw-bar'); $(onde).appendChild(bar);
    $('#draw-gps').hidden = mapa !== mapaV;
    document.body.classList.add('desenhando');
    bar.hidden = false; atualizarDesenho();
    toast(mapa === mapaV ? 'Toque nos cantos no mapa ou use "Ponto GPS" em cada canto' : 'Toque nos cantos do talhão, em ordem', 3500);
  }
  $('#btn-desenhar').addEventListener('click', () => iniciarDesenho(mapaF, '#view-fazenda .heroi'));
  $('#btn-desenhar-visita').addEventListener('click', () => iniciarDesenho(mapaV, '#view-visita'));
  $('#draw-gps').addEventListener('click', () => {
    const p = gps.ultimo;
    if (!p) return toast(gps.simulado ? 'Modo teste: toque no mapa para marcar' : 'Aguardando sinal do GPS…');
    if (p.acc > 25) toast(`GPS impreciso (± ${Math.round(p.acc)} m)`);
    desenho.pts.push([p.lat, p.lng]); atualizarDesenho();
  });
  function cliqueDesenho(e) {
    if (!desenho.ativo || e.target !== desenho.mapa) return;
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
    document.body.classList.remove('desenhando');
    if (desenho.linha) desenho.linha.remove();
    if (desenho.marcas) desenho.marcas.remove();
    desenho.linha = desenho.marcas = null;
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
    const t = filaTalhoes[0];
    if (!t) return st.view === 'visita' ? recarregarTalhoesVisita() : abrirFazenda(st.fazenda.id);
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
    gps.erro = null;
    if (gps.simulado) return atualizarHud();
    gps.watch = navigator.geolocation.watchPosition(
      p => { gps.erro = null; onPos({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }); },
      err => { gps.erro = err.code === 1 ? 'GPS sem permissão' : 'sem sinal'; atualizarHud(); },
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  }
  function pararGPS() {
    if (gps.watch !== null) navigator.geolocation.clearWatch(gps.watch);
    gps.watch = null;
    if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
    clearInterval(relogio);
  }
  let relogio = null;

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
    mostrar('visita');
    $('#hud-fazenda').textContent = st.fazenda.nome;
    $('#hud-onde').hidden = true;
    if (!mapaV) {
      mapaV = novoMapa('map-visita');
      cam.talhoes = L.featureGroup().addTo(mapaV);
      cam.trilha = L.polyline([], { color: '#4fb3ff', weight: 4, dashArray: '8 6' }).addTo(mapaV);
      cam.pins = L.layerGroup().addTo(mapaV);
      cam.prec = L.circle([0, 0], { radius: 1, color: '#1e7cf2', weight: 1, fillOpacity: 0.1 });
      cam.eu = L.marker([0, 0], { icon: L.divIcon({ className: '', html: '<div class="eu"></div>', iconSize: [18, 18] }) });
      mapaV.on('click', e => {
        if (desenho.ativo) return cliqueDesenho(e);
        if (gps.simulado) novaPosicao({ lat: e.latlng.lat, lng: e.latlng.lng, acc: 5 });
      });
    }
    setTimeout(() => mapaV.invalidateSize(), 50);
    cam.trilha.setLatLngs((v.trilha || []).map(p => [p[0], p[1]]));
    await carregarTalhoesVisita();
    // folga para o painel de cima e os botões de baixo
    if (st.talhoes.length) mapaV.fitBounds(cam.talhoes.getBounds(), { paddingTopLeft: [24, 200], paddingBottomRight: [24, 190] });
    else if (v.trilha && v.trilha.length) mapaV.setView(v.trilha.at(-1), 16);
    gps.ultimo = null;
    clearInterval(relogio); relogio = setInterval(atualizarHud, 30000);
    atualizarHud();
    iniciarGPS(novaPosicao);
    try { if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen'); } catch (e) { /* opcional */ }
  }

  async function carregarTalhoesVisita() {
    const v = st.visita;
    st.talhoes = await db.talhoes.where('fazendaId').equals(v.fazendaId).toArray();
    desenharTalhoes(cam.talhoes, st.talhoes);
    // talhões já percorridos (trilha) entram como vistos; ocorrências entram em desenharPins
    st.vistos = new Set();
    (v.trilha || []).forEach(p => { const t = talhaoDe({ lat: p[0], lng: p[1] }); if (t) st.vistos.add(t.id); });
    await desenharPins();
  }
  // talhão criado no meio da visita: entra no mapa, na contagem e no "Você está no"
  async function recarregarTalhoesVisita() {
    if (!st.visita) return;
    await carregarTalhoesVisita();
    if (gps.ultimo) novaPosicao(gps.ultimo);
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
    const t = talhaoDe(p);
    if (t) st.vistos.add(t.id);
    $('#hud-onde').hidden = false;
    $('#hud-onde-txt').textContent = t ? [t.nome, t.cultura].filter(Boolean).join(' · ') : 'Fora dos talhões';
    $('#hud-onde').querySelector('small').textContent = t ? 'Você está no' : 'Posição atual';
    atualizarHud();
  }
  function atualizarHud() {
    const v = st.visita; if (!v) return;
    $('#hud-tempo').textContent = `Gravando trajeto · ${fmtDur(Date.now() - v.inicio)}`;
    const acc = gps.ultimo && gps.ultimo.acc;
    const [valor, nivel, texto] = gps.simulado ? ['Teste', '', 'toque no mapa']
      : gps.erro ? ['—', 'fraco', gps.erro]
      : !gps.ultimo ? ['—', '', 'aguardando GPS']
      : [`± ${Math.round(acc)} m`, acc <= 10 ? 'bom' : acc <= 25 ? 'medio' : 'fraco', acc <= 10 ? 'GPS bom' : acc <= 25 ? 'GPS médio' : 'GPS fraco'];
    $('#hud-gps').textContent = valor;
    $('#hud-gps-dot').className = 'sinal ' + nivel;
    $('#hud-gps-txt').textContent = texto;
    $('#hud-vistos').textContent = `${st.vistos.size} de ${st.talhoes.length}`;
  }
  async function desenharPins() {
    const ocs = await db.ocorrencias.where('visitaId').equals(st.visita.id).sortBy('criadoEm');
    cam.pins.clearLayers();
    ocs.forEach((o, i) => {
      L.marker([o.lat, o.lng], { icon: pinIcon(i + 1, o.gravidade) })
        .bindPopup(`<b>${i + 1}. ${esc(o.tipo)}</b><br>${esc(o.descricao || '')}`).addTo(cam.pins);
      if (o.talhaoId && st.talhoes.some(t => t.id === o.talhaoId)) st.vistos.add(o.talhaoId);
    });
    $('#hud-ocor').textContent = ocs.length;
    $('#hud-ocor-txt').textContent = ocs.length === 1 ? 'ocorrência' : 'ocorrências';
    atualizarHud();
    return ocs;
  }
  $('#btn-centralizar').addEventListener('click', () => {
    if (gps.ultimo) mapaV.setView([gps.ultimo.lat, gps.ultimo.lng], Math.max(mapaV.getZoom(), 16));
    else toast(gps.simulado ? 'Modo teste: toque no mapa para definir sua posição' : 'Aguardando sinal do GPS…');
  });
  async function sairDaVisita() {
    if (desenho.ativo) fimDesenho();
    pararGPS();
    if (st.visita) await db.visitas.update(st.visita.id, { trilha: st.visita.trilha });
    const fid = st.visita ? st.visita.fazendaId : null; st.visita = null; primeiraPos = true;
    fid ? abrirFazenda(fid) : abrirLista();
  }

  // ---------- Ocorrência ----------
  const ICONE_TIPO = { 'Praga': 'praga', 'Doença': 'doenca', 'Planta daninha': 'daninha', 'Falha de stand': 'stand', 'Nutricional': 'nutri', 'Outro': 'outro' };
  $('#chips-tipo').insertAdjacentHTML('beforeend', '<div class="grade">' + TIPOS.map((t, i) => `<label><input type="radio" name="tipo" value="${t}" ${i ? '' : 'checked'}><span>${ic(ICONE_TIPO[t])}${t}</span></label>`).join('') + '</div>');
  $('#chips-sev').insertAdjacentHTML('beforeend', '<div class="grade">' + SEV.map(([k, n], i) => `<label><input type="radio" name="gravidade" value="${k}" ${i === 1 ? 'checked' : ''}><span class="${k}">${n}</span></label>`).join('') + '</div>');
  let fotosTemp = [], posOcorrencia = null;

  $('#btn-ocorrencia').addEventListener('click', () => {
    if (!gps.ultimo) return toast(gps.simulado ? 'Toque no mapa para definir sua posição' : 'Aguardando sinal do GPS…');
    posOcorrencia = { ...gps.ultimo };
    fotosTemp = []; renderThumbs();
    $('#form-ocorrencia').reset();
    const t = talhaoDe(posOcorrencia);
    const coord = n => n.toFixed(5).replace('.', ',');
    $('#ocor-pos').textContent = `${t ? t.nome : 'Fora dos talhões'} · ${coord(posOcorrencia.lat)}, ${coord(posOcorrencia.lng)} · ± ${Math.round(posOcorrencia.acc)} m`;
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

  // ---------- Finalizar (assinatura na tela foi retirada; o PDF mantém as linhas para assinar no papel) ----------
  $('#btn-finalizar').addEventListener('click', async () => {
    const f = $('#form-finalizar'); f.reset();
    f.elements.observacoes.value = st.visita.observacoes || '';
    f.elements.recomendacoes.value = st.visita.recomendacoes || '';
    const ocs = await desenharPins();
    $('#fin-fazenda').textContent = st.fazenda.nome;
    $('#fin-tempo').textContent = fmtDur(Date.now() - st.visita.inicio);
    $('#fin-vistos').textContent = `${st.vistos.size} de ${st.talhoes.length}`;
    $('#fin-ocor').textContent = ocs.length;
    const sev = contarSev(ocs);
    $('#fin-barra').innerHTML = sev.map(([k, n]) => `<span class="${k}" style="flex:${n}"></span>`).join('');
    $('#fin-legenda').innerHTML = sev.length ? sev.map(([k, n]) => `<span><i class="${k}"></i>${n} ${NOME_SEV[k]}</span>`).join('') : '<span>Nenhuma ocorrência registrada</span>';
    // mais graves primeiro, mantendo o número de cada uma no mapa
    const numeradas = ocs.map((o, i) => ({ ...o, n: i + 1 })).sort((a, b) => (ORDEM_SEV[b.gravidade] || 0) - (ORDEM_SEV[a.gravidade] || 0));
    $('#fin-lista-wrap').hidden = !ocs.length;
    $('#fin-lista').innerHTML = numeradas.map(o => {
      const t = st.talhoes.find(x => x.id === o.talhaoId);
      return `<li><span class="pin ${o.gravidade}">${o.n}</span><span><b>${esc(o.tipo)} · ${esc(t ? t.nome : 'fora dos talhões')}</b><span>${esc(o.descricao || 'Sem descrição')}</span></span></li>`;
    }).join('');
    abrirDlg('#dlg-finalizar');
  });
  $('#dlg-finalizar').addEventListener('close', async () => {
    if ($('#dlg-finalizar').returnValue !== 'ok') return;
    const fd = new FormData($('#form-finalizar'));
    const id = st.visita.id;
    await db.visitas.update(id, {
      observacoes: fd.get('observacoes').trim(), recomendacoes: fd.get('recomendacoes').trim(),
      fim: Date.now(), status: 'concluida', trilha: st.visita.trilha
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
      const { pdf, nomeArq, mapaIncompleto } = await relatorio.gerarRelatorio({ ajustes, fazenda, talhoes, visita, ocorrencias, anteriores, dataAnterior: ant ? ant.inicio : null });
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

  // ---------- Proteção dos dados ----------
  // Pede ao navegador para não apagar o IndexedDB quando faltar espaço (no Chrome costuma ser
  // concedido para o app instalado; no iPhone, o app instalado na tela inicial já não é limpo).
  const armazenamento = { persistente: null };
  async function protegerDados() {
    if (!navigator.storage?.persist) return;
    try { armazenamento.persistente = (await navigator.storage.persisted()) || (await navigator.storage.persist()); }
    catch (e) { console.warn('storage.persist', e); }
  }
  const visitasConcluidas = () => db.visitas.where('status').equals('concluida').toArray();
  // visitas finalizadas depois do último backup
  async function visitasSemBackup() {
    const ultimo = (await db.kv.get('ultimoBackup'))?.v || 0;
    return (await visitasConcluidas()).filter(v => (v.fim || v.inicio) > ultimo).length;
  }
  async function atualizarStatusDados() {
    const ultimo = (await db.kv.get('ultimoBackup'))?.v;
    const pend = await visitasSemBackup();
    const partes = [armazenamento.persistente
      ? 'Dados protegidos neste aparelho: o navegador não apaga quando falta espaço.'
      : 'Os dados ficam só neste aparelho. Instale o app na tela inicial para o navegador não apagá-los.'];
    partes.push(ultimo ? `Último backup: ${quando(ultimo).toLowerCase()}.` : 'Nenhum backup feito ainda.');
    if (pend) partes.push(`${plural(pend, 'visita finalizada', 'visitas finalizadas')} sem backup.`);
    $('#status-dados').textContent = partes.join(' ');
  }
  // lembrete ao abrir o app: a cada 3 visitas finalizadas sem backup
  const LEMBRETE_BACKUP = 3;
  async function lembrarBackup() {
    const pend = await visitasSemBackup();
    if (pend >= LEMBRETE_BACKUP) toast(`${plural(pend, 'visita', 'visitas')} sem backup`, 12000, { rotulo: 'Fazer backup', fn: exportarBackup });
  }

  // ---------- Backup ----------
  // No celular abre o menu de compartilhar (Drive, WhatsApp, e-mail); no computador, baixa o arquivo.
  async function exportarBackup() {
    const dados = {}; for (const t of ['fazendas', 'talhoes', 'visitas', 'ocorrencias', 'kv']) dados[t] = await db[t].toArray();
    const em = Date.now();
    const blob = new Blob([JSON.stringify({ app: 'agro-visitas', versao: 1, em, dados })], { type: 'application/json' });
    const nomeArq = `backup-visitas-${new Date(em).toLocaleDateString('pt-BR').replace(/\//g, '-')}.json`;
    const file = new File([blob], nomeArq, { type: 'application/json' });
    const toque = matchMedia('(pointer: coarse)').matches;
    if (toque && navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: nomeArq }); }
      catch (e) {
        if (e.name === 'AbortError') return; // cancelou: não conta como backup
        baixar(blob, nomeArq);
      }
    } else baixar(blob, nomeArq);
    await db.kv.put({ k: 'ultimoBackup', v: em });
    toast('Backup feito'); if (st.view === 'ajustes') atualizarStatusDados();
  }
  $('#btn-exportar').addEventListener('click', () => exportarBackup().catch(err => toast('Erro no backup: ' + err.message, 4000)));
  $('#inp-backup').addEventListener('change', async e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    try {
      const j = JSON.parse(await file.text()); if (j.app !== 'agro-visitas') throw new Error('arquivo não é um backup deste app');
      if (!confirm('Isso substitui todos os dados deste aparelho pelos do backup. Continuar?')) return;
      await db.transaction('rw', db.fazendas, db.talhoes, db.visitas, db.ocorrencias, db.kv, async () => {
        for (const t of ['fazendas', 'talhoes', 'visitas', 'ocorrencias', 'kv']) { await db[t].clear(); await db[t].bulkAdd(j.dados[t] || []); }
      });
      await db.kv.put({ k: 'ultimoBackup', v: j.em || Date.now() }); // os dados restaurados já estão nesse backup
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
  protegerDados();
  carregarAjustes().then(abrirLista).then(lembrarBackup);
}
