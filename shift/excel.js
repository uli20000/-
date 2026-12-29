// 匯出 Excel：版面照公版 TWI995（日期列、特殊事項三列、每人兩列）
(function () {
  const FONT = '微軟正黑體', GREY = 'FFA6A6A6', YELLOW = 'FFFFFF00', BLUE = 'FF9BC2E6', RED = 'FFFFC7CE';
  const thin = { style: 'thin' }, medium = { style: 'medium' };
  const center = { horizontal: 'center', vertical: 'middle', wrapText: true };
  const val = c => /^\d+$/.test(c || '') ? Number(c) : (c || null);

  // 早班黃、晚班藍、一整天上黃下藍、休灰
  const paint = c => c === '休' ? [GREY, GREY] : c === Scheduler.ADMIN ? [YELLOW, YELLOW] : ({ E: [YELLOW, YELLOW], L: [BLUE, BLUE], N: [YELLOW, BLUE] })[Scheduler.type(c)] || [null, null];
  const plain = c => c !== 'ALL' && Scheduler.parse(c) ? Scheduler.toCode(Scheduler.parse(c)) : c;
  // 每週第一個休寫「例」，其他寫「休」；總經理都寫「休」；同一週前面有空白就不判斷
  function restLabels(members, sched, days, fixed) {
    const out = {};
    members.forEach(m => { let has = false; out[m.id] = {};
      days.forEach(d => {
        if (Scheduler.weekday(d) === 0) has = false;
        const c = (sched[m.id] || {})[d];
        if (!c) has = true;
        else if (c === '休') { out[m.id][d] = has || Scheduler.isBoss(m) ? '休' : '例'; has = true; }
      });
      Object.assign(out[m.id], (fixed || {})[m.id]);
    });
    return out;
  }
  // 上排給班、下排實際排的班（跟給班一樣就不重複寫）；帶訓的兩個人下排寫 T-RD、行政日寫 S
  const schedCell = (avail, sched, pair, rest) => (m, d) => {
    const a = plain((avail[m.id] || {})[d] || ''), c = (sched[m.id] || {})[d] || '', td = (pair[m.id] || {})[d] ? 'T-RD' : '', [x, y] = paint(c);
    const word = c === '休' ? rest[m.id][d] || '休' : c, split = c && c !== '休' && Scheduler.type(c) === 'N';
    if (Scheduler.isBoss(m)) return [c === Scheduler.ADMIN ? 1019 : word || a, a === Scheduler.ADMIN && c !== '休' || c === Scheduler.ADMIN ? 'S' : td, x, split ? y : null];
    if (a && c && a !== c) return [a, [word, td].filter(Boolean).join('\n'), split ? x : null, y];
    return [word || a, td, x, split ? y : null];
  };
  const availCell = avail => (m, d) => { const c = (avail[m.id] || {})[d] || ''; return [c, '', c === '休' ? GREY : c === Scheduler.ADMIN ? YELLOW : null, null]; };

  function addGrid(wb, name, { days, members, cell, notes, bad }) {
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
    ws.getColumn(1).width = 10.2;
    days.forEach((_, i) => { ws.getColumn(i + 2).width = 10.2; });
    [1, 2, 3, 4].forEach(r => { ws.getRow(r).height = 40.25; });
    put(1, 1, '日期', 12);
    put(2, 1, '特殊\n事項', 16);
    ws.mergeCells(2, 1, 4, 1);
    days.forEach((d, i) => {
      put(1, i + 2, Number(d.slice(8)), 18);
      const lines = (notes[d] || '').split('\n');
      [0, 1, 2].forEach(k => put(2 + k, i + 2, (k < 2 ? lines[k] : lines.slice(2).join('\n')) || null, 16));
      if (/倍薪/.test(notes[d] || '')) ws.getCell(2, i + 2).font = { name: FONT, size: 16, bold: true, color: { argb: 'FFFF0000' } };
    });
    members.forEach((m, k) => {
      const r = 5 + k * 2;
      ws.getRow(r).height = 40.25; ws.getRow(r + 1).height = 46;
      put(r, 1, `${m.name}\n${m.title}`, 16);
      ws.mergeCells(r, 1, r + 1, 1);
      days.forEach((d, i) => {
        const [up, low, a, b] = cell(m, d);
        put(r, i + 2, val(up), 16, bad && bad[m.id][d] ? RED : a);
        put(r + 1, i + 2, val(low), /T-RD/.test(low) ? 14 : 16, bad && bad[m.id][d] ? RED : b);
      });
    });
    border(ws, 4 + members.length * 2, days, r => r === 1 || (r >= 4 && r % 2 === 0), r => r > 4 && r % 2 === 1);
  }
  // 週與人之間用粗線，其餘細線
  function border(ws, rows, days, heavyBottom, openBottom) {
    const cols = days.length + 1, monday = c => c > 1 && c <= cols && Scheduler.weekday(days[c - 2]) === 0;
    for (let r = 1; r <= rows; r++) for (let c = 1; c <= cols; c++) {
      ws.getCell(r, c).border = {
        top: r === 1 || heavyBottom(r - 1) ? medium : openBottom(r - 1) ? undefined : thin,
        bottom: r === rows || heavyBottom(r) ? medium : openBottom(r) ? undefined : thin,
        left: c === 1 || monday(c) ? medium : thin,
        right: c === cols || monday(c + 1) ? medium : thin };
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
    border(ws, CLOSE - OPEN + 1, days, r => r === 1, () => false);
  }

  // 總經理值班的日子，和沒上會缺的時段
  function addBoss(wb, name, { boss, days, members, sched, result, lastNeed }) {
    const ws = wb.addWorksheet(name), text = g => g.map(x => `${x.from}–${x.to} 缺 ${x.short} 人`).join('、') || '不缺';
    const rows = [['日期', '值班', '沒上會缺', '還缺']];
    days.forEach(d => {
      const c = (sched[boss.id] || {})[d], left = result.byDay[d].gaps;
      if (!Scheduler.parse(c) && !left.length) return;
      const cov = Scheduler.coverage(members.filter(m => m !== boss && !Scheduler.training(m, d)).map(m => Scheduler.parse((sched[m.id] || {})[d])));
      rows.push([`${+d.slice(5, 7)}/${+d.slice(8)}（${'一二三四五六日'[Scheduler.weekday(d)]}）`, Scheduler.parse(c) ? Number(c) : '—', text(Scheduler.gaps(cov, lastNeed)), left.length ? text(left) : '補滿']);
    });
    [16, 12, 36, 36].forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    rows.forEach((row, r) => row.forEach((v, c) => { const x = ws.getCell(r + 1, c + 1); x.value = v; x.font = { name: FONT, size: 12, bold: true }; x.alignment = center;
      x.border = { top: thin, bottom: thin, left: thin, right: thin }; }));
  }

  window.buildWorkbook = function ({ label, month = '', days: all, members, avail, sched, notes, result, lastNeed, rest }) {
    const days = all.filter(d => d.startsWith(month));   // 只出這個月，前後週的日子不列
    const wb = new ExcelJS.Workbook();
    if (sched) {
      addGrid(wb, `${label}班表`, { days, members, cell: schedCell(avail, sched, result.pair, restLabels(members, sched, all, rest)), notes, bad: result.bad });
      addCoverage(wb, `${label}每小時人數`, { days, result, lastNeed });
    }
    const boss = members.find(Scheduler.isBoss);
    if (sched && boss) addBoss(wb, `${boss.name}值班`, { boss, days, members, sched, result, lastNeed });
    addGrid(wb, `${label}給班`, { days, members, cell: availCell(avail), notes });
    return wb;
  };
})();
