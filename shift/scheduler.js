// 排班核心：瀏覽器與 Node 共用。日期一律用 'YYYY-MM-DD' 字串，時間用整點。
// 規則見 工作狀態.md「排班規則」。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Scheduler = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const OPEN = 10, CLOSE = 23, MAX_RUN = 6, MAX_HOURS = 12, MAX_TWO_OFF = 5, ADMIN = '行政', BOSS = '餐廳總經理';
  const SHIFTS = ['1019', '1322', '1423', '1022', '1123'];   // ALL 的人可以排的班；後兩個是 12 小時，缺人才用
  // 分數越高越要避開；順序＝規則的先後
  const COST = { none: 4000, alone: 2000, short: 1000, boss: 400, long: 100, close: 12, swap: 10, swapRest: 4, late: 3 };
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
    const last = addDays(next, -1), end = addDays(last, 6 - weekday(last)), out = [];
    for (let d = addDays(first, -weekday(first)); d <= end; d = addDays(d, 1)) out.push(d);
    return out;
  }

  // 'ALL'＝全天、'19'＝19 點後、'1019'＝10–19；'休'、'行政'、空白＝沒有值班時段
  function parse(code) {
    const c = String(code == null ? '' : code).trim().toUpperCase();
    if (c === 'ALL') return [OPEN, CLOSE];
    const m = /^(\d\d)(\d\d)?$/.exec(c);
    if (!m) return null;
    const s = Math.max(OPEN, +m[1]), e = Math.min(CLOSE, m[2] ? +m[2] : CLOSE);
    return e > s ? [s, e] : null;
  }
  const toCode = ([s, e]) => pad(s) + pad(e);
  const working = c => c === ADMIN || !!parse(c);
  const hours = c => { const s = parse(c); return s ? s[1] - s[0] : 0; };
  // 早班 E、晚班 L、一整天 N
  const type = c => { const s = parse(c); return !s ? '' : s[1] - s[0] >= MAX_HOURS ? 'N' : s[1] <= 19 ? 'E' : 'L'; };
  const isBoss = m => m.title === BOSS;
  const rule = m => m.rules || {};
  const training = (m, d) => !!rule(m).train_to && d < rule(m).train_to;   // 還不能獨立派單

  // 誰做報表：順序 1 最優先；沒設順序的排在後面，不做報表的最後
  const closeCost = (m, ranked) => {
    const k = rule(m).close_rank;
    if (!ranked) return rule(m).no_close ? COST.close : 0;
    return rule(m).no_close ? k ? 24 : 28 : k ? (k - 1) * 4 : 22;
  };

  const canTrain = (m, d) => !training(m, d) && !rule(m).no_train;

  function coverage(shifts) {
    const cov = new Array(CLOSE - OPEN).fill(0);
    shifts.forEach(s => { if (s) for (let h = s[0]; h < s[1]; h++) cov[h - OPEN]++; });
    return cov;
  }
  const needAt = (k, lastNeed) => k === CLOSE - 1 - OPEN ? lastNeed : 2;
  // 把缺人的時段合併成 [{from,to,short}]
  function gaps(cov, lastNeed = 1) {
    const out = [];
    cov.forEach((n, k) => {
      const short = needAt(k, lastNeed) - n, h = OPEN + k, p = out[out.length - 1];
      if (short <= 0) return;
      if (p && p.to === h && p.short === short) p.to++; else out.push({ from: h, to: h + 1, short });
    });
    return out;
  }
  // 誰在帶訓：陪最久的人，一樣久時總經理最後
  function trainer(members, sched, trainee, d) {
    const t = parse((sched[trainee.id] || {})[d]);
    if (!t || !training(trainee, d)) return null;
    let best = null, top = 0;
    members.forEach(m => {
      const s = parse((sched[m.id] || {})[d]);
      if (!s || !canTrain(m, d)) return;
      const v = Math.min(s[1], t[1]) - Math.max(s[0], t[0]) - (isBoss(m) ? .5 : 0);
      if (v > top) { top = v; best = m; }
    });
    return best;
  }

  /* members:[{id,title,rules:{late,no_close,no_train,weekend,two_off,train_from,train_to,close_rank}}]  avail／prev／pins:{memberId:{date:code}}
     prev＝之前排好的班（算連上天數）；pins＝不能動的班；days＝要排的連續日期
     回傳 { sched, ask:[{day,code}] }，ask 是需要總經理值班的日子 */
  function schedule({ members, avail, prev = {}, pins = {}, days, lastNeed = 1, useBoss = true }) {
    const N = members.length, D = days.length;
    const at = (o, m, d) => (o[m.id] || {})[d] || '';
    const pinned = (m, d) => (pins[m.id] || {})[d];
    const flex = members.map(() => new Array(D).fill(false));
    const opts = members.map((m, j) => days.map((d, i) => {
      const pin = pinned(m, d), a = at(avail, m, d), r = parse(a);
      if (pin !== undefined) return [pin];
      if (isBoss(m) && (!a || a === 'ALL')) { flex[j][i] = true; return useBoss ? ['', ...SHIFTS.slice(0, 4)] : ['']; }
      if (!r) return [!a && rule(m).weekend && weekday(d) < 5 ? '休' : a];
      if (r[1] - r[0] <= MAX_HOURS) return [toCode(r)];
      flex[j][i] = true;
      return SHIFTS;
    }));

    const ranked = members.some(m => rule(m).close_rank);
    function local(codes, i) {
      const d = days[i], cov = new Array(CLOSE - OPEN).fill(0), mate = new Array(CLOSE - OPEN).fill(0), tr = [];
      let cost = 0, closer = Infinity, anyClose = false;
      for (let j = 0; j < N; j++) {
        const s = parse(codes[j]), m = members[j];
        if (!s) continue;
        if (training(m, d)) tr.push(s); else for (let h = s[0]; h < s[1]; h++) cov[h - OPEN]++;
        if (canTrain(m, d)) for (let h = s[0]; h < s[1]; h++) mate[h - OPEN]++;
        if (s[1] === CLOSE) { anyClose = true; if (!training(m, d)) closer = Math.min(closer, closeCost(m, ranked)); }
        if (!flex[j][i]) continue;
        const t = type(codes[j]);
        if (t === 'N') cost += COST.long;
        if (t === 'L' && !rule(m).late) cost += COST.late;
        if (isBoss(m)) cost += COST.boss + (t === 'E' ? 0 : 30);
      }
      cov.forEach((n, k) => {
        const short = needAt(k, lastNeed) - n;
        if (short > 0) cost += short * COST.short + (n ? 0 : COST.none);
      });
      tr.forEach(s => { for (let h = s[0]; h < s[1]; h++) if (!mate[h - OPEN]) cost += COST.alone; });
      if (anyClose) cost += closer === Infinity ? ranked ? 28 : COST.close : closer;
      return cost;
    }
    // 某一天所有排法，好的在前
    function combos(i, off = -1) {
      let list = [[]];
      // 全天的人多時不需要 12 小時班，再多就只分早晚
      const n = opts.filter(o => o[i].length > 1).length, use = n > 7 ? ['', '1019', '1423'] : n > 5 ? ['', '1019', '1322', '1423'] : null;
      for (let j = 0; j < N; j++) {
        const o = j === off ? ['休'] : use && opts[j][i].length > 1 ? opts[j][i].filter(c => use.includes(c)) : opts[j][i];
        list = list.flatMap(l => o.map(c => [...l, c]));
      }
      return list.map(codes => ({ codes, cost: local(codes, i) })).sort((a, b) => a.cost - b.cost).slice(0, n > 5 ? 80 : 300);
    }

    const daily = days.map((_, i) => combos(i));
    // 週休兩天的人：五六日排滿，週一到週四留最需要的 1～2 天；缺人才多排，一週最多 5 天
    members.forEach((m, j) => {
      if (!rule(m).two_off) return;
      const weeks = {};
      days.forEach((d, i) => { (weeks[addDays(d, -weekday(d))] ||= []).push(i); });
      Object.values(weeks).forEach(w => {
        const on = w.filter(i => working(opts[j][i][0])), fixed = on.filter(i => weekday(days[i]) > 3 || pinned(m, days[i]) !== undefined);
        const free = on.filter(i => !fixed.includes(i)).map(i => ({ i, v: combos(i, j)[0].cost - daily[i][0].cost })).sort((a, b) => b.v - a.v || b.i - a.i);
        const early = fixed.filter(i => weekday(days[i]) < 4).length;
        free.forEach(({ i, v }, n) => {
          if (n + fixed.length < MAX_TWO_OFF && (n + early < 2 || v >= COST.short)) return;
          opts[j][i] = ['休']; flex[j][i] = false; daily[i] = combos(i);
        });
      });
    });

    // 其他人也盡量一週休兩天：只在週一到週四加休，那天不會缺人、也不會多出 12 小時班以上的代價才加
    const REST_LIMIT = 2 * COST.long;   // 少休一天＝加班 8 小時，12 小時班＝加班 4 小時
    const weekOf = {};
    days.forEach((d, i) => { (weekOf[addDays(d, -weekday(d))] ||= []).push(i); });
    Object.values(weekOf).filter(w => w.length === 7).forEach(w => {
      for (;;) {
        let best = null;
        members.forEach((m, j) => {
          if (isBoss(m) || w.filter(i => working(opts[j][i][0])).length <= MAX_TWO_OFF) return;
          w.forEach(i => {
            if (weekday(days[i]) > 3 || pinned(m, days[i]) !== undefined || !working(opts[j][i][0])) return;
            const v = combos(i, j)[0].cost - daily[i][0].cost;
            if (v < REST_LIMIT && (!best || v < best.v)) best = { i, j, v };
          });
        });
        if (!best) break;
        opts[best.j][best.i] = ['休']; flex[best.j][best.i] = false; daily[best.i] = combos(best.i);
      }
    });

    // 連續 7 天都有班的人加一天休：只加在平日，挑影響最小的一天
    members.forEach((m, j) => {
      if (isBoss(m)) return;
      for (let i = 0; i < D; i++) {
        const on = k => k >= 0 ? working(opts[j][k][0]) : working(at(prev, m, addDays(days[0], k)));
        let run = 0;
        while (run <= MAX_RUN && on(i - run)) run++;
        if (run <= MAX_RUN) continue;
        const win = []; for (let k = Math.max(0, i - MAX_RUN); k <= i; k++) if (pinned(m, days[k]) === undefined) win.push(k);
        const wk = win.filter(k => weekday(days[k]) < 4), from = wk.length ? wk : win;
        if (!from.length) continue;
        let best = null;
        from.forEach(k => {
          const v = combos(k, j)[0].cost - daily[k][0].cost;
          if (!best || v <= best.v) best = { k, v };
        });
        opts[j][best.k] = ['休']; flex[j][best.k] = false;
        daily[best.k] = combos(best.k); i = best.k;
      }
    });

    // 一天一天往後排，記住每個人上一班是早是晚，保留最好的幾種
    const track = members.map((_, j) => j).filter(j => flex[j].some(Boolean));
    const start = track.map(j => {
      for (let n = 1; n <= 7; n++) { const t = type(at(prev, members[j], addDays(days[0], -n))); if (t && t !== 'N') return [t, n === 1]; }
      return ['', false];
    });
    // 接上一天：早晚班互換要加分數
    const step = (from, codes, cost) => [track.map((j, x) => {
      const [last, near] = from[x], t = type(codes[j]);
      if (!t) return near ? [last, false] : from[x];
      if (t === 'N') return [last, true];
      if (last && last !== t) cost += near ? COST.swap : COST.swapRest;
      return [t, true];
    }), cost];
    function solve() {
      let beam = [{ st: start, cost: 0, up: null, codes: null }];
      for (let i = 0; i < D; i++) {
        const next = new Map();
        for (const b of beam) for (const c of daily[i]) {
          const [st, cost] = step(b.st, c.codes, b.cost + c.cost);
          const key = st.join('|'), old = next.get(key);
          if (!old || cost < old.cost) next.set(key, { st, cost, up: b, codes: c.codes });
        }
        beam = [...next.values()].sort((a, b) => a.cost - b.cost).slice(0, track.length > 5 ? 60 : 200);
      }
      const out = []; for (let b = beam[0]; b.up; b = b.up) out.unshift([...b.codes]);
      return out;
    }
    let res = solve();
    // 12 小時班盡量分給不同人：同一天兩個人的班對調，整體沒有變差就換
    function spread() {
      const total = () => {
        let cost = 0, st = start;
        const n = new Array(N).fill(0);
        res.forEach((codes, i) => {
          cost += local(codes, i); [st, cost] = step(st, codes, cost);
          codes.forEach((c, j) => { if (flex[j][i] && type(c) === 'N') n[j]++; });
        });
        return cost + n.reduce((a, x) => a + 3 * x * x, 0);
      };
      let best = total();
      for (let again = true, n = 0; again && n < 5; n++) {
        again = false;
        res.forEach((codes, i) => {
          for (const a of track) for (const b of track) {
            if (a === b || !flex[a][i] || !flex[b][i] || isBoss(members[a]) || isBoss(members[b]) || type(codes[a]) !== 'N' || type(codes[b]) === 'N') continue;
            [codes[a], codes[b]] = [codes[b], codes[a]];
            const v = total();
            if (v < best) { best = v; again = true; } else [codes[a], codes[b]] = [codes[b], codes[a]];
          }
        });
      }
    }
    // 總經理也不能連七：拿掉其中一天再排
    const bj = members.findIndex(isBoss);
    for (let n = 0; bj >= 0 && n < 8; n++) {
      const on = k => k >= 0 ? working(res[k][bj]) : working(at(prev, members[bj], addDays(days[0], k)));
      const i = days.findIndex((_, x) => { for (let k = 0; k <= MAX_RUN; k++) if (!on(x - k)) return false; return true; });
      if (i < 0) break;
      const k = [0, 1, 2, 3, 4, 5, 6].map(x => i - x).find(x => x >= 0 && flex[bj][x] && opts[bj][x].length > 1);
      if (k === undefined) break;
      opts[bj][k] = ['']; daily[k] = combos(k); res = solve();
    }
    spread();

    const sched = {}, ask = [];
    members.forEach((m, j) => { sched[m.id] = {}; days.forEach((d, i) => { sched[m.id][d] = res[i][j]; }); });
    if (bj >= 0) days.forEach((d, i) => { if (flex[bj][i] && res[i][bj]) ask.push({ day: d, code: res[i][bj] }); });
    return { sched, ask };
  }

  // 每天的標示：受訓的人 T-1、T-2…（從訓練開始日算），帶的人 T-RD，做報表的人「報表」
  function marks({ members, sched, days, put }) {
    const get = (m, d) => parse((sched[m.id] || {})[d]), nth = {};
    const learning = (m, d) => training(m, d) && d >= (rule(m).train_from || '') && !!get(m, d);
    const ranked = members.some(m => rule(m).close_rank);
    days.forEach(d => {
      const learn = members.filter(m => learning(m, d)), lead = [], last = m => (get(m, d) || [])[1] === CLOSE;
      learn.forEach(m => {
        const t = trainer(members, sched, m, d);
        nth[m.id] = (nth[m.id] || 0) + 1;
        put(m, d, rule(m).train_from && rule(m).train_from < days[0] ? 'T' : `T-${nth[m.id]}`);
        if (t && !lead.includes(t)) { lead.push(t); put(t, d, 'T-RD'); }
      });
      // 受訓的人留到最後就由他練報表，帶的人有報表順序才一起做；沒有的話由順序最前面的一個人做
      const study = learn.filter(last);
      const who = study.length ? [...study, ...lead.filter(m => last(m) && rule(m).close_rank)]
        : members.filter(m => last(m) && !training(m, d)).sort((a, b) => closeCost(a, ranked) + isBoss(a) - closeCost(b, ranked) - isBoss(b)).slice(0, 1);
      who.forEach(m => put(m, d, '報表'));
    });
  }

  // 檢查：每天缺口、不在給班時段、連七，以及要留意的名單
  function check({ members, avail, sched, days, lastNeed = 1 }) {
    const get = (m, d) => (sched[m.id] || {})[d] || '';
    const byDay = {}, bad = {}, long = [], six = [], close = [], alone = [], mark = {};
    const put = (m, d, t) => ((mark[m.id] ||= {})[d] ||= []).push(t);
    days.forEach(d => {
      const cov = coverage(members.filter(m => !training(m, d)).map(m => parse(get(m, d))));
      byDay[d] = { cov, gaps: gaps(cov, lastNeed) };
      const mate = coverage(members.filter(m => canTrain(m, d)).map(m => parse(get(m, d))));
      const last = members.filter(m => (parse(get(m, d)) || [])[1] === CLOSE);
      if (last.length && last.every(m => rule(m).no_close || training(m, d))) close.push(d);
      members.forEach(m => {
        const s = training(m, d) && parse(get(m, d));
        if (s) for (let h = s[0]; h < s[1]; h++) if (!mate[h - OPEN]) { alone.push(d); break; }
      });
    });
    marks({ members, sched, days, put });
    members.forEach(m => {
      bad[m.id] = {};
      const l = days.filter(d => hours(get(m, d)) >= MAX_HOURS);
      if (l.length) long.push({ m, days: l });
      let run = 0;
      for (let n = 1; n <= MAX_RUN && days.length && working(get(m, addDays(days[0], -n))); n++) run++;
      days.forEach((d, i) => {
        const c = get(m, d), s = parse(c), a = (avail[m.id] || {})[d] || '', r = parse(a);
        run = working(c) ? run + 1 : 0;
        if (run > MAX_RUN) bad[m.id][d] = '連續上班超過 6 天';
        if (s && !(isBoss(m) && a !== '休') && (!r || s[0] < r[0] || s[1] > r[1])) bad[m.id][d] = '不在給班時段';
        if (rule(m).two_off && working(c) && days.filter(x => addDays(x, -weekday(x)) === addDays(d, -weekday(d)) && working(get(m, x))).length > MAX_TWO_OFF) bad[m.id][d] = '一週沒休到兩天';
        if (i % 7 === 0 && days.slice(i, i + 7).filter(x => working(get(m, x))).length === 6) six.push({ m, day: d });
      });
    });
    return { byDay, bad, long, six, close, alone, mark };
  }

  return { OPEN, CLOSE, ADMIN, working, addDays, weekday, monthDays, parse, toCode, type, isBoss, training, trainer, coverage, gaps, schedule, check };
});
