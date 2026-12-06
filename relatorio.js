/* Monta o PDF do relatório de visita com pdfmake (visual aprovado em 12/2026).
   © 2026 Kauê Moreira · (65) 99251-2476 — todos os direitos reservados. */
(function () {
  const CREDITO = 'Relatório gerado pelo app Visita Técnica · desenvolvido por Kauê Moreira · (65) 99251-2476';
  const COR = { baixa: '#2e7d4f', media: '#e3a21a', alta: '#c2412d' };
  const TXT_SEV = { baixa: '#2e7d4f', media: '#9a6a00', alta: '#c2412d' };       // números coloridos legíveis no branco
  const ETQ = { baixa: ['#e3f1e6', '#1f5a37'], media: ['#fff1cc', '#6b4a00'], alta: ['#fbe3de', '#8e2413'] };
  const NOME_SEV = { baixa: 'Baixa', media: 'Média', alta: 'Alta' };
  const VERDE = '#1d3b2a', LIMAO = '#cbe86b', TINTA = '#14201a', MUTED = '#5b665e', LINHA = '#e1e5dc', CLARO = '#f3f5ef';

  const fmtData = d => new Date(d).toLocaleDateString('pt-BR');
  const fmtHora = d => new Date(d).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
  const fmtCoord = (lat, lng) => `${lat.toFixed(6)}, ${lng.toFixed(6)}`.replace(/\./g, ',');
  const fmtHa = ha => ha >= 100 ? Math.round(ha).toLocaleString('pt-BR') : ha.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  function fmtDur(ms) {
    const min = Math.max(0, Math.round(ms / 60000));
    return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
  }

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

  async function gerarRelatorio({ ajustes, fazenda, talhoes, visita, ocorrencias, anteriores, dataAnterior }) {
    const ocNum = ocorrencias.map((o, i) => ({ ...o, n: i + 1 }));
    const dadosMapa = {
      talhoes: talhoes.map(t => ({ nome: t.nome, geojson: t.geojson })),
      trilha: (visita.trilha || []).map(p => [p[0], p[1]]),
      ocorrencias: ocNum
    };
    let mapa = await gerarImagemMapa(dadosMapa, { largura: 1000, altura: 620, fonte: 'satelite' });
    // fazenda fora da área do satélite próprio: com internet, usa o mapa de ruas
    if (mapa && mapa.faltaramTiles && navigator.onLine) {
      const ruas = await gerarImagemMapa(dadosMapa, { largura: 1000, altura: 620, fonte: 'osm' });
      if (ruas && !ruas.faltaramTiles) mapa = ruas;
    }

    const nomeTalhao = id => (talhoes.find(t => t.id === id) || {}).nome || 'Fora dos talhões';
    const area = talhoes.reduce((s, t) => s + (t.areaHa || 0), 0);
    const nAgr = [ajustes.nome ? 'Eng. Agr. ' + ajustes.nome : 'Engenheiro Agrônomo'];
    const content = [];

    // ---------- Cabeçalho ----------
    content.push({
      columns: [
        ajustes.logo ? { image: ajustes.logo, fit: [120, 46], width: 140 } : { text: '', width: '*' },
        {
          width: '*', alignment: 'right', stack: [
            { text: nAgr[0], bold: true, fontSize: 10.5 },
            { text: [ajustes.crea ? 'CREA ' + ajustes.crea : '', ajustes.telefone].filter(Boolean).join(' · '), fontSize: 9, color: MUTED, margin: [0, 2, 0, 0] }
          ]
        }
      ], margin: [0, 0, 0, 14]
    });
    content.push({ canvas: [{ type: 'rect', x: 0, y: 0, w: 54, h: 3, color: LIMAO }, { type: 'rect', x: 54, y: 0, w: 461, h: 3, color: VERDE }] });
    content.push({
      columns: [
        { stack: [{ text: 'RELATÓRIO DE VISITA TÉCNICA', fontSize: 9, bold: true, color: '#4f6b2b', characterSpacing: 0.8 }, { text: fazenda.nome, fontSize: 22, bold: true, color: VERDE, margin: [0, 3, 0, 0] }] },
        { text: `Visita de ${fmtData(visita.inicio)}`, width: 'auto', fontSize: 10, color: MUTED, margin: [0, 22, 0, 0] }
      ], margin: [0, 14, 0, 14]
    });

    // ---------- Identificação ----------
    content.push({
      table: {
        widths: ['*', '*', '*'],
        body: [
          [info('Produtor', fazenda.produtor), info('Município', fazenda.municipio || '—'), info('Área dos talhões', talhoes.length ? `${fmtHa(area)} ha · ${talhoes.length} ${talhoes.length === 1 ? 'talhão' : 'talhões'}` : '—')],
          [info('Data', fmtData(visita.inicio)), info('Horário', `${fmtHora(visita.inicio)} – ${visita.fim ? fmtHora(visita.fim) : '…'}`), info('Duração', visita.fim ? fmtDur(visita.fim - visita.inicio) : '—')]
        ]
      },
      layout: grade(CLARO), margin: [-3, 0, -3, 12]
    });

    // ---------- Resumo da visita ----------
    const cont = k => ocNum.filter(o => o.gravidade === k).length;
    const kpi = k => ({
      fillColor: CLARO, margin: [8, 7, 8, 7], stack: [
        { text: String(cont(k)), fontSize: 20, bold: true, color: TXT_SEV[k] },
        { columns: [{ canvas: [{ type: 'ellipse', x: 3.5, y: 5, r1: 3.5, r2: 3.5, color: COR[k] }], width: 11 }, { text: `gravidade ${NOME_SEV[k].toLowerCase()}`, fontSize: 9, color: MUTED }] }
      ]
    });
    content.push({ text: 'Resumo da visita', style: 'h2' });
    content.push({
      table: {
        widths: ['*', '*', '*', '*'],
        body: [[
          { fillColor: VERDE, margin: [8, 7, 8, 7], stack: [{ text: String(ocNum.length), fontSize: 20, bold: true, color: '#ffffff' }, { text: ocNum.length === 1 ? 'ocorrência' : 'ocorrências', fontSize: 9, color: '#d5decf' }] },
          kpi('alta'), kpi('media'), kpi('baixa')
        ]]
      },
      layout: grade(null), margin: [-3, 0, -3, 12]
    });

    // ---------- Mapa ----------
    if (mapa) {
      const item = (forma, txt) => ({ columns: [{ canvas: [forma], width: 15 }, { text: txt, width: 'auto' }], columnGap: 2, width: 'auto' });
      content.push({
        stack: [
          { text: 'Mapa da visita', style: 'h2' },
          { image: mapa.dataUrl, width: 515, margin: [0, 2, 0, 6] },
          {
            columns: [
              item({ type: 'ellipse', x: 4.5, y: 5.5, r1: 4.5, r2: 4.5, color: COR.alta }, 'Alta'),
              item({ type: 'ellipse', x: 4.5, y: 5.5, r1: 4.5, r2: 4.5, color: COR.media }, 'Média'),
              item({ type: 'ellipse', x: 4.5, y: 5.5, r1: 4.5, r2: 4.5, color: COR.baixa }, 'Baixa'),
              item({ type: 'line', x1: 0, y1: 5.5, x2: 12, y2: 5.5, lineWidth: 2, lineColor: '#4fb3ff', dash: { length: 3 } }, 'Trajeto'),
              item({ type: 'rect', x: 0, y: 1, w: 11, h: 9, lineColor: '#c9b800', lineWidth: 1.5 }, 'Talhões'),
              { text: 'Números = ordem das ocorrências', alignment: 'right', width: '*' }
            ], columnGap: 12, fontSize: 9, color: MUTED
          }
        ], unbreakable: true, margin: [0, 0, 0, 4]
      });
    }

    // ---------- Resumo por talhão (com a visita anterior) ----------
    if (talhoes.length) {
      const th = (t, alignment) => ({ text: t, bold: true, fontSize: 8.5, color: MUTED, alignment });
      const linhas = [[th('Talhão'), th('Cultura'), th('Área', 'right'), th('Alta', 'center'), th('Média', 'center'), th('Baixa', 'center'), th('Total', 'center'), th('Visita anterior', 'right')]];
      const grupos = [...talhoes.map(t => t.id), null];
      // ocorrência de talhão que foi excluído conta como "fora dos talhões", igual ao detalhe mais abaixo
      const grupoDe = o => talhoes.some(t => t.id === o.talhaoId) ? o.talhaoId : null;
      grupos.forEach(id => {
        const doT = ocNum.filter(o => grupoDe(o) === id);
        if (id === null && !doT.length) return;
        const t = talhoes.find(x => x.id === id) || {};
        let comp = { text: '—', color: '#9aa596', alignment: 'right' };
        if (anteriores) {
          const ant = anteriores.filter(o => grupoDe(o) === id).length, dif = doT.length - ant;
          comp = { alignment: 'right', text: [{ text: String(ant), color: MUTED }, { text: `  (${dif > 0 ? '+' : ''}${dif === 0 ? '=' : dif})`, bold: true, color: dif > 0 ? COR.alta : dif < 0 ? COR.baixa : MUTED }] };
        }
        linhas.push([
          { text: id === null ? 'Fora dos talhões' : t.nome, bold: true }, t.cultura || '—', { text: t.areaHa ? fmtHa(t.areaHa) + ' ha' : '—', alignment: 'right' },
          cnt(doT, 'alta'), cnt(doT, 'media'), cnt(doT, 'baixa'), { text: String(doT.length), bold: true, alignment: 'center' }, comp
        ]);
      });
      content.push({
        stack: [
          { text: 'Resumo por talhão', style: 'h2' },
          {
            table: { headerRows: 1, widths: ['*', 'auto', 'auto', 34, 34, 34, 34, 'auto'], body: linhas },
            layout: {
              fillColor: i => i === 0 ? CLARO : null,
              hLineWidth: i => i === 0 ? 0 : 0.8, vLineWidth: () => 0, hLineColor: () => LINHA,
              paddingLeft: () => 8, paddingRight: () => 8, paddingTop: () => 7, paddingBottom: () => 7
            }, fontSize: 10
          },
          {
            text: anteriores ? `Visita anterior: ${dataAnterior ? fmtData(dataAnterior) : '—'}. Entre parênteses, a variação no número de ocorrências.` : 'Primeira visita registrada nesta fazenda.',
            fontSize: 8.5, color: '#7a847c', margin: [0, 6, 0, 0]
          }
        ], unbreakable: talhoes.length <= 12, margin: [0, 6, 0, 14]
      });
    }

    // ---------- Ocorrências ----------
    // o título vai no mesmo bloco indivisível do primeiro cartão, para não ficar sozinho no pé da página
    const tituloOc = { text: 'Ocorrências', style: 'h2' };
    if (!ocNum.length) content.push({ stack: [tituloOc, { text: 'Nenhuma ocorrência registrada nesta visita.', color: MUTED, margin: [0, 2, 0, 12] }], unbreakable: true });
    ocNum.forEach((o, i) => {
      const [fundo, txt] = ETQ[o.gravidade] || ['#eeeeee', '#333333'];
      const dentro = [
        {
          columns: [
            numero(o.n, COR[o.gravidade] || '#555', o.gravidade === 'media' ? TINTA : '#ffffff', 10),
            { text: `${o.tipo} · ${nomeTalhao(o.talhaoId)}`, bold: true, fontSize: 11.5, margin: [6, 3, 0, 0] },
            { width: 'auto', table: { body: [[{ text: `GRAVIDADE ${(NOME_SEV[o.gravidade] || '').toUpperCase()}`, fillColor: fundo, color: txt, bold: true, fontSize: 8, margin: [4, 1, 4, 0] }]] }, layout: 'noBorders', margin: [0, 3, 0, 0] }
          ]
        },
        { text: `${fmtHora(o.criadoEm)} · ${fmtCoord(o.lat, o.lng)}${o.precisao ? ` · precisão ± ${Math.round(o.precisao)} m` : ''}`, fontSize: 8.5, color: MUTED, margin: [0, 6, 0, 0] }
      ];
      if (o.descricao) dentro.push({ text: o.descricao, margin: [0, 6, 0, 0], lineHeight: 1.25 });
      const fotos = (o.fotos || []).map(f => ({ image: f, fit: [236, 177] })); // (515 - 2x12 de margem - 10) / 2
      for (let k = 0; k < fotos.length; k += 2) {
        dentro.push({ columns: [fotos[k], fotos[k + 1] || { text: '' }], columnGap: 10, margin: [0, 8, 0, 0] });
      }
      const cartao = { table: { widths: ['*'], body: [[{ stack: dentro, margin: [4, 4, 4, 4] }]] }, layout: caixa(), margin: [0, 0, 0, 8] };
      content.push({ stack: [...(i === 0 ? [tituloOc] : []), cartao], unbreakable: (o.fotos || []).length <= 2 });
    });

    // ---------- Observações, recomendações e assinaturas ----------
    // As assinaturas vão no mesmo bloco indivisível da última seção curta, para nunca ficarem sozinhas numa página.
    const secoes = [];
    if (visita.observacoes) {
      secoes.push({ stack: [{ text: 'Observações gerais', style: 'h2' }, { text: visita.observacoes, lineHeight: 1.3, margin: [0, 0, 0, 14] }], curta: visita.observacoes.length < 1500 });
    }
    if (visita.recomendacoes) {
      const recs = visita.recomendacoes.split('\n').map(s => s.trim()).filter(Boolean);
      secoes.push({
        stack: [{
          table: {
            widths: ['*'], body: [[{
              fillColor: '#f1f8da', margin: [8, 8, 8, 6], stack: [
                { text: 'Recomendações técnicas', style: 'h2', margin: [0, 0, 0, 6] },
                ...recs.map((r, i) => ({ columns: [numero(i + 1, VERDE, '#ffffff', 8), { text: r, margin: [8, 1, 0, 0], lineHeight: 1.25 }], margin: [0, 0, 0, 6] }))
              ]
            }]]
          }, layout: 'noBorders', margin: [0, 2, 0, 14]
        }], curta: recs.length <= 15
      });
    }
    const assinatura = (img, nome, papel) => ({
      stack: [
        img ? { image: img, fit: [200, 60], alignment: 'center' } : { text: ' ', fontSize: 1, margin: [0, 59, 0, 0] },
        { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 237, y2: 0, lineWidth: 0.8, lineColor: '#8c968e' }], margin: [0, 2, 0, 5] },
        { text: nome, alignment: 'center', bold: true },
        { text: papel, alignment: 'center', fontSize: 8.5, color: MUTED, margin: [0, 1, 0, 0] }
      ]
    });
    const assinaturas = {
      margin: [0, 26, 0, 0], columnGap: 40,
      columns: [
        assinatura(visita.assinatura, fazenda.produtor, 'Produtor'), // assinatura na tela foi retirada; visitas antigas ainda podem ter
        assinatura(null, nAgr[0], [ajustes.crea ? 'CREA ' + ajustes.crea : '', 'Responsável técnico'].filter(Boolean).join(' · '))
      ]
    };
    const ultima = secoes.at(-1);
    secoes.forEach(s => {
      if (s === ultima && s.curta) content.push({ stack: [...s.stack, assinaturas], unbreakable: true });
      else content.push({ stack: s.stack, unbreakable: s.curta });
    });
    if (!ultima || !ultima.curta) content.push({ ...assinaturas, unbreakable: true });

    const rodapeTxt = `${fazenda.nome} · Visita de ${fmtData(visita.inicio)}`;
    const dd = {
      pageSize: 'A4', pageMargins: [40, 46, 40, 52], content,
      defaultStyle: { fontSize: 10, color: TINTA },
      styles: { h2: { fontSize: 13, bold: true, color: VERDE, margin: [0, 4, 0, 6] } },
      // da página 2 em diante: cabeçalho discreto com o nome da fazenda
      header: p => p === 1 ? null : {
        margin: [40, 20, 40, 0], stack: [
          { columns: [{ text: 'Relatório de Visita Técnica', bold: true, color: VERDE }, { text: `${fazenda.nome} · ${fmtData(visita.inicio)}`, alignment: 'right', color: '#7a847c' }], fontSize: 8 },
          { canvas: [{ type: 'line', x1: 0, y1: 5, x2: 515, y2: 5, lineWidth: 0.6, lineColor: LINHA }] }
        ]
      },
      footer: (p, total) => ({
        margin: [40, 10, 40, 0], stack: [
          { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 0.6, lineColor: LINHA }] },
          { columns: [{ text: rodapeTxt }, { text: `Página ${p} de ${total}`, alignment: 'right' }], fontSize: 8, color: '#7a847c', margin: [0, 6, 0, 0] },
          // crédito do desenvolvedor, só na última página
          p === total ? { text: CREDITO, fontSize: 6.5, color: '#a3aca5', alignment: 'center', margin: [0, 5, 0, 0] } : {}
        ]
      }),
      info: {
        title: `Visita ${fazenda.nome} ${fmtData(visita.inicio)}`, author: ajustes.nome || '',
        creator: 'Visita Técnica, por Kauê Moreira', producer: 'Visita Técnica · Kauê Moreira · (65) 99251-2476'
      }
    };
    const nomeArq = `Visita ${fazenda.nome} ${fmtData(visita.inicio).replace(/\//g, '-')}.pdf`.replace(/[^\p{L}\p{N} ._-]/gu, '');
    return { pdf: pdfMake.createPdf(dd), nomeArq, mapaIncompleto: !!(mapa && mapa.faltaramTiles) };
  }

  function info(rotulo, valor) {
    return { fillColor: CLARO, margin: [7, 5, 7, 6], stack: [{ text: rotulo, fontSize: 8, color: MUTED }, { text: valor || '—', bold: true, fontSize: 10.5, margin: [0, 1, 0, 0] }] };
  }
  // linhas brancas grossas = espaço entre as caixas da grade
  function grade() {
    return { hLineWidth: () => 6, vLineWidth: () => 6, hLineColor: () => '#ffffff', vLineColor: () => '#ffffff', paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 0 };
  }
  function caixa() {
    return { hLineWidth: () => 0.8, vLineWidth: () => 0.8, hLineColor: () => LINHA, vLineColor: () => LINHA, paddingLeft: () => 8, paddingRight: () => 8, paddingTop: () => 6, paddingBottom: () => 6 };
  }
  // círculo colorido com o número no meio
  function numero(n, fundo, cor, r) {
    return {
      width: r * 2 + 2, stack: [
        { canvas: [{ type: 'ellipse', x: r, y: r, r1: r, r2: r, color: fundo }] },
        { text: String(n), width: r * 2, alignment: 'center', bold: true, color: cor, fontSize: r < 9 ? 8 : 9.5, relativePosition: { x: 0, y: -r - (r < 9 ? 5 : 6) } }
      ]
    };
  }
  function cnt(arr, sev) {
    const n = arr.filter(o => o.gravidade === sev).length;
    return n ? { text: String(n), color: TXT_SEV[sev], bold: true, alignment: 'center' } : { text: '–', color: '#9aa596', alignment: 'center' };
  }

  // Compatível com pdfmake 0.2 (callback) e 0.3 (Promise)
  function pdfParaBlob(pdf) {
    return new Promise((res, rej) => {
      try { const r = pdf.getBlob(b => res(b)); if (r && r.then) r.then(res, rej); } catch (e) { rej(e); }
    });
  }

  window.relatorio = { gerarRelatorio, pdfParaBlob, distanciaM, haversine };
})();
