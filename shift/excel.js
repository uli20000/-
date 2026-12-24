// 匯出 Excel：版面照公版 TWI995（日期列、特殊事項三列、每人兩列）
(function () {
  const FONT = '微軟正黑體', GREY = 'FFA6A6A6', YELLOW = 'FFFFFF00', RED = 'FFFFC7CE';
  const thin = { style: 'thin' }, medium = { style: 'medium' };
  const center = { horizontal: 'center', vertical: 'middle', wrapText: true };
  const val = c => /^\d+$/.test(c || '') ? Number(c) : (c || null);

  function addGrid(wb, name, { days, members, codes, notes, bad }) {
    const ws = wb.addWorksheet(name, {
      views: [{ state: 'frozen', xSplit: 1, ySplit: 1, zoomScale: 60 }],
      pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 1,
        margins: { left: .2, right: .2, top: .3, bottom: .3, header: .1, footer: .1 } } });
    const put = (r, c, v, size, fill) => {
      const x = ws.getCell(r, c);
      x.value = v; x.font = { name: FONT, size, bold: true }; x.alignment = center;
      if (fill) x.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
      return x;
    };
    ws.getColumn(1).width = 16;
    days.forEach((_, i) => { ws.getColumn(i + 2).width = 10.2; });
    [1, 2, 3, 4].forEach(r => { ws.getRow(r).height = 40.25; });
    put(1, 1, '日期', 12);
    put(2, 1, '特殊事項', 16);
    ws.mergeCells(2, 1, 4, 1);
    days.forEach((d, i) => {
      put(1, i + 2, Number(d.slice(8)), 18);
      const lines = (notes[d] || '').split('\n');
      [0, 1, 2].forEach(k => put(2 + k, i + 2, (k < 2 ? lines[k] : lines.slice(2).join('\n')) || null, 16));
    });
    members.forEach((m, k) => {
      const r = 5 + k * 2;
      ws.getRow(r).height = ws.getRow(r + 1).height = 40.25;
      put(r, 1, `${m.name}\n${m.title}`, 16);
      ws.mergeCells(r, 1, r + 1, 1);
      days.forEach((d, i) => {
        const c = (codes[m.id] || {})[d] || '';
        put(r, i + 2, val(c), 16, bad && bad[m.id][d] ? RED : c === '休' ? GREY : c === Scheduler.ADMIN ? YELLOW : null);
        put(r + 1, i + 2, null, 16);
      });
    });
    border(ws, 4 + members.length * 2, days.length + 1, r => r === 1 || (r >= 4 && r % 2 === 0), r => r > 4 && r % 2 === 1);
  }
  // 週與人之間用粗線，其餘細線
  function border(ws, rows, cols, heavyBottom, openBottom) {
    for (let r = 1; r <= rows; r++) for (let c = 1; c <= cols; c++) {
      ws.getCell(r, c).border = {
        top: r === 1 || heavyBottom(r - 1) ? medium : openBottom(r - 1) ? undefined : thin,
        bottom: r === rows || heavyBottom(r) ? medium : openBottom(r) ? undefined : thin,
        left: c === 1 || (c - 2) % 7 === 0 ? medium : thin,
        right: c === cols || (c - 1) % 7 === 0 ? medium : thin };
    }
  }

  function addCoverage(wb, name, { days, result, lastNeed }) {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }],
      pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 1 } });
    const { OPEN, CLOSE } = Scheduler;
    ws.getColumn(1).width = 16;
    const put = (r, c, v) => { const x = ws.getCell(r, c); x.value = v; x.font = { name: FONT, size: 12, bold: true }; x.alignment = center; return x; };
    put(1, 1, '時段');
    for (let h = OPEN; h < CLOSE; h++) put(h - OPEN + 2, 1, `${h}:00–${h + 1}:00`);
    days.forEach((d, i) => {
      ws.getColumn(i + 2).width = 5.5;
      put(1, i + 2, Number(d.slice(8)));
      result.byDay[d].cov.forEach((n, k) => {
        const x = put(k + 2, i + 2, n);
        if (n < (k + OPEN === CLOSE - 1 ? lastNeed : 2)) x.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: RED } };
      });
    });
    border(ws, CLOSE - OPEN + 1, days.length + 1, r => r === 1, () => false);
  }

  window.buildWorkbook = function ({ label, days, members, avail, sched, notes, result, lastNeed }) {
    const wb = new ExcelJS.Workbook();
    if (sched) {
      addGrid(wb, `${label}班表`, { days, members, codes: sched, notes, bad: result.bad });
      addCoverage(wb, `${label}每小時人數`, { days, result, lastNeed });
    }
    addGrid(wb, `${label}給班`, { days, members, codes: avail, notes });
    return wb;
  };
})();
