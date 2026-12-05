/* Monta o PDF do relatório de visita com pdfmake. */
(function () {
  const COR = { baixa: '#3f9b4a', media: '#e0a100', alta: '#d0412f' };
  const NOME_SEV = { baixa: 'Baixa', media: 'Média', alta: 'Alta' };
  const VERDE = '#1d4a2c';

  const fmtData = d => new Date(d).toLocaleDateString('pt-BR');
  const fmtHora = d => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const fmtCoord = (lat, lng) => `${lat.toFixed(6)}, ${lng.toFixed(6)}`;

  function distanciaM(trilha) {
    let d = 0;
    for (let i = 1; i < trilha.length; i++) d += haversine(trilha[i - 1], trilha[i]);
    return d;
  }
  function haversine(a, b) {
    const R = 6371000, r = Math.PI / 180;
    const dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }

  async function gerarRelatorio({ ajustes, fazenda, talhoes, visita, ocorrencias, anteriores }) {
    const ocNum = ocorrencias.map((o, i) => ({ ...o, n: i + 1 }));
    const mapa = await gerarImagemMapa({
      talhoes: talhoes.map(t => ({ nome: t.nome, geojson: t.geojson })),
      trilha: (visita.trilha || []).map(p => [p[0], p[1]]),
      ocorrencias: ocNum
    }, { largura: 1000, altura: 620, fonte: 'satelite' });

    const dist = distanciaM(visita.trilha || []);
    const nomeTalhao = id => (talhoes.find(t => t.id === id) || {}).nome || 'Fora dos talhões';
    const content = [];

    // Cabeçalho
    content.push({
      columns: [
        ajustes.logo ? { image: ajustes.logo, fit: [110, 50], width: 120 } : { text: '', width: 0 },
        {
          stack: [
            { text: 'RELATÓRIO DE VISITA TÉCNICA', style: 'titulo' },
            { text: [ajustes.nome || 'Engenheiro Agrônomo', ajustes.crea ? `  ·  CREA ${ajustes.crea}` : '', ajustes.telefone ? `  ·  ${ajustes.telefone}` : ''].join(''), style: 'sub' }
          ]
        }
      ],
      columnGap: 12, margin: [0, 0, 0, 12]
    });

    // Bloco de identificação
    content.push({
      table: {
        widths: ['*', '*', '*'],
        body: [
          [info('Produtor', fazenda.produtor), info('Fazenda', fazenda.nome), info('Município', fazenda.municipio || '—')],
          [info('Data', fmtData(visita.inicio)), info('Horário', `${fmtHora(visita.inicio)} – ${visita.fim ? fmtHora(visita.fim) : '…'}`), info('Percorrido', dist >= 1000 ? (dist / 1000).toFixed(2) + ' km' : Math.round(dist) + ' m')]
        ]
      },
      layout: { hLineColor: '#dcded6', vLineColor: '#dcded6', paddingTop: () => 5, paddingBottom: () => 5 },
      margin: [0, 0, 0, 14]
    });

    // Mapa
    if (mapa) {
      content.push({ text: 'Mapa da visita', style: 'h2' });
      content.push({ image: mapa.dataUrl, width: 515, margin: [0, 4, 0, 4] });
      const item = (forma, txt) => ({ columns: [{ canvas: [forma], width: 16 }, { text: txt, width: 'auto' }], columnGap: 2, width: 'auto' });
      content.push({
        columns: [
          item({ type: 'ellipse', x: 5, y: 6, r1: 5, r2: 5, color: COR.alta }, 'Alta'),
          item({ type: 'ellipse', x: 5, y: 6, r1: 5, r2: 5, color: COR.media }, 'Média'),
          item({ type: 'ellipse', x: 5, y: 6, r1: 5, r2: 5, color: COR.baixa }, 'Baixa'),
          item({ type: 'line', x1: 0, y1: 6, x2: 12, y2: 6, lineWidth: 2, lineColor: '#4fb3ff', dash: { length: 3 } }, 'Trajeto da visita'),
          item({ type: 'rect', x: 0, y: 1, w: 12, h: 10, lineColor: '#c9b800', lineWidth: 1.5 }, 'Talhões')
        ], columnGap: 14, fontSize: 9, color: '#444', margin: [0, 0, 0, 14]
      });
    }

    // Resumo por talhão, com comparação com a visita anterior
    if (talhoes.length) {
      const linhas = [[th('Talhão'), th('Cultura'), th('Área (ha)'), th('Alta'), th('Média'), th('Baixa'), th('Total'), th('Visita anterior')]];
      const grupos = [...talhoes.map(t => t.id), null];
      // ocorrência de talhão que foi excluído conta como "fora dos talhões", igual ao detalhe mais abaixo
      const grupoDe = o => talhoes.some(t => t.id === o.talhaoId) ? o.talhaoId : null;
      grupos.forEach(id => {
        const doT = ocNum.filter(o => grupoDe(o) === id);
        if (id === null && !doT.length) return;
        const t = talhoes.find(x => x.id === id) || {};
        const ant = anteriores ? anteriores.filter(o => grupoDe(o) === id).length : null;
        let comp = '—';
        if (ant !== null) {
          const dif = doT.length - ant;
          // texto simples: a fonte padrão do pdfmake (Roboto) não tem o glifo de seta
          comp = { text: `${ant} para ${doT.length}`, color: dif > 0 ? COR.alta : dif < 0 ? COR.baixa : '#444' };
        }
        linhas.push([
          id === null ? 'Fora dos talhões' : t.nome, t.cultura || '—', t.areaHa ? t.areaHa.toFixed(1) : '—',
          cnt(doT, 'alta'), cnt(doT, 'media'), cnt(doT, 'baixa'), { text: String(doT.length), bold: true }, comp
        ]);
      });
      content.push({ text: 'Resumo por talhão', style: 'h2' });
      content.push({
        table: { headerRows: 1, widths: ['*', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto', 'auto'], body: linhas },
        layout: 'lightHorizontalLines', fontSize: 9.5, margin: [0, 4, 0, 14]
      });
    }

    // Ocorrências detalhadas
    // o título de cada seção vai no mesmo bloco indivisível do primeiro item, para não ficar sozinho no pé da página
    const tituloOc = { text: `Ocorrências (${ocNum.length})`, style: 'h2' };
    if (!ocNum.length) content.push({ stack: [tituloOc, { text: 'Nenhuma ocorrência registrada nesta visita.', color: '#555', margin: [0, 2, 0, 12] }], unbreakable: true });
    ocNum.forEach((o, i) => {
      const bloco = [
        ...(i === 0 ? [tituloOc] : []),
        {
          columns: [
            { canvas: [{ type: 'ellipse', x: 9, y: 9, r1: 9, r2: 9, color: COR[o.gravidade] }], width: 22 },
            { text: [{ text: `${o.n}. ${o.tipo}`, bold: true, fontSize: 11.5 }, { text: `   ·   Gravidade ${NOME_SEV[o.gravidade]}   ·   ${nomeTalhao(o.talhaoId)}`, color: '#444' }] }
          ], margin: [0, 6, 0, 2]
        },
        { text: `${fmtCoord(o.lat, o.lng)}${o.precisao ? `  (±${Math.round(o.precisao)} m)` : ''}  ·  ${fmtHora(o.criadoEm)}`, fontSize: 8.5, color: '#666', margin: [22, 0, 0, 3] }
      ];
      if (o.descricao) bloco.push({ text: o.descricao, margin: [22, 0, 0, 4] });
      const fotos = (o.fotos || []).map(f => ({ image: f, fit: [240, 180] })); // 22 (recuo) + 240 + 10 + 240 cabe nos 515 pt úteis
      for (let i = 0; i < fotos.length; i += 2) {
        bloco.push({ columns: [fotos[i], fotos[i + 1] || { text: '' }], columnGap: 10, margin: [22, 2, 0, 4] });
      }
      content.push({ stack: bloco, unbreakable: (o.fotos || []).length <= 2, margin: [0, 0, 0, 6] });
    });

    // Observações, recomendações e assinaturas.
    // As assinaturas vão no mesmo bloco indivisível da última seção curta, para nunca ficarem sozinhas numa página.
    const secoes = [];
    if (visita.observacoes) {
      secoes.push({ stack: [{ text: 'Observações gerais', style: 'h2' }, { text: visita.observacoes, margin: [0, 2, 0, 12] }], curta: visita.observacoes.length < 1500 });
    }
    if (visita.recomendacoes) {
      const recs = visita.recomendacoes.split('\n').map(s => s.trim()).filter(Boolean);
      secoes.push({ stack: [{ text: 'Recomendações técnicas', style: 'h2' }, { ul: recs, margin: [0, 2, 0, 12] }], curta: recs.length <= 15 });
    }
    const assinaturas = {
      margin: [0, 24, 0, 0],
      columns: [
        { stack: [visita.assinatura ? { image: visita.assinatura, fit: [200, 60], alignment: 'center' } : espacoAssinatura(), linha(), { text: fazenda.produtor, alignment: 'center' }, { text: 'Produtor', alignment: 'center', fontSize: 8.5, color: '#666' }] },
        { stack: [espacoAssinatura(), linha(), { text: ajustes.nome || 'Engenheiro Agrônomo', alignment: 'center' }, { text: ajustes.crea ? 'CREA ' + ajustes.crea : 'Responsável técnico', alignment: 'center', fontSize: 8.5, color: '#666' }] }
      ], columnGap: 40
    };
    const ultima = secoes.at(-1);
    secoes.forEach(s => {
      if (s === ultima && s.curta) content.push({ stack: [...s.stack, assinaturas], unbreakable: true });
      else content.push({ stack: s.stack, unbreakable: s.curta });
    });
    if (!ultima || !ultima.curta) content.push({ ...assinaturas, unbreakable: true });

    const dd = {
      pageSize: 'A4', pageMargins: [40, 40, 40, 50], content,
      defaultStyle: { fontSize: 10, color: '#18201a' },
      styles: {
        titulo: { fontSize: 16, bold: true, color: VERDE },
        sub: { fontSize: 9.5, color: '#555', margin: [0, 3, 0, 0] },
        h2: { fontSize: 12.5, bold: true, color: VERDE, margin: [0, 6, 0, 2] },
        lbl: { fontSize: 8, color: '#666' }
      },
      footer: (p, total) => ({
        columns: [
          { text: `${fazenda.nome} · ${fmtData(visita.inicio)}`, fontSize: 8, color: '#888' },
          { text: `${p} / ${total}`, alignment: 'right', fontSize: 8, color: '#888' }
        ], margin: [40, 18, 40, 0]
      }),
      info: { title: `Visita ${fazenda.nome} ${fmtData(visita.inicio)}`, author: ajustes.nome || '' }
    };
    const nomeArq = `Visita ${fazenda.nome} ${fmtData(visita.inicio).replace(/\//g, '-')}.pdf`.replace(/[^\p{L}\p{N} ._-]/gu, '');
    return { pdf: pdfMake.createPdf(dd), nomeArq, mapaIncompleto: !!(mapa && mapa.faltaramTiles) };
  }

  function info(rotulo, valor) { return { stack: [{ text: rotulo, style: 'lbl' }, { text: valor || '—', bold: true }] }; }
  function th(t) { return { text: t, bold: true, fontSize: 9, color: '#444' }; }
  function cnt(arr, sev) { const n = arr.filter(o => o.gravidade === sev).length; return n ? { text: String(n), color: COR[sev], bold: true } : '·'; }
  // mesma altura da imagem da assinatura (canvas 3:1 em 200x60 = 180x60), para as linhas ficarem alinhadas
  function espacoAssinatura() { return { text: ' ', fontSize: 1, margin: [0, 59, 0, 0] }; }
  function linha() { return { canvas: [{ type: 'line', x1: 10, y1: 0, x2: 230, y2: 0, lineWidth: 0.8, lineColor: '#999' }], margin: [0, 2, 0, 4] }; }

  // Compatível com pdfmake 0.2 (callback) e 0.3 (Promise)
  function pdfParaBlob(pdf) {
    return new Promise((res, rej) => {
      try { const r = pdf.getBlob(b => res(b)); if (r && r.then) r.then(res, rej); } catch (e) { rej(e); }
    });
  }

  window.relatorio = { gerarRelatorio, pdfParaBlob, distanciaM, haversine };
})();
