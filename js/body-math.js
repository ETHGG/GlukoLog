/* ==========================================================================
   GlukoLog · Körper: reine Berechnungen (ohne DOM, getestet in tests/body.test.mjs)
   Übernommen aus IRONLOG und angepasst: Grenzen 30–350 kg und Umfänge bis 250 cm,
   Körperfett nach US-Navy, Grundumsatz mit deinem Alter. Alles nur beschreibend.
   Check-in-Format (meta „bodyWeights“, IRONLOG-kompatibel):
     { id, date, createdAt, kg?, m?: { neck, waist_r, waist_t, armL_r … }, note? }
   ========================================================================== */

import { addDays, clamp, dayIndex, isValidIso, isoTs, meanOf, parseNum, plural, str, todayIso, uid } from './utils.js';
import { MONTHS, MONTHS_SHORT, LIMITS } from './constants.js';
import { sessionEnergy, isWorkoutSession } from './training-math.js';

export const KCAL_PER_KG = 7700;
export const WEIGHT_MIN = LIMITS.weightKg[0];
export const WEIGHT_MAX = LIMITS.weightKg[1];
export const CM_MIN = LIMITS.circumferenceCm[0];
export const CM_MAX = LIMITS.circumferenceCm[1];

const fmtKg = (v, d = 1) => `${Number(v).toLocaleString('de-DE', { minimumFractionDigits: 0, maximumFractionDigits: d })} kg`;

/**
 * Umfänge: Hals ein Wert; Brust, Schultern, Taille, Hüfte, Oberarm, Unterarm, Oberschenkel, Unterschenkel entspannt (_r)
 * und angespannt (_t). Ältere Check-ins mit nur einem Taillen-/Hüftwert zählen als entspannt (waist → waist_r).
 * Arme und Beine wahlweise für beide Seiten zusammen oder links/rechts getrennt (L/R).
 */
export const BODY_SINGLE = [['neck', 'Hals']];
export const BODY_PAIRS = [['chest', 'Brust', false], ['shoulders', 'Schultern', false], ['waist', 'Taille', false], ['hip', 'Hüfte', false], ['arm', 'Oberarm', true], ['forearm', 'Unterarm', true], ['thigh', 'Oberschenkel', true], ['calf', 'Unterschenkel', true]];
const BODY_LEGACY = { waist: 'waist_r', hip: 'hip_r' };
const BODY_SIDED_KEY = new RegExp(`^(${BODY_PAIRS.filter((p) => p[2]).map((p) => p[0]).join('|')})[LR]_`);
export const hasSidedMeasures = (m) => Object.keys(m || {}).some((k) => BODY_SIDED_KEY.test(k));
export const BODY_KEYS = (() => {
  const out = BODY_SINGLE.map(([k, label]) => ({ key: k, label, short: label }));
  for (const [base, label, sided] of BODY_PAIRS) {
    for (const side of sided ? ['', 'L', 'R'] : ['']) {
      for (const [suf, state] of [['r', 'entspannt'], ['t', 'angespannt']]) {
        const sideTxt = side === 'L' ? ' links' : side === 'R' ? ' rechts' : '';
        out.push({ key: `${base}${side}_${suf}`, label: `${label}${sideTxt} ${state}`, short: `${label}${sideTxt}`, state, base, side });
      }
    }
  }
  return out;
})();
const BODY_KEY_SET = new Set(BODY_KEYS.map((f) => f.key));
export const bodyLabel = (key) => (key === 'kg' ? 'Gewicht' : (BODY_KEYS.find((f) => f.key === key) || { label: key }).label);

/** Check-in: Datum, optional Gewicht, optional Umfänge (cm), optional Notiz. Ohne einen einzigen Wert: null. Unbekannte Felder bleiben erhalten. */
export function normWeight(w) {
  if (!w || typeof w !== 'object' || !isValidIso(w.date)) return null;
  const out = { ...w, id: str(w.id) || uid('bw'), date: w.date, createdAt: Number.isFinite(Number(w.createdAt)) ? Number(w.createdAt) : isoTs(w.date) };
  delete out.kg; delete out.m; delete out.note;
  const kg = parseNum(w.kg);
  if (kg !== null && kg >= WEIGHT_MIN && kg <= WEIGHT_MAX) out.kg = Math.round(kg * 100) / 100;
  const m = {};
  if (w.m && typeof w.m === 'object') {
    for (const [k0, v] of Object.entries(w.m)) {
      const k = BODY_LEGACY[k0] && w.m[BODY_LEGACY[k0]] === undefined ? BODY_LEGACY[k0] : k0;
      if (!BODY_KEY_SET.has(k)) continue;
      const cm = parseNum(v);
      if (cm !== null && cm >= CM_MIN && cm <= CM_MAX) m[k] = Math.round(cm * 10) / 10;
    }
  }
  if (Object.keys(m).length) out.m = m;
  if (out.kg === undefined && !out.m) return null;
  const note = str(w.note).trim().slice(0, 80);
  if (note) out.note = note;
  return out;
}
export const kgList = (list) => list.filter((w) => w.kg !== undefined);

/** Letzter Wert eines Feldes vor einem Datum ('kg' oder Umfang-Schlüssel); null ohne Vorwert. */
export function prevBodyValue(list, date, key) {
  let hit = null;
  for (const c of list) {
    if (c.date >= date) break;
    const v = key === 'kg' ? c.kg : c.m && c.m[key];
    if (v !== undefined && v !== null) hit = v;
  }
  return hit;
}
/** Veränderung jedes Wertes eines Check-ins zum jeweils vorherigen Messwert desselben Feldes. */
export function checkinDeltas(list, checkin) {
  const out = {};
  if (checkin.kg !== undefined) {
    const p = prevBodyValue(list, checkin.date, 'kg');
    if (p !== null) out.kg = Math.round((checkin.kg - p) * 100) / 100;
  }
  for (const [k, v] of Object.entries(checkin.m || {})) {
    const p = prevBodyValue(list, checkin.date, k);
    if (p !== null) out[k] = Math.round((v - p) * 10) / 10;
  }
  return out;
}
/** Jüngster Stand je Feld: { key: { value, date, delta } } (delta zum Messwert davor). */
export function latestBodyValues(list) {
  const out = {};
  for (let i = list.length - 1; i >= 0; i--) {
    const c = list[i];
    const fields = { ...(c.kg !== undefined ? { kg: c.kg } : {}), ...(c.m || {}) };
    for (const [k, v] of Object.entries(fields)) {
      if (out[k]) continue;
      const p = prevBodyValue(list, c.date, k);
      out[k] = { value: v, date: c.date, delta: p === null ? null : Math.round((v - p) * (k === 'kg' ? 100 : 10)) / (k === 'kg' ? 100 : 10) };
    }
  }
  return out;
}
/**
 * Zwei Check-ins am selben Tag: der neuere ergänzt bzw. überschreibt nur die Felder, die er enthält
 * (morgens Gewicht, abends Maße → ein Check-in).
 */
export function mergeCheckins(older, newer) {
  return normWeight({
    ...older, ...newer,
    id: older.id, date: older.date, createdAt: Math.max(Number(older.createdAt) || 0, Number(newer.createdAt) || 0) || newer.createdAt,
    kg: newer.kg !== undefined ? newer.kg : older.kg,
    m: { ...(older.m || {}), ...(newer.m || {}) },
    note: newer.note || older.note
  });
}
/**
 * Nach Datum sortiert, je Datum ein Check-in. Mehrere Einträge am selben Tag (z. B. aus einer Sicherung
 * oder dem Health-Import) werden feldweise zusammengeführt – der zuletzt angelegte gewinnt je Feld, nichts geht verloren.
 */
export function normWeightList(list) {
  const byDate = new Map();
  const all = (Array.isArray(list) ? list : []).map(normWeight).filter(Boolean).sort((a, b) => a.createdAt - b.createdAt);
  for (const w of all) {
    const cur = byDate.get(w.date);
    byDate.set(w.date, cur ? (mergeCheckins(cur, w) || cur) : w);
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}
/** Gewicht, das an einem Tag galt: letzter Wert ≤ Tag; davor der erste erfasste Wert. Ohne Werte null. */
export function weightOn(all, date) {
  const list = kgList(all);
  if (!list.length) return null;
  let hit = null;
  for (const w of list) { if (w.date <= date) hit = w; else break; }
  return (hit || list[0]).kg;
}
/** Steigung der Ausgleichsgeraden (y je Einheit x); null bei weniger als zwei verschiedenen x. */
export function linSlope(points) {
  if (points.length < 2) return null;
  const mx = meanOf(points.map((p) => p.x));
  const my = meanOf(points.map((p) => p.y));
  let num = 0;
  let den = 0;
  for (const p of points) { num += (p.x - mx) * (p.y - my); den += (p.x - mx) * (p.x - mx); }
  return den > 0 ? num / den : null;
}

/**
 * Kennzahlen: aktueller Wert, Ø der letzten 7 Tage, Ø der 7 Tage davor, Trend (kg/Woche über bis zu 28 Tage,
 * ab 3 Messungen über mind. 7 Tage) und Veränderung seit der ersten Messung im 28-Tage-Fenster.
 */
export function weightStats(all, today) {
  const list = kgList(all);
  if (!list.length) return null;
  const latest = list[list.length - 1];
  const inRange = (from, to) => list.filter((w) => w.date >= from && w.date <= to).map((w) => w.kg);
  const avg7 = meanOf(inRange(addDays(today, -6), today));
  const prev7 = meanOf(inRange(addDays(today, -13), addDays(today, -7)));
  const win = list.filter((w) => w.date >= addDays(today, -27) && w.date <= today);
  const span = win.length ? dayIndex(win[win.length - 1].date) - dayIndex(win[0].date) : 0;
  const slope = win.length >= 3 && span >= 7 ? linSlope(win.map((w) => ({ x: dayIndex(w.date), y: w.kg }))) : null;
  return {
    latest,
    avg7,
    prev7,
    weekDelta: avg7 !== null && prev7 !== null ? avg7 - prev7 : null,
    trendPerWeek: slope === null ? null : slope * 7,
    change28: win.length >= 2 ? win[win.length - 1].kg - win[0].kg : null,
    count28: win.length
  };
}

/* ---------- Gewichtsziele & Prognose -------------------------------------------------------
   Zielgewicht + Zwischenziele (meta „weightGoals“, auch im Backup).
   Trend:    Gewichts-Check-ins der letzten 28 Tage, exponentiell geglättet (10 % je Tag wie in John Walkers
             „The Hacker's Diet“), Rate = Steigung der Ausgleichsgeraden durch die geglätteten Werte.
   Prognose: vereinfachtes (linearisiertes) Modell nach Hall et al., Lancet 2011 – Grundlage des NIH Body Weight
             Planner. Bei gleichbleibender Ernährung lässt das Tempo nach, weil der Verbrauch mit dem Gewicht sinkt
             bzw. steigt (≈ 100 kJ je kg und Tag; 95 % einer Änderung nach ≈ 3 Jahren → Zeitkonstante ≈ 1 Jahr).
             Geeicht wird am gemessenen Trend: Er bildet die tatsächliche Energiebilanz ab, auch wenn
             Kalorien-Einträge fehlen. Die einfache lineare Hochrechnung wird zum Vergleich mitgeliefert.
   Ausgabe:  immer als Spanne (aus der Streuung der Messwerte), nie als Scheingenauigkeit.
   ------------------------------------------------------------------------------------------ */
export const WG = {
  windowDays: 28,          // Trendfenster
  minCheckins: 5,          // mindestens so viele Check-ins …
  minSpanDays: 10,         // … über mindestens so viele Tage
  keepPerDay: 0.9,         // Glättung: je Tag bleiben 90 % des alten Trendwerts (10 % Glättung)
  stallPerWeek: 0.1,       // darunter (kg/Woche) gilt der Trend als Stillstand
  tauDays: 365,            // Zeitkonstante, mit der das Tempo nachlässt (Hall et al. 2011)
  reachLimit: 0.95,        // Ziele jenseits von 95 % der erreichbaren Änderung: mit aktuellem Tempo nicht erreichbar
  kcalPerKg: 7700
};

/** Zielgewicht + Zwischenziele in sauberer Form. Fehlendes/Ungültiges fällt weg. */
export function normWeightGoals(g) {
  const src = g && typeof g === 'object' && !Array.isArray(g) ? g : {};
  const kgOf = (v) => { const n = parseNum(v); return n !== null && n >= WEIGHT_MIN && n <= WEIGHT_MAX ? Math.round(n * 10) / 10 : null; };
  const t = src.target && typeof src.target === 'object' ? src.target : null;
  const tKg = t ? kgOf(t.kg) : null;
  const target = tKg === null ? null : {
    kg: tKg,
    setAt: isValidIso(t.setAt) ? t.setAt : todayIso(),
    startKg: kgOf(t.startKg),
    startDate: isValidIso(t.startDate) ? t.startDate : null
  };
  const seenKg = new Set();
  const seenId = new Set();
  const milestones = [];
  for (const m of Array.isArray(src.milestones) ? src.milestones : []) {
    const kg = m && typeof m === 'object' ? kgOf(m.kg) : null;
    if (kg === null || seenKg.has(kg)) continue;
    let id = typeof m.id === 'string' && m.id && !seenId.has(m.id) ? m.id : uid('wg');
    seenKg.add(kg); seenId.add(id);
    milestones.push({ id, kg });
  }
  return { target, milestones };
}

/**
 * Neues bzw. geändertes Zielgewicht. Der Start (Gewicht + Datum) bestimmt Richtung und Fortschritt: Er bleibt
 * erhalten, solange das Ziel in dieselbe Richtung zeigt und noch nicht erreicht ist – sonst beginnt die
 * Zählung beim aktuellen Gewicht neu. kg = null löscht Ziel und Zwischenziele.
 */
export function withWeightTarget(goals, kg, weights, today) {
  const g = normWeightGoals(goals);
  if (kg === null) return { target: null, milestones: [] };
  const next = Math.round(kg * 10) / 10;
  const st = g.target ? weightGoalStatus(g, weights, today) : null;
  if (st && st.startKg !== null && !st.reached && Math.sign(next - st.startKg) === st.dir) {
    const kept = normWeightGoals({ target: { ...g.target, kg: next, startKg: st.startKg, startDate: st.startDate }, milestones: g.milestones });
    // Liegt das neue Ziel schon hinter dem bisherigen Weg (z. B. von „zunehmen auf 80“ bei 76 kg auf 74), wäre es mit
    // dem alten Start sofort „erreicht“ – dann beginnt die Zählung beim aktuellen Gewicht neu.
    if (!weightGoalStatus(kept, weights, today).reached) return kept;
  }
  const list = kgList(weights).filter((w) => w.date <= today);
  const latest = list.length ? list[list.length - 1] : null;
  return normWeightGoals({ target: { kg: next, setAt: today, startKg: latest ? latest.kg : null, startDate: today }, milestones: g.milestones });
}

/**
 * Stand der Ziele: Richtung (aus Start und Ziel), Fortschritt, alle Etappen in Reihenfolge des Wegs,
 * erreichte Etappen mit Datum (erster Check-in ab Start, der die Marke erreicht) und die nächste offene Etappe.
 */
export function weightGoalStatus(goals, weights, today) {
  const g = normWeightGoals(goals);
  const list = kgList(weights).filter((w) => w.date <= today);
  const latest = list.length ? list[list.length - 1] : null;
  const out = {
    hasTarget: Boolean(g.target), targetKg: g.target ? g.target.kg : null,
    currentKg: latest ? latest.kg : null, currentDate: latest ? latest.date : null,
    startKg: null, startDate: null, dir: 0, progress: null, doneKg: null, totalKg: null,
    steps: [], next: null, reached: false, reachedAt: null
  };
  if (!g.target) return out;
  const t = g.target;
  let startKg = t.startKg;
  let startDate = t.startDate || t.setAt;
  if (startKg === null) {                                   // Ziel wurde ohne Gewicht angelegt: der erste Check-in danach ist der Start
    const first = list.find((w) => w.date >= startDate);
    if (first) { startKg = first.kg; startDate = first.date; }
  }
  const targetStep = { id: 'target', kind: 'target', kg: t.kg, off: false, reachedAt: null, restKg: null };
  if (startKg === null) {
    out.steps = [targetStep];
    out.next = targetStep;
    return out;
  }
  const dir = t.kg < startKg ? -1 : 1;
  const after = list.filter((w) => w.date >= startDate);
  const reachedOn = (kg) => { const hit = after.find((w) => dir * (w.kg - kg) >= -1e-9); return hit ? hit.date : null; };
  const rest = (kg) => (latest ? Math.max(0, Math.round(dir * (kg - latest.kg) * 100) / 100) : null);
  const steps = g.milestones.map((m) => {
    const off = !(dir * (m.kg - startKg) > 1e-9 && dir * (t.kg - m.kg) > 1e-9);   // liegt nicht zwischen Start und Ziel
    return { id: m.id, kind: 'milestone', kg: m.kg, off, reachedAt: off ? null : reachedOn(m.kg), restKg: off ? null : rest(m.kg) };
  }).sort((a, b) => dir * (a.kg - b.kg));
  targetStep.reachedAt = reachedOn(t.kg);
  targetStep.restKg = rest(t.kg);
  steps.push(targetStep);
  const total = Math.abs(t.kg - startKg);
  const done = latest ? clamp(dir * (latest.kg - startKg), 0, total) : 0;
  out.startKg = startKg;
  out.startDate = startDate;
  out.dir = dir;
  out.steps = steps;
  out.reached = Boolean(targetStep.reachedAt);
  out.reachedAt = targetStep.reachedAt;
  out.next = out.reached ? null : steps.find((s) => !s.off && !s.reachedAt) || null;
  out.totalKg = total;
  out.doneKg = out.reached ? total : done;
  out.progress = total > 0 ? out.doneKg / total : 1;
  return out;
}

/** Ausgleichsgerade: Steigung, Achsenabschnitt und Standardfehler der Steigung (null bei weniger als 3 Punkten). */
export function linFit(points) {
  const n = points.length;
  if (n < 2) return null;
  const mx = meanOf(points.map((p) => p.x));
  const my = meanOf(points.map((p) => p.y));
  let sxx = 0;
  let sxy = 0;
  for (const p of points) { sxx += (p.x - mx) * (p.x - mx); sxy += (p.x - mx) * (p.y - my); }
  if (!(sxx > 0)) return null;
  const slope = sxy / sxx;
  const intercept = my - slope * mx;
  let sse = 0;
  for (const p of points) { const e = p.y - (intercept + slope * p.x); sse += e * e; }
  return { slope, intercept, se: n > 2 ? Math.sqrt(sse / (n - 2) / sxx) : null, n };
}

/**
 * Gewichtstrend der letzten 28 Tage. Erst glätten (exponentiell gleitender Mittelwert, zeitbewusst bei
 * unregelmäßigem Wiegen), dann die Rate per Ausgleichsgerade über die geglätteten Werte.
 * Der Mittelwert startet „eingeschwungen“ – sonst würde er der Entwicklung anfangs hinterherlaufen und die Rate
 * im kurzen Fenster zu klein ausfallen. trendKg ist das geglättete Gewicht am letzten Check-in ohne diesen Nachlauf.
 * Die Unsicherheit der Rate stammt aus der Streuung der ungeglätteten Messwerte (mindestens ±10 % bzw. ±0,03 kg/Woche).
 */
export function weightTrend(weights, today) {
  const from = addDays(today, -(WG.windowDays - 1));
  const pts = kgList(weights).filter((w) => w.date >= from && w.date <= today).map((w) => ({ date: w.date, x: dayIndex(w.date), y: w.kg }));
  const n = pts.length;
  const spanDays = n ? pts[n - 1].x - pts[0].x : 0;
  const out = { ok: false, n, spanDays, from, lastDate: n ? pts[n - 1].date : null, ratePerWeek: null, seRatePerWeek: null, trendKg: null, kcalPerDay: null, smoothed: [] };
  if (n < WG.minCheckins || spanDays < WG.minSpanDays) return out;
  const x0 = pts[0].x;
  const rawFit = linFit(pts.map((p) => ({ x: p.x - x0, y: p.y })));
  const step = spanDays / (n - 1);                          // mittlerer Abstand der Check-ins in Tagen
  const q = Math.pow(WG.keepPerDay, step);
  const lag = (step * q) / (1 - q);                         // Nachlauf des Mittelwerts in Tagen
  let t = (rawFit.intercept - rawFit.slope * step) - lag * rawFit.slope;
  // Der Mittelwert „gehört“ nicht zum Tag des Check-ins, sondern zu einem früheren Zeitpunkt – wie weit früher, hängt von
  // den Abständen ab. tx führt diesen Zeitpunkt mit (derselbe Mittelwert über die Tage). Auf einer Geraden liegt (tx, t)
  // dann bei jedem Wiege-Rhythmus exakt; vorher waren Rate und Prognose nach Wiegepausen verzerrt.
  let tx = -step - lag;
  let prevX = -step;
  const smoothed = [];
  for (const p of pts) {
    const x = p.x - x0;
    const keep = Math.pow(WG.keepPerDay, x - prevX);
    t = keep * t + (1 - keep) * p.y;
    tx = keep * tx + (1 - keep) * x;
    prevX = x;
    smoothed.push({ date: p.date, x: tx, at: x, y: t });
  }
  const fit = linFit(smoothed);
  const rate = fit.slope * 7;
  out.ok = true;
  out.smoothed = smoothed.map((s) => ({ date: s.date, kg: s.y + fit.slope * (s.at - s.x) }));
  out.ratePerWeek = rate;
  out.seRatePerWeek = Math.max(rawFit.se !== null ? rawFit.se * 7 : 0, Math.abs(rate) * 0.1, 0.03);
  out.trendKg = t + fit.slope * (prevX - tx);
  out.kcalPerDay = (rate / 7) * WG.kcalPerKg;
  return out;
}

/**
 * Tage bis zu einer Gewichtsänderung von distKg, wenn das Tempo heute kgPerDay beträgt und nach Hall et al. mit der
 * Zeitkonstante τ abklingt: Δ(t) = v·τ·(1 − e^(−t/τ)). Unendlich, wenn das Ziel jenseits des Plateaus liegt.
 */
export function hallDays(distKg, kgPerDay) {
  if (!(distKg > 0)) return 0;
  if (!(kgPerDay > 0)) return Infinity;
  const x = distKg / (kgPerDay * WG.tauDays);
  return x >= WG.reachLimit ? Infinity : -WG.tauDays * Math.log(1 - x);
}

/**
 * Prognose bis targetKg. status: 'ok' | 'few' (zu wenige Messungen) | 'stall' (unter 0,1 kg/Woche) |
 * 'wrong' (Trend geht vom Ziel weg) | 'plateau' (mit aktuellem Tempo nicht erreichbar).
 * days = { min, mid, max } ab heute (max kann unendlich sein), linearDays = einfache Hochrechnung zum Vergleich.
 */
export function weightForecast(trend, targetKg, today, dir = 0) {
  const out = { status: 'few', distKg: null, towardPerWeek: null, days: null, date: null, linearDays: null, plateauKg: null };
  if (!trend || !trend.ok || targetKg === null || targetKg === undefined) return out;
  const d = dir || (targetKg < trend.trendKg ? -1 : 1);
  const dist = d * (targetKg - trend.trendKg);
  const toward = d * trend.ratePerWeek;
  out.distKg = Math.max(0, dist);
  out.towardPerWeek = toward;
  if (dist <= 0) { out.status = 'ok'; out.days = { min: 0, mid: 0, max: 0 }; out.linearDays = 0; out.date = today; return out; }
  if (Math.abs(trend.ratePerWeek) < WG.stallPerWeek) { out.status = 'stall'; return out; }
  if (toward < 0) { out.status = 'wrong'; return out; }
  const mid = hallDays(dist, toward / 7);
  if (!Number.isFinite(mid)) {
    out.status = 'plateau';
    out.plateauKg = trend.trendKg + d * (toward / 7) * WG.tauDays;
    return out;
  }
  const since = Math.max(0, dayIndex(today) - dayIndex(trend.lastDate));     // der Trend endet am letzten Check-in
  const left = (v) => (Number.isFinite(v) ? Math.max(0, v - since) : Infinity);
  const slow = toward - trend.seRatePerWeek;
  out.status = 'ok';
  out.days = { min: left(hallDays(dist, (toward + trend.seRatePerWeek) / 7)), mid: left(mid), max: slow > 0 ? left(hallDays(dist, slow / 7)) : Infinity };
  out.linearDays = left(dist / (toward / 7));
  out.date = addDays(today, Math.round(out.days.mid));
  return out;
}

/** Spanne in Worten: „ca. 9–11 Wochen“, „ca. 7–9 Monate“, „mind. 12 Wochen“, „in den nächsten Tagen“. */
export function fmtForecastSpan(days) {
  if (!days) return '';
  if (days.mid < 4) return 'in den nächsten Tagen';
  const months = days.mid > 26 * 7;
  const unit = months ? 30.44 : 7;
  const name = (v) => (months ? (v === 1 ? 'Monat' : 'Monate') : (v === 1 ? 'Woche' : 'Wochen'));
  const lo = Math.max(1, Math.round(days.min / unit));
  if (!Number.isFinite(days.max)) return `mind. ${lo} ${name(lo)}`;
  const hi = Math.max(lo, Math.round(days.max / unit));
  return lo === hi ? `ca. ${lo} ${name(lo)}` : `ca. ${lo}–${hi} ${name(hi)}`;
}
/** Ungefähres Datum: nah „um den 28. Dez.“, fern „Mitte April 2027“. */
export function fmtApproxDate(iso, today) {
  if (!isValidIso(iso)) return '';
  const away = dayIndex(iso) - dayIndex(today);
  if (away < 4) return '';
  const [y, m, day] = iso.split('-').map(Number);
  const otherYear = y !== Number(today.slice(0, 4));
  if (away <= 56) return `um den ${day}. ${MONTHS_SHORT[m - 1]}${otherYear ? ` ${y}` : ''}`;
  return `${day <= 10 ? 'Anfang' : day <= 20 ? 'Mitte' : 'Ende'} ${MONTHS[m - 1]} ${y}`;
}
/** Rate mit Vorzeichen: „−0,45 kg/Woche“ */
export const fmtKgRate = (v) => `${v > 0.004 ? '+' : v < -0.004 ? '−' : '±'}${Math.abs(v).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kg/Woche`;
/** Kurzer und ausführlicher Hinweis, wenn es (noch) keine Prognose gibt. */
export function forecastHint(fc, trend) {
  switch (fc.status) {
    case 'few': return {
      short: trend && trend.n >= WG.minCheckins ? `Prognose ab ${WG.minSpanDays} Tagen` : `Prognose ab ${WG.minCheckins} Check-ins`,
      long: `Für eine Prognose braucht es mindestens ${WG.minCheckins} Gewichts-Check-ins über ${WG.minSpanDays} Tage. In den letzten ${WG.windowDays} Tagen: ${plural(trend ? trend.n : 0, 'Check-in', 'Check-ins')}${trend && trend.n > 1 ? ` über ${plural(trend.spanDays, 'Tag', 'Tage')}` : ''}.` };
    case 'stall': return {
      short: 'aktuell kein Fortschritt',
      long: `Aktuell kein Fortschritt Richtung Ziel – dein Gewicht ist über die letzten ${plural(trend.spanDays, 'Tag', 'Tage')} praktisch stabil (${fmtKgRate(trend.ratePerWeek)}).` };
    case 'wrong': return {
      short: 'Trend geht vom Ziel weg',
      long: `Aktuell kein Fortschritt Richtung Ziel – der Trend geht gerade in die andere Richtung (${fmtKgRate(trend.ratePerWeek)}).` };
    case 'plateau': return {
      short: 'Tempo reicht noch nicht',
      long: `Mit dem aktuellen Tempo (${fmtKgRate(trend.ratePerWeek)}) wird dieses Ziel voraussichtlich nicht erreicht: Das Tempo lässt mit der Zeit nach, die Kurve flacht bei etwa ${fmtKg(fc.plateauKg, 0)} ab.` };
    default: return { short: '', long: '' };
  }
}

/* ---------- Energiebilanz-Engine ---------------------------------------------------------
   Schätzt den realen Tagesverbrauch aus Gewichtstrend und gegessenen Kalorien und trennt ihn in
     Ruhe  = Grundumsatz + Alltagsbewegung + Verdauung (BMR + NEAT + TEF)
     Training = Ruhe + Trainingsverbrauch einer Einheit (EAT)
   Robust gegen Wasser-/Glykogenschwankungen:
     · Gewicht als exponentiell geglätteter Trend (EWMA), Tagesschritte auf ±0,15 kg begrenzt
     · nur Tage mit echter Ernährungserfassung (> 800 kcal) zählen; Lücken werden nicht als 0 kcal gerechnet
     · der Ruhe-Verbrauch wird mit einem gedämpften 1D-Kalman-Filter Tag für Tag nachgeführt – neuere Tage
       zählen mehr, mit jedem vollständigen Tag steigt die Genauigkeit
   Alles rein informativ: Ziele werden weder vorgeschlagen noch geändert. Keine neuen Speicherfelder.
   ------------------------------------------------------------------------------------------ */
export const ENERGY = {
  alphaTrend: 0.25,        // Anzeige-Trend (≈ 7 Tage)
  alphaEnergy: 0.12,       // Trend für die Energiebilanz (ruhiger)
  maxKgPerDay: 0.15,       // plausibler Gewebe-Wandel je Tag (≈ ±1.150 kcal)
  minKcalDay: 800,         // darunter gilt ein Tag als unvollständig erfasst
  window: 28,              // Auswertungsfenster
  lookback: 56,            // Vorlauf für den Gewichtstrend
  warmupDays: 4,           // die ersten Tage nach der ersten Messung: Trend noch nicht eingeschwungen
  kalmanR: 350 * 350,      // Messrauschen eines Tages (kcal²)
  kalmanQ: 15 * 15,        // erlaubte Drift des Ruhe-Verbrauchs je Tag (kcal²)
  defaultKg: 75            // falls (noch) kein Gewicht für die Trainingsschätzung vorliegt
};

/**
 * Geglätteter Gewichtstrend je Tag. Zwischen Messungen linear verbunden, nach der letzten Messung konstant.
 * Jeder Schritt wird auf ±maxKgPerDay × Tage seit der letzten Messung begrenzt (Winsorizing gegen Wasser-Spikes).
 * Rückgabe: Map Datum → Trend-kg (vom ersten bis zum letzten Tag), dazu first/last.
 */
export function weightTrendSeries(all, alpha, fromDate, toDate) {
  const pts = kgList(all).filter((w) => w.date >= fromDate && w.date <= toDate);
  const out = new Map();
  if (!pts.length) return { map: out, first: null, last: null, points: [] };
  let trend = pts[0].kg;
  let prev = pts[0].date;
  const anchors = [{ date: prev, kg: trend }];
  for (const w of pts.slice(1)) {
    const gap = Math.max(1, dayIndex(w.date) - dayIndex(prev));
    const a = 1 - Math.pow(1 - alpha, gap);                 // Glättung über Messlücken korrekt fortschreiben
    const cap = ENERGY.maxKgPerDay * gap;
    trend += clamp(a * (w.kg - trend), -cap, cap);
    anchors.push({ date: w.date, kg: trend });
    prev = w.date;
  }
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    const b = anchors[i + 1];
    out.set(a.date, a.kg);
    if (!b) break;
    const n = dayIndex(b.date) - dayIndex(a.date);
    for (let k = 1; k < n; k++) out.set(addDays(a.date, k), a.kg + ((b.kg - a.kg) * k) / n);
  }
  const last = anchors[anchors.length - 1];
  for (let d = addDays(last.date, 1); d <= toDate; d = addDays(d, 1)) out.set(d, last.kg);
  return { map: out, first: anchors[0].date, last: last.date, points: anchors };
}

export function eatByDate(sessions, weights, fromDate, toDate) {
  const m = new Map();
  for (const sess of sessions) {
    if (sess.date < fromDate || sess.date > toDate || !isWorkoutSession(sess)) continue;
    const e = sessionEnergy(sess, weightOn(weights, sess.date));
    if (!e.kcal) continue;
    const cur = m.get(sess.date) || { kcal: 0, count: 0 };
    cur.kcal += e.kcal;
    cur.count += 1;
    m.set(sess.date, cur);
  }
  return m;
}

/* ---------- Körper-Figur: Maße → Silhouette (rein rechnerisch, getestet) ----------------- */
// Referenzmaße (cm), wenn ein Wert fehlt – mittlere Erwachsene, nur fürs Zeichnen
const FIGURE_REF = {
  m: { heightCm: 178, neck: 39, shoulders: 116, chest: 100, waist: 85, hip: 98, arm: 33, thigh: 56 },
  w: { heightCm: 166, neck: 33, shoulders: 102, chest: 90, waist: 72, hip: 99, arm: 28, thigh: 56 }
};
export const FIGURE_PARTS = [
  ['neck', 'Hals', ['neck']],
  ['shoulders', 'Schultern', ['shoulders_r']],
  ['chest', 'Brust', ['chest_r']],
  ['arm', 'Oberarm', ['arm_r', 'armL_r', 'armR_r']],
  ['forearm', 'Unterarm', ['forearm_r', 'forearmL_r', 'forearmR_r']],
  ['waist', 'Taille', ['waist_r']],
  ['hip', 'Hüfte', ['hip_r']],
  ['thigh', 'Oberschenkel', ['thigh_r', 'thighL_r', 'thighR_r']],
  ['calf', 'Unterschenkel', ['calf_r', 'calfL_r', 'calfR_r']]
];
const FIGURE_LIMBS = ['arm', 'forearm', 'thigh', 'calf'];   // je Seite (L/R) geführt
// Ohne eigenen Messwert folgt der Unterarm dem Oberarm und der Unterschenkel dem Oberschenkel (übliche Proportion)
const FIGURE_FOLLOW = { forearm: ['arm', 0.82], calf: ['thigh', 0.66] };

/** Wert eines Körperteils aus einem Werte-Objekt (L/R gemittelt, sonst der gemeinsame Wert). */
export function figurePartValue(m, keys) {
  if (!m) return null;
  if (m[keys[0]] !== undefined) return m[keys[0]];
  const sides = keys.slice(1).map((k) => m[k]).filter((v) => v !== undefined);
  return sides.length ? sides.reduce((a, b) => a + b, 0) / sides.length : null;
}

/** Erster und jüngster Wert eines Feldes über alle Check-ins (null, wenn nie gemessen). */
export function firstLastValue(all, key) {
  let first = null;
  let last = null;
  for (const c of all) {
    const v = c.m ? c.m[key] : undefined;
    if (v === undefined) continue;
    if (!first) first = { value: v, date: c.date };
    last = { value: v, date: c.date };
  }
  return { first, last };
}

/**
 * Seitenwert (L/R) für Arm/Bein: getrennter Wert, sonst der gemeinsame. Gilt der gemeinsame Wert jünger als
 * der getrennte, gewinnt er (jemand misst wieder beidseitig zusammen).
 */
export function sideValue(all, base, side, suf = 'r') {
  const own = firstLastValue(all, `${base}${side}_${suf}`);
  const both = firstLastValue(all, `${base}_${suf}`);
  const pick = (x, y) => (x && (!y || x.date >= y.date) ? x : y);
  const last = pick(own.last, both.last);
  const first = own.first && (!both.first || own.first.date <= both.first.date) ? own.first : both.first;
  return { last, first, sided: !!own.last };
}

/**
 * Modell für die Figur: jüngster Wert je Körperteil (entspannt), Veränderung seit dem ersten Check-in mit
 * diesem Teil, Arme/Beine links und rechts getrennt. Fehlende Teile werden mit Referenzmaßen gezeichnet.
 */
export function bodyFigureModel(all, profile) {
  const p = normBodyProfile(profile);
  const sex = p.sex || 'm';
  const ref = FIGURE_REF[sex];
  const parts = {};
  for (const [id, label, keys] of FIGURE_PARTS) {
    let first = null;
    let last = null;
    for (const c of all) {
      const v = figurePartValue(c.m, keys);
      if (v === null) continue;
      if (!first) first = { value: v, date: c.date };
      last = { value: v, date: c.date };
    }
    parts[id] = last
      ? { label, value: Math.round(last.value * 10) / 10, date: last.date, delta: first.date < last.date ? Math.round((last.value - first.value) * 10) / 10 : null, measured: true, draw: last.value, start: first.value }
      : { label, value: null, date: null, delta: null, measured: false, draw: ref[id], start: ref[id] };
  }
  for (const [id, [parent, f]] of Object.entries(FIGURE_FOLLOW)) {
    if (!parts[id].measured) { parts[id].draw = parts[parent].draw * f; parts[id].start = parts[parent].start * f; }
  }
  // Arme/Beine je Seite (L = linke Körperseite)
  const sides = {};
  for (const base of FIGURE_LIMBS) {
    sides[base] = { sided: false };
    const follow = FIGURE_FOLLOW[base];
    for (const side of ['L', 'R']) {
      const v = sideValue(all, base, side);
      const t = sideValue(all, base, side, 't');
      if (v.sided) sides[base].sided = true;
      // nie gemessen: Unterarm/Unterschenkel folgen dem Ober-Teil derselben Seite
      const fallback = (use) => (follow && !parts[base].measured ? sides[follow[0]][side][use] * follow[1] : parts[base][use]);
      sides[base][side] = {
        value: v.last ? Math.round(v.last.value * 10) / 10 : null,
        tensed: t.last && v.last && t.last.date === v.last.date ? t.last.value : null,   // nur aus demselben Check-in vergleichbar
        delta: v.last && v.first && v.first.date < v.last.date ? Math.round((v.last.value - v.first.value) * 10) / 10 : null,
        draw: v.last ? v.last.value : fallback('draw'),
        start: v.first ? v.first.value : fallback('start')
      };
    }
  }
  const tensed = {};
  for (const k of ['shoulders', 'chest']) { const t = firstLastValue(all, `${k}_t`); tensed[k] = t.last && parts[k].measured && t.last.date === parts[k].date ? t.last.value : null; }
  const kgs = kgList(all);
  const kg = kgs.length ? {
    value: kgs[kgs.length - 1].kg,
    delta: kgs.length > 1 && kgs[0].date < kgs[kgs.length - 1].date ? Math.round((kgs[kgs.length - 1].kg - kgs[0].kg) * 10) / 10 : null,
    since: kgs[0].date
  } : null;
  const changed = Object.values(parts).some((x) => x.delta !== null && Math.abs(x.delta) >= 0.5)
    || FIGURE_LIMBS.some((b) => ['L', 'R'].some((sd) => sides[b][sd].delta !== null && Math.abs(sides[b][sd].delta) >= 0.5));
  return { sex, sexKnown: !!p.sex, heightKnown: !!p.heightCm, heightCm: p.heightCm || ref.heightCm, parts, sides, tensed, kg, changed, measuredCount: Object.values(parts).filter((x) => x.measured).length };
}

/**
 * Farb-Einordnung der Zonen – grobe Einschätzung aus Maßband-Werten, keine Messung:
 *   Fett (Bauch & Hüfte): Taille ÷ Größe (Waist-to-Height-Ratio) – unter 0,5 schlank, ab 0,6 hoch.
 *   Muskel (Ober-/Unterarme, Brust, Ober-/Unterschenkel): Unterschied angespannt − entspannt; Schultern: Schulter- zu Taillenumfang.
 */
/*
 * Zonen der Figur – nur Zahlen aus dem Maßband, ohne Bewertung. Farbe immer mit Zeichen und Text.
 *   Rumpf (Taille, Hüfte): Taille ÷ Größe in vier Stufen (0,50 · 0,55 · 0,60 nach Ashwell & Hsieh 2005).
 *   Arme, Beine, Brust: Unterschied angespannt − entspannt (cm); Schultern: Schulter- ÷ Taillenumfang.
 */
export const FIGURE_CLASSES = {
  'mus-high': { color: '#15803d', symbol: '▲', label: 'großer Unterschied angespannt/entspannt', group: 'mus' },
  'mus-mid': { color: '#22c55e', symbol: '■', label: 'mittlerer Unterschied angespannt/entspannt', group: 'mus' },
  'mus-low': { color: '#bbf7d0', symbol: '▽', label: 'kleiner Unterschied angespannt/entspannt', group: 'mus' },
  'fat-low': { color: '#bfdbfe', symbol: '①', label: 'Taille ÷ Größe unter 0,50', group: 'fat' },
  'fat-mid': { color: '#93c5fd', symbol: '②', label: 'Taille ÷ Größe 0,50 bis unter 0,55', group: 'fat' },
  'fat-high': { color: '#60a5fa', symbol: '③', label: 'Taille ÷ Größe 0,55 bis unter 0,60', group: 'fat' },
  'fat-vhigh': { color: '#2563eb', symbol: '④', label: 'Taille ÷ Größe ab 0,60', group: 'fat' },
  none: { color: null, symbol: '–', label: 'kein Wert gemessen', group: 'none' }
};
const FIGURE_PUMP = {                                    // cm Unterschied angespannt − entspannt: [viel, durchschnittlich]
  m: { arm: [3, 1.5], forearm: [1.5, 0.7], thigh: [2.5, 1.2], calf: [1.5, 0.7], chest: [3, 1.5] },
  w: { arm: [2, 1], forearm: [1, 0.5], thigh: [2, 1], calf: [1.2, 0.6], chest: [2, 1] }
};

export function classifyPump(relaxed, tensed, [hi, mid]) {
  if (relaxed === null || relaxed === undefined || tensed === null || tensed === undefined) return 'none';
  const d = tensed - relaxed;
  if (d < 0) return 'none';                                // vertauschte oder fehlerhafte Werte nicht bewerten
  return d >= hi ? 'mus-high' : d >= mid ? 'mus-mid' : 'mus-low';
}

export function bodyFigureZones(model) {
  const P = model.parts;
  const pump = FIGURE_PUMP[model.sex];
  const z = {};
  // Fett: nur mit echter Größe und Taille
  // auf die angezeigte Genauigkeit runden – „0,50“ wird dann auch als 0,50 eingestuft
  const whtr = model.heightKnown && P.waist.measured ? Math.round((P.waist.value / model.heightCm) * 100) / 100 : null;
  const fat = whtr === null ? 'none' : whtr < 0.5 ? 'fat-low' : whtr < 0.55 ? 'fat-mid' : whtr < 0.6 ? 'fat-high' : 'fat-vhigh';
  z.waist = fat;
  z.hip = fat;
  z.whtr = whtr;
  // Schultern: Verhältnis Schulter- zu Taillenumfang
  if (P.shoulders.measured && P.waist.measured) {
    const r = P.shoulders.value / P.waist.value;
    const [hi, mid] = model.sex === 'w' ? [1.4, 1.25] : [1.45, 1.3];
    z.shoulders = r >= hi ? 'mus-high' : r >= mid ? 'mus-mid' : 'mus-low';
  } else z.shoulders = 'none';
  z.chest = classifyPump(P.chest.measured ? P.chest.value : null, model.tensed.chest, pump.chest);
  for (const base of FIGURE_LIMBS) {
    for (const side of ['L', 'R']) {
      const sv = model.sides[base][side];
      z[`${base}${side}`] = classifyPump(sv.value, sv.tensed, pump[base]);
    }
  }
  return z;
}

/** Catmull-Rom → kubische Bézier, glatte Kurve durch alle Punkte. */
export function smoothPath(pts, closed = false) {
  if (pts.length < 2) return '';
  const f = (n) => Math.round(n * 10) / 10;
  const at = (i) => pts[closed ? (i + pts.length) % pts.length : Math.max(0, Math.min(pts.length - 1, i))];
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  const n = closed ? pts.length : pts.length - 1;
  for (let i = 0; i < n; i++) {
    const p0 = at(i - 1), p1 = at(i), p2 = at(i + 1), p3 = at(i + 2);
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += `C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`;
  }
  return closed ? `${d}Z` : d;
}

/**
 * Geometrie der Silhouette (Vorderansicht) in Pixeln. Breiten folgen den Umfängen, Höhen den Proportionen.
 * Vorderansicht: die linke Körperseite (L) liegt im Bild rechts. use = 'draw' (aktuell) | 'start' (erster Check-in).
 */
export function bodyFigureGeometry(model, { cx = 170, top = 14, size = 270, use = 'draw' } = {}) {
  const H = model.heightCm;
  const k = size / H;                                    // px pro cm
  const P = {};
  for (const [id, part] of Object.entries(model.parts)) P[id] = part[use];
  const fem = model.sex === 'w';
  const w = {                                            // halbe sichtbare Breiten in cm
    neck: P.neck / Math.PI / 2,
    shoulders: P.shoulders * 0.4 / 2,
    chest: P.chest * 0.32 / 2,
    waist: P.waist * 0.335 / 2,
    hip: P.hip * 0.36 / 2
  };
  const side = (base, sd) => model.sides[base][sd][use] / Math.PI / 2;
  const arm = { L: side('arm', 'L'), R: side('arm', 'R') };
  const forearm = { L: side('forearm', 'L'), R: side('forearm', 'R') };
  const thigh = { L: side('thigh', 'L'), R: side('thigh', 'R') };
  const calfW = { L: side('calf', 'L'), R: side('calf', 'R') };
  const Y = (frac) => top + frac * size;
  const yWaist = fem ? 0.39 : 0.4;
  const yHip = fem ? 0.495 : 0.5;
  // eine Körperhälfte (sgn +1 = Bild rechts = linke Körperseite)
  // Knie und Knöchel folgen Ober- bzw. Unterschenkel; ohne Unterschenkel-Maß ist calf = 0,66 × Oberschenkel (wie bisher)
  const half = (sgn, th, calf) => {
    const legC = Math.max(w.hip - th, th * 0.55);
    const knee = Math.max(th * 0.62, calf * 0.85);
    const ankle = calf * (0.36 / 0.66);
    const inner = (hw) => Math.max(0.6, legC - hw);
    const pts = [
      [w.neck, 0.142], [w.neck * 1.02, 0.163],
      [w.shoulders * 0.72, 0.178], [w.shoulders, 0.198],
      [Math.max(w.chest, w.waist), 0.245],
      [w.chest * (fem ? 1.04 : 1.02), fem ? 0.29 : 0.28],
      [w.waist, yWaist],
      [w.hip, yHip],
      [legC + th, 0.555],
      [legC + knee, 0.725],
      [legC + calf, 0.81],
      [legC + ankle, 0.94],
      [legC + ankle * 1.7, 0.985],
      [legC + ankle * 0.1, 0.99],
      [inner(ankle * 0.9), 0.94],
      [inner(calf * 0.95), 0.81],
      [inner(knee), 0.725],
      [inner(th), 0.575]
    ];
    return { pts: pts.map(([x, y]) => [cx + sgn * x * k, Y(y)]), legC, calf };
  };
  const hl = half(1, thigh.L, calfW.L);
  const hr = half(-1, thigh.R, calfW.R);
  const pts = [...hl.pts, [cx, Y(0.525)], ...hr.pts.slice().reverse()];
  // Arme: hängen leicht schräg neben dem Rumpf
  // Ellbogen, Handgelenk und Hand folgen Ober- bzw. Unterarm; ohne Unterarm-Maß ist fw = 0,82 × Oberarm (wie bisher)
  const armGeo = (sgn, aw, fw) => {
    const x0 = w.shoulders - aw * 0.55;
    const out = Math.max(x0 + aw * 0.3, w.waist + aw * 0.9) - x0;
    const seg = [
      [x0, 0.19, aw * 0.95], [x0 + out * 0.35, 0.265, aw], [x0 + out * 0.6, 0.33, Math.max(aw * 0.78, fw * 0.9)],
      [x0 + out * 0.8, 0.39, fw], [x0 + out, 0.455, fw * (0.5 / 0.82)], [x0 + out * 1.04, 0.51, fw * (0.62 / 0.82)]
    ];
    const outer = seg.map(([x, y, r]) => [cx + sgn * (x + r) * k, Y(y)]);
    const innerS = seg.slice().reverse().map(([x, y, r]) => [cx + sgn * (x - r) * k, Y(y)]);
    return { d: smoothPath([...outer, [cx + sgn * (x0 + out * 1.04) * k, Y(0.535)], ...innerS], true), x: x0 + out * 0.35, w: aw, fx: x0 + out * 0.8, fw };
  };
  const aL = armGeo(1, arm.L, forearm.L);
  const aR = armGeo(-1, arm.R, forearm.R);
  const headRx = (fem ? 7.2 : 7.8) * k;
  const headRy = 11.5 * k;
  const anchors = {                                     // Andockpunkte der Beschriftungen
    neck: [cx + w.neck * k, Y(0.152)],
    shoulders: [cx - (w.shoulders + arm.R * 0.4) * k, Y(0.198)],
    chest: [cx + w.chest * 0.6 * k, Y(0.275)],
    arm: [cx + (aL.x + aL.w) * k, Y(0.265)],
    forearm: [cx + (aL.fx + aL.fw) * k, Y(0.39)],
    waist: [cx - w.waist * k, Y(yWaist)],
    hip: [cx - w.hip * k, Y(yHip)],
    thigh: [cx + (hl.legC + thigh.L) * k, Y(0.6)],
    calf: [cx - (hr.legC + hr.calf) * k, Y(0.81)]          // links im Bild = rechte Körperseite
  };
  // Farbzonen (Pixel-Rechtecke, werden auf die Silhouette zugeschnitten)
  const band = (y0, y1, x0 = cx - 80, x1 = cx + 80) => ({ x: x0, y: Y(y0), w: x1 - x0, h: Y(y1) - Y(y0) });
  const zones = {
    shoulders: band(0.17, 0.225),
    chest: band(0.225, 0.325),
    waist: band(0.325, (yWaist + yHip) / 2),
    hip: band((yWaist + yHip) / 2, 0.545),
    thighL: band(0.545, 0.72, cx, cx + 80),
    thighR: band(0.545, 0.72, cx - 80, cx),
    calfL: band(0.745, 0.925, cx, cx + 80),
    calfR: band(0.745, 0.925, cx - 80, cx),
    armL: band(0.18, 0.35, cx, cx + 120),
    armR: band(0.18, 0.35, cx - 120, cx),
    forearmL: band(0.35, 0.465, cx, cx + 130),
    forearmR: band(0.35, 0.465, cx - 130, cx)
  };
  return {
    body: smoothPath(pts, true),
    armL: aL.d,
    armR: aR.d,
    head: { cx, cy: Y(0.068), rx: headRx, ry: headRy },
    bun: fem ? { cx, cy: Y(0.068) - headRy * 0.95, r: headRx * 0.55 } : null,
    anchors,
    zones,
    widths: { ...w, armL: arm.L, armR: arm.R, forearmL: forearm.L, forearmR: forearm.R, thighL: thigh.L, thighR: thigh.R, calfL: calfW.L, calfR: calfW.R }
  };
}

/**
 * Taillen-Check: Hat sich der Taillenumfang in den ~14 Tagen vor einem Tag nicht vergrößert, ist ein
 * kurzfristiger Gewichtsanstieg eher Wasser/Glykogen als Fett. Liefert true (dämpfen) | false | null (keine Daten).
 */
export function waistSteady(all, date) {
  const w = all.filter((c) => c.m && c.m.waist_r !== undefined && c.date <= date);
  if (!w.length) return null;
  const last = w[w.length - 1];
  if (dayIndex(date) - dayIndex(last.date) > 10) return null;              // Messung zu alt
  const ref = w.filter((c) => dayIndex(last.date) - dayIndex(c.date) >= 7 && dayIndex(last.date) - dayIndex(c.date) <= 21).pop();
  if (!ref) return null;
  return last.m.waist_r - ref.m.waist_r <= 0;
}

/**
 * Energiebilanz-Schätzung. kcalByDate: Map Datum → gegessene kcal; sessions: Trainings-Log.
 * Rückgabe (ok=true): tdee (Gesamtschnitt je Tag), rest (Ruhetag), train (Trainingstag inkl. Ø Einheit),
 * eatAvg, sessions, validDays, measurements, sd, confidence { level, label }, avgIntake, slopePerWeek, trendKg.
 */
export function estimateTdee(all, kcalByDate, today, sessions = [], profile = null, windowDays = ENERGY.window) {
  const yesterday = addDays(today, -1);                    // der laufende Tag ist noch nicht fertig gegessen
  const from = addDays(today, -windowDays);
  const result = { ok: false, measurements: 0, spanDays: 0, trackedDays: 0, validDays: 0, sessions: 0, trendKg: null, slopePerWeek: null };
  const kgs = kgList(all);
  const winPts = kgs.filter((w) => w.date >= from && w.date <= today);
  result.measurements = winPts.length;

  // Physiologischer Anker aus dem jüngsten Gewicht und den jüngsten Maßen
  const latest = latestBodyValues(all.filter((c) => c.date <= today));     // Zukunfts-Check-ins (nur per Import möglich) zählen nicht
  const kgNow = latest.kg ? latest.kg.value : null;
  const anchor = bodyAnchor(profile, kgNow, { neck: latest.neck && latest.neck.value, waist: latest.waist_r && latest.waist_r.value, hip: latest.hip_r && latest.hip_r.value });
  result.anchor = anchor;
  const floor = anchor ? anchor.bmr * 1.15 : 0;            // harte Untergrenze für den Ruhe-Verbrauch
  const eat = eatByDate(sessions, kgs, from, yesterday);
  let sessionCount = 0;
  let eatTotal = 0;
  for (const v of eat.values()) { sessionCount += v.count; eatTotal += v.kcal; }
  const eatAvg = sessionCount ? eatTotal / sessionCount : 0;
  result.sessions = sessionCount;
  result.eatAvg = Math.round(eatAvg);

  let flooredObs = 0;
  const finish = (rest, sd, n, intakeAvg, source) => {
    // Untergrenze greift, wenn das Ergebnis darunter läge ODER die Mehrzahl der Tage auf sie angehoben wurde
    const floored = rest < floor - 0.5 || (n > 0 && flooredObs > n / 2);
    rest = Math.max(rest, floor);
    result.floored = floored;
    const days = windowDays;
    result.ok = true;
    result.source = source;
    result.rest = Math.round(rest / 10) * 10;
    result.train = sessionCount ? Math.round((rest + eatAvg) / 10) * 10 : null;
    result.tdee = Math.round((rest + eatTotal / days) / 10) * 10;
    result.sd = Math.round(sd);
    result.avgIntake = intakeAvg;
    result.balance = intakeAvg === null ? null : Math.round(intakeAvg - result.tdee);
    const level = source === 'prior' ? 'Startwert aus Körperdaten'
      : floored ? 'Untergrenze aus Körperdaten'
      : n >= 21 && winPts.length >= 8 ? 'Hohe Genauigkeit' : n >= 14 && winPts.length >= 5 ? 'Mittlere Genauigkeit' : 'Kalibrierung';
    result.confidence = { level, label: `${level} · ${n} Tage`, days: n };
    return result;
  };

  const priorRest = anchor ? anchor.bmr * 1.2 : null;
  // „Genug Wiegungen“ wird am selben Zeitraum gemessen, über den der Trend läuft – sonst kippt die Schätzung bei
  // seltenem Wiegen (alle 10–14 Tage) je nach Tag zwischen Startwert und Daten hin und her.
  const lookFrom = addDays(today, -(ENERGY.lookback - 1));
  const lookPts = kgs.filter((w) => w.date >= lookFrom && w.date <= today);
  const tooFewWeights = lookPts.length < 3 || (dayIndex(lookPts[lookPts.length - 1].date) - dayIndex(lookPts[0].date)) < 7;
  if (winPts.length) result.spanDays = dayIndex(winPts[winPts.length - 1].date) - dayIndex(winPts[0].date);

  // Beobachtungen nur, wenn genug Wiegungen für einen Trend da sind
  const obs = [];
  let intakeSum = 0;
  let intakeDays = 0;
  for (let d = from; d <= yesterday; d = addDays(d, 1)) {
    const intake = kcalByDate.get(d);
    if (intake > ENERGY.minKcalDay) { result.trackedDays++; intakeSum += intake; intakeDays++; }
  }
  const intakeAvg = intakeDays ? intakeSum / intakeDays : null;
  if (!tooFewWeights) {
    const series = weightTrendSeries(kgs, ENERGY.alphaEnergy, addDays(today, -(ENERGY.lookback - 1)), today);
    const display = weightTrendSeries(kgs, ENERGY.alphaTrend, addDays(today, -(ENERGY.lookback - 1)), today);
    const tNow = display.map.get(today);
    const tWeek = display.map.get(addDays(today, -7));
    result.trendKg = tNow === undefined ? null : Math.round(tNow * 10) / 10;
    result.slopePerWeek = tNow !== undefined && tWeek !== undefined ? tNow - tWeek : null;
    const usableFrom = addDays(series.first, ENERGY.warmupDays);
    const lastDay = series.last < yesterday ? series.last : yesterday;
    for (let d = from; d <= lastDay; d = addDays(d, 1)) {
      const intake = kcalByDate.get(d);
      if (!(intake > ENERGY.minKcalDay) || d < usableFrom) continue;
      const t0 = series.map.get(addDays(d, -1));
      const t1 = series.map.get(d);
      if (t0 === undefined || t1 === undefined) continue;
      let dKg = clamp(t1 - t0, -ENERGY.maxKgPerDay, ENERGY.maxKgPerDay);
      // Taillen-Check: Gewicht steigt, Taille nicht → überwiegend Wasser/Glykogen, Anstieg halbieren
      if (dKg > 0 && waistSteady(all, d) === true) dKg *= 0.5;
      const total = intake - dKg * KCAL_PER_KG;
      const ex = eat.get(d);
      obs.push({ date: d, rest: total - (ex ? ex.kcal : 0) });
    }
  }
  result.validDays = obs.length;

  // Mit Startwert (Körperdaten) fließt jede einzelne Beobachtung gedämpft ein – kein harter Wechsel bei 7 Tagen.
  // Ohne Startwert braucht es mindestens 7 Beobachtungen.
  if (!obs.length || (priorRest === null && obs.length < 7)) {
    if (priorRest !== null) return finish(priorRest, 400, 0, intakeAvg, 'prior');
    result.reason = tooFewWeights
      ? `Für die Schätzung: mind. 3 Wiegungen über 7 Tage – oder Größe & Geschlecht angeben`
      : (result.trackedDays >= 7
        ? 'Kalorien sind genug erfasst – es fehlen aktuelle Wiegungen'
        : `Kalorien an mind. 7 abgeschlossenen Tagen nötig (bisher ${result.trackedDays})`);
    return result;
  }

  // Bayessch gedämpft (1D-Kalman): Start beim physiologischen Prior, dann übernehmen die echten Tage
  let x = priorRest !== null ? priorRest : meanOf(obs.slice(0, Math.min(7, obs.length)).map((o) => clamp(o.rest, 800, 6000)));
  let P = priorRest !== null ? 300 * 300 : 500 * 500;
  let prev = obs[0].date;
  for (const o of obs) {
    const gap = Math.max(1, dayIndex(o.date) - dayIndex(prev));
    P += ENERGY.kalmanQ * gap;
    if (floor && o.rest < floor) flooredObs++;
    const z = clamp(o.rest, Math.max(600, floor), 7000);
    const K = P / (P + ENERGY.kalmanR);
    x += K * (z - x);
    P *= 1 - K;
    prev = o.date;
  }
  return finish(x, Math.sqrt(P), obs.length, intakeAvg, 'data');
}

/* ---------- Kennzahlen aus Größe, Gewicht und Maßen --------------------------------------- */
const BODY_DEFAULT_AGE = 40;

/** Profil aus den Einstellungen: Größe, Geschlecht, Alter (für Mifflin-St Jeor). */
export function normBodyProfile(p) {
  const src = p && typeof p === 'object' ? p : {};
  const h = parseNum(src.heightCm);
  const a = parseNum(src.age);
  return {
    heightCm: h !== null && h >= LIMITS.heightCm[0] && h <= LIMITS.heightCm[1] ? Math.round(h) : null,
    sex: src.sex === 'm' || src.sex === 'w' ? src.sex : null,
    age: a !== null && a >= LIMITS.age[0] && a <= LIMITS.age[1] ? Math.round(a) : null
  };
}

/**
 * Körperfettanteil nach US-Navy (Hodgdon & Beckett 1984), Umfänge in cm:
 *   Männer: 495 / (1,0324 − 0,19077 × log10(Taille − Hals) + 0,15456 × log10(Größe)) − 450
 *   Frauen: 495 / (1,29579 − 0,35004 × log10(Taille + Hüfte − Hals) + 0,221 × log10(Größe)) − 450
 * null, wenn Maße fehlen oder das Ergebnis außerhalb 3–70 % liegt.
 */
export function navyBodyFat({ sex, heightCm, neck, waist, hip }) {
  if (!heightCm || !neck || !waist || !sex) return null;
  let bf;
  if (sex === 'm') {
    if (waist - neck <= 0) return null;
    bf = 495 / (1.0324 - 0.19077 * Math.log10(waist - neck) + 0.15456 * Math.log10(heightCm)) - 450;
  } else {
    if (!hip || waist + hip - neck <= 0) return null;
    bf = 495 / (1.29579 - 0.35004 * Math.log10(waist + hip - neck) + 0.221 * Math.log10(heightCm)) - 450;
  }
  return Number.isFinite(bf) && bf >= 3 && bf <= 70 ? Math.round(bf * 10) / 10 : null;
}

/** Mifflin-St Jeor (1990): 10 × kg + 6,25 × cm − 5 × Alter + 5 (m) bzw. − 161 (w). */
export function mifflinBmr({ kg, heightCm, age, sex }) {
  if (!(kg > 0) || !heightCm || !sex) return null;
  return Math.round(10 * kg + 6.25 * heightCm - 5 * (age || BODY_DEFAULT_AGE) + (sex === 'm' ? 5 : -161));
}

/**
 * Grundumsatz: mit Körperfett aus den Maßen Katch-McArdle (370 + 21,6 × fettfreie Masse),
 * sonst Mifflin-St Jeor. null ohne Größe/Geschlecht bzw. Gewicht.
 */
export function bodyAnchor(profile, kg, measures = {}) {
  const p = normBodyProfile(profile);
  if (!(kg > 0)) return null;
  const bf = navyBodyFat({ sex: p.sex, heightCm: p.heightCm, neck: measures.neck, waist: measures.waist, hip: measures.hip });
  if (bf !== null) {
    const lbm = kg * (1 - bf / 100);
    return { method: 'katch', bodyFat: bf, lbm: Math.round(lbm * 10) / 10, bmr: Math.round(370 + 21.6 * lbm) };
  }
  const bmr = mifflinBmr({ kg, heightCm: p.heightCm, age: p.age, sex: p.sex });
  return bmr === null ? null : { method: 'mifflin', bodyFat: null, lbm: null, bmr };
}

/** Taille ÷ Größe (auf zwei Stellen). */
export const waistToHeight = (waist, heightCm) => (waist > 0 && heightCm > 0 ? Math.round((waist / heightCm) * 100) / 100 : null);

/** Alle Kennzahlen zum jüngsten Stand (für Karte und Statistik). */
export function bodyMetrics(list, profile, today = todayIso()) {
  const p = normBodyProfile(profile);
  const latest = latestBodyValues(list.filter((c) => c.date <= today));
  const kg = latest.kg ? latest.kg.value : null;
  const neck = latest.neck ? latest.neck.value : null;
  const waist = latest.waist_r ? latest.waist_r.value : null;
  const hip = latest.hip_r ? latest.hip_r.value : null;
  const bf = navyBodyFat({ sex: p.sex, heightCm: p.heightCm, neck, waist, hip });
  const lbm = bf !== null && kg ? Math.round(kg * (1 - bf / 100) * 10) / 10 : null;
  const anchor = kg ? bodyAnchor(p, kg, { neck, waist, hip }) : null;
  return {
    latest, kg, neck, waist, hip,
    bmi: kg && p.heightCm ? Math.round((kg / ((p.heightCm / 100) ** 2)) * 10) / 10 : null,
    whtr: waistToHeight(waist, p.heightCm),
    bodyFat: bf,
    lbm,
    bmr: anchor ? anchor.bmr : null,
    bmrMethod: anchor ? anchor.method : null,
    missingForBf: [!p.heightCm && 'Größe', !p.sex && 'Geschlecht', !neck && 'Hals', !waist && 'Taille', p.sex === 'w' && !hip && 'Hüfte'].filter(Boolean)
  };
}

/** Zwischenziele alle stepKg zwischen Start und Ziel (ohne Start und Ziel selbst). */
export function milestoneSteps(startKg, targetKg, stepKg = 5) {
  if (!(startKg > 0) || !(targetKg > 0) || !(stepKg > 0) || Math.abs(startKg - targetKg) <= stepKg) return [];
  const dir = targetKg < startKg ? -1 : 1;
  const out = [];
  let k = dir < 0 ? Math.floor((startKg - 0.001) / stepKg) * stepKg : Math.ceil((startKg + 0.001) / stepKg) * stepKg;
  while (dir * (targetKg - k) > 1e-9) { out.push(k); k += dir * stepKg; }
  return out;
}
