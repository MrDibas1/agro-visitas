/* © 2026 Kauê Moreira · (65) 99251-2476 — todos os direitos reservados.
   Gera uma imagem estática do mapa (satélite + talhões + trajeto + ocorrências)
   para entrar no PDF. Monta os tiles num <canvas> e desenha os vetores por cima.
   Se os tiles não carregarem (offline sem cache), sai só o desenho vetorial. */
(function () {
  const TILE = 256;
  const FONTES = {
    // mosaico próprio do Sentinel-2, hospedado no mesmo site (gerado por tools/mosaico/mosaico.py)
    satelite: (z, x, y) => `sat/${z}/${x}/${y}.jpg`,
    osm: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`
  };
  const MAXZ = { satelite: 14, osm: 18 }; // Sentinel-2 tem 10 m/pixel: z14 é o zoom nativo
  const COR = { baixa: '#3f9b4a', media: '#e0a100', alta: '#d0412f' };

  function proj(lat, lng, z) {
    const s = TILE * Math.pow(2, z);
    const sin = Math.sin(lat * Math.PI / 180);
    return {
      x: (lng + 180) / 360 * s,
      y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * s
    };
  }

  function carregarImg(url, ms) {
    return new Promise(res => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const t = setTimeout(() => res(null), ms);
      img.onload = () => { clearTimeout(t); res(img); };
      img.onerror = () => { clearTimeout(t); res(null); };
      img.src = url;
    });
  }

  // dados: { talhoes:[{nome, geojson}], trilha:[[lat,lng],...], ocorrencias:[{n, lat, lng, gravidade}] }
  async function gerarImagemMapa(dados, opts = {}) {
    const W = opts.largura || 1000, H = opts.altura || 620, M = 50;
    const fonte = opts.fonte || 'satelite';
    const pts = [];
    (dados.talhoes || []).forEach(t => coordsDe(t.geojson).forEach(c => pts.push([c[1], c[0]])));
    (dados.trilha || []).forEach(p => pts.push([p[0], p[1]]));
    (dados.ocorrencias || []).forEach(o => pts.push([o.lat, o.lng]));
    if (!pts.length) return null;

    const lats = pts.map(p => p[0]), lngs = pts.map(p => p[1]);
    const n = Math.max(...lats), s = Math.min(...lats), e = Math.max(...lngs), w = Math.min(...lngs);

    // zoom fracionário em que tudo cabe na moldura
    const a0 = proj(n, w, 0), b0 = proj(s, e, 0);
    const dx = Math.max(b0.x - a0.x, 1e-9), dy = Math.max(b0.y - a0.y, 1e-9);
    const z = Math.max(2, Math.min(18, Math.log2(Math.min((W - 2 * M) / dx, (H - 2 * M) / dy))));
    const a = proj(n, w, z), b = proj(s, e, z);
    const ox = (a.x + b.x) / 2 - W / 2, oy = (a.y + b.y) / 2 - H / 2;
    const P = (lat, lng) => { const p = proj(lat, lng, z); return [p.x - ox, p.y - oy]; };

    const cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    const g = cv.getContext('2d');
    g.fillStyle = '#e4e9dc'; g.fillRect(0, 0, W, H);

    // tiles (no zoom nativo da fonte, escalados se preciso)
    const zt = Math.min(Math.floor(z), MAXZ[fonte]);
    const k = Math.pow(2, z - zt);
    const x0 = Math.floor(ox / k / TILE), x1 = Math.floor((ox + W) / k / TILE);
    const y0 = Math.floor(oy / k / TILE), y1 = Math.floor((oy + H) / k / TILE);
    const jobs = [];
    let carregados = 0;
    // bordas em pixels inteiros + 1 px de sobreposição: evita as linhas finas entre tiles
    const borda = (i, o) => Math.round(i * TILE * k - o);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) <= 64) {
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
        // timeout folgado: o navegador enfileira os pedidos e a rede no campo pode ser lenta
        jobs.push(carregarImg(FONTES[fonte](zt, x, y), 20000).then(img => {
          if (!img) return;
          carregados++;
          const px = borda(x, ox), py = borda(y, oy);
          g.drawImage(img, px, py, borda(x + 1, ox) - px + 1, borda(y + 1, oy) - py + 1);
        }));
      }
    }
    await Promise.all(jobs);
    const temTiles = carregados > 0;
    const faltaramTiles = carregados < jobs.length;

    // talhões
    g.lineJoin = 'round';
    (dados.talhoes || []).forEach(t => {
      aneis(t.geojson).forEach(anel => {
        g.beginPath();
        anel.forEach((c, i) => { const [x, y] = P(c[1], c[0]); i ? g.lineTo(x, y) : g.moveTo(x, y); });
        g.closePath();
        g.fillStyle = 'rgba(201,226,122,0.18)'; g.fill();
        g.strokeStyle = '#f5e663'; g.lineWidth = 3; g.stroke();
      });
    });

    // trajeto
    if ((dados.trilha || []).length > 1) {
      g.beginPath();
      dados.trilha.forEach((p, i) => { const [x, y] = P(p[0], p[1]); i ? g.lineTo(x, y) : g.moveTo(x, y); });
      g.strokeStyle = 'rgba(0,0,0,.45)'; g.lineWidth = 6; g.stroke();
      g.strokeStyle = '#4fb3ff'; g.lineWidth = 3; g.setLineDash([10, 7]); g.stroke(); g.setLineDash([]);
    }

    // ocorrências
    (dados.ocorrencias || []).forEach(o => {
      const [x, y] = P(o.lat, o.lng);
      g.beginPath(); g.arc(x, y, 15, 0, Math.PI * 2);
      g.fillStyle = COR[o.gravidade] || '#555'; g.fill();
      g.lineWidth = 3; g.strokeStyle = '#fff'; g.stroke();
      g.fillStyle = '#fff'; g.font = 'bold 15px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(String(o.n), x, y + 1);
    });

    // nomes dos talhões por último, no alto de cada polígono, para não ficarem cobertos
    (dados.talhoes || []).forEach(t => {
      const xy = coordsDe(t.geojson).map(c => P(c[1], c[0]));
      if (!xy.length) return;
      const xs = xy.map(q => q[0]), ys = xy.map(q => q[1]);
      rotulo(g, t.nome, (Math.min(...xs) + Math.max(...xs)) / 2, Math.min(...ys) + 18);
    });

    // escala + norte + atribuição
    escala(g, z, (n + s) / 2, W, H);
    norte(g, W);
    g.font = '11px sans-serif'; g.textAlign = 'right'; g.textBaseline = 'bottom';
    g.fillStyle = 'rgba(255,255,255,.85)'; g.fillRect(W - 330, H - 18, 330, 18);
    g.fillStyle = '#333';
    g.fillText(fonte === 'satelite' ? 'Contains modified Copernicus Sentinel data 2026' : '© OpenStreetMap contributors', W - 6, H - 3);

    try { return { dataUrl: cv.toDataURL('image/jpeg', 0.86), temTiles, faltaramTiles }; }
    catch (err) { return null; }
  }

  function rotulo(g, txt, x, y) {
    g.font = 'bold 15px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 4; g.strokeStyle = 'rgba(0,0,0,.75)'; g.strokeText(txt, x, y);
    g.fillStyle = '#fff'; g.fillText(txt, x, y);
  }
  function escala(g, z, lat, W, H) {
    const mpp = 156543.03392 * Math.cos(lat * Math.PI / 180) / Math.pow(2, z);
    const alvo = 140 * mpp;
    const pot = Math.pow(10, Math.floor(Math.log10(alvo)));
    const m = [1, 2, 5].map(f => f * pot).filter(v => v <= alvo).pop() || pot;
    const px = m / mpp;
    g.fillStyle = 'rgba(255,255,255,.88)'; g.fillRect(12, H - 40, px + 70, 28);
    g.fillStyle = '#222'; g.fillRect(20, H - 22, px, 5);
    g.font = '13px sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
    g.fillText(m >= 1000 ? (m / 1000) + ' km' : m + ' m', 26 + px, H - 20);
  }
  function norte(g, W) {
    const x = W - 34, y = 40;
    g.fillStyle = 'rgba(255,255,255,.9)'; g.beginPath(); g.arc(x, y, 22, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#222'; g.beginPath(); g.moveTo(x, y - 15); g.lineTo(x + 8, y + 8); g.lineTo(x, y + 3); g.lineTo(x - 8, y + 8); g.closePath(); g.fill();
    g.font = 'bold 11px sans-serif'; g.textAlign = 'center'; g.fillText('N', x, y + 16);
  }

  // utilidades de geometria (GeoJSON Polygon / MultiPolygon / Feature)
  function geom(gj) { return gj && gj.type === 'Feature' ? gj.geometry : gj; }
  function aneis(gj) {
    const g = geom(gj); if (!g) return [];
    if (g.type === 'Polygon') return [g.coordinates[0]];
    if (g.type === 'MultiPolygon') return g.coordinates.map(p => p[0]);
    return [];
  }
  function coordsDe(gj) { return aneis(gj).flat(); }
  function centroide(gj) {
    try { return turf.centroid(gj).geometry.coordinates; } catch (e) {
      const c = coordsDe(gj); if (!c.length) return null;
      return [c.reduce((s, p) => s + p[0], 0) / c.length, c.reduce((s, p) => s + p[1], 0) / c.length];
    }
  }

  window.gerarImagemMapa = gerarImagemMapa;
  window.geoUtil = { aneis, coordsDe, centroide };
})();
