/* ==========================================================================
   GlukoLog · Blutzucker (rein, ohne DOM)
   Intern immer mg/dL. Einordnung NUR gegen die eigenen Zielwerte –
   unter / im / über Zielbereich, immer mit Text bzw. Symbol.
   Kennzahlen: Battelino et al., Diabetes Care 2019 (Time in Range);
   GMI: Bergenstal et al., Diabetes Care 2018. Beschreibend, kein Laborwert.
   ========================================================================== */

import { MG_PER_MMOL, DAY_MS } from './constants.js';
import { fmtNum, parseNum, tsToIso } from './utils.js';

export const toUnit = (mgdl, unit) => (unit === 'mmol' ? mgdl / MG_PER_MMOL : mgdl);
export const fromUnit = (v, unit) => (unit === 'mmol' ? v * MG_PER_MMOL : v);
export const unitLabel = (unit) => (unit === 'mmol' ? 'mmol/L' : 'mg/dL');

/** Anzeige eines Wertes in der gewählten Einheit (mg/dL ganzzahlig, mmol/L mit einer Nachkommastelle). */
export function fmtGlucose(mgdl, unit = 'mgdl', withUnit = false) {
  if (mgdl === null || mgdl === undefined || !Number.isFinite(Number(mgdl))) return '–';
  const s = unit === 'mmol' ? fmtNum(Math.round(toUnit(mgdl, unit) * 10) / 10, 1) : fmtNum(Math.round(mgdl), 0);
  return withUnit ? `${s}\u00a0${unitLabel(unit)}` : s;   // geschütztes Leerzeichen: Zahl und Einheit bleiben zusammen
}

/** Wert für ein Eingabefeld in der gewählten Einheit (Komma als Dezimaltrenner). */
export function glucoseToInput(mgdl, unit = 'mgdl') {
  if (mgdl === null || mgdl === undefined) return '';
  const v = unit === 'mmol' ? Math.round(toUnit(mgdl, unit) * 10) / 10 : Math.round(mgdl);
  return String(v).replace('.', ',');
}

/**
 * Eingabe → mg/dL. Steht im Feld noch genau der vorbelegte Text, bleibt der gespeicherte Wert erhalten
 * (sonst würde z. B. 6,4 mmol/L beim bloßen Sichern aus 115 mg/dL 115,3 → 115 bzw. 116 machen).
 */
export function inputToMgdl(text, unit, oldMgdl = null) {
  if (oldMgdl !== null && oldMgdl !== undefined && String(text).trim() === glucoseToInput(oldMgdl, unit)) return oldMgdl;
  const v = parseNum(text);
  return v === null ? null : Math.round(fromUnit(v, unit));
}

/** Situationen beim Messen. */
export const CONTEXTS = [
  { id: 'fasting', name: 'nüchtern' },
  { id: 'before_meal', name: 'vor dem Essen' },
  { id: 'after_meal', name: 'nach dem Essen' },
  { id: 'before_sport', name: 'vor dem Sport' },
  { id: 'after_sport', name: 'nach dem Sport' },
  { id: 'night', name: 'Nacht' },
  { id: 'other', name: 'sonstig' }
];
export const contextName = (id) => (CONTEXTS.find((c) => c.id === id) || { name: '' }).name;

/** Plausibilität einer Eingabe: 'ok' | 'ask' (20–600 verlassen → Rückfrage) | 'invalid'. */
export function plausibility(mgdl) {
  if (mgdl === null || !Number.isFinite(mgdl)) return 'invalid';
  if (mgdl < 10 || mgdl > 1000) return 'invalid';
  if (mgdl < 20 || mgdl > 600) return 'ask';
  return 'ok';
}

/**
 * Einordnung gegen die eigenen Zielwerte.
 * → { zone: 'low'|'in'|'high', hypo: boolean, label, symbol }
 */
export function classify(mgdl, settings) {
  const lo = settings.targetLow;
  const hi = settings.targetHigh;
  const hypo = mgdl < settings.hypoLimit;
  // Dieselben Zeichen wie in Kurven, Legenden und Bericht – bewusst andere als die Trendpfeile (↑ ↓) der Sensorwerte
  if (mgdl < lo) return { zone: 'low', hypo, label: 'unter Zielbereich', symbol: '▼' };
  if (mgdl > hi) return { zone: 'high', hypo, label: 'über Zielbereich', symbol: '▲' };
  return { zone: 'in', hypo, label: 'im Zielbereich', symbol: '●' };
}

/* ---------- Statistik-Helfer ---------- */
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : null);
function sd(a) {
  if (a.length < 2) return null;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
}
/** Perzentil mit linearer Interpolation (p in 0…100) auf sortierter Liste. */
export function percentile(sorted, p) {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * (p / 100);
  const lo = Math.floor(i);
  const hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}
function medianGap(tsList) {
  if (tsList.length < 2) return null;
  const gaps = [];
  for (let i = 1; i < tsList.length; i++) gaps.push(tsList[i] - tsList[i - 1]);
  gaps.sort((a, b) => a - b);
  return percentile(gaps, 50);
}

/** GMI (%) = 3,31 + 0,02392 × Mittelwert (mg/dL). */
export const gmiFromMean = (meanMgdl) => 3.31 + 0.02392 * meanMgdl;

/**
 * Kennzahlen für einen Zeitraum [fromTs, toTs].
 * Gibt es Sensordaten, beruhen sie nur auf diesen (gleichmäßige Abstände ≈ Zeitanteile);
 * sonst auf Einzelmessungen (dann „Anteil der Messungen“).
 */
export function glucoseStats(readings, fromTs, toTs, settings) {
  const inRange = readings.filter((r) => r.ts >= fromTs && r.ts <= toTs);
  const sensor = inRange.filter((r) => r.source === 'sensor');
  const basis = sensor.length >= 2 ? 'sensor' : 'manual';
  const list = (basis === 'sensor' ? sensor : inRange).slice().sort((a, b) => a.ts - b.ts);
  const v = list.map((r) => r.mgdl);
  const n = v.length;
  const days = Math.round((toTs - fromTs) / DAY_MS);
  const out = { n, basis, days, mean: null, sd: null, cv: null, tir: null, tbr: null, tbr54: null, tar: null, tar250: null, coverage: null, gmi: null, gmiReason: null, min: null, max: null };
  if (!n) { out.gmiReason = 'keine Werte'; return out; }
  const share = (f) => (v.filter(f).length / n) * 100;
  out.mean = mean(v);
  out.sd = sd(v);
  out.cv = out.sd === null ? null : (out.sd / out.mean) * 100;
  out.tir = share((x) => x >= settings.targetLow && x <= settings.targetHigh);
  out.tbr = share((x) => x < settings.targetLow);
  out.tbr54 = share((x) => x < 54);
  out.tar = share((x) => x > settings.targetHigh);
  out.tar250 = share((x) => x > 250);
  out.min = Math.min(...v);
  out.max = Math.max(...v);
  if (basis === 'sensor') {
    const gap = medianGap(list.map((r) => r.ts));
    out.interval = gap;
    out.coverage = gap ? Math.min(1, (n * gap) / Math.max(1, toTs - fromTs)) : null;
  }
  if (basis !== 'sensor') out.gmiReason = 'nur mit Sensordaten';
  else if (days < 14) out.gmiReason = 'erst ab 14 Tagen';
  else if (out.coverage === null || out.coverage < 0.7) out.gmiReason = 'Sensor-Abdeckung unter 70 %';
  else out.gmi = gmiFromMean(out.mean);
  return out;
}

/**
 * Unterzuckerungen: aufeinanderfolgende Werte unter der Grenze (Abstand ≤ 30 min) bilden ein Ereignis.
 * → [{ start, end, min, n }]
 */
export function hypoEvents(readings, limit, maxGapMs = 30 * 60000) {
  const sorted = readings.slice().sort((a, b) => a.ts - b.ts);
  const out = [];
  let cur = null;
  let lastTs = null;
  for (const r of sorted) {
    if (r.mgdl < limit) {
      if (cur && r.ts - lastTs <= maxGapMs) { cur.end = r.ts; cur.min = Math.min(cur.min, r.mgdl); cur.n++; }
      else { cur = { start: r.ts, end: r.ts, min: r.mgdl, n: 1 }; out.push(cur); }
    } else {
      cur = null;
    }
    lastTs = r.ts;
  }
  return out;
}

/**
 * Tagesprofil über mehrere Tage: je Zeitfenster (Standard 1 h) Median, 25–75 % und 5–95 %.
 * → [{ slot, fromMin, n, p5, p25, p50, p75, p95 }] (nur Fenster mit Werten)
 */
export function dailyProfile(readings, slotMin = 60) {
  const slots = new Map();
  for (const r of readings) {
    const d = new Date(r.ts);
    const minOfDay = d.getHours() * 60 + d.getMinutes();
    const slot = Math.floor(minOfDay / slotMin);
    if (!slots.has(slot)) slots.set(slot, []);
    slots.get(slot).push(r.mgdl);
  }
  return Array.from(slots.entries()).sort((a, b) => a[0] - b[0]).map(([slot, vals]) => {
    vals.sort((a, b) => a - b);
    return { slot, fromMin: slot * slotMin, n: vals.length, p5: percentile(vals, 5), p25: percentile(vals, 25), p50: percentile(vals, 50), p75: percentile(vals, 75), p95: percentile(vals, 95) };
  });
}

/**
 * Trendpfeil aus Sensordaten: Änderung je Minute zwischen dem letzten Wert und dem Wert 10–20 min davor.
 * Schwellen wie bei gängigen CGM-Systemen (1, 2, 3 mg/dL/min). Nur beschreibend.
 */
export function trendArrow(readings) {
  const s = readings.filter((r) => r.source === 'sensor').sort((a, b) => a.ts - b.ts);
  if (s.length < 2) return null;
  const last = s[s.length - 1];
  let prev = null;
  for (let i = s.length - 2; i >= 0; i--) {
    const dt = last.ts - s[i].ts;
    if (dt >= 10 * 60000 && dt <= 20 * 60000) { prev = s[i]; break; }
    if (dt > 20 * 60000) break;
  }
  if (!prev) return null;
  const rate = (last.mgdl - prev.mgdl) / ((last.ts - prev.ts) / 60000);
  const a = Math.abs(rate);
  const up = rate > 0;
  let arrow; let label;
  if (a < 1) { arrow = '→'; label = 'gleichbleibend'; }
  else if (a < 2) { arrow = up ? '↗' : '↘'; label = up ? 'leicht steigend' : 'leicht fallend'; }
  else if (a < 3) { arrow = up ? '↑' : '↓'; label = up ? 'steigend' : 'fallend'; }
  else { arrow = up ? '⇈' : '⇊'; label = up ? 'schnell steigend' : 'schnell fallend'; }
  return { arrow, label, rate, ts: last.ts };
}

/** Werte eines Tages (Ortszeit). */
export const readingsOn = (readings, iso) => readings.filter((r) => tsToIso(r.ts) === iso);

/** Neuester Wert. */
export const latestReading = (readings) => readings.reduce((best, r) => (!best || r.ts > best.ts ? r : best), null);

/**
 * Beispieldaten (als demo markiert, lassen sich vollständig entfernen): 14 Tage Sensorwerte alle 15 min
 * plus ein paar Handmessungen. Deterministisch (Pseudozufall mit festem Startwert).
 */
export function demoReadings(endTs, days = 14) {
  let seed = 42;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const out = [];
  const step = 15 * 60000;
  const start = endTs - days * DAY_MS;
  for (let t = start; t <= endTs; t += step) {
    const d = new Date(t);
    const h = d.getHours() + d.getMinutes() / 60;
    const meal = (c) => { const x = h - c; return x > 0 && x < 3 ? 60 * Math.sin((Math.PI * x) / 3) : 0; };
    let v = 118 + 12 * Math.sin(h / 24 * 2 * Math.PI) + meal(7.5) + meal(12.5) * 1.2 + meal(18.5) + (rnd() - 0.5) * 16;
    if (d.getDate() % 6 === 0 && h > 3 && h < 3.8) v = 64 + rnd() * 6;     // gelegentlich tief in der Nacht
    out.push({ id: `demo_s_${t}`, ts: t, mgdl: Math.round(v), source: 'sensor', context: '', note: '', demo: true });
  }
  for (let i = 0; i < days; i++) {
    const t = start + i * DAY_MS + 7 * 3600000;
    out.push({ id: `demo_m_${t}`, ts: t, mgdl: Math.round(110 + rnd() * 25), source: 'manual', context: 'fasting', note: '', demo: true });
  }
  return out;
}
