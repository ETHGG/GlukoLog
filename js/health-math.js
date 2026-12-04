/* ==========================================================================
   GlukoLog · Gesundheitswerte: reine Berechnungen (ohne DOM, getestet in tests/health.test.mjs)
   Medikamente/Supplements (Plan + Einnahmen), Blutdruck, Schlaf, Apple-Health-Import.
   Keine Dosisberechnung, keine Empfehlung: Mengen sind dein eigener Text.
   ========================================================================== */

import { addDays, clamp, isValidIso, meanOf, parseNum, parseIntDe, str, tsToIso, uid, weekdayOf, TIME_RE } from './utils.js';
import { LIMITS } from './constants.js';

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/* ---------- Medikamente & Supplements -------------------------------------------------------
   meta „medications“: [{ id, name, kind: 'med'|'supp', amount, times: ['08:00'], weekdays: [1..7], active, note,
                          history: [{ until: 'JJJJ-MM-TT', times, weekdays, active }] }]
   history hält frühere Pläne fest (gültig bis einschließlich „until“), damit Planänderungen die Vergangenheit nicht umschreiben.
   Store „medlog“:     { id, ts, date, medId, slot: '08:00' | '', name, status: 'taken' | 'skipped' }
   ------------------------------------------------------------------------------------------ */
const normTimes = (list) => Array.from(new Set((Array.isArray(list) ? list : []).map((t) => str(t).trim()).filter((t) => TIME_RE.test(t)))).sort();
const normWds = (list) => {
  const wds = Array.isArray(list) ? Array.from(new Set(list.map(Number).filter((d) => d >= 1 && d <= 7))).sort() : [];
  return wds.length ? wds : [1, 2, 3, 4, 5, 6, 7];
};
function normHistory(list) {
  const out = (Array.isArray(list) ? list : []).filter((h) => isObj(h) && isValidIso(h.until))
    .map((h) => ({ until: h.until, times: normTimes(h.times), weekdays: normWds(h.weekdays), active: h.active !== false }))
    .sort((a, b) => a.until.localeCompare(b.until));
  return out.filter((h, i) => !out[i + 1] || out[i + 1].until !== h.until);
}
export function normMedication(m) {
  if (!isObj(m) || !str(m.name).trim()) return null;
  const times = normTimes(m.times);
  const wds = normWds(m.weekdays);
  const history = normHistory(m.history);
  const out = {
    ...m,
    id: str(m.id) || uid('med'),
    name: str(m.name).trim().slice(0, 60),
    kind: m.kind === 'supp' ? 'supp' : 'med',
    amount: str(m.amount).trim().slice(0, 40),
    times,
    weekdays: wds.length ? wds : [1, 2, 3, 4, 5, 6, 7],
    active: m.active !== false,
    note: str(m.note).trim().slice(0, 200)
  };
  if (history.length) out.history = history; else delete out.history;
  return out;
}
const schedKey = (p) => JSON.stringify([p.times, p.weekdays, p.active !== false]);
/** Plan, der an einem Tag galt: der früheste Verlaufseintrag mit until ≥ Tag, sonst der aktuelle. */
export function planOn(m, date) {
  for (const h of m.history || []) if (date <= h.until) return h;
  return m;
}
/**
 * Geänderten Plan sichern: Haben sich Uhrzeiten, Wochentage oder „aktiv“ geändert, gilt der alte Plan bis gestern
 * weiter (heute zählt schon der neue). Mehrere Änderungen am selben Tag ergeben nur einen Verlaufseintrag.
 */
export function withPlanChange(cur, next, today) {
  const rec = normMedication(next);
  if (!cur || !rec) return rec;
  const old = normMedication(cur);
  if (schedKey(old) === schedKey(rec)) return rec;
  const until = addDays(today, -1);
  const createdDay = Number.isFinite(Number(old.createdAt)) ? tsToIso(Number(old.createdAt)) : null;
  if (createdDay && createdDay > until) return rec;   // erst heute angelegt: keine Vergangenheit
  const hist = (old.history || []).slice();
  if (!hist.length || hist[hist.length - 1].until < until) hist.push({ until, times: old.times, weekdays: old.weekdays, active: old.active });
  return normMedication({ ...rec, history: hist });
}
export const normMedicationList = (list) => (Array.isArray(list) ? list : []).map(normMedication).filter(Boolean);

/** Einnahme-Zeitpunkte eines Tages: je Plan-Uhrzeit ein Eintrag; ohne Uhrzeit einer („bei Bedarf“ nicht – das ist kein Plan). */
export function dueOn(meds, date) {
  const wd = weekdayOf(date);
  const out = [];
  for (const m of meds) {
    const p = planOn(m, date);
    if (!p.active || !p.weekdays.includes(wd)) continue;
    const slots = p.times.length ? p.times : [''];
    for (const slot of slots) out.push({ med: m, slot });
  }
  return out.sort((a, b) => (a.slot || '99').localeCompare(b.slot || '99') || a.med.name.localeCompare(b.med.name, 'de'));
}

/** Eintrag zu einem Zeitpunkt (Medikament + Uhrzeit + Tag). */
export const logFor = (medlog, medId, date, slot) => medlog.find((l) => l.medId === medId && l.date === date && (l.slot || '') === (slot || ''));

/** Stand eines Tages: fällig, genommen, ausgelassen, offen. */
export function dayAdherence(meds, medlog, date) {
  const due = dueOn(meds, date);
  let taken = 0; let skipped = 0;
  for (const d of due) {
    const l = logFor(medlog, d.med.id, date, d.slot);
    if (l && l.status === 'skipped') skipped++;
    else if (l) taken++;
  }
  return { due: due.length, taken, skipped, open: due.length - taken - skipped };
}

/**
 * Serie: Tage in Folge (rückwärts), an denen alle geplanten Einnahmen abgehakt sind. Heute zählt mit, sobald er
 * vollständig ist; ein noch offener heutiger Tag unterbricht die Serie nicht. Tage ohne Plan werden übersprungen.
 * Nur Tage ab dem frühesten Plan-Eintrag (createdFrom) zählen.
 */
export function medStreak(meds, medlog, today, createdFrom = null) {
  let streak = 0;
  for (let i = 0; i < 400; i++) {
    const d = addDays(today, -i);
    if (createdFrom && d < createdFrom) break;
    const a = dayAdherence(meds, medlog, d);
    if (!a.due) continue;
    if (a.taken === a.due) { streak++; continue; }
    if (i === 0) continue;
    break;
  }
  return streak;
}

/* ---------- Blutdruck ---------- */
/** Schnitt morgens (4–12 Uhr) und abends (17–24 Uhr) in einem Zeitraum. */
export function bpAverages(vitals, fromTs, toTs) {
  const inR = vitals.filter((v) => v.ts >= fromTs && v.ts <= toTs && v.sys > 0 && v.dia > 0);
  const hour = (ts) => new Date(ts).getHours();
  const avg = (list) => (list.length ? { sys: Math.round(meanOf(list.map((v) => v.sys))), dia: Math.round(meanOf(list.map((v) => v.dia))), n: list.length } : null);
  return {
    all: avg(inR),
    morning: avg(inR.filter((v) => hour(v.ts) >= 4 && hour(v.ts) < 12)),
    evening: avg(inR.filter((v) => hour(v.ts) >= 17)),
    n: inR.length
  };
}

/* ---------- Schlaf ---------- */
/** „7:30“, „7,5“, „450“ (Minuten) → Minuten; null bei Unsinn. */
export function parseSleepMinutes(v) {
  const s = str(v).trim();
  if (!s) return null;
  // Stunden:Minuten – „7:30“, „7h30“ und „7.30“ (Punkt mit genau zwei Ziffern); Komma = Dezimalstunden („7,5“)
  const hm = s.match(/^(\d{1,2})\s*(?::|h|\.(?=\d{2}\b))\s*(\d{1,2})\s*(min)?$/i);
  if (hm) { const h = Number(hm[1]); const m = Number(hm[2]); return m < 60 && h <= 24 ? h * 60 + m : null; }
  const n = parseNum(s.replace(/\s*(std|h|stunden)\.?$/i, ''));
  if (n === null) return null;
  const min = n <= 24 ? Math.round(n * 60) : Math.round(n);
  return min >= 0 && min <= 24 * 60 ? min : null;
}
/**
 * Blutdruck gegen dein eigenes Ziel („systolisch unter … / diastolisch unter …“). Ohne Ziel: null (keine Einordnung).
 * → { zone: 'in'|'high', symbol, label }
 */
export function classifyBp(sys, dia, settings) {
  const ts = settings && settings.bpTargetSys;
  const td = settings && settings.bpTargetDia;
  if (!Number.isFinite(ts) || !Number.isFinite(td) || !Number.isFinite(Number(sys)) || !Number.isFinite(Number(dia))) return null;
  return Number(sys) < ts && Number(dia) < td
    ? { zone: 'in', symbol: '●', label: 'unter deinem Ziel' }
    : { zone: 'high', symbol: '▲', label: 'nicht unter deinem Ziel' };
}
export const fmtSleep = (min) => (min === null || min === undefined ? '–' : `${Math.floor(min / 60)}:${String(Math.round(min % 60)).padStart(2, '0')} h`);

/* ======================================================================
   Apple Health – export.xml schrittweise lesen
   ====================================================================== */
export const HK_TYPES = {
  HKQuantityTypeIdentifierStepCount: 'steps',
  HKQuantityTypeIdentifierActiveEnergyBurned: 'activeKcal',
  HKQuantityTypeIdentifierRestingHeartRate: 'restingHr',
  HKQuantityTypeIdentifierBodyMass: 'weight',
  HKQuantityTypeIdentifierBloodPressureSystolic: 'sys',
  HKQuantityTypeIdentifierBloodPressureDiastolic: 'dia',
  HKQuantityTypeIdentifierBloodGlucose: 'glucose',
  HKCategoryTypeIdentifierSleepAnalysis: 'sleep'
};
export const HEALTH_KINDS = [
  { id: 'steps', label: 'Schritte' },
  { id: 'activeKcal', label: 'Aktive Kalorien' },
  { id: 'restingHr', label: 'Ruhepuls' },
  { id: 'weight', label: 'Gewicht' },
  { id: 'bp', label: 'Blutdruck' },
  { id: 'glucose', label: 'Blutzucker' },
  { id: 'sleep', label: 'Schlaf' }
];

/** „2026-12-01 08:15:00 +0100“ → Zeitstempel (ms); null bei Unsinn. */
export function parseHealthDate(s) {
  const m = str(s).match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}(?::\d{2})?)\s*([+-]\d{2}):?(\d{2})?$/);
  if (!m) return null;
  const t = Date.parse(`${m[1]}T${m[2].length === 5 ? `${m[2]}:00` : m[2]}${m[3]}:${m[4] || '00'}`);
  return Number.isFinite(t) ? t : null;
}

const ATTR_RE = /([A-Za-z]+)="([^"]*)"/g;
const unXml = (s) => s.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
/** Attribute eines <Record …>-Tags. */
export function parseRecordTag(tag) {
  const a = {};
  for (const m of tag.matchAll(ATTR_RE)) a[m[1]] = unXml(m[2]);
  return a;
}

/**
 * Sammelt Datensätze aus beliebig zerteilten Text-Stücken (Streaming). Nur bekannte Typen; der Rest wird
 * ohne Speicher überlesen. add(chunk) beliebig oft, dann finish().
 */
export class HealthScanner {
  constructor() { this.buf = ''; this.agg = new HealthAggregator(); this.records = 0; }
  push(chunk) {
    this.buf += chunk;
    let i = 0;
    for (;;) {
      const s = this.buf.indexOf('<Record ', i);
      if (s < 0) { i = Math.max(i, this.buf.length - 8); break; }
      const e = this.buf.indexOf('>', s);
      if (e < 0) { i = s; break; }
      const tag = this.buf.slice(s, e);
      i = e + 1;
      const tm = tag.match(/ type="([^"]+)"/);
      if (!tm || !HK_TYPES[tm[1]]) continue;
      this.records++;
      this.agg.add(parseRecordTag(tag));
    }
    this.buf = this.buf.slice(i);
  }
  finish() { this.buf = ''; return this.agg; }
}

/** Fasst Rohdaten zusammen; doppelte Quellen (iPhone + Watch) werden je Tag nicht addiert – die größte Quelle zählt. */
export class HealthAggregator {
  constructor() {
    this.sum = { steps: new Map(), activeKcal: new Map() };     // date → Map(source → sum)
    this.hr = new Map();                                          // date → [bpm]
    this.weight = new Map();                                      // date → { ts, kg }
    this.bpParts = new Map();                                     // ts → { sys, dia }
    this.glucose = [];                                            // { ts, mgdl }
    this.sleep = new Map();                                       // date (Aufwachtag) → Map(source → [[s, e]])
    this.minTs = null; this.maxTs = null;
  }
  seen(ts) { if (this.minTs === null || ts < this.minTs) this.minTs = ts; if (this.maxTs === null || ts > this.maxTs) this.maxTs = ts; }
  add(a) {
    const kind = HK_TYPES[a.type];
    const start = parseHealthDate(a.startDate);
    if (!kind || start === null) return;
    const end = parseHealthDate(a.endDate) ?? start;
    const src = a.sourceName || '?';
    const v = parseNum(String(a.value || '').replace(',', '.'));
    const date = tsToIso(start);
    if (kind === 'sleep') {
      if (!/Asleep/.test(a.value || '')) return;                // nur Schlaf, nicht „im Bett“ oder „wach“
      const day = tsToIso(end);
      if (!this.sleep.has(day)) this.sleep.set(day, new Map());
      const m = this.sleep.get(day);
      if (!m.has(src)) m.set(src, []);
      m.get(src).push([start, end]);
      this.seen(end);
      return;
    }
    if (v === null) return;
    this.seen(start);
    if (kind === 'steps' || kind === 'activeKcal') {
      const val = kind === 'activeKcal' && /kJ/i.test(a.unit || '') ? v / 4.184 : v;
      if (!this.sum[kind].has(date)) this.sum[kind].set(date, new Map());
      const m = this.sum[kind].get(date);
      m.set(src, (m.get(src) || 0) + val);
    } else if (kind === 'restingHr') {
      if (!this.hr.has(date)) this.hr.set(date, []);
      this.hr.get(date).push(v);
    } else if (kind === 'weight') {
      const kg = /lb/i.test(a.unit || '') ? v * 0.45359237 : (/^g$/i.test(a.unit || '') ? v / 1000 : v);
      const cur = this.weight.get(date);
      if (!cur || start >= cur.ts) this.weight.set(date, { ts: start, kg });
    } else if (kind === 'sys' || kind === 'dia') {
      const cur = this.bpParts.get(start) || {};
      cur[kind] = v;
      this.bpParts.set(start, cur);
    } else if (kind === 'glucose') {
      const mgdl = /mmol/i.test(a.unit || '') ? v * 18.016 : v;
      this.glucose.push({ ts: start, mgdl });
    }
  }
  /** Ergebnis je Art als Liste mit Datum/Zeit, sortiert. */
  result() {
    const maxSource = (m) => Math.max(...m.values());
    const union = (list) => {
      const s = list.slice().sort((x, y) => x[0] - y[0]);
      let total = 0; let cs = null; let ce = null;
      for (const [a, b] of s) {
        if (cs === null) { cs = a; ce = b; continue; }
        if (a <= ce) ce = Math.max(ce, b); else { total += ce - cs; cs = a; ce = b; }
      }
      if (cs !== null) total += ce - cs;
      return total;
    };
    const out = { steps: [], activeKcal: [], restingHr: [], weight: [], bp: [], glucose: [], sleep: [] };
    for (const k of ['steps', 'activeKcal']) for (const [date, m] of this.sum[k]) out[k].push({ date, value: Math.round(maxSource(m)) });
    for (const [date, list] of this.hr) out.restingHr.push({ date, value: Math.round(meanOf(list)) });
    for (const [date, w] of this.weight) out.weight.push({ date, ts: w.ts, value: Math.round(w.kg * 100) / 100 });
    for (const [ts, p] of this.bpParts) if (p.sys && p.dia) out.bp.push({ date: tsToIso(ts), ts, sys: Math.round(p.sys), dia: Math.round(p.dia) });
    for (const g of this.glucose) out.glucose.push({ date: tsToIso(g.ts), ts: g.ts, value: Math.round(g.mgdl) });
    for (const [date, m] of this.sleep) {
      const per = [...m.values()].map((l) => union(l) / 60000);
      out.sleep.push({ date, value: Math.round(Math.max(...per)) });
    }
    for (const k of Object.keys(out)) out[k].sort((a, b) => (a.ts && b.ts ? a.ts - b.ts : a.date.localeCompare(b.date)));
    return out;
  }
}

/* ---------- Kurzbefehl (Text aus der Zwischenablage) ----------
   Eine Zeile je Wert: Art; Datum[ Uhrzeit]; Wert[; Wert2 | Einheit]
   Art: deutsche oder englische Namen, auch wie in Health („Ruheherzfrequenz“, „Aktive Energie“, „Blutdruck systolisch“).
   Datum: TT.MM.JJJJ, TT.MM.JJ, „3. Dez. 2026“, JJJJ-MM-TT oder ISO mit Zeitzone; Uhrzeit HH:MM, auch „, 07:10“ oder „um 07:10 Uhr“.
   Wert: deutsche oder englische Zahl, gern mit Einheit („84,2 kg“, „7.450 Schritte“, „6,9 mmol/L“, „7 Std. 20 Min.“).
   Blutdruck: „135/85“, zwei Werte, oder getrennte Zeilen systolisch/diastolisch zur selben Minute.
   Mehrere Zeilen am selben Tag: Schritte und aktive kcal werden addiert, Ruhepuls gemittelt, Schlaf addiert.
   Trennzeichen ; oder Tab. */
const SC_ALIASES = {
  steps: ['schritte', 'schrittzahl', 'steps', 'stepcount'],
  activeKcal: ['aktivkcal', 'aktivekcal', 'aktivekalorien', 'aktiveenergie', 'aktiveenergieverbrauch', 'aktivenergie', 'activeenergy', 'activeenergyburned', 'activekcal'],
  restingHr: ['ruhepuls', 'ruheherzfrequenz', 'herzfrequenzinruhe', 'restingheartrate', 'restinghr'],
  weight: ['gewicht', 'körpergewicht', 'koerpergewicht', 'weight', 'bodymass'],
  bp: ['blutdruck', 'bloodpressure'],
  bpSys: ['blutdrucksystolisch', 'systolisch', 'systolischerblutdruck', 'bloodpressuresystolic', 'systolic'],
  bpDia: ['blutdruckdiastolisch', 'diastolisch', 'diastolischerblutdruck', 'bloodpressurediastolic', 'diastolic'],
  glucose: ['blutzucker', 'blutglukose', 'blutglucose', 'glukose', 'glucose', 'bloodglucose'],
  sleep: ['schlaf', 'schlafdauer', 'schlafanalyse', 'sleep', 'sleepanalysis']
};
const SC_KIND = Object.fromEntries(Object.entries(SC_ALIASES).flatMap(([k, list]) => list.map((a) => [a, k])));
export const scKind = (s) => SC_KIND[str(s).toLowerCase().replace(/[^a-zäöüß]/g, '')] || null;

const MONTHS = { jan: 1, januar: 1, feb: 2, februar: 2, mär: 3, mar: 3, märz: 3, maerz: 3, apr: 4, april: 4, mai: 5, may: 5, jun: 6, juni: 6, june: 6, jul: 7, juli: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, okt: 10, oct: 10, oktober: 10, october: 10, nov: 11, november: 11, dez: 12, dec: 12, dezember: 12, december: 12 };

/** Datum (und Uhrzeit) aus den üblichen Formaten der Kurzbefehle-App. → { date, ts, hasTime } oder null. */
export function parseScDate(s) {
  let t = str(s).trim().replace(/\s+/g, ' ');
  if (!t) return null;
  // ISO mit Zeitzone (z. B. 2026-12-03T07:10:00+01:00): als Zeitpunkt lesen, Ortsdatum daraus
  if (/^\d{4}-\d{2}-\d{2}T\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/.test(t)) {
    const ts = Date.parse(t);
    if (!Number.isFinite(ts)) return null;
    return { date: tsToIso(ts), ts, hasTime: true };
  }
  let iso = null;
  let rest = '';
  let m = t.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4}|\d{2})(?!\d)(.*)$/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    iso = `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; rest = m[4];
  } else if ((m = t.match(/^(\d{4})-(\d{2})-(\d{2})(.*)$/))) {
    iso = `${m[1]}-${m[2]}-${m[3]}`; rest = m[4];
  } else if ((m = t.match(/^(\d{1,2})\.? ?([A-Za-zäÄ]+)\.? (\d{4})(.*)$/))) {
    const mon = MONTHS[m[2].toLowerCase()];
    if (!mon) return null;
    iso = `${m[3]}-${String(mon).padStart(2, '0')}-${m[1].padStart(2, '0')}`; rest = m[4];
  } else return null;
  if (!isValidIso(iso)) return null;
  let hh = 12; let mm = 0; let hasTime = false;
  rest = rest.replace(/^[ ,T]*(um )?/i, '').replace(/ ?Uhr$/i, '').trim();
  if (rest) {
    const tm = rest.match(/^(\d{1,2}):(\d{2})(?::\d{2})?(?: ?([AaPp])\.? ?[Mm]\.?)?$/);
    if (!tm) return null;
    hh = Number(tm[1]); mm = Number(tm[2]);
    if (tm[3]) { const pm = /p/i.test(tm[3]); if (hh === 12) hh = pm ? 12 : 0; else if (pm) hh += 12; }
    if (hh > 23 || mm > 59) return null;
    hasTime = true;
  }
  const d = new Date(`${iso}T12:00:00`);
  d.setHours(hh, mm, 0, 0);
  return { date: iso, ts: d.getTime(), hasTime };
}

/** Ganze Zahl mit deutschem oder englischem Tausendertrenner („7.450“, „7,450“, „7 450“). */
export function parseIntLoose(v) {
  const s = str(v).trim().replace(/[\s\u00a0\u202f]/g, '');
  if (/^[1-9]\d{0,2}(,\d{3})+$/.test(s)) return Number(s.replace(/,/g, ''));
  return parseIntDe(s);
}
/** Zahl am Anfang + Einheit dahinter: „84,2 kg“ → { num: '84,2', unit: 'kg' }. */
function splitValue(v) {
  const m = str(v).trim().match(/^([+-]?\d[\d.,\s\u00a0\u202f]*)(.*)$/);
  return m ? { num: m[1].replace(/[.,\s\u00a0\u202f]+$/, ''), unit: m[2].trim() } : { num: '', unit: '' };
}
/** Schlafdauer auch als „7 Std. 20 Min.“, „7h 20m“ oder „440 min“. */
function parseSleepLoose(v) {
  const s = str(v).trim();
  const hm = s.match(/^(\d{1,2})\s*(?:std|stunden|h|hr|hrs)\.?\s*(?:(\d{1,2})\s*(?:min|minuten|m)\.?)?$/i);
  if (hm) return Number(hm[1]) * 60 + Number(hm[2] || 0);
  const mOnly = s.match(/^(\d{1,4})\s*(?:min|minuten)\.?$/i);
  if (mOnly) { const n = Number(mOnly[1]); return n <= 24 * 60 ? n : null; }
  return parseSleepMinutes(s);
}

/** Text aus dem Kurzbefehl → dasselbe Format wie HealthAggregator.result(), dazu ungelesene Zeilen (Nummer und Text). */
export function parseShortcutText(text) {
  const out = { steps: [], activeKcal: [], restingHr: [], weight: [], bp: [], glucose: [], sleep: [] };
  const bad = [];
  const badText = [];
  const daily = { steps: new Map(), activeKcal: new Map(), restingHr: new Map(), sleep: new Map() };
  const bpHalf = new Map();   // Minute → { sys, dia, date, ts }
  const lines = str(text).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const fail = (n, line) => { bad.push(n + 1); if (badText.length < 5) badText.push(line.slice(0, 80)); };
  lines.forEach((line, n) => {
    const parts = line.split(/\s*[;\t]\s*/);
    const kind = scKind(parts[0]);
    const when = parseScDate(parts[1]);
    if (!kind || !when || parts.length < 3 || !str(parts[2]).trim()) { fail(n, line); return; }
    if (kind === 'bp') {
      const pair = parts.length >= 4 && /\d/.test(parts[3]) ? [parts[2], parts[3]] : String(parts[2]).split('/');
      const sys = parseNum(splitValue(pair[0]).num); const dia = parseNum(splitValue(pair[1] || '').num);
      if (sys === null || dia === null) { fail(n, line); return; }
      out.bp.push({ date: when.date, ts: when.ts, sys: Math.round(sys), dia: Math.round(dia) });
      return;
    }
    if (kind === 'bpSys' || kind === 'bpDia') {
      const v = parseNum(splitValue(parts[2]).num);
      if (v === null) { fail(n, line); return; }
      const key = Math.floor(when.ts / 60000);
      const e = bpHalf.get(key) || { date: when.date, ts: when.ts };
      e[kind === 'bpSys' ? 'sys' : 'dia'] = Math.round(v);
      bpHalf.set(key, e);
      return;
    }
    const { num, unit } = splitValue(parts[2]);
    const unitAll = `${unit} ${parts.slice(3).join(' ')}`;
    let v;
    if (kind === 'sleep') v = parseSleepLoose(parts[2]);
    else if (kind === 'steps' || kind === 'activeKcal' || kind === 'restingHr') v = parseIntLoose(num);   // „7.450“ ist keine Dezimalzahl
    else v = parseNum(num);
    if (v === null || !Number.isFinite(v)) { fail(n, line); return; }
    if (kind === 'activeKcal' && /\bkj\b/i.test(unitAll)) v /= 4.184;
    if (kind === 'weight') {
      if (/\b(lb|lbs|pfund)\b/i.test(unitAll)) v *= 0.45359237;
      out.weight.push({ date: when.date, ts: when.ts, value: Math.round(v * 100) / 100 });
    } else if (kind === 'glucose') {
      out.glucose.push({ date: when.date, ts: when.ts, value: Math.round(/mmol/i.test(unitAll) ? v * 18.016 : v) });
    } else {
      const map = daily[kind];
      const cur = map.get(when.date) || [];
      cur.push(v);
      map.set(when.date, cur);
    }
  });
  for (const [k, map] of Object.entries(daily)) {
    for (const [date, vals] of map) {
      const total = k === 'restingHr' ? meanOf(vals) : vals.reduce((a, b) => a + b, 0);
      out[k].push({ date, value: Math.round(total) });
    }
    out[k].sort((a, b) => a.date.localeCompare(b.date));
  }
  for (const e of bpHalf.values()) {
    if (e.sys !== undefined && e.dia !== undefined) out.bp.push({ date: e.date, ts: e.ts, sys: e.sys, dia: e.dia });
  }
  out.bp.sort((a, b) => a.ts - b.ts);
  return { data: out, lines: lines.length, bad, badText };
}

/**
 * Was würde eingespielt? Zeitraum und Arten wählbar, Dubletten übersprungen:
 *   Tageswerte (Schritte, aktive kcal, Ruhepuls, Schlaf): nur, wenn der Tag dafür noch leer ist.
 *   Gewicht: nur an Tagen ohne Gewicht. Blutdruck/Blutzucker: nicht, wenn zur selben Minute schon einer da ist.
 * Unplausible Werte fallen weg (Gewicht 30–350 kg, Blutdruck in den App-Grenzen, Blutzucker 10–1000 mg/dL).
 */
export function planHealthImport(data, { from, to, kinds }, existing) {
  const want = new Set(kinds);
  const inR = (d) => (!from || d >= from) && (!to || d <= to);
  const minute = (ts) => Math.floor(ts / 60000);
  const glucoseMinutes = new Set((existing.glucose || []).map((r) => minute(r.ts)));
  const bpMinutes = new Set((existing.vitals || []).map((r) => minute(r.ts)));
  const weightDays = new Set((existing.weights || []).filter((w) => w.kg !== undefined).map((w) => w.date));
  const daily = existing.daily || new Map();
  const plan = { daily: new Map(), weights: [], vitals: [], glucose: [], counts: {}, skipped: {} };
  const count = (k, ok) => { const t = ok ? plan.counts : plan.skipped; t[k] = (t[k] || 0) + 1; };
  const DAILY_FIELD = { steps: 'steps', activeKcal: 'activeKcal', restingHr: 'restingHr', sleep: 'sleepMin' };
  const DAILY_RANGE = { steps: [0, 200000], activeKcal: [0, 10000], restingHr: [25, 220], sleep: [0, 24 * 60] };
  for (const k of Object.keys(DAILY_FIELD)) {
    if (!want.has(k)) continue;
    for (const r of data[k] || []) {
      if (!inR(r.date)) continue;
      const f = DAILY_FIELD[k];
      const [lo, hi] = DAILY_RANGE[k];
      if (!(r.value >= lo && r.value <= hi)) { count(k, false); continue; }
      const cur = daily.get(r.date);
      if (cur && cur[f] !== undefined && cur[f] !== null) { count(k, false); continue; }
      const patch = plan.daily.get(r.date) || {};
      if (patch[f] !== undefined) { count(k, false); continue; }
      patch[f] = r.value;
      plan.daily.set(r.date, patch);
      count(k, true);
    }
  }
  if (want.has('weight')) {
    for (const r of data.weight || []) {
      if (!inR(r.date)) continue;
      if (r.value < LIMITS.weightKg[0] || r.value > LIMITS.weightKg[1] || weightDays.has(r.date)) { count('weight', false); continue; }
      weightDays.add(r.date);
      plan.weights.push({ id: uid('bw'), date: r.date, createdAt: r.ts || Date.now(), kg: r.value, source: 'health' });
      count('weight', true);
    }
  }
  if (want.has('bp')) {
    for (const r of data.bp || []) {
      if (!inR(r.date)) continue;
      const ok = r.sys >= LIMITS.sys[0] && r.sys <= LIMITS.sys[1] && r.dia >= LIMITS.dia[0] && r.dia <= LIMITS.dia[1] && r.dia < r.sys;
      if (!ok || bpMinutes.has(minute(r.ts))) { count('bp', false); continue; }
      bpMinutes.add(minute(r.ts));
      plan.vitals.push({ id: uid('bp'), ts: r.ts, sys: r.sys, dia: r.dia, pulse: null, source: 'health' });
      count('bp', true);
    }
  }
  if (want.has('glucose')) {
    for (const r of data.glucose || []) {
      if (!inR(r.date)) continue;
      if (r.value < LIMITS.glucoseHardMgdl[0] || r.value > LIMITS.glucoseHardMgdl[1] || glucoseMinutes.has(minute(r.ts))) { count('glucose', false); continue; }
      glucoseMinutes.add(minute(r.ts));
      plan.glucose.push({ id: uid('g'), ts: r.ts, mgdl: clamp(r.value, 10, 1000), source: 'health' });
      count('glucose', true);
    }
  }
  plan.total = Object.values(plan.counts).reduce((a, b) => a + b, 0);
  return plan;
}

/** Zeitraum (erstes/letztes Datum) und Anzahl je Art – für die Vorschau. */
export function healthSummary(data) {
  const out = {};
  for (const k of Object.keys(data)) {
    const list = data[k];
    if (!list.length) continue;
    const dates = list.map((r) => r.date).sort();
    out[k] = { n: list.length, from: dates[0], to: dates[dates.length - 1] };
  }
  return out;
}

/* ======================================================================
   ZIP (export.zip) ohne Bibliothek: Zentralverzeichnis lesen, export.xml finden, entpacken
   über DecompressionStream('deflate-raw') – Stück für Stück, auch bei mehreren 100 MB.
   ====================================================================== */
const u16 = (dv, o) => dv.getUint16(o, true);
const u32 = (dv, o) => dv.getUint32(o, true);
const u64 = (dv, o) => dv.getUint32(o, true) + dv.getUint32(o + 4, true) * 2 ** 32;

/** Einträge des Zentralverzeichnisses: { name, method, compSize, size, localOffset }. blobLike: File/Blob. */
export async function zipEntries(blobLike) {
  const size = blobLike.size;
  const tailLen = Math.min(size, 65557 + 20);
  const tail = new DataView(await blobLike.slice(size - tailLen, size).arrayBuffer());
  let eocd = -1;
  for (let i = tailLen - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Keine ZIP-Datei');
  let count = u16(tail, eocd + 10);
  let cdSize = u32(tail, eocd + 12);
  let cdOffset = u32(tail, eocd + 16);
  // ZIP64
  if ((cdOffset === 0xffffffff || count === 0xffff) && eocd >= 20 && tail.getUint32(eocd - 20, true) === 0x07064b50) {
    const z64off = u64(tail, eocd - 20 + 8);
    const z = new DataView(await blobLike.slice(z64off, z64off + 56).arrayBuffer());
    count = u64(z, 32); cdSize = u64(z, 40); cdOffset = u64(z, 48);
  }
  const cd = new DataView(await blobLike.slice(cdOffset, cdOffset + cdSize).arrayBuffer());
  const dec = new TextDecoder();
  const out = [];
  let p = 0;
  for (let n = 0; n < count && p + 46 <= cd.byteLength; n++) {
    if (cd.getUint32(p, true) !== 0x02014b50) break;
    const method = u16(cd, p + 10);
    let compSize = u32(cd, p + 20);
    let usize = u32(cd, p + 24);
    const nameLen = u16(cd, p + 28); const extraLen = u16(cd, p + 30); const commentLen = u16(cd, p + 32);
    let localOffset = u32(cd, p + 42);
    const name = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLen));
    let e = p + 46 + nameLen;
    const eEnd = e + extraLen;
    while (e + 4 <= eEnd) {
      const id = u16(cd, e); const len = u16(cd, e + 2);
      if (id === 0x0001) {
        let q = e + 4;
        if (usize === 0xffffffff) { usize = u64(cd, q); q += 8; }
        if (compSize === 0xffffffff) { compSize = u64(cd, q); q += 8; }
        if (localOffset === 0xffffffff) { localOffset = u64(cd, q); }
      }
      e += 4 + len;
    }
    out.push({ name, method, compSize, size: usize, localOffset });
    p = eEnd + commentLen;
  }
  return out;
}

/** Die Haupt-Exportdatei im ZIP (export.xml bzw. Export.xml / exportieren.xml, nicht export_cda.xml). */
export function pickExportEntry(entries) {
  const xml = entries.filter((e) => /\.xml$/i.test(e.name) && !/cda/i.test(e.name) && !/__MACOSX/.test(e.name));
  return xml.find((e) => /(^|\/)(export|exportieren)\.xml$/i.test(e.name)) || xml.sort((a, b) => b.size - a.size)[0] || null;
}

/** Datenstrom (entpackt) eines Eintrags. */
export async function zipEntryStream(blobLike, entry) {
  const head = new DataView(await blobLike.slice(entry.localOffset, entry.localOffset + 30).arrayBuffer());
  if (head.getUint32(0, true) !== 0x04034b50) throw new Error('ZIP-Eintrag beschädigt');
  const start = entry.localOffset + 30 + u16(head, 26) + u16(head, 28);
  const raw = blobLike.slice(start, start + entry.compSize).stream();
  if (entry.method === 0) return raw;
  if (entry.method !== 8) throw new Error('Unbekannte ZIP-Kompression');
  if (typeof DecompressionStream === 'undefined') throw new Error('Dieser Browser kann ZIP nicht entpacken – bitte export.xml direkt wählen.');
  return raw.pipeThrough(new DecompressionStream('deflate-raw'));
}

/**
 * Liest eine Apple-Health-Datei (ZIP oder XML) Stück für Stück. onProgress(fraction, records).
 * signal: AbortSignal zum Abbrechen. Gibt das Ergebnis von HealthAggregator.result() zurück.
 */
export async function readHealthFile(file, { onProgress = () => {}, signal = null } = {}) {
  const isZip = /\.zip$/i.test(file.name) || (await file.slice(0, 4).arrayBuffer().then((b) => new DataView(b).getUint32(0, true) === 0x04034b50));
  let stream; let total;
  if (isZip) {
    const entry = pickExportEntry(await zipEntries(file));
    if (!entry) throw new Error('Im ZIP ist keine export.xml.');
    stream = await zipEntryStream(file, entry);
    total = entry.size || entry.compSize * 8;
  } else { stream = file.stream(); total = file.size; }
  const scanner = new HealthScanner();
  const reader = stream.getReader();
  const dec = new TextDecoder('utf-8');
  let read = 0; let last = 0;
  for (;;) {
    if (signal && signal.aborted) { reader.cancel().catch(() => {}); throw new DOMException('Abgebrochen', 'AbortError'); }
    const { value, done } = await reader.read();
    if (done) break;
    read += value.byteLength;
    scanner.push(dec.decode(value, { stream: true }));
    if (read - last > 2e6) { last = read; onProgress(Math.min(0.99, read / total), scanner.records); await new Promise((r) => setTimeout(r, 0)); }
  }
  scanner.push(dec.decode());
  onProgress(1, scanner.records);
  return { data: scanner.finish().result(), records: scanner.records };
}
