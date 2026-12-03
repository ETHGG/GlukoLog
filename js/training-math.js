/* ==========================================================================
   GlukoLog · Krafttraining: Datenmodell, Plan-Logik und Formeln (rein, ohne DOM)
   Übernommen aus IRONLOG (gleiches Datenformat, IRONLOG-Backups bleiben lesbar).
   Nur beschreibend: keine Bewertung, keine Empfehlung.
   ========================================================================== */

import { addDays, clamp, dayIndex, mondayOf, numToInput, pad2, parseNum, isValidIso, isoTs, uid, weekdayOf } from './utils.js';

/* ---------- Konstanten ---------- */
export const MAX_TIMER_SEC = 12600; // 3,5 Stunden – schützt vor vergessenem Timer über Nacht
export const SET_TYPES = ['normal', 'warmup', 'dropset'];
export const SET_TYPE_NAMES = { normal: 'Arbeitssatz', warmup: 'Aufwärmsatz', dropset: 'Dropsatz' };
export const SKIP_KINDS = ['skip', 'sick'];
export const SKIP_META = {
  skip: { label: 'Geskippt', text: 'Ausgelassen – steht so im Kalender.' },
  sick: { label: 'Krank', text: 'Krank eingetragen – zählt in der Konsistenz nicht als ausgelassen.' }
};
export const WEEKDAYS_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
export const WEEKDAYS_LONG = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];

export const CATEGORIES = [
  { id: 'Brust', name: 'Brust', defaultTarget: 6 },
  { id: 'Rücken', name: 'Rücken', defaultTarget: 8 },
  { id: 'Schultern', name: 'Schultern', defaultTarget: 12 },
  { id: 'Bizeps', name: 'Bizeps', defaultTarget: 8 },
  { id: 'Trizeps', name: 'Trizeps', defaultTarget: 8 },
  { id: 'Beine', name: 'Beine', defaultTarget: 10 },
  { id: 'Po', name: 'Po', defaultTarget: 4 },
  { id: 'Bauch', name: 'Bauch', defaultTarget: 4 },
  { id: 'Sonstiges', name: 'Sonstiges', defaultTarget: 4 }
];
export const CATEGORY_IDS = CATEGORIES.map((c) => c.id);
export const DEFAULT_VOLUME_TARGETS = Object.fromEntries(CATEGORIES.map((c) => [c.id, c.defaultTarget]));

/** Grundausstattung für die Bibliothek (nur auf Wunsch, je Übung ein „Standard-Gerät“). */
export const STARTER_EXERCISES = [
  ['Brustpresse', 'Brust', 'pin'], ['Bankdrücken', 'Brust', 'kg'], ['Butterfly', 'Brust', 'pin'],
  ['Latzug', 'Rücken', 'pin'], ['Rudern sitzend', 'Rücken', 'pin'], ['Rückenstrecker', 'Rücken', 'pin'],
  ['Schulterdrücken', 'Schultern', 'pin'], ['Seitheben', 'Schultern', 'kg'], ['Reverse Butterfly', 'Schultern', 'pin'],
  ['Bizeps-Curls', 'Bizeps', 'kg'], ['Trizeps-Pushdowns', 'Trizeps', 'pin'],
  ['Beinpresse', 'Beine', 'kg'], ['Beinstrecker', 'Beine', 'pin'], ['Beinbeuger', 'Beine', 'pin'], ['Wadenheben', 'Beine', 'kg'],
  ['Abduktoren-Maschine', 'Po', 'pin'], ['Bauchmaschine', 'Bauch', 'pin'], ['Crunches', 'Bauch', 'kg']
];

/* ---------- Kleine Helfer ---------- */
const str = (v, fallback = '') => (typeof v === 'string' ? v : (v === null || v === undefined ? fallback : String(v)));
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

export const isRealSet = (s) => Number(s.reps) > 0;
export const realSets = (entry) => entry.sets.filter(isRealSet);
export const isWorkingSet = (s) => s.type !== 'warmup' && Number(s.reps) > 0;
export const isWorkoutSession = (sess) => Boolean(sess && !sess.isRestDay && Array.isArray(sess.entries) && sess.entries.length > 0);
export const unitLabel = (unit) => (unit === 'pin' ? 'Pin' : 'kg');

/* ---------- Normalisierung (alte, importierte, beschädigte Datensätze → sauber oder null) ---------- */
export function inferCategory(name) {
  const n = String(name || '').toLowerCase();
  if (n.includes('schulter') || n.includes('seitheben') || n.includes('facepull') || n.includes('overhead press') || n.includes('military')) return 'Schultern';
  if (n.includes('brust') || n.includes('chest') || n.includes('bankdrück') || n.includes('fly') || n.includes('butterfly') || n.includes('pec')) return 'Brust';
  if (n.includes('lat') || n.includes('ruder') || n.includes('row') || n.includes('pull') || n.includes('klimm') || n.includes('rücken')) return 'Rücken';
  if (n.includes('trizeps') || n.includes('triceps') || n.includes('pushdown') || n.includes('dip') || n.includes('french')) return 'Trizeps';
  if (n.includes('bizeps') || n.includes('biceps') || n.includes('curl')) return 'Bizeps';
  if (n.includes('glute') || n.includes('hip thrust') || n.includes('abdukt') || /\bpo\b/.test(n)) return 'Po';
  if (n.includes('bauch') || n.includes('crunch') || n.includes('core') || /\babs\b/.test(n)) return 'Bauch';
  if (n.includes('squat') || n.includes('bein') || n.includes('leg') || n.includes('quad') || n.includes('hamstring') || n.includes('wade') || n.includes('calf') || n.includes('addukt') || n.includes('hack')) return 'Beine';
  return 'Sonstiges';
}

export function normExercise(x) {
  if (!isObj(x) || !x.id) return null;
  const name = str(x.name).trim().slice(0, 80) || 'Übung';
  const category = CATEGORY_IDS.includes(x.category) ? x.category : inferCategory(name);
  return { ...x, id: str(x.id), name, category };
}

export function normMachine(m) {
  if (!isObj(m) || !m.id || !m.exerciseId) return null;
  const name = str(m.name).trim().slice(0, 80) || 'Standard-Gerät';
  let unit = m.unit;
  if (unit !== 'kg' && unit !== 'pin') {
    const low = name.toLowerCase();
    unit = (low.includes('pin') || low.includes('kabel')) ? 'pin' : 'kg';
  }
  return { ...m, id: str(m.id), exerciseId: str(m.exerciseId), name, setupNote: str(m.setupNote).slice(0, 200), unit };
}

function normSplitItem(it) {
  if (!isObj(it) || !it.exerciseId) return null;
  const targetSets = clamp(parseInt(it.targetSets, 10) || 2, 1, 20);
  return {
    ...it,
    exerciseId: str(it.exerciseId),
    labelOverride: str(it.labelOverride),
    targetSets,
    targetRepRange: str(it.targetRepRange).slice(0, 20) || `${targetSets} WS`,
    defaultMachineId: str(it.defaultMachineId)
  };
}

/**
 * Trainingstag des Plans. Neu gegenüber IRONLOG: optionale feste Wochentage (weekdays 1–7).
 * Fehlen sie, gilt wie in IRONLOG der Wochentag aus dem Namen („Montag – Push“).
 */
export function normSplit(s, idx = 0) {
  if (!isObj(s) || !s.id) return null;
  const out = {
    ...s,
    id: str(s.id),
    order: Number.isFinite(Number(s.order)) ? Number(s.order) : idx + 1,
    name: str(s.name).trim().slice(0, 60) || 'Trainingstag',
    isRest: Boolean(s.isRest),
    items: (Array.isArray(s.items) ? s.items : []).map(normSplitItem).filter(Boolean)
  };
  if (Array.isArray(s.weekdays)) out.weekdays = Array.from(new Set(s.weekdays.map(Number).filter((d) => d >= 1 && d <= 7))).sort();
  else delete out.weekdays;
  return out;
}

export function normSet(s) {
  if (!isObj(s)) return null;
  const weight = parseNum(s.weight);
  const reps = parseNum(s.reps);
  const type = SET_TYPES.includes(s.type) ? s.type : 'normal';
  const drops = (type === 'dropset' && Array.isArray(s.drops) ? s.drops : [])
    .map((d) => ({ weight: parseNum(d && d.weight), reps: parseNum(d && d.reps) }))
    .filter((d) => d.weight !== null && d.reps !== null && d.reps > 0);
  return {
    weight: weight === null ? 0 : weight,
    reps: reps === null || reps < 0 ? 0 : reps,
    type,
    partials: Math.max(0, parseInt(s.partials, 10) || 0),
    drops
  };
}

function normEntry(e) {
  if (!isObj(e) || !e.exerciseId) return null;
  const sets = (Array.isArray(e.sets) ? e.sets : []).map(normSet).filter(Boolean);
  if (!sets.length) return null;
  const out = { exerciseId: str(e.exerciseId), machineId: str(e.machineId), sets };
  if (typeof e.exerciseName === 'string' && e.exerciseName) out.exerciseName = e.exerciseName;
  if (typeof e.machineName === 'string' && e.machineName) out.machineName = e.machineName;
  if (e.unit === 'kg' || e.unit === 'pin') out.unit = e.unit;
  return out;
}

export function normSession(s) {
  if (!isObj(s) || !s.id || !isValidIso(s.date)) return null;
  const entries = (Array.isArray(s.entries) ? s.entries : []).map(normEntry).filter(Boolean);
  const out = {
    ...s,
    id: str(s.id),
    date: s.date,
    timestamp: Number.isFinite(Number(s.timestamp)) ? Number(s.timestamp) : isoTs(s.date) + 12 * 3600000,
    splitId: str(s.splitId),
    splitName: str(s.splitName).trim() || (s.isRestDay ? 'Pausentag' : 'Training'),
    isRestDay: Boolean(s.isRestDay),
    entries
  };
  if (Number.isFinite(Number(s.duration)) && Number(s.duration) > 0) out.duration = Math.min(Math.round(Number(s.duration)), MAX_TIMER_SEC);
  else delete out.duration;
  if (!(out.isRestDay && SKIP_KINDS.includes(s.skipKind))) delete out.skipKind;
  return out;
}

export function dedupeById(list) {
  const seen = new Set();
  return list.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)));
}

export function sortSessions(list) {
  return list.sort((a, b) => (a.date !== b.date ? b.date.localeCompare(a.date) : (b.timestamp || 0) - (a.timestamp || 0)));
}

/* ---------- Entwürfe ---------- */
export const draftKey = (date, splitId) => `${date}_${splitId || 'default'}`;
/** Workout-Entwürfe liegen im selben Meta-Objekt „drafts“ wie die Netto-Analyse – erkennbar am Datum vorne. */
export const isWorkoutDraftKey = (k) => /^\d{4}-\d{2}-\d{2}_/.test(k);

export function newDraftSet(type = 'normal', dropCount = 0) {
  return {
    sid: uid('s'), weight: '', reps: '', type,
    partials: null, // null = noch nicht angefasst → Vorwert wird als Vorschau gezeigt
    drops: Array.from({ length: dropCount }, () => ({ weight: '', reps: '' })),
    completed: false
  };
}

function normDraftSet(s) {
  const src = isObj(s) ? s : {};
  const type = SET_TYPES.includes(src.type) ? src.type : 'normal';
  const toField = (v) => (v === null || v === undefined || v === '' ? '' : (typeof v === 'number' ? numToInput(v) : String(v).slice(0, 12)));
  return {
    sid: str(src.sid) || uid('s'),
    weight: toField(src.weight),
    reps: toField(src.reps),
    type,
    partials: (src.partials === null || src.partials === undefined || src.partials === '') ? null : clamp(parseInt(src.partials, 10) || 0, 0, 5),
    drops: (Array.isArray(src.drops) ? src.drops : []).map((d) => ({ weight: toField(d && d.weight), reps: toField(d && d.reps) })),
    completed: Boolean(src.completed)
  };
}

export const setHasInput = (s) =>
  s.weight !== '' || s.reps !== '' || s.completed || (s.partials !== null && s.partials > 0) ||
  (s.drops || []).some((d) => d.weight !== '' || d.reps !== '');
export const draftHasInput = (d) => (d.entries || []).some((e) => (e.sets || []).some(setHasInput));

export function normDraft(d) {
  if (!isObj(d) || !isValidIso(d.date)) return null;
  const out = {
    splitId: str(d.splitId),
    splitName: str(d.splitName) || 'Training',
    isRest: Boolean(d.isRest),
    date: d.date,
    entries: (Array.isArray(d.entries) ? d.entries : []).filter((e) => e && e.exerciseId).map((e) => ({
      entryId: str(e.entryId) || uid('ent'),
      exerciseId: str(e.exerciseId),
      labelOverride: str(e.labelOverride),
      targetRepRange: str(e.targetRepRange),
      targetSets: clamp(parseInt(e.targetSets, 10) || 2, 1, 20),
      machineId: str(e.machineId),
      collapsed: Boolean(e.collapsed),
      ...(typeof e.machineName === 'string' && e.machineName ? { machineName: e.machineName } : {}),
      ...(e.unit === 'kg' || e.unit === 'pin' ? { unit: e.unit } : {}),
      sets: (Array.isArray(e.sets) ? e.sets : []).map(normDraftSet)
    }))
  };
  if (Number.isFinite(d.timerStartedAt) && d.timerStartedAt > 0) out.timerStartedAt = d.timerStartedAt;
  if (Number.isFinite(d.timerElapsed) && d.timerElapsed > 0) out.timerElapsed = Math.round(d.timerElapsed);
  if (d.timerManual) out.timerManual = true;
  out.touched = typeof d.touched === 'boolean' ? d.touched : draftHasInput(out);
  return out;
}

/** Workout-Entwürfe aus dem Meta-Objekt lesen: nur solche mit Eingaben (leere Entwürfe sind wertlos). */
export function workoutDraftsFrom(meta) {
  const out = {};
  if (!isObj(meta)) return out;
  for (const [k, v] of Object.entries(meta)) {
    if (!isWorkoutDraftKey(k)) continue;
    const d = normDraft(v);
    if (d && d.touched && !v.editingSessionId) out[draftKey(d.date, d.splitId)] = d;
  }
  return out;
}

/* ---------- Wochentage des Plans ---------- */
const WEEKDAY_WORDS = [
  [1, ['montag', 'montags', 'monday'], ['mo', 'mon']],
  [2, ['dienstag', 'dienstags', 'tuesday'], ['di', 'tue']],
  [3, ['mittwoch', 'mittwochs', 'wednesday'], ['mi', 'wed']],
  [4, ['donnerstag', 'donnerstags', 'thursday'], ['do', 'thu']],
  [5, ['freitag', 'freitags', 'friday'], ['fr', 'fri']],
  [6, ['samstag', 'samstags', 'sonnabend', 'saturday'], ['sa', 'sat']],
  [7, ['sonntag', 'sonntags', 'sunday'], ['so', 'sun']]
];
const WEEKDAY_CONNECTORS = new Set(['und', 'and', 'bis']);
const LEGACY_SPLIT_WEEKDAYS = {
  day_mon_push: [1], day_tue_pull: [2], day_wed_rest: [3],
  day_thu_legs: [4], day_fri_shoulders_arms: [5], day_weekend_rest: [6, 7]
};

export function weekdaysInName(name) {
  const found = new Set();
  const segments = String(name || '').toLowerCase().split(/\s[–—-]\s|[:|()[\]]/);
  for (const seg of segments) {
    const tokens = seg.split(/[^a-zäöüß]+/).filter(Boolean);
    if (!tokens.length) continue;
    const abbrevDays = [];
    let onlyWeekdayTokens = true;
    for (const t of tokens) {
      const full = WEEKDAY_WORDS.find(([, names]) => names.includes(t));
      if (full) { found.add(full[0]); continue; }
      const abbr = WEEKDAY_WORDS.find(([, , abbrs]) => abbrs.includes(t));
      if (abbr) { abbrevDays.push(abbr[0]); continue; }
      if (!WEEKDAY_CONNECTORS.has(t)) onlyWeekdayTokens = false;
    }
    // Kürzel zählen nur, wenn der Abschnitt nur aus Wochentagen besteht („so“ in normalem Text trifft sonst falsch)
    if (onlyWeekdayTokens) abbrevDays.forEach((d) => found.add(d));
  }
  return found;
}

/** Wochentage eines Trainingstags: feste Auswahl, sonst aus dem Namen, sonst alte IRONLOG-IDs. */
export function splitWeekdays(split) {
  if (Array.isArray(split.weekdays)) return new Set(split.weekdays);
  const fromName = weekdaysInName(split.name);
  if (fromName.size) return fromName;
  return new Set(LEGACY_SPLIT_WEEKDAYS[split.id] || []);
}

/** Der laut Plan vorgesehene Trainingstag für ein Datum – oder null (kein Tag im Plan für diesen Wochentag). */
export function splitForDate(splits, iso) {
  const wd = weekdayOf(iso);
  return splits.find((s) => splitWeekdays(s).has(wd)) || null;
}

/** Laut Plan ein Trainingstag (nicht Pause)? Für heute und künftige Tage gilt der Plan. */
export function plannedTraining(splits, iso) {
  const s = splitForDate(splits, iso);
  return Boolean(s && !s.isRest && s.items.length);
}

export const SPLIT_SEPARATOR = /\s[–—-]\s/;
export function shortSplitName(name) {
  const parts = String(name || '').split(SPLIT_SEPARATOR);
  const short = parts.length > 1 ? parts.slice(1).join(' – ').trim() : '';
  return (short || String(name || 'Training')).replace(/\s*\(Abgehakt\)\s*$/i, '');
}

/* ---------- Formeln ---------- */
export function effectiveReps(reps, partials = 0) {
  const r = Number(reps) || 0;
  const p = Number(partials) || 0;
  if (r <= 0) return 0;
  return r + p * 0.5;
}

/** Geschätztes 1RM: bis 10 Wdh. Brzycki, darüber Epley (bei 10 fast identisch). */
export function calcE1RM(weight, reps, partials = 0) {
  const w = Number(weight) || 0;
  const effR = effectiveReps(reps, partials);
  if (w <= 0 || effR <= 0) return 0;
  if (effR === 1) return w;
  if (effR <= 10) return w * (36 / (37 - effR));
  return w * (1 + effR / 30);
}

export function calcSetVolume(set) {
  const w = Number(set.weight) || 0;
  let vol = w * effectiveReps(set.reps, set.partials);
  if (set.type === 'dropset' && Array.isArray(set.drops)) {
    for (const d of set.drops) {
      const dw = Number(d.weight) || 0;
      const dr = Number(d.reps) || 0;
      if (dw > 0 && dr > 0) vol += dw * dr;
    }
  }
  return vol;
}

/** Vergessener Timer: bei 3,5 Stunden anhalten. Rückgabe true, wenn gekappt wurde. */
export function capForgottenTimer(d, now = Date.now()) {
  if (!d || !d.timerStartedAt) return false;
  const base = Number(d.timerElapsed) || 0;
  const running = Math.max(0, Math.floor((now - d.timerStartedAt) / 1000));
  if (base + running <= MAX_TIMER_SEC) return false;
  d.timerElapsed = Math.max(Math.min(base, MAX_TIMER_SEC), MAX_TIMER_SEC);
  delete d.timerStartedAt;
  return true;
}

export function draftElapsedSec(d, now = Date.now()) {
  if (!d) return 0;
  const base = Number(d.timerElapsed) || 0;
  const running = Number(d.timerStartedAt) > 0 ? Math.max(0, Math.floor((now - d.timerStartedAt) / 1000)) : 0;
  return Math.min(MAX_TIMER_SEC, base + running);
}

export function fmtTimer(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(r)}` : `${pad2(m)}:${pad2(r)}`;
}

export function fmtDurationShort(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  if (!s) return '';
  if (s < 60) return `${s} Sek.`;
  const totalMin = Math.round(s / 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h > 0) return m > 0 ? `${h} Std. ${m} Min.` : `${h} Std.`;
  return `${totalMin} Min.`;
}

/** Einheit zusammengefasst: Übungen, Arbeitssätze, bewegtes Volumen (nur kg-Geräte). */
export function sessionSummary(sess, unitOf = (e) => e.unit || 'kg') {
  let sets = 0;
  let volumeKg = 0;
  for (const e of sess.entries || []) {
    const unit = unitOf(e);
    for (const s of e.sets) {
      if (!isWorkingSet(s)) continue;
      sets++;
      if (unit === 'kg') volumeKg += calcSetVolume(s);
    }
  }
  return { exercises: (sess.entries || []).length, sets, volumeKg: Math.round(volumeKg) };
}

/**
 * Geschätzter Verbrauch einer Einheit (Ainsworth-Kompendium, Krafttraining MET 3,5–6):
 *   kcal = (MET − 1) × Körpergewicht kg × Stunden  (netto, ohne den Ruhe-Anteil)
 *   Dauer: gespeicherte Dauer (10 Min.–4 Std.), sonst Arbeitssätze × 3,5 Min. + 10 Min.
 *   MET 4,5–6,5 nach Dichte (Arbeitssätze je Minute) und bewegtem Volumen je Minute und kg Körpergewicht.
 */
export function sessionEnergy(sess, bodyKg, unitOf) {
  const sum = sessionSummary(sess, unitOf);
  const kg = bodyKg > 0 ? bodyKg : 75;
  const tracked = Number(sess.duration) >= 600 && Number(sess.duration) <= 4 * 3600;
  const minutes = tracked ? Number(sess.duration) / 60 : sum.sets * 3.5 + 10;
  if (!(minutes > 0) || !sum.sets) return { kcal: 0, minutes: 0, met: 0, estimatedDuration: !tracked, sets: sum.sets };
  const density = sum.sets / minutes;
  const volPerMinKg = sum.volumeKg / minutes / kg;
  const met = clamp(4.5 + clamp((density - 0.15) / 0.25, 0, 1) * 1.0 + clamp(volPerMinKg / 6, 0, 1) * 1.0, 4.5, 6.5);
  const kcal = (met - 1) * kg * (minutes / 60);
  return { kcal: Math.round(kcal), minutes: Math.round(minutes), met: Math.round(met * 10) / 10, estimatedDuration: !tracked, sets: sum.sets };
}

/* ---------- Vorwerte (nie von später) ---------- */

/**
 * Leistungsverlauf je Übung und Gerät (neueste zuerst). sessions: absteigend sortiert.
 * Einträge ohne echte Sätze liefern keine Vorwerte.
 */
export function buildPerfIndex(sessions) {
  const perf = new Map();
  const used = new Map();
  for (const sess of sessions) {
    const merged = new Map();
    for (const entry of sess.entries || []) {
      const real = realSets(entry);
      if (!real.length) continue;
      const key = `${entry.exerciseId}|${entry.machineId}`;
      if (!merged.has(key)) {
        const rec = { date: sess.date, ts: sess.timestamp || 0, sessionId: sess.id, sets: [] };
        merged.set(key, rec);
        if (!perf.has(key)) perf.set(key, []);
        perf.get(key).push(rec);
        if (!used.has(entry.exerciseId)) used.set(entry.exerciseId, []);
        used.get(entry.exerciseId).push({ date: sess.date, machineId: entry.machineId });
      }
      merged.get(key).sets.push(...real);
    }
  }
  return { perf, used };
}

/**
 * „Zuletzt“: jüngste Einheit an diesem Gerät, die NICHT nach dem betrachteten Zeitpunkt liegt – nie Werte von später.
 * onOrBefore: Datum des Tages; untilTs: beim Bearbeiten nur am selben Tag vorher gespeicherte Einheiten.
 * Einheiten nur mit Aufwärmsätzen dienen als Rückfall, wenn es keine mit Arbeitssätzen gibt.
 */
export function lastPerformance(list, onOrBefore = null, excludeSessionId = null, untilTs = null) {
  let warmupOnly = null;
  for (const p of list || []) {                       // neueste zuerst
    if (excludeSessionId && p.sessionId === excludeSessionId) continue;
    if (onOrBefore && p.date > onOrBefore) continue;
    if (onOrBefore && untilTs !== null && p.date === onOrBefore && p.ts > untilTs) continue;
    if (p.sets.some(isWorkingSet)) return p;
    if (!warmupOnly) warmupOnly = p;
  }
  return warmupOnly;
}

/* ---------- Bestwerte ---------- */

/**
 * Historische Bestwerte einer Übung an einem Gerät. untilDate/untilTs: nur Einheiten bis zu diesem Tag
 * (am selben Tag nur vorher gespeicherte) – beim Bearbeiten oder Nachtragen zählen spätere nicht mit.
 */
export function exerciseRecords(sessions, exerciseId, machineId, excludeSessionId = null, untilDate = null, untilTs = null) {
  let bestE1rm = 0;
  let bestWeight = 0;
  let bestSetVolume = 0;
  let bestDate = null;
  let count = 0;
  for (const sess of sessions || []) {
    if (!isWorkoutSession(sess)) continue;
    if (excludeSessionId && sess.id === excludeSessionId) continue;
    if (untilDate && sess.date > untilDate) continue;
    if (untilDate && untilTs !== null && sess.date === untilDate && (sess.timestamp || 0) > untilTs) continue;
    for (const entry of sess.entries) {
      if (entry.exerciseId !== exerciseId || entry.machineId !== machineId) continue;
      let hadWork = false;
      for (const s of entry.sets || []) {
        if (!isWorkingSet(s)) continue;
        const w = Number(s.weight) || 0;
        if (w <= 0) continue;
        hadWork = true;
        const e1 = calcE1RM(w, s.reps, s.partials);
        const vol = calcSetVolume(s);
        if (e1 > bestE1rm) { bestE1rm = e1; bestDate = sess.date; }
        if (w > bestWeight) bestWeight = w;
        if (vol > bestSetVolume) bestSetVolume = vol;
      }
      if (hadWork) count++;
    }
  }
  return { bestE1rm, bestWeight, bestSetVolume, bestDate, count };
}

/** e1RM-Bestwert erst ab spürbarem Abstand: 0,15 kg – bei kleinen Lasten 0,5 %. */
export const e1rmBeats = (e1, best) => e1 > best + Math.min(0.15, Math.max(0, best) * 0.005) + 1e-9;

/**
 * Schlägt ein Satz einen historischen Bestwert? Erste Einheit = Ausgangswert (kein PR), Aufwärmsätze zählen nicht,
 * earlierSets (heute schon abgehakt, gleiche Übung) – dieselbe Leistung zählt nur einmal.
 */
export function detectSetPR({ sessions, exerciseId, machineId, set, excludeSessionId = null, untilDate = null, untilTs = null, earlierSets = [] }) {
  const num = (v) => parseNum(v) || 0;
  if (!set || set.type === 'warmup') return { isPR: false };
  const w = num(set.weight);
  const r = num(set.reps);
  if (w <= 0 || r <= 0) return { isPR: false };
  const rec = exerciseRecords(sessions, exerciseId, machineId, excludeSessionId, untilDate, untilTs);
  if (!rec.count) return { isPR: false, firstBaseline: true };
  let bestE1rm = rec.bestE1rm;
  let bestWeight = rec.bestWeight;
  for (const s of earlierSets || []) {
    if (!s || s === set || !s.completed || s.type === 'warmup') continue;
    const sw = num(s.weight);
    const sr = num(s.reps);
    if (sw <= 0 || sr <= 0) continue;
    bestE1rm = Math.max(bestE1rm, calcE1RM(sw, sr, s.partials));
    bestWeight = Math.max(bestWeight, sw);
  }
  const e1rm = calcE1RM(w, r, set.partials);
  const isE1rmPR = e1rmBeats(e1rm, bestE1rm);
  const isWeightPR = w > bestWeight + 0.01;
  if (!isE1rmPR && !isWeightPR) return { isPR: false, e1rm, prevBestE1rm: bestE1rm, prevBestWeight: bestWeight };
  return {
    isPR: true, isE1rmPR, isWeightPR,
    e1rm: Math.round(e1rm * 10) / 10,
    prevBestE1rm: Math.round(bestE1rm * 10) / 10,
    deltaE1rm: Math.round((e1rm - bestE1rm) * 10) / 10,
    weight: w, reps: r, prevBestWeight: bestWeight
  };
}

/** Alle Bestwerte einer gespeicherten Einheit gegen frühere Einheiten – je Übung/Gerät höchstens einer. */
export function sessionPRs(sessions, targetSession) {
  if (!targetSession || !isWorkoutSession(targetSession)) return [];
  const tts = targetSession.timestamp || 0;
  const prior = (sessions || []).filter((s) =>
    s && s.id !== targetSession.id && isWorkoutSession(s)
    && (s.date < targetSession.date || (s.date === targetSession.date && (s.timestamp || 0) <= tts)));
  const groups = new Map();
  for (const entry of targetSession.entries || []) {
    const key = `${entry.exerciseId}|${entry.machineId}`;
    if (!groups.has(key)) groups.set(key, { exerciseId: entry.exerciseId, machineId: entry.machineId, sets: [] });
    for (const s of entry.sets || []) if (isWorkingSet(s) && Number(s.weight) > 0) groups.get(key).sets.push(s);
  }
  const r1 = (v) => Math.round(v * 10) / 10;
  const prs = [];
  for (const g of groups.values()) {
    const rec = exerciseRecords(prior, g.exerciseId, g.machineId, targetSession.id);
    if (!rec.count) continue;
    let bestE1 = 0;
    let bestSet = null;
    let heavy = null;
    for (const s of g.sets) {
      const e1 = calcE1RM(s.weight, s.reps, s.partials);
      if (e1 > bestE1) { bestE1 = e1; bestSet = s; }
      if (!heavy || Number(s.weight) > Number(heavy.weight)) heavy = s;
    }
    if (bestSet && e1rmBeats(bestE1, rec.bestE1rm)) {
      prs.push({ kind: 'e1rm', exerciseId: g.exerciseId, machineId: g.machineId, weight: bestSet.weight, reps: bestSet.reps, e1rm: r1(bestE1), deltaE1rm: r1(bestE1 - rec.bestE1rm), prevBestE1rm: r1(rec.bestE1rm) });
    } else if (heavy && Number(heavy.weight) > rec.bestWeight + 0.01) {
      prs.push({ kind: 'weight', exerciseId: g.exerciseId, machineId: g.machineId, weight: heavy.weight, reps: heavy.reps, e1rm: r1(calcE1RM(heavy.weight, heavy.reps, heavy.partials)), deltaE1rm: 0, prevBestWeight: rec.bestWeight });
    }
  }
  return prs.sort((x, y) => (x.kind === y.kind ? 0 : x.kind === 'e1rm' ? -1 : 1));
}

/** „Gewichts-PR · 70 kg“ (Last des Satzes), „e1RM-PR · 84 kg“; Pin: „Stufen-PR · Pin 8“, „Bestwert · Pin 7 × 12“. */
export const fmtLoad = (weight, unit, fmt) => (unit === 'pin' ? `Pin ${fmt(weight)}` : `${fmt(weight)} kg`);
export function prLabel(pr, unit, fmt) {
  if (!pr || !pr.isPR) return '';
  if (pr.isWeightPR) return `${unit === 'pin' ? 'Stufen-PR' : 'Gewichts-PR'} · ${fmtLoad(pr.weight, unit, fmt)}`;
  return unit === 'pin' ? `Bestwert · ${fmtLoad(pr.weight, unit, fmt)} × ${fmt(pr.reps)}` : `e1RM-PR · ${fmtLoad(pr.e1rm, unit, fmt)}`;
}

/* ---------- Statistik ---------- */

/** Fortschritt je Übung/Gerät: bestes e1RM und höchste Last je Einheit (älteste zuerst). */
export function exerciseProgress(sessions, exerciseId, machineId) {
  const out = [];
  for (const sess of sessions) {
    if (!isWorkoutSession(sess)) continue;
    let best = 0;
    let top = 0;
    let bestSet = null;
    for (const e of sess.entries) {
      if (e.exerciseId !== exerciseId || e.machineId !== machineId) continue;
      for (const s of e.sets) {
        if (!isWorkingSet(s) || !(Number(s.weight) > 0)) continue;
        const e1 = calcE1RM(s.weight, s.reps, s.partials);
        if (e1 > best) { best = e1; bestSet = s; }
        top = Math.max(top, Number(s.weight));
      }
    }
    if (bestSet) out.push({ date: sess.date, ts: sess.timestamp || 0, e1rm: Math.round(best * 10) / 10, top, set: bestSet });
  }
  return out.sort((a, b) => (a.date === b.date ? a.ts - b.ts : a.date.localeCompare(b.date)));
}

const PUSH_CATS = new Set(['Brust', 'Schultern', 'Trizeps']);
const PULL_CATS = new Set(['Rücken', 'Bizeps']);
const UPPER_CATS = new Set(['Brust', 'Rücken', 'Schultern', 'Bizeps', 'Trizeps', 'Bauch']);
const LOWER_CATS = new Set(['Beine', 'Po']);

/** Verteilung der Arbeitssätze: Push/Pull und Ober-/Unterkörper der letzten N Tage – nur beschreibend. */
export function calcMuscleSymmetry(sessions, exercises, today, days = 28) {
  const from = addDays(today, -(days - 1));
  const exMap = new Map((exercises || []).map((e) => [e.id, e]));
  const counts = Object.fromEntries(CATEGORIES.map((c) => [c.id, 0]));
  for (const sess of sessions || []) {
    if (!isWorkoutSession(sess) || sess.date < from || sess.date > today) continue;
    for (const e of sess.entries) {
      const cat = exMap.get(e.exerciseId)?.category || 'Sonstiges';
      const workSets = (e.sets || []).filter(isWorkingSet).length;
      if (workSets > 0) counts[cat] = (counts[cat] || 0) + workSets;
    }
  }
  let push = 0; let pull = 0; let upper = 0; let lower = 0;
  for (const [cat, n] of Object.entries(counts)) {
    if (PUSH_CATS.has(cat)) push += n;
    if (PULL_CATS.has(cat)) pull += n;
    if (UPPER_CATS.has(cat)) upper += n;
    if (LOWER_CATS.has(cat)) lower += n;
  }
  const ppTotal = push + pull;
  const ulTotal = upper + lower;
  const pushShare = ppTotal ? Math.round((push / ppTotal) * 100) : 50;
  const upperShare = ulTotal ? Math.round((upper / ulTotal) * 100) : 50;
  return { days, counts, push, pull, pushShare, pullShare: 100 - pushShare, upper, lower, upperShare, lowerShare: 100 - upperShare, enough: ppTotal + ulTotal >= 6 };
}

/** Konsistenz: Einheiten je Woche (12 Wochen), Wochen in Folge, Einheiten der letzten 28 Tage. Krank zählt nicht als ausgelassen. */
export function calcConsistency(sessions, today, weeks = 12) {
  const curMonday = mondayOf(today);
  const startMonday = addDays(curMonday, -(weeks - 1) * 7);
  const grid = Array.from({ length: weeks }, (_, idx) => ({ monday: addDays(startMonday, idx * 7), workouts: 0, sets: 0, skipped: 0, sick: 0 }));
  const d28Start = addDays(today, -27);
  let workouts28 = 0;
  let skipped28 = 0;
  let sick28 = 0;
  for (const sess of sessions || []) {
    if (sess.date > today) continue;
    const wIdx = Math.round((dayIndex(mondayOf(sess.date)) - dayIndex(startMonday)) / 7);
    const inGrid = wIdx >= 0 && wIdx < weeks;
    if (isWorkoutSession(sess)) {
      const sets = sess.entries.reduce((n, e) => n + e.sets.filter(isWorkingSet).length, 0);
      if (inGrid) { grid[wIdx].workouts++; grid[wIdx].sets += sets; }
      if (sess.date >= d28Start) workouts28++;
    } else if (sess.skipKind === 'skip') {
      if (inGrid) grid[wIdx].skipped++;
      if (sess.date >= d28Start) skipped28++;
    } else if (sess.skipKind === 'sick') {
      if (inGrid) grid[wIdx].sick++;
      if (sess.date >= d28Start) sick28++;
    }
  }
  let currentStreakWeeks = 0;
  const startCheck = grid[weeks - 1].workouts > 0 ? weeks - 1 : weeks - 2;
  for (let i = startCheck; i >= 0; i--) {
    if (grid[i].workouts > 0) currentStreakWeeks++;
    else break;
  }
  let bestStreakWeeks = 0;
  let run = 0;
  for (const w of grid) {
    if (w.workouts > 0) { run++; if (run > bestStreakWeeks) bestStreakWeeks = run; } else run = 0;
  }
  return { grid, currentStreakWeeks, bestStreakWeeks, workouts28, skipped28, sick28, maxWeek: Math.max(1, ...grid.map((w) => w.workouts)) };
}

/** Arbeitssätze je Muskelgruppe in der Woche ab Montag – für die Wochenziele. */
export function weeklySetsByCategory(sessions, exercises, monday) {
  const end = addDays(monday, 6);
  const exMap = new Map((exercises || []).map((e) => [e.id, e]));
  const counts = Object.fromEntries(CATEGORIES.map((c) => [c.id, 0]));
  for (const sess of sessions || []) {
    if (!isWorkoutSession(sess) || sess.date < monday || sess.date > end) continue;
    for (const e of sess.entries) {
      const cat = exMap.get(e.exerciseId)?.category || 'Sonstiges';
      counts[cat] += e.sets.filter(isWorkingSet).length;
    }
  }
  return counts;
}

/** Blutzucker rund um eine Einheit: letzter Wert bis 60 Min. vor Beginn, erster Wert bis 2 Std. nach dem Ende. Nur beschreibend. */
export function glucoseAroundSession(readings, sess) {
  if (!sess || !readings || !readings.length) return { before: null, after: null };
  const end = sess.timestamp || isoTs(sess.date) + 18 * 3600000;
  const start = end - (Number(sess.duration) > 0 ? Number(sess.duration) * 1000 : 60 * 60000);
  let before = null;
  let after = null;
  for (const r of readings) {
    if (r.ts <= start && r.ts >= start - 60 * 60000) before = r;
    if (r.ts >= end && r.ts <= end + 2 * 3600000 && !after) after = r;
  }
  return { before, after };
}
