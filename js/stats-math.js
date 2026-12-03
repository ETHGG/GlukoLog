/* ==========================================================================
   GlukoLog · Statistik: Tagesreihen, Zusammenhänge, Wochen (rein, ohne DOM – tests/stats.test.mjs)
   Alles beschreibend: gemeinsamer Verlauf beweist keine Ursache.
   ========================================================================== */

import { addDays, meanOf, tsToIso, mondayOf, isValidIso } from './utils.js';
import { valuesFor } from './nutrition.js';
import { kgList } from './body-math.js';
import { classify } from './glucose.js';

/** Alle Tage von from bis to (einschließlich). */
export function daysBetweenIso(from, to) {
  const out = [];
  if (!isValidIso(from) || !isValidIso(to) || from > to) return out;
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

/**
 * Wählbare Tagesreihen. get(data, settings) → Map Datum → Zahl (nur Tage mit Wert).
 * data: { glucose, nutriLog, daily, bodyWeights, vitals, sessions }
 */
export const SERIES = [
  { id: 'glucoseMean', label: 'Ø Blutzucker', unit: 'mg/dL', digits: 0, mod: 'glucose', glucose: true },
  { id: 'tir', label: 'Im Zielbereich', unit: '%', digits: 0, mod: 'glucose' },
  { id: 'carbs', label: 'Kohlenhydrate', unit: 'g', digits: 0, mod: 'nutrition' },
  { id: 'kcal', label: 'Kalorien gegessen', unit: 'kcal', digits: 0, mod: 'nutrition' },
  { id: 'steps', label: 'Schritte', unit: '', digits: 0, mod: 'activity' },
  { id: 'activeKcal', label: 'Aktive kcal', unit: 'kcal', digits: 0, mod: 'activity' },
  { id: 'training', label: 'Trainingsminuten', unit: 'min', digits: 0, mod: 'training' },
  { id: 'sleep', label: 'Schlaf', unit: 'h', digits: 1, mod: 'sleep' },
  { id: 'restingHr', label: 'Ruhepuls', unit: '/min', digits: 0, mod: 'sleep' },
  { id: 'weight', label: 'Gewicht', unit: 'kg', digits: 1, mod: 'body' },
  { id: 'sys', label: 'Blutdruck systolisch', unit: 'mmHg', digits: 0, mod: 'bp' },
  { id: 'water', label: 'Wasser', unit: 'ml', digits: 0, mod: 'water' },
  { id: 'mood', label: 'Stimmung', unit: '/5', digits: 1, mod: 'mood' },
  { id: 'energy', label: 'Energie', unit: '/5', digits: 1, mod: 'mood' }
];
export const seriesById = (id) => SERIES.find((s) => s.id === id) || null;

const byDay = (list, dateOf, valueOf, agg = 'mean') => {
  const acc = new Map();
  for (const x of list) {
    const v = valueOf(x);
    if (v === null || v === undefined || !Number.isFinite(v)) continue;
    const d = dateOf(x);
    if (!acc.has(d)) acc.set(d, []);
    acc.get(d).push(v);
  }
  const out = new Map();
  for (const [d, vals] of acc) out.set(d, agg === 'sum' ? vals.reduce((a, b) => a + b, 0) : meanOf(vals));
  return out;
};
const fromDaily = (daily, key, f = (v) => v) => {
  const out = new Map();
  for (const [d, rec] of daily) { const v = rec ? rec[key] : null; if (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))) out.set(d, f(Number(v))); }
  return out;
};

/** Tageswerte einer Reihe (Map Datum → Zahl). */
export function seriesValues(id, data, settings) {
  switch (id) {
    case 'glucoseMean': return byDay(data.glucose || [], (r) => tsToIso(r.ts), (r) => r.mgdl);
    case 'tir': {
      const m = new Map();
      for (const [d, list] of groupBy(data.glucose || [], (r) => tsToIso(r.ts))) m.set(d, (list.filter((r) => classify(r.mgdl, settings).zone === 'in').length / list.length) * 100);
      return m;
    }
    case 'carbs': return byDay(data.nutriLog || [], (e) => e.date, (e) => valuesFor(e.per100, e.grams).carbs, 'sum');
    case 'kcal': return byDay(data.nutriLog || [], (e) => e.date, (e) => valuesFor(e.per100, e.grams).kcal, 'sum');
    case 'steps': return fromDaily(data.daily || new Map(), 'steps');
    case 'activeKcal': return fromDaily(data.daily || new Map(), 'activeKcal');
    case 'sleep': return fromDaily(data.daily || new Map(), 'sleepMin', (v) => v / 60);
    case 'restingHr': return fromDaily(data.daily || new Map(), 'restingHr');
    case 'water': return fromDaily(data.daily || new Map(), 'waterMl');
    case 'mood': return fromDaily(data.daily || new Map(), 'mood');
    case 'energy': return fromDaily(data.daily || new Map(), 'energy');
    case 'weight': return new Map(kgList(data.bodyWeights || []).map((w) => [w.date, w.kg]));
    case 'sys': return byDay(data.vitals || [], (v) => tsToIso(v.ts), (v) => v.sys);
    case 'training': return byDay((data.sessions || []).filter((s) => !s.isRestDay && !s.skipKind), (s) => s.date, (s) => trainingMinutes(s), 'sum');
    default: return new Map();
  }
}

function groupBy(list, keyOf) {
  const m = new Map();
  for (const x of list) { const k = keyOf(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
  return m;
}

/** Trainingsminuten einer Einheit: gestoppte Dauer, sonst grob 3,5 min je Satz + 10 min. */
export function trainingMinutes(s) {
  const dur = Number(s.duration);
  if (dur >= 60) return Math.round(dur / 60);
  const sets = (s.entries || []).reduce((n, e) => n + (e.sets || []).filter((x) => x.type !== 'warmup').length, 0);
  return sets ? Math.round(sets * 3.5 + 10) : 0;
}

/** Reihe im Zeitraum als Punkte [{ date, value }]; Trainingsminuten: Tage ohne Einheit = 0. */
export function seriesPoints(id, data, settings, from, to) {
  const m = seriesValues(id, data, settings);
  const out = [];
  for (const d of daysBetweenIso(from, to)) {
    if (m.has(d)) out.push({ date: d, value: m.get(d) });
    else if (id === 'training') out.push({ date: d, value: 0 });
  }
  return out;
}

/**
 * Pearson-Korrelation über die Tage, an denen beide Reihen einen Wert haben. lag = 1: Reihe B vom Vortag
 * (z. B. Schlaf der Nacht davor → Blutzucker heute). Ab 7 gemeinsamen Tagen, sonst r = null.
 */
export function correlate(a, b, lag = 0) {
  const pairs = [];
  for (const p of a) {
    const d = lag ? addDays(p.date, -lag) : p.date;
    const q = b.find((x) => x.date === d);
    if (q) pairs.push([p.value, q.value]);
  }
  const n = pairs.length;
  const out = { n, r: null };
  if (n < 7) return out;
  const mx = meanOf(pairs.map((p) => p[0]));
  const my = meanOf(pairs.map((p) => p[1]));
  let sxy = 0; let sxx = 0; let syy = 0;
  for (const [x, y] of pairs) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
  if (sxx === 0 || syy === 0) return out;
  out.r = Math.round((sxy / Math.sqrt(sxx * syy)) * 100) / 100;
  return out;
}
/** Worte für |r| (nur Stärke des gemeinsamen Verlaufs, keine Wertung). */
export function corrWords(r) {
  if (r === null) return '';
  const a = Math.abs(r);
  const dir = r > 0 ? 'gleichläufig' : 'gegenläufig';
  if (a < 0.1) return 'kein erkennbarer gemeinsamer Verlauf';
  if (a < 0.3) return `schwach ${dir}`;
  if (a < 0.5) return `mäßig ${dir}`;
  return `deutlich ${dir}`;
}

/** Einheiten je Kalenderwoche (Mo–So) im Zeitraum: [{ monday, count, minutes }]. */
export function trainingWeeks(sessions, from, to) {
  const weeks = new Map();
  for (let m = mondayOf(from); m <= to; m = addDays(m, 7)) weeks.set(m, { monday: m, count: 0, minutes: 0 });
  for (const s of sessions) {
    if (s.isRestDay || s.skipKind || s.date < from || s.date > to) continue;
    const w = weeks.get(mondayOf(s.date));
    if (!w) continue;
    w.count++;
    w.minutes += trainingMinutes(s);
  }
  return [...weeks.values()];
}

/** Einnahme-Treue im Zeitraum je Medikament und gesamt: geplante Zeitpunkte, abgehakt, ausgelassen. */
export function adherenceRange(meds, medlog, from, to, dueOnFn) {
  const per = new Map();
  let due = 0; let taken = 0; let skipped = 0;
  for (const d of daysBetweenIso(from, to)) {
    for (const x of dueOnFn(meds, d)) {
      if (Number.isFinite(Number(x.med.createdAt)) && d < tsToIso(Number(x.med.createdAt))) continue;   // vor dem Anlegen kein Plan
      const l = medlog.find((m) => m.medId === x.med.id && m.date === d && (m.slot || '') === (x.slot || ''));
      const e = per.get(x.med.id) || { med: x.med, due: 0, taken: 0, skipped: 0 };
      e.due++; due++;
      if (l && l.status === 'skipped') { e.skipped++; skipped++; } else if (l) { e.taken++; taken++; }
      per.set(x.med.id, e);
    }
  }
  return { due, taken, skipped, per: [...per.values()] };
}

/** Mittelwert, Minimum, Maximum, Anzahl einer Punktreihe. */
export function summarize(points) {
  const v = points.map((p) => p.value).filter(Number.isFinite);
  if (!v.length) return { n: 0, mean: null, min: null, max: null };
  return { n: v.length, mean: meanOf(v), min: Math.min(...v), max: Math.max(...v) };
}

/** Erster und letzter Wert eines Umfangs im Zeitraum (für Bericht und Statistik). */
export function measureRange(list, key, from, to) {
  const pts = list.filter((c) => c.date >= from && c.date <= to && (key === 'kg' ? c.kg !== undefined : c.m && c.m[key] !== undefined))
    .map((c) => ({ date: c.date, value: key === 'kg' ? c.kg : c.m[key] }));
  if (!pts.length) return null;
  return { first: pts[0], last: pts[pts.length - 1], n: pts.length, delta: pts.length > 1 ? Math.round((pts[pts.length - 1].value - pts[0].value) * 10) / 10 : null, points: pts };
}
