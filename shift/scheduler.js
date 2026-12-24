// 排班核心：瀏覽器與 Node 共用。日期一律用 'YYYY-MM-DD' 字串，時間用整點。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Scheduler = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const OPEN = 10, CLOSE = 23, MAX_DAYS = 5, MAX_STREAK = 6, LONG = 9;
  const FULL_SHIFTS = [[10, 19], [13, 22], [14, 23]];   // 公版常用的 9 小時班
  const pad = n => String(n).padStart(2, '0');

  const addDays = (iso, n) => {
    const d = new Date(iso + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };
  const weekday = iso => (new Date(iso + 'T00:00:00Z').getUTCDay() + 6) % 7; // 0 = 週一

  // 公版一張表＝涵蓋該月的完整週（週一到週日）
  function monthDays(year, month) {
    const first = `${year}-${pad(month)}-01`;
    const next = month === 12 ? `${year + 1}-01-01` : `${year}-${pad(month + 1)}-01`;
    const last = addDays(next, -1);
    const end = addDays(last, 6 - weekday(last));
    const out = [];
    for (let d = addDays(first, -weekday(first)); d <= end; d = addDays(d, 1)) out.push(d);
    return out;
  }

  // 'ALL'＝全天、'19'＝19 點後、'1019'＝10–19、'休' 或空白＝不能上
  function parse(code) {
    const c = String(code == null ? '' : code).trim().toUpperCase();
    if (c === 'ALL') return [OPEN, CLOSE];
    let m = /^(\d{2})(\d{2})$/.exec(c);
    if (m) { const s = +m[1], e = +m[2]; return s < e && s >= 0 && e <= 24 ? [s, e] : null; }
    m = /^(\d{2})$/.exec(c);
    return m && +m[1] < CLOSE ? [+m[1], CLOSE] : null;
  }
  const ADMIN = '行政';                                  // 有上班，但不列入值班人數
  const working = c => c === ADMIN || !!parse(c);
  const toCode = s => s ? pad(s[0]) + pad(s[1]) : '休';

  // 一段給班可以排成哪些班
  function options(code) {
    const w = parse(code);
    if (!w) return [];
    const s = Math.max(w[0], OPEN), e = Math.min(w[1], CLOSE);
    if (e <= s) return [];
    if (e - s <= LONG) return [[s, e]];
    const list = FULL_SHIFTS.filter(x => x[0] >= s && x[1] <= e);
    for (const x of [[s, s + LONG], [e - LONG, e]])
      if (!list.some(y => y[0] === x[0])) list.push(x);
    return list;
  }

  const needAt = (h, lastNeed) => h === CLOSE - 1 ? lastNeed : 2;

  function coverage(shifts) {
    const c = new Array(CLOSE - OPEN).fill(0);
    for (const s of shifts) if (s) for (let h = Math.max(s[0], OPEN); h < Math.min(s[1], CLOSE); h++) c[h - OPEN]++;
    return c;
  }
  // 回傳缺人的時段 [{from,to,short}]
  function gaps(cov, lastNeed) {
    const out = [];
    cov.forEach((n, i) => {
      const short = needAt(i + OPEN, lastNeed) - n;
      if (short <= 0) return;
      const p = out[out.length - 1];
      if (p && p.to === i + OPEN && p.short === short) p.to++;
      else out.push({ from: i + OPEN, to: i + OPEN + 1, short });
    });
    return out;
  }

  function rng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // 排一週。adm[i][d]=行政日；opts[i][d]=可排的班；streak[i]=到上週日為止連上幾天；lates[i]=前面已排的打烊班數
  function solveWeek(opts, adm, streak, lates, lastNeed, seed) {
    const P = opts.length, rand = rng(seed);
    const cap = adm.map(a => Math.max(0, MAX_DAYS - a.filter(Boolean).length));   // 行政日也算上班天數
    const target = opts.map((o, i) => Math.min(cap[i], o.filter(x => x.length).length));

    const dayCost = (cur, d) => {
      let cost = 0;
      const cov = new Array(CLOSE - OPEN).fill(0);
      for (let i = 0; i < P; i++) { const s = cur[i][d]; if (s) for (let h = s[0]; h < s[1]; h++) cov[h - OPEN]++; }
      for (let h = 0; h < cov.length; h++) {
        const over = cov[h] - needAt(h + OPEN, lastNeed);
        cost += over < 0 ? (over === -1 ? 1000 : 2300) : over * over * 1.2;
      }
      return cost;
    };
    const personCost = (row, i) => {
      let cost = 0, run = streak[i], n = 0, late = lates[i];
      for (let d = 0; d < 7; d++) {
        const s = row[d];
        if (!s && !adm[i][d]) { run = 0; continue; }
        run++;
        if (run > MAX_STREAK) cost += 300;
        if (!s) continue;
        n++;
        if (s[1] - s[0] === LONG && s[1] >= 22) late++;
        const next = d < 6 && row[d + 1];
        if (next && s[1] >= 22 && next[0] <= 10) cost += 6;     // 打烊接開店
      }
      return cost + (target[i] - n) * 25 + late * late * 0.5;
    };

    let best = null, bestCost = Infinity;
    for (let round = 0; round < 6; round++) {
      const cur = opts.map(() => new Array(7).fill(null));
      const days = new Array(P).fill(0);
      const dc = [], pc = [];
      for (let d = 0; d < 7; d++) dc[d] = dayCost(cur, d);
      for (let i = 0; i < P; i++) pc[i] = personCost(cur[i], i);
      let total = dc.reduce((a, b) => a + b, 0) + pc.reduce((a, b) => a + b, 0);
      const cells = [];
      opts.forEach((o, i) => o.forEach((x, d) => { if (x.length) cells.push([i, d]); }));
      if (!cells.length) return cur;
      const N = 40000;
      for (let k = 0; k < N; k++) {
        const T = 800 * Math.pow(0.5 / 800, k / N);
        const [i, d] = cells[(rand() * cells.length) | 0];
        const old = cur[i][d];
        let pick = (rand() * (opts[i][d].length + 1)) | 0;
        const val = pick === opts[i][d].length ? null : opts[i][d][pick];
        if (val === old) continue;
        // 已滿五天時，用「換一天休」的方式移動
        let d2 = -1, old2 = null;
        if (val && !old && days[i] >= cap[i]) {
          const w = []; for (let x = 0; x < 7; x++) if (cur[i][x]) w.push(x);
          if (!w.length) continue;
          d2 = w[(rand() * w.length) | 0]; old2 = cur[i][d2]; cur[i][d2] = null;
        }
        cur[i][d] = val;
        const nd = dayCost(cur, d), nd2 = d2 >= 0 ? dayCost(cur, d2) : 0, np = personCost(cur[i], i);
        const delta = nd - dc[d] + (d2 >= 0 ? nd2 - dc[d2] : 0) + np - pc[i];
        if (delta <= 0 || rand() < Math.exp(-delta / T)) {
          dc[d] = nd; if (d2 >= 0) dc[d2] = nd2; pc[i] = np; total += delta;
          days[i] += (val ? 1 : 0) - (old ? 1 : 0) - (d2 >= 0 ? 1 : 0);
          if (total < bestCost - 1e-9) { bestCost = total; best = cur.map(r => r.slice()); }
        } else { cur[i][d] = old; if (d2 >= 0) cur[i][d2] = old2; }
      }
    }
    return best;
  }

  /* members:[{id}]  avail/fixed:{memberId:{date:code}}  days:要排的完整週
     回傳 {memberId:{date:code}}；沒填給班的日子留空白 */
  function schedule({ members, avail, fixed = {}, days, lastNeed = 1, seed = 1 }) {
    const out = {}, lates = members.map(() => 0);
    members.forEach(m => { out[m.id] = {}; });
    const worked = (m, d) => working((out[m.id][d] !== undefined ? out[m.id] : fixed[m.id] || {})[d]);
    for (let w = 0; w < days.length; w += 7) {
      const week = days.slice(w, w + 7);
      const opts = members.map(m => week.map(d => options((avail[m.id] || {})[d])));
      const streak = members.map(m => { let n = 0; while (n < 7 && worked(m, addDays(week[0], -1 - n))) n++; return n; });
      const adm = members.map(m => week.map(d => (avail[m.id] || {})[d] === ADMIN));
      const res = solveWeek(opts, adm, streak, lates, lastNeed, seed * 7919 + w);
      members.forEach((m, i) => week.forEach((d, x) => {
        const s = res[i][x];
        if (s && s[1] - s[0] === LONG && s[1] >= 22) lates[i]++;
        out[m.id][d] = adm[i][x] ? ADMIN : s ? toCode(s) : ((avail[m.id] || {})[d] ? '休' : '');
      }));
    }
    return out;
  }

  // 檢查：每天缺口、每人每週休假天數
  function check({ members, avail, sched, days, lastNeed = 1 }) {
    const get = (m, d) => (sched[m.id] || {})[d] || '';
    const byDay = {}, bad = {};
    days.forEach(d => {
      const cov = coverage(members.map(m => parse(get(m, d))));
      byDay[d] = { cov, gaps: gaps(cov, lastNeed) };
    });
    members.forEach(m => {
      bad[m.id] = {};
      for (let w = 0; w < days.length; w += 7) {
        const week = days.slice(w, w + 7), on = week.filter(d => working(get(m, d)));
        if (on.length > MAX_DAYS) on.forEach(d => { bad[m.id][d] = '休不到兩天'; });
        on.forEach(d => {
          const s = parse(get(m, d));
          if (!s) return;
          const a = parse((avail[m.id] || {})[d]);
          if (!a || s[0] < a[0] || s[1] > a[1]) bad[m.id][d] = '不在給班時段';
        });
      }
    });
    return { byDay, bad };
  }

  return { OPEN, CLOSE, MAX_DAYS, ADMIN, working, addDays, weekday, monthDays, parse, toCode, options, coverage, gaps, schedule, check };
});
