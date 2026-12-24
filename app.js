'use strict';

const TZ = 'America/Phoenix';
const SATFAT_CUTOFF = '2026-12-20';
const DEFAULT_PROGRAM = {
  phase: 'fat_loss',
  goals: {
    dexa_bf_pct: [18, 20],
    visceral_cm2_max: 100,
    waist_in_max: 35.5,
    target_weight_lb: [175, 185],
    weekly_loss_lb: [0.5, 1.0],
    maintenance_band_lb: 2.5
  },
  activity_targets: {
    weeklyLiftsTarget: 3,
    weeklyHiitTarget: 2,
    weeklyZone2MinTarget: 150,
    dailyStepsTarget: [8000, 10000]
  },
  scans: []
};

const qs = new URLSearchParams(location.search);
let DATA = null;
let cur = qs.get('d') || todayStr();
let activeTab = ['today', 'progress', 'body', 'workouts', 'learn'].includes(qs.get('tab')) ? qs.get('tab') : 'today';
let displayMode = 'consumed'; // 'consumed' | 'remaining'
let progressRange = 30; // 14 | 30 | 90
let workoutWeekRef = null; // YYYY-MM-DD inside viewed week

function todayStr() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(new Date());
}

function shift(s, n) {
  const d = new Date(s + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function fmtDate(s) {
  return new Date(s + 'T12:00:00Z').toLocaleDateString('en-US', {
    timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric'
  });
}

function fmtShortDate(s) {
  return new Date(s + 'T12:00:00Z').toLocaleDateString('en-US', {
    timeZone: 'UTC', month: 'short', day: 'numeric'
  });
}

function mondayOf(s) {
  const d = new Date(s + 'T12:00:00Z');
  const dow = d.getUTCDay(); // 0=Sun..6=Sat
  const diff = dow === 0 ? -6 : 1 - dow;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().slice(0, 10);
}

function r(x, d = 0) {
  return (+x || 0).toFixed(d);
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function getProgram() {
  const p = DATA?.program || {};
  return {
    phase: p.phase === 'maintenance' ? 'maintenance' : 'fat_loss',
    goals: { ...DEFAULT_PROGRAM.goals, ...(p.goals || {}) },
    activity_targets: { ...DEFAULT_PROGRAM.activity_targets, ...(p.activity_targets || {}) },
    scans: Array.isArray(p.scans) ? p.scans : []
  };
}

function getDayType(day) {
  const raw = (day?.day_type || day?.type || '').toLowerCase().trim();
  if (raw === 'lift') return 'lifting';
  if (raw === 'lifting' || raw === 'rest' || raw === 'golf' || raw === 'hard') return raw;
  return raw || 'rest';
}

function getDayTypeLabel(dt) {
  const map = { rest: 'Rest', lifting: 'Lifting', golf: 'Golf', hard: 'Hard' };
  return map[dt] || (dt ? dt[0].toUpperCase() + dt.slice(1) : 'Rest');
}

function getKcalTarget(day) {
  const T = DATA.targets;
  const dt = getDayType(day);
  return (dt && T.kcal_by_day_type?.[dt]) || T.kcal;
}

function totals(day) {
  const t = { kcal: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, n: {} };
  (day?.meals || []).forEach(m => (m.items || []).forEach(i => {
    ['kcal', 'protein', 'carbs', 'fat', 'fiber'].forEach(k => { t[k] += +i[k] || 0; });
    for (const [k, v] of Object.entries(i.nutrients || {})) {
      t.n[k] = (t.n[k] || 0) + (+v || 0);
    }
  }));
  return t;
}

function hasMeals(day) {
  return !!(day && Array.isArray(day.meals) && day.meals.some(m => (m.items || []).length > 0));
}

function dayZone2Min(day) {
  if (!day) return 0;
  if (typeof day.zone2Minutes === 'number') return day.zone2Minutes;
  return (day.workouts || []).reduce((a, w) => a + (+w.zone2Min || 0), 0);
}

function color(p, limit) {
  if (limit) return p > 100 ? 'var(--blu)' : p >= 90 ? 'var(--amb)' : 'var(--grn)';
  return p < 50 ? 'var(--red)' : p < 90 ? 'var(--amb)' : p <= 150 ? 'var(--grn)' : 'var(--blu)';
}

function bar(label, val, tgt, unit, limit, col, rightOverride) {
  const p = tgt ? (val / tgt) * 100 : 0;
  const rightText = rightOverride != null
    ? rightOverride
    : r(val, val < 10 && val > 0 ? 1 : 0) + ' / ' + tgt + ' ' + unit + ' · <b>' + r(p) + '%</b>';
  return '<div class="bar">' +
    '<div class="bl"><span class="bl-left">' + label + '</span><span class="bl-right">' + rightText + '</span></div>' +
    '<div class="bt"><div class="bf" style="width:' + Math.min(Math.max(p, 0), 100) + '%;background:' + (col || color(p, limit)) + '"></div></div>' +
    '</div>';
}

function phasePillHtml(prog) {
  const isMaint = prog.phase === 'maintenance';
  return '<span class="pill ' + (isMaint ? 'pill-maint' : 'pill-phase') + '">' +
    (isMaint ? 'Maintenance' : 'Fat Loss') + '</span>';
}

function ringSvg(v, t, mode) {
  const R = 50, C = 2 * Math.PI * R;
  const p = Math.min(Math.max(v / (t || 1), 0), 1);
  const lo = t - 100, hi = t + 100;
  const inBand = v >= lo && v <= hi;
  const over = v > hi;
  const stroke = over ? 'var(--blu)' : inBand ? 'var(--grn)' : 'var(--acc)';
  const rem = t - v;
  const centerTop = mode === 'remaining' ? r(Math.abs(rem)) : r(v);
  const centerSub = mode === 'remaining'
    ? (rem >= 0 ? 'kcal left' : 'kcal over')
    : ('of ' + t + ' kcal');
  return '<svg width="124" height="124" viewBox="0 0 124 124">' +
    '<circle cx="62" cy="62" r="' + R + '" fill="none" stroke="var(--tr)" stroke-width="11"/>' +
    '<circle cx="62" cy="62" r="' + R + '" fill="none" stroke="' + stroke + '" stroke-width="11" stroke-linecap="round" stroke-dasharray="' + (C * p) + ' ' + C + '" transform="rotate(-90 62 62)"/>' +
    '<text x="62" y="59" text-anchor="middle" font-size="22" font-weight="700" fill="currentColor">' + centerTop + '</text>' +
    '<text x="62" y="77" text-anchor="middle" font-size="11.5" fill="var(--mu)">' + centerSub + '</text>' +
    '</svg>';
}

function miniRingSvg(val, target, col, labelTop, labelSub) {
  const R = 26, C = 2 * Math.PI * R;
  const p = Math.min(Math.max(val / (target || 1), 0), 1);
  return '<svg width="66" height="66" viewBox="0 0 66 66">' +
    '<circle cx="33" cy="33" r="' + R + '" fill="none" stroke="var(--tr)" stroke-width="6.5"/>' +
    '<circle cx="33" cy="33" r="' + R + '" fill="none" stroke="' + col + '" stroke-width="6.5" stroke-linecap="round" stroke-dasharray="' + (C * p) + ' ' + C + '" transform="rotate(-90 33 33)"/>' +
    '<text x="33" y="33" text-anchor="middle" font-size="13" font-weight="700" fill="currentColor">' + labelTop + '</text>' +
    '<text x="33" y="45" text-anchor="middle" font-size="9" fill="var(--mu)">' + labelSub + '</text>' +
    '</svg>';
}

// ---------- TOP BAR ----------
function renderTopbar() {
  const tb = document.getElementById('topbar');
  const prog = getProgram();
  if (activeTab === 'today') {
    const day = DATA.days[cur];
    const isToday = cur === todayStr();
    const dtLabel = day ? getDayTypeLabel(getDayType(day)) : '';
    tb.innerHTML =
      '<div class="dt">' +
        '<button id="prev" aria-label="Previous day">‹</button>' +
        '<div class="dt-mid">' +
          '<b>' + fmtDate(cur) + '</b>' +
          '<small>' +
            (isToday ? 'Today · ' : '<a href="#" id="jumpToday" style="color:var(--acc);text-decoration:none;font-weight:600">Today</a> · ') +
            cur +
            (dtLabel ? ' · <span class="pill pill-mu">' + esc(dtLabel) + '</span>' : '') +
            ' ' + phasePillHtml(prog) +
          '</small>' +
        '</div>' +
        '<button id="next" aria-label="Next day">›</button>' +
      '</div>';
    document.getElementById('prev').onclick = () => { cur = shift(cur, -1); render(); };
    document.getElementById('next').onclick = () => { cur = shift(cur, 1); render(); };
    const jt = document.getElementById('jumpToday');
    if (jt) jt.onclick = e => { e.preventDefault(); cur = todayStr(); render(); };
  } else {
    const titles = { progress: 'Progress', body: 'Body Composition', workouts: 'Workouts', learn: 'Learn & Insights' };
    tb.innerHTML =
      '<div class="hdr-row">' +
        '<span class="hdr-title">' + titles[activeTab] + '</span>' +
        phasePillHtml(prog) +
      '</div>';
  }
}

// ---------- TAB 1: TODAY ----------
function renderToday() {
  const T = DATA.targets;
  const day = DATA.days[cur];
  const t = totals(day);
  const kt = getKcalTarget(day);
  const kLo = kt - 100, kHi = kt + 100;
  const kcalMet = t.kcal >= kLo && t.kcal <= kHi;
  const rem = kt - t.kcal;

  const pRange = T.protein_range || [165, 185];
  const pLo = pRange[0], pHi = pRange[1];
  const pMet = t.protein >= pLo && t.protein <= pHi;
  const fTarget = T.fiber || 35;
  const fMet = t.fiber >= fTarget;
  const fatLimit = T.fat || 75;
  const fatMet = t.fat > 0 && t.fat <= fatLimit;

  let h = '';

  if (day?.estimate || day?.notes) {
    h += '<div class="card">' +
      (day.estimate ? '<span class="badge">ESTIMATES</span> ' : '') +
      '<span class="mu">' + esc(day.notes) + '</span></div>';
  }

  // Calorie card with Consumed / Remaining toggle
  h += '<div class="card">' +
    '<div class="card-hdr">' +
      '<h2>Calories ' + (kcalMet ? '<span class="met-tag">✓ Target met</span>' : '') + '</h2>' +
      '<div class="seg">' +
        '<button data-mode="consumed" class="' + (displayMode === 'consumed' ? 'active' : '') + '">Consumed</button>' +
        '<button data-mode="remaining" class="' + (displayMode === 'remaining' ? 'active' : '') + '">Remaining</button>' +
      '</div>' +
    '</div>' +
    '<div class="ring">' +
      ringSvg(t.kcal, kt, displayMode) +
      '<div style="flex:1;min-width:0">' +
        '<div class="big">' + (displayMode === 'consumed' ? r(Math.abs(rem)) : r(t.kcal)) + '</div>' +
        '<div class="mu">' + (displayMode === 'consumed' ? (rem >= 0 ? 'kcal remaining' : 'kcal over target') : 'kcal consumed') + '</div>' +
        '<div class="mu" style="margin-top:6px">Band: <b>' + kLo + '–' + kHi + '</b> kcal</div>' +
        '<div class="mu">Rest ' + T.kcal_by_day_type?.rest + ' · Lift ' + T.kcal_by_day_type?.lifting + ' · Hard ' + T.kcal_by_day_type?.hard + '</div>' +
      '</div>' +
    '</div>';

  // Quick daily activity / weight strip
  const chips = [];
  if (day?.weight_lb != null) chips.push('<span class="pill pill-blu">⚖️ ' + r(day.weight_lb, 1) + ' lb</span>');
  if (day?.steps != null) chips.push('<span class="pill pill-mu">👟 ' + Number(day.steps).toLocaleString() + ' steps</span>');
  const z2 = dayZone2Min(day);
  if (z2 > 0) chips.push('<span class="pill pill-ok">💓 ' + r(z2) + 'm Zone 2</span>');
  if (day?.activeCalories != null || day?.active_kcal != null) {
    chips.push('<span class="pill pill-mu">🔥 ' + r(day.activeCalories ?? day.active_kcal) + ' active kcal</span>');
  }
  if ((day?.workouts || []).length) {
    chips.push('<span class="pill pill-ok">🏋️ ' + day.workouts.length + ' workout' + (day.workouts.length > 1 ? 's' : '') + '</span>');
  }
  if (chips.length) h += '<div class="strip">' + chips.join('') + '</div>';
  h += '</div>';

  // Macros card with Target Ranges & Consumed/Remaining display
  const mk = t.protein * 4 + t.carbs * 4 + t.fat * 9 || 1;
  const macroRight = (val, tgt, unit, rangeText, isLimit) => {
    if (displayMode === 'remaining') {
      const diff = tgt - val;
      if (isLimit) return diff >= 0 ? '<b>' + r(diff) + ' ' + unit + '</b> left (≤' + tgt + ')' : '<b>' + r(Math.abs(diff)) + ' ' + unit + '</b> over';
      return diff > 0 ? '<b>' + r(diff, diff < 10 ? 1 : 0) + ' ' + unit + '</b> to ' + rangeText : '<b>✓ Reached</b> (' + r(val, val < 10 ? 1 : 0) + ' ' + unit + ')';
    }
    return r(val, val < 10 && val > 0 ? 1 : 0) + ' / ' + rangeText + ' ' + unit + ' · <b>' + r(val / tgt * 100) + '%</b>';
  };

  h += '<div class="card"><h2>Macros &amp; Ranges</h2>' +
    bar(
      'Protein <span class="mu">' + r(t.protein * 4 / mk * 100) + '% kcal</span>' + (pMet ? ' <span class="met-tag">✓ Target met</span>' : ''),
      t.protein, T.protein, 'g', false, '#9b59b6',
      macroRight(t.protein, pLo, 'g', pLo + '–' + pHi, false)
    ) +
    bar(
      'Fiber <span class="mu">≥' + fTarget + ' g</span>' + (fMet ? ' <span class="met-tag">✓ Target met</span>' : ''),
      t.fiber, fTarget, 'g', false, fMet ? 'var(--grn)' : null,
      macroRight(t.fiber, fTarget, 'g', '≥' + fTarget, false)
    ) +
    bar(
      'Fat <span class="mu">' + r(t.fat * 9 / mk * 100) + '% kcal · ≤' + fatLimit + ' g</span>' + (fatMet ? ' <span class="met-tag">✓ Target met</span>' : ''),
      t.fat, fatLimit, 'g', true, t.fat > fatLimit ? 'var(--blu)' : '#e67e22',
      macroRight(t.fat, fatLimit, 'g', '≤' + fatLimit, true)
    ) +
    bar(
      'Carbs <span class="mu">' + r(t.carbs * 4 / mk * 100) + '% kcal</span>',
      t.carbs, T.carbs, 'g', false, '#eab308',
      macroRight(t.carbs, T.carbs, 'g', String(T.carbs), false)
    ) +
    '</div>';

  // Meals card
  h += '<div class="card"><h2>Meals</h2>' +
    ((day?.meals || []).map(m => {
      const mt = totals({ meals: [m] });
      return '<details><summary><span><b>' + esc(m.time) + '</b> ' + esc(m.name) + '</span><span>' + r(mt.kcal) + ' kcal · ' + r(mt.protein) + ' g P</span></summary>' +
        (m.note ? '<div class="mu" style="padding:2px 0 4px 10px">' + esc(m.note) + '</div>' : '') +
        (m.items || []).map(i =>
          '<div class="it"><span>' + esc(i.food) + (i.qty ? ' <span class="mu">(' + esc(i.qty) + ')</span>' : '') + '</span>' +
          '<span>' + r(i.kcal) + ' kcal · P' + r(i.protein) + ' C' + r(i.carbs) + ' F' + r(i.fat) + '</span></div>'
        ).join('') +
        '</details>';
    }).join('') || '<span class="mu">Nothing logged yet for this date.</span>') +
    '</div>';

  // Gaps & Flags + Nutrients
  const flags = [];
  let nb = '';
  for (const [k, m] of Object.entries(T.nutrients || {})) {
    const v = t.n[k] || 0;
    const p = m.target ? (v / m.target * 100) : 0;
    nb += bar(m.label + (m.limit ? ' <span class="mu">(limit)</span>' : ''), v, m.target, m.unit, m.limit);
    if (m.limit && p > 100) flags.push('🔵 Over: ' + m.label + ' ' + r(p) + '%');
    else if (!m.limit && p < 50) flags.push('🔴 Low: ' + m.label + ' ' + r(p) + '%');
    else if (!m.limit && p < 90) flags.push('🟠 Short: ' + m.label + ' ' + r(p) + '%');
  }
  const pp = t.protein / T.protein * 100;
  const fp = t.fiber / fTarget * 100;
  if (pp < 90) flags.unshift((pp < 50 ? '🔴' : '🟠') + ' Protein ' + r(t.protein) + ' g (' + r(pp) + '%) — need ' + r(T.protein - t.protein) + ' g');
  if (fp < 90) flags.unshift((fp < 50 ? '🔴' : '🟠') + ' Fiber ' + r(t.fiber, 1) + ' g (' + r(fp) + '%)');

  h += '<div class="card"><h2>Gaps &amp; Flags</h2>' +
    (day ? (flags.map(f => '<div class="flag">' + f + '</div>').join('') || '<div class="flag">✅ All on track</div>') : '<span class="mu">No data</span>') +
    '</div>';

  h += '<div class="card"><details open><summary><h2 style="margin:0">Nutrients (' + Object.keys(T.nutrients || {}).length + ')</h2><span class="mu">Tap to toggle</span></summary><div style="margin-top:8px">' + nb + '</div></details></div>';

  return h;
}

// ---------- TAB 2: PROGRESS ----------
function getAllWeightPoints() {
  return Object.keys(DATA.days || {})
    .sort()
    .filter(d => DATA.days[d]?.weight_lb != null && !isNaN(+DATA.days[d].weight_lb))
    .map(d => ({ d, w: +DATA.days[d].weight_lb }));
}

function computeRolling7d(allPts) {
  return allPts.map(pt => {
    const start = shift(pt.d, -6);
    const win = allPts.filter(x => x.d >= start && x.d <= pt.d);
    const avg = win.reduce((a, x) => a + x.w, 0) / win.length;
    return { d: pt.d, w: pt.w, avg };
  });
}

function renderWeightChart(rangeDays) {
  const prog = getProgram();
  const allPts = getAllWeightPoints();
  if (!allPts.length) return '<p class="mu">No weight entries logged yet.</p>';
  const rolled = computeRolling7d(allPts);
  const cutoff = shift(todayStr(), -(rangeDays - 1));
  let pts = rolled.filter(p => p.d >= cutoff);
  if (pts.length < 2) pts = rolled; // fall back to all if range has <2 weigh-ins

  const allVals = pts.flatMap(p => [p.w, p.avg]);
  const band = prog.goals.maintenance_band_lb || 2.5;
  const maintCenter = pts[pts.length - 1].avg;
  const showMaint = prog.phase === 'maintenance';
  if (showMaint) {
    allVals.push(maintCenter - band, maintCenter + band);
  }
  const mn = Math.min(...allVals) - 0.8;
  const mx = Math.max(...allVals) + 0.8;
  const W = 340, H = 136, padL = 34, padR = 10, padT = 10, padB = 22;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const t0 = new Date(pts[0].d + 'T12:00:00Z').getTime();
  const t1 = new Date(pts[pts.length - 1].d + 'T12:00:00Z').getTime();
  const span = Math.max(t1 - t0, 86400000);
  const x = d => padL + ((new Date(d + 'T12:00:00Z').getTime() - t0) / span) * plotW;
  const y = w => padT + (1 - (w - mn) / (mx - mn || 1)) * plotH;

  const yTicks = [mx - 0.4, (mx + mn) / 2, mn + 0.4];
  const grid = yTicks.map(v =>
    '<line x1="' + padL + '" x2="' + (W - padR) + '" y1="' + r(y(v), 1) + '" y2="' + r(y(v), 1) + '" stroke="var(--tr)" stroke-dasharray="3 3"/>' +
    '<text x="' + (padL - 4) + '" y="' + r(y(v) + 3, 1) + '" text-anchor="end" font-size="9.5" fill="var(--mu)">' + r(v, 1) + '</text>'
  ).join('');

  const maintRect = showMaint
    ? '<rect x="' + padL + '" y="' + r(y(maintCenter + band), 1) + '" width="' + plotW + '" height="' + r(y(maintCenter - band) - y(maintCenter + band), 1) + '" fill="var(--grn)" opacity="0.14"/>'
    : '';

  const rawLine = pts.map(p => r(x(p.d), 1) + ',' + r(y(p.w), 1)).join(' ');
  const avgLine = pts.map(p => r(x(p.d), 1) + ',' + r(y(p.avg), 1)).join(' ');
  const dots = pts.map(p => '<circle cx="' + r(x(p.d), 1) + '" cy="' + r(y(p.w), 1) + '" r="3" fill="var(--blu)" opacity="0.65"/>').join('');

  const first = pts[0], last = pts[pts.length - 1];
  const delta = last.avg - first.avg;
  const sign = delta > 0 ? '+' : '';

  return '<div class="kpi-grid" style="margin-bottom:10px">' +
      '<div class="kpi"><div class="k-lbl">Latest Scale</div><div class="k-val">' + r(last.w, 1) + ' lb</div><div class="k-sub">' + fmtShortDate(last.d) + '</div></div>' +
      '<div class="kpi"><div class="k-lbl">7-Day Rolling Avg</div><div class="k-val">' + r(last.avg, 1) + ' lb</div><div class="k-sub">' + sign + r(delta, 1) + ' lb since ' + fmtShortDate(first.d) + '</div></div>' +
    '</div>' +
    '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%">' +
      grid + maintRect +
      '<polyline fill="none" stroke="var(--blu)" stroke-width="1.3" opacity="0.38" points="' + rawLine + '"/>' +
      dots +
      '<polyline fill="none" stroke="var(--acc)" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" points="' + avgLine + '"/>' +
      '<text x="' + padL + '" y="' + (H - 4) + '" font-size="9.5" fill="var(--mu)">' + fmtShortDate(first.d) + '</text>' +
      '<text x="' + (W - padR) + '" y="' + (H - 4) + '" text-anchor="end" font-size="9.5" fill="var(--mu)">' + fmtShortDate(last.d) + '</text>' +
    '</svg>' +
    '<div class="legend">' +
      '<span><i style="background:var(--blu);opacity:.7"></i>Daily scale</span>' +
      '<span><i style="background:var(--acc)"></i>7-day rolling avg</span>' +
      (showMaint ? '<span><i style="background:var(--grn);opacity:.4"></i>±' + band + ' lb maintenance band</span>' : '') +
    '</div>';
}

function renderWeeklyAveragesTable(rangeDays) {
  const cutoff = shift(todayStr(), -(rangeDays - 1));
  const dates = Object.keys(DATA.days || {}).sort().filter(d => d >= cutoff);
  const byWeek = new Map();
  for (const d of dates) {
    const wk = mondayOf(d);
    if (!byWeek.has(wk)) byWeek.set(wk, { wk, weights: [], loggedDays: 0 });
    const b = byWeek.get(wk);
    const day = DATA.days[d];
    if (hasMeals(day)) b.loggedDays++;
    if (day?.weight_lb != null && !isNaN(+day.weight_lb)) b.weights.push(+day.weight_lb);
  }
  const weeks = [...byWeek.values()].sort((a, b) => a.wk.localeCompare(b.wk));
  if (!weeks.length) return '<p class="mu">No weeks in selected range.</p>';

  const rows = [];
  let prevAvg = null;
  for (const w of weeks) {
    const avgW = w.weights.length ? w.weights.reduce((a, x) => a + x, 0) / w.weights.length : null;
    const chg = (avgW != null && prevAvg != null) ? (avgW - prevAvg) : null;
    if (avgW != null) prevAvg = avgW;
    rows.push({ ...w, avgW, chg });
  }
  rows.reverse(); // newest first

  return '<table class="tbl"><thead><tr><th>Week</th><th class="num">Avg Wt</th><th class="num">Weekly Δ</th><th class="num">Logged</th></tr></thead><tbody>' +
    rows.map(rw => {
      const endD = shift(rw.wk, 6);
      const label = fmtShortDate(rw.wk) + '–' + fmtShortDate(endD).replace(/^[A-Za-z]+ /, '');
      const chgStr = rw.chg == null ? '—' : ((rw.chg > 0 ? '+' : '') + r(rw.chg, 1) + ' lb');
      const chgCol = rw.chg == null ? 'var(--mu)' : (rw.chg <= -0.3 ? 'var(--grn)' : rw.chg >= 0.5 ? 'var(--amb)' : 'var(--tx)');
      return '<tr>' +
        '<td>' + label + '</td>' +
        '<td class="num">' + (rw.avgW != null ? '<b>' + r(rw.avgW, 1) + '</b> lb' : '<span class="mu">—</span>') + '</td>' +
        '<td class="num" style="color:' + chgCol + '">' + chgStr + '</td>' +
        '<td class="num">' + rw.loggedDays + 'd' + (rw.weights.length ? ' · ' + rw.weights.length + 'w' : '') + '</td>' +
      '</tr>';
    }).join('') +
    '</tbody></table>';
}

function renderProgress() {
  const T = DATA.targets;
  const endDate = todayStr();
  const cutoff = shift(endDate, -(progressRange - 1));
  const rangeDates = Object.keys(DATA.days || {}).sort().filter(d => d >= cutoff && d <= endDate);
  const logged = rangeDates.map(d => ({ d, day: DATA.days[d], t: totals(DATA.days[d]) })).filter(x => hasMeals(x.day));

  const avg = fn => logged.length ? logged.reduce((a, x) => a + fn(x), 0) / logged.length : 0;
  const pLo = (T.protein_range || [165, 185])[0];
  const fTarget = T.fiber || 35;
  const kcalHits = logged.filter(x => {
    const kt = getKcalTarget(x.day);
    return x.t.kcal >= kt - 100 && x.t.kcal <= kt + 100;
  }).length;
  const pHits = logged.filter(x => x.t.protein >= pLo).length;
  const fHits = logged.filter(x => x.t.fiber >= fTarget).length;

  // Bar charts for last 7 or 14 days (clean on iPhone)
  const barN = progressRange === 14 ? 14 : 7;
  const wk = [...Array(barN)].map((_, i) => shift(cur, i - (barN - 1)));
  const wt = wk.map(d => ({ d, t: totals(DATA.days[d]), has: hasMeals(DATA.days[d]) }));
  const maxK = Math.max(T.kcal * 1.2, ...wt.map(x => x.t.kcal));
  const maxP = Math.max(T.protein * 1.2, ...wt.map(x => x.t.protein));
  const maxF = Math.max(fTarget * 1.25, ...wt.map(x => x.t.fiber));

  const ch = (f, max, tg, col) =>
    '<div class="chart">' +
      wt.map(x => '<div class="col"><span>' + (x.has && barN <= 7 ? r(f(x.t)) : '') + '</span>' +
        '<i style="height:' + (f(x.t) / (max || 1) * 84) + '%;background:' + col + '"></i>' +
        '<span>' + x.d.slice(8) + '</span></div>').join('') +
      '<div style="position:absolute;left:0;right:0;bottom:calc(' + (tg / (max || 1) * 84) + '% + 13px);border-top:1px dashed var(--mu)"></div>' +
    '</div>';

  // 14-day Alcohol chart (preserved)
  const dk = [...Array(14)].map((_, i) => shift(cur, i - 13)).map(d => ({ d, v: (totals(DATA.days[d]).n.alcohol_g || 0) / 14 }));
  const maxD = Math.max(3, ...dk.map(x => x.v));
  const wkD = dk.slice(7).reduce((a, x) => a + x.v, 0);
  const pwD = dk.slice(0, 7).reduce((a, x) => a + x.v, 0);

  return '<div class="card">' +
      '<div class="card-hdr">' +
        '<h2>Weight Trend</h2>' +
        '<div class="seg">' +
          [14, 30, 90].map(n => '<button data-range="' + n + '" class="' + (progressRange === n ? 'active' : '') + '">' + n + 'd</button>').join('') +
        '</div>' +
      '</div>' +
      renderWeightChart(progressRange) +
    '</div>' +

    '<div class="card"><h2>Weekly Averages (' + progressRange + 'd)</h2>' + renderWeeklyAveragesTable(progressRange) + '</div>' +

    '<div class="card">' +
      '<h2>Nutrition Adherence (' + progressRange + 'd · ' + logged.length + ' days)</h2>' +
      '<div class="kpi-grid" style="margin-bottom:10px">' +
        '<div class="kpi"><div class="k-lbl">Avg Calories</div><div class="k-val">' + r(avg(x => x.t.kcal)) + '</div><div class="k-sub">' + kcalHits + '/' + logged.length + ' in ±100 band</div></div>' +
        '<div class="kpi"><div class="k-lbl">Avg Protein</div><div class="k-val">' + r(avg(x => x.t.protein)) + ' g</div><div class="k-sub">' + pHits + '/' + logged.length + ' ≥' + pLo + ' g</div></div>' +
        '<div class="kpi"><div class="k-lbl">Avg Fiber</div><div class="k-val">' + r(avg(x => x.t.fiber), 1) + ' g</div><div class="k-sub">' + fHits + '/' + logged.length + ' ≥' + fTarget + ' g</div></div>' +
        '<div class="kpi"><div class="k-lbl">Avg Fat</div><div class="k-val">' + r(avg(x => x.t.fat)) + ' g</div><div class="k-sub">limit ≤' + T.fat + ' g</div></div>' +
      '</div>' +
      '<div class="mu">Last ' + barN + ' days — Calories (dashed = ' + T.kcal + ')</div>' +
      ch(t => t.kcal, maxK, T.kcal, 'var(--acc)') +
      '<div class="mu" style="margin-top:10px">Protein g (dashed = ' + T.protein + ')</div>' +
      ch(t => t.protein, maxP, T.protein, '#9b59b6') +
      '<div class="mu" style="margin-top:10px">Fiber g (dashed = ' + fTarget + ')</div>' +
      ch(t => t.fiber, maxF, fTarget, 'var(--blu)') +
    '</div>' +

    '<div class="card">' +
      '<h2>Alcohol (Standard Drinks)</h2>' +
      '<div class="mu">Last 14 days · dashed = 1 drink/day</div>' +
      '<div class="chart">' +
        dk.map(x => '<div class="col"><span>' + (x.v ? r(x.v, 1) : '') + '</span><i style="height:' + (x.v / maxD * 84) + '%;background:' + (x.v > 2 ? 'var(--blu)' : x.v > 1 ? 'var(--amb)' : 'var(--grn)') + '"></i><span>' + x.d.slice(8) + '</span></div>').join('') +
        '<div style="position:absolute;left:0;right:0;bottom:calc(' + (1 / maxD * 84) + '% + 13px);border-top:1px dashed var(--mu)"></div>' +
      '</div>' +
      '<p class="mu" style="margin-bottom:0">Last 7 days: <b>' + r(wkD, 1) + '</b> drinks (goal ≤7; guideline max 14) · prior 7 days: ' + r(pwD, 1) + '. One drink = 14 g alcohol.</p>' +
    '</div>';
}

// ---------- TAB 3: BODY ----------
function collectBodyEntries() {
  const prog = getProgram();
  const entries = [];
  const seen = new Set();

  for (const s of prog.scans) {
    if (!s || !s.date) continue;
    const key = s.date + '|' + (s.source || 'Scan');
    seen.add(key);
    entries.push({ ...s, source: s.source || 'Scan' });
  }

  for (const d of Object.keys(DATA.days || {}).sort()) {
    const day = DATA.days[d];
    if (day?.tanita) {
      const key = d + '|Tanita';
      if (!seen.has(key)) {
        seen.add(key);
        entries.push({
          date: d,
          source: 'Tanita',
          weight_lb: day.weight_lb ?? null,
          bf_pct: day.tanita.bf_pct ?? null,
          visceral_rating: day.tanita.visceral_rating ?? null,
          lean_lb: day.tanita.muscle_lb ?? null,
          water_pct: day.tanita.water_pct ?? null,
          waist_in: day.waist_in ?? null
        });
      }
    } else if (day?.waist_in != null) {
      entries.push({
        date: d,
        source: 'Waist',
        weight_lb: day.weight_lb ?? null,
        waist_in: day.waist_in
      });
    }
  }
  return entries.sort((a, b) => b.date.localeCompare(a.date));
}

function renderBody() {
  const prog = getProgram();
  const g = prog.goals;
  const entries = collectBodyEntries();
  const latestBy = src => entries.find(e => e.source.toLowerCase() === src.toLowerCase());
  const latestDexa = latestBy('DEXA');
  const latestEvolt = latestBy('Evolt');
  const latestTanita = latestBy('Tanita');
  const latestWaist = entries.find(e => e.waist_in != null);

  let h = '<div class="card">' +
    '<h2>Long-Term Body Goals</h2>' +
    '<div class="kpi-grid">' +
      '<div class="kpi"><div class="k-lbl">DEXA Body Fat</div><div class="k-val">' + g.dexa_bf_pct[0] + '–' + g.dexa_bf_pct[1] + '%</div><div class="k-sub">Maintainable athletic lean</div></div>' +
      '<div class="kpi"><div class="k-lbl">Visceral Fat</div><div class="k-val">&lt;' + g.visceral_cm2_max + ' cm²</div><div class="k-sub">Low metabolic risk</div></div>' +
      '<div class="kpi"><div class="k-lbl">Waist</div><div class="k-val">&lt;' + g.waist_in_max + ' in</div><div class="k-sub">' + (latestWaist ? 'Latest: ' + r(latestWaist.waist_in, 1) + ' in' : 'Weekly morning check') + '</div></div>' +
      '<div class="kpi"><div class="k-lbl">Target Weight</div><div class="k-val">' + g.target_weight_lb[0] + '–' + g.target_weight_lb[1] + ' lb</div><div class="k-sub">Pace: ' + g.weekly_loss_lb[0] + '–' + g.weekly_loss_lb[1] + ' lb/wk</div></div>' +
    '</div>' +
    '<p class="mu" style="margin:10px 0 0">DEXA is the gold-standard anchor. Home BIA (Tanita) and Evolt can differ from DEXA by several points, so compare each method to itself over time.</p>' +
  '</div>';

  // Latest Scan Cards
  h += '<div class="card"><h2>Latest Measurements</h2><div class="kpi-grid">';

  h += '<div class="kpi"><div class="k-lbl">DEXA Scan</div>' +
    (latestDexa
      ? '<div class="k-val">' + r(latestDexa.bf_pct, 1) + '% BF</div><div class="k-sub">' + fmtShortDate(latestDexa.date) + (latestDexa.visceral_cm2 != null ? ' · ' + r(latestDexa.visceral_cm2) + ' cm² visc' : '') + '</div>'
      : '<div class="k-val" style="font-size:15px;color:var(--mu)">Baseline pending</div><div class="k-sub">Schedule fasted AM scan</div>') +
    '</div>';

  h += '<div class="kpi"><div class="k-lbl">Evolt 360</div>' +
    (latestEvolt
      ? '<div class="k-val">' + r(latestEvolt.bf_pct, 1) + '% BF</div><div class="k-sub">' + fmtShortDate(latestEvolt.date) + ' · ' + r(latestEvolt.weight_lb, 1) + ' lb · ' + (latestEvolt.visceral_cm2 != null ? r(latestEvolt.visceral_cm2) + ' cm²' : 'lvl ' + latestEvolt.visceral_rating) + '</div>'
      : '<div class="k-val" style="font-size:15px;color:var(--mu)">None logged</div>') +
    '</div>';

  h += '<div class="kpi"><div class="k-lbl">Tanita BIA</div>' +
    (latestTanita
      ? '<div class="k-val">' + r(latestTanita.bf_pct, 1) + '% BF</div><div class="k-sub">' + fmtShortDate(latestTanita.date) + ' · ' + r(latestTanita.weight_lb, 1) + ' lb · visc ' + (latestTanita.visceral_rating ?? '—') + '</div>'
      : '<div class="k-val" style="font-size:15px;color:var(--mu)">None logged</div>') +
    '</div>';

  h += '<div class="kpi"><div class="k-lbl">Waist</div>' +
    (latestWaist
      ? '<div class="k-val">' + r(latestWaist.waist_in, 1) + ' in</div><div class="k-sub">' + fmtShortDate(latestWaist.date) + ' (' + esc(latestWaist.source) + ')</div>'
      : '<div class="k-val" style="font-size:15px;color:var(--mu)">None logged</div><div class="k-sub">Goal &lt;' + g.waist_in_max + ' in</div>') +
    '</div>';

  h += '</div></div>';

  // Full history
  h += '<div class="card"><h2>Scan &amp; Measurement History</h2>';
  if (!entries.length) {
    h += '<p class="mu">No body composition entries yet.</p>';
  } else {
    h += entries.map(e => {
      const bits = [];
      if (e.weight_lb != null) bits.push(r(e.weight_lb, 1) + ' lb');
      if (e.bf_pct != null) bits.push('<b>' + r(e.bf_pct, 1) + '% BF</b>');
      if (e.lean_lb != null) bits.push('Lean/Muscle ' + r(e.lean_lb, 1) + ' lb');
      if (e.visceral_cm2 != null) bits.push('Visceral ' + r(e.visceral_cm2) + ' cm²');
      if (e.visceral_rating != null) bits.push('Visc lvl ' + e.visceral_rating);
      if (e.waist_in != null) bits.push('Waist ' + r(e.waist_in, 1) + ' in');
      if (e.water_pct != null) bits.push('Water ' + r(e.water_pct, 1) + '%');
      const badgeCls = e.source === 'DEXA' ? 'pill-ok' : e.source === 'Evolt' ? 'pill-blu' : 'pill-mu';
      return '<div class="w-card">' +
        '<div class="w-top"><b>' + fmtDate(e.date) + '</b><span class="pill ' + badgeCls + '">' + esc(e.source) + '</span></div>' +
        '<div class="w-meta">' + bits.join(' · ') + '</div>' +
        (e.notes ? '<div class="mu" style="margin-top:4px">' + esc(e.notes) + '</div>' : '') +
      '</div>';
    }).join('');
  }
  h += '</div>';

  return h;
}

// ---------- TAB 4: WORKOUTS ----------
function workoutTypeMeta(type) {
  const map = {
    strength: ['Strength', 'pill-blu'],
    hiit: ['HIIT', 'pill-warn'],
    zone2: ['Zone 2', 'pill-ok'],
    walk: ['Walk', 'pill-mu'],
    mobility: ['Mobility', 'pill-mu'],
    hotel: ['Hotel', 'pill-blu'],
    other: ['Workout', 'pill-mu']
  };
  return map[type] || ['Workout', 'pill-mu'];
}

function renderWorkouts() {
  const prog = getProgram();
  const at = prog.activity_targets;
  const ref = workoutWeekRef || cur;
  const wkStart = mondayOf(ref);
  const wkDates = [...Array(7)].map((_, i) => shift(wkStart, i));
  const wkEnd = wkDates[6];

  let lifts = 0, hiit = 0, z2 = 0, stepsSum = 0, stepsDays = 0;
  for (const d of wkDates) {
    const day = DATA.days[d];
    if (!day) continue;
    z2 += dayZone2Min(day);
    if (typeof day.steps === 'number') { stepsSum += day.steps; stepsDays++; }
    for (const w of (day.workouts || [])) {
      if (w.type === 'strength') lifts++;
      if (w.type === 'hiit') hiit++;
    }
  }
  const avgSteps = stepsDays ? Math.round(stepsSum / stepsDays) : 0;
  const stepsLo = Array.isArray(at.dailyStepsTarget) ? at.dailyStepsTarget[0] : 8000;
  const stepsHi = Array.isArray(at.dailyStepsTarget) ? at.dailyStepsTarget[1] : 10000;

  let h = '<div class="card">' +
    '<div class="card-hdr">' +
      '<h2>Week: ' + fmtShortDate(wkStart) + ' – ' + fmtShortDate(wkEnd) + '</h2>' +
      '<div class="seg">' +
        '<button id="wkPrev">‹</button>' +
        '<button id="wkThis">Now</button>' +
        '<button id="wkNext">›</button>' +
      '</div>' +
    '</div>' +
    '<div class="kpi-grid">' +
      '<div class="kpi" style="display:flex;align-items:center;gap:10px">' +
        miniRingSvg(lifts, at.weeklyLiftsTarget, 'var(--blu)', lifts + '/' + at.weeklyLiftsTarget, 'lifts') +
        '<div><div class="k-lbl">Strength</div><div class="k-sub">Target ' + at.weeklyLiftsTarget + '/wk</div></div>' +
      '</div>' +
      '<div class="kpi" style="display:flex;align-items:center;gap:10px">' +
        miniRingSvg(hiit, at.weeklyHiitTarget, 'var(--amb)', hiit + '/' + at.weeklyHiitTarget, 'HIIT') +
        '<div><div class="k-lbl">HIIT</div><div class="k-sub">Target ' + at.weeklyHiitTarget + '/wk</div></div>' +
      '</div>' +
      '<div class="kpi" style="display:flex;align-items:center;gap:10px">' +
        miniRingSvg(z2, at.weeklyZone2MinTarget, 'var(--grn)', r(z2) + 'm', '/' + at.weeklyZone2MinTarget) +
        '<div><div class="k-lbl">Zone 2</div><div class="k-sub">115–130 bpm</div></div>' +
      '</div>' +
      '<div class="kpi" style="display:flex;align-items:center;gap:10px">' +
        miniRingSvg(avgSteps, stepsLo, 'var(--pur)', stepsDays ? r(avgSteps / 1000, 1) + 'k' : '—', 'avg') +
        '<div><div class="k-lbl">Daily Steps</div><div class="k-sub">' + (stepsLo / 1000) + 'k–' + (stepsHi / 1000) + 'k goal</div></div>' +
      '</div>' +
    '</div>' +
  '</div>';

  // Recent workouts (last 21 days from today or viewed week end)
  const allDates = Object.keys(DATA.days || {}).sort().reverse();
  const workoutDays = allDates.filter(d => (DATA.days[d]?.workouts || []).length > 0 || DATA.days[d]?.steps != null).slice(0, 14);

  h += '<div class="card"><h2>Recent Workout Log</h2>';
  if (!workoutDays.length) {
    h += '<p class="mu">No workouts logged yet. Fitness Coach will populate completed sessions here.</p>';
  } else {
    h += workoutDays.map(d => {
      const day = DATA.days[d];
      const ws = day.workouts || [];
      let block = '<div class="w-card"><div class="w-top"><b>' + fmtDate(d) + '</b>' +
        (day.steps != null ? '<span class="pill pill-mu">👟 ' + Number(day.steps).toLocaleString() + ' steps</span>' : '') +
        '</div>';
      for (const w of ws) {
        const [tLbl, tCls] = workoutTypeMeta(w.type);
        const meta = [];
        if (w.location) meta.push(esc(w.location));
        if (w.durationMin) meta.push(w.durationMin + ' min');
        if (w.activeCalories) meta.push(w.activeCalories + ' active kcal');
        if (w.distanceMi) meta.push(r(w.distanceMi, 2) + ' mi');
        if (w.avgHr) meta.push('HR ' + w.avgHr + (w.maxHr ? '/' + w.maxHr : '') + ' bpm');
        if (w.zone2Min) meta.push(w.zone2Min + 'm Zone 2');
        if (w.mobilityMin) meta.push(w.mobilityMin + 'm mobility');

        block += '<div style="margin-top:7px">' +
          '<div class="w-top"><span>' + esc(w.label || tLbl) + '</span>' +
          '<span style="display:flex;gap:4px">' +
            (w.coreDone ? '<span class="pill pill-ok">Core ✓</span>' : '') +
            '<span class="pill ' + tCls + '">' + tLbl + '</span>' +
          '</span></div>' +
          (meta.length ? '<div class="w-meta">' + meta.join(' · ') + '</div>' : '') +
          (w.notes ? '<div class="mu" style="margin-top:3px">' + esc(w.notes) + '</div>' : '');

        if (Array.isArray(w.lifts) && w.lifts.length) {
          block += '<details style="border-top:0;padding:4px 0 0"><summary class="mu" style="font-weight:600">Lifts (' + w.lifts.length + ' exercises) ▾</summary>' +
            w.lifts.map(l => {
              const setsStr = (l.sets || []).length
                ? l.sets.map(s => (s.reps ? s.reps + '×' : '') + (s.weight ? s.weight + 'lb' : 'BW')).join(', ')
                : (l.notes || 'completed');
              return '<div class="lift-row"><span>' + esc(l.exercise) + '</span><span>' + esc(setsStr) + '</span></div>';
            }).join('') +
            '</details>';
        }
        block += '</div>';
      }
      block += '</div>';
      return block;
    }).join('');
  }
  h += '</div>';
  return h;
}

// ---------- TAB 5: LEARN ----------
function renderLearn() {
  const T = DATA.targets;
  const allLoggedDates = Object.keys(DATA.days || {}).sort().filter(d => hasMeals(DATA.days[d]));
  const last7Dates = allLoggedDates.slice(-7);
  const last7 = last7Dates.map(d => ({ d, day: DATA.days[d], t: totals(DATA.days[d]) }));

  const helping = [];
  const hurting = [];

  if (last7.length) {
    const avgP = last7.reduce((a, x) => a + x.t.protein, 0) / last7.length;
    const avgFib = last7.reduce((a, x) => a + x.t.fiber, 0) / last7.length;
    const avgSod = last7.reduce((a, x) => a + (x.t.n.sodium_mg || 0), 0) / last7.length;
    const drinks7 = last7.reduce((a, x) => a + (x.t.n.alcohol_g || 0) / 14, 0);

    // Saturated fat: strictly ignore pre-2026-12-20 incomplete entries
    const satEligible = last7.filter(x => x.d >= SATFAT_CUTOFF);
    const avgSat = satEligible.length
      ? satEligible.reduce((a, x) => a + (x.t.n.satfat_g || 0), 0) / satEligible.length
      : null;

    // Steps
    const stepDays = last7.filter(x => typeof x.day.steps === 'number');
    const avgSteps = stepDays.length
      ? stepDays.reduce((a, x) => a + x.day.steps, 0) / stepDays.length
      : null;

    const pLo = (T.protein_range || [165, 185])[0];
    if (avgP >= pLo) helping.push('<b>Protein (' + r(avgP) + ' g/day)</b> — hitting your ' + pLo + '–185 g target protects leg & core muscle while losing fat.');
    else hurting.push('<b>Protein (' + r(avgP) + ' g/day)</b> — below your ' + pLo + ' g floor; add a lean protein anchor (whey, Greek yogurt, chicken, fish) to preserve muscle.');

    const fTgt = T.fiber || 35;
    if (avgFib >= fTgt) helping.push('<b>Fiber (' + r(avgFib, 1) + ' g/day)</b> — at or above 35 g, supporting LDL/ApoB clearance, satiety, and steady blood sugar.');
    else hurting.push('<b>Fiber (' + r(avgFib, 1) + ' g/day)</b> — short of 35 g; beans, berries, oats, chia/flax, and veggies help pull LDL and triglycerides down.');

    if (avgSat != null) {
      if (avgSat <= 20) helping.push('<b>Saturated fat (' + r(avgSat, 1) + ' g/day, ' + satEligible.length + 'd since Dec 20)</b> — inside the ≤20 g target, helping keep ApoB & LDL low.');
      else hurting.push('<b>Saturated fat (' + r(avgSat, 1) + ' g/day, ' + satEligible.length + 'd since Dec 20)</b> — over 20 g; watch coconut oil, butter, cheese, and fatty cuts to protect ApoB.');
    }

    if (avgSod <= 2300) helping.push('<b>Sodium (' + r(avgSod) + ' mg/day)</b> — within the 2,300 mg guideline, supporting blood pressure and steadier morning scale weights.');
    else hurting.push('<b>Sodium (' + r(avgSod) + ' mg/day)</b> — above 2,300 mg; high sodium bumps blood pressure and can add 2–3 lb of temporary water weight.');

    if (drinks7 <= 7) helping.push('<b>Alcohol (' + r(drinks7, 1) + ' drinks / 7d)</b> — inside your ≤7/wk goal, helping keep triglycerides and TG/HDL down.');
    else hurting.push('<b>Alcohol (' + r(drinks7, 1) + ' drinks / 7d)</b> — above 7/wk; alcohol pushes triglycerides up quickly and blunts fat loss.');

    if (avgSteps != null) {
      if (avgSteps >= 8000) helping.push('<b>Daily steps (' + Math.round(avgSteps).toLocaleString() + '/day)</b> — in the 8k–10k fat-loss sweet spot.');
      else hurting.push('<b>Daily steps (' + Math.round(avgSteps).toLocaleString() + '/day)</b> — under 8,000; airport and post-meal walks are easy wins.');
    }
  }

  // Weight trend context
  const rolled = computeRolling7d(getAllWeightPoints());
  let wtLine = '';
  if (rolled.length >= 2) {
    const latest = rolled[rolled.length - 1];
    const prior = rolled.filter(p => p.d <= shift(latest.d, -6)).slice(-1)[0] || rolled[0];
    const diff = latest.avg - prior.avg;
    wtLine = '<div class="mu" style="margin-top:8px">7-day weight trend: <b>' + r(latest.avg, 1) + ' lb</b> (' + (diff > 0 ? '+' : '') + r(diff, 1) + ' lb vs ' + fmtShortDate(prior.d) + ')</div>';
  }

  const lessons = [
    ['Protein (165–185 g) & Muscle Retention', 'In a calorie deficit, high protein signals your body to burn fat instead of leg and core muscle. It also has the highest thermic effect of food and keeps you fuller on long flight days. Aim for 35–45 g per meal.'],
    ['35 g Fiber & Cholesterol / Triglycerides', 'Soluble fiber (oats, beans, lentils, chia, apples, psyllium) binds bile acids in the gut so your liver pulls more LDL/ApoB out of your blood. It also slows carb absorption, helping pull A1c and triglycerides down.'],
    ['Saturated Fat (≤20 g) & ApoB', 'Saturated fat downregulates liver LDL receptors, raising ApoB particles even on a statin. Easy high-impact swaps: olive or avocado oil instead of coconut oil/butter, almond butter over peanut butter, and fish or poultry over fatty red meat.'],
    ['Alcohol, Refined Carbs & TG/HDL', 'Your liver turns excess alcohol and refined carbs straight into triglycerides. Keeping drinks ≤7/week, trimming white flour/sugar, and eating oily fish twice a week are the fastest levers to pull TG/HDL back under 2.0 (ideally <1.5).'],
    ['Sodium (≤2,300 mg), Blood Pressure & Scale Swings', 'Restaurant and airport meals often pack 1,500–2,500 mg of sodium in one sitting. High sodium raises blood pressure and makes you hold 2–4 lb of water overnight—that is water, not fat. Watch your 7-day rolling weight average instead of any single morning.'],
    ['Steps (8k–10k), Zone 2 & Sustainable Fat Loss', 'Daily walking (NEAT) and 150 min/wk of Zone 2 cardio (115–130 bpm) burn meaningful calories and boost insulin sensitivity without beating up your joints or recovery from EOS lifting.'],
    ['Travel, Sleep & Maintenance Mindset', 'Red-eyes, cockpit sitting, and short sleep spike cortisol and water retention. The goal is not perfection or chasing a shredded "Layer 3" look—it is staying inside your calorie/protein bands most days and holding a ±2.5 lb maintenance band once you reach 18–20% body fat.']
  ];

  return '<div class="card">' +
      '<h2>What Helps / What Hurts (Last ' + last7.length + ' Logged Days)</h2>' +
      (helping.length
        ? '<div class="mu" style="font-weight:700;color:var(--grn);margin-bottom:4px">WHAT&#39;S HELPING</div>' +
          helping.map(x => '<div class="ins-item"><span>✅</span><div>' + x + '</div></div>').join('')
        : '') +
      (hurting.length
        ? '<div class="mu" style="font-weight:700;color:var(--amb);margin:10px 0 4px">WATCH / IMPROVE</div>' +
          hurting.map(x => '<div class="ins-item"><span>⚠️</span><div>' + x + '</div></div>').join('')
        : '') +
      (!helping.length && !hurting.length ? '<p class="mu">Log meals to see weekly insights.</p>' : '') +
      wtLine +
    '</div>' +
    '<div class="card">' +
      '<h2>Nutrition &amp; Health Playbook</h2>' +
      lessons.map(([title, body], idx) =>
        '<details' + (idx === 0 ? ' open' : '') + '><summary><b>' + esc(title) + '</b><span class="mu">▾</span></summary>' +
        '<div class="learn-body">' + esc(body) + '</div></details>'
      ).join('') +
    '</div>';
}

// ---------- RENDER & EVENTS ----------
function render() {
  if (!DATA) return;
  renderTopbar();
  const app = document.getElementById('app');

  if (activeTab === 'today') app.innerHTML = renderToday();
  else if (activeTab === 'progress') app.innerHTML = renderProgress();
  else if (activeTab === 'body') app.innerHTML = renderBody();
  else if (activeTab === 'workouts') app.innerHTML = renderWorkouts();
  else if (activeTab === 'learn') app.innerHTML = renderLearn();

  // Wire tab-specific controls
  app.querySelectorAll('[data-mode]').forEach(btn => {
    btn.onclick = () => { displayMode = btn.dataset.mode; render(); };
  });
  app.querySelectorAll('[data-range]').forEach(btn => {
    btn.onclick = () => { progressRange = +btn.dataset.range; render(); };
  });
  const wp = document.getElementById('wkPrev');
  const wtBtn = document.getElementById('wkThis');
  const wn = document.getElementById('wkNext');
  if (wp) wp.onclick = () => { workoutWeekRef = shift(workoutWeekRef || cur, -7); render(); };
  if (wtBtn) wtBtn.onclick = () => { workoutWeekRef = todayStr(); render(); };
  if (wn) wn.onclick = () => { workoutWeekRef = shift(workoutWeekRef || cur, 7); render(); };

  // Update bottom tab bar active state
  document.querySelectorAll('#tabbar button').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === activeTab);
  });

  // Update URL cleanly (preserve ?d= compatibility)
  const params = new URLSearchParams();
  if (cur !== todayStr()) params.set('d', cur);
  if (activeTab !== 'today') params.set('tab', activeTab);
  const q = params.toString();
  history.replaceState(null, '', q ? ('?' + q) : location.pathname);
}

async function load() {
  try {
    const res = await fetch('data.json?t=' + Date.now(), { cache: 'no-store' });
    DATA = await res.json();
  } catch (e) {
    document.getElementById('app').innerHTML = '<div class="card"><p class="mu">Could not load data.json</p></div>';
    return;
  }
  document.getElementById('upd').textContent = 'Last updated: ' +
    (DATA.last_updated ? new Date(DATA.last_updated).toLocaleString('en-US', { timeZone: TZ }) + ' MST' : '—');
  render();
}

document.querySelectorAll('#tabbar button').forEach(btn => {
  btn.onclick = () => {
    activeTab = btn.dataset.tab;
    window.scrollTo({ top: 0, behavior: 'instant' });
    render();
  };
});

document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
load();
