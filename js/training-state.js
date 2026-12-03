/* ==========================================================================
   GlukoLog · Krafttraining: geladener Zustand, Index und Speichern
   Wird von Training-Tab, Plan/Bibliothek und Statistik gemeinsam genutzt.
   ========================================================================== */

import { fmtNum, numToInput, parseNum, uid, clamp, todayIso, debounce } from './utils.js';
import { Storage } from './storage.js';
import { S } from './core.js';
import {
  DEFAULT_VOLUME_TARGETS, normExercise, normMachine, normSplit, normSession, dedupeById, sortSessions, buildPerfIndex,
  lastPerformance, splitForDate, plannedTraining, isWorkoutSession, workoutDraftsFrom, isWorkoutDraftKey, draftKey
} from './training-math.js';

/* ---------- Laden ---------- */
/** Normalisiert die Trainingsdaten nach dem Laden. Reparaturen werden zurückgeschrieben. */
export async function loadTraining(meta) {
  const [exercises, machines, splits] = await Promise.all([Storage.getAll('exercises'), Storage.getAll('machines'), Storage.getAll('splits')]);
  const repairs = { exercises: [], machines: [] };
  S.exercises = dedupeById(exercises.map((x) => {
    const n = normExercise(x);
    if (n && n.category !== x.category) repairs.exercises.push(n);
    return n;
  }).filter(Boolean));
  S.machines = dedupeById(machines.map((m) => {
    const n = normMachine(m);
    if (n && n.unit !== m.unit) repairs.machines.push(n);
    return n;
  }).filter(Boolean));
  // Jede Übung hat mindestens ein Gerät
  const withMachine = new Set(S.machines.map((m) => m.exerciseId));
  for (const ex of S.exercises) {
    if (!withMachine.has(ex.id)) {
      const m = { id: uid('m'), exerciseId: ex.id, name: 'Standard-Gerät', setupNote: '', unit: 'kg' };
      S.machines.push(m);
      repairs.machines.push(m);
    }
  }
  S.splits = dedupeById(splits.map(normSplit).filter(Boolean)).sort((a, b) => a.order - b.order);
  S.splits.forEach((s, i) => { s.order = i + 1; });
  S.sessions = sortSessions(dedupeById(S.sessions.map(normSession).filter(Boolean)));
  const vt = meta && meta.volumeTargets && typeof meta.volumeTargets === 'object' ? meta.volumeTargets : {};
  S.volumeTargets = { ...DEFAULT_VOLUME_TARGETS };
  for (const [k, v] of Object.entries(vt)) if (k in DEFAULT_VOLUME_TARGETS && Number.isFinite(Number(v))) S.volumeTargets[k] = clamp(Math.round(Number(v)), 0, 60);
  S.workoutDrafts = workoutDraftsFrom(S.drafts);
  if (S.draft && !S.workoutDrafts[draftKey(S.draft.date, S.draft.splitId)] && !S.draft.editingSessionId) S.draft = null;
  if (repairs.exercises.length) await Storage.putMany('exercises', repairs.exercises);
  if (repairs.machines.length) await Storage.putMany('machines', repairs.machines);
  Idx.touch();
}

/* ---------- Index (nur neu bauen, wenn sich Daten ändern) ---------- */
export const Idx = {
  dirty: true,
  exById: new Map(),
  machById: new Map(),
  machByEx: new Map(),
  sessByDate: new Map(),
  perf: new Map(),
  used: new Map(),
  touch() { this.dirty = true; },
  ensure() {
    if (!this.dirty) return;
    this.exById = new Map(S.exercises.map((e) => [e.id, e]));
    this.machById = new Map(S.machines.map((m) => [m.id, m]));
    this.machByEx = new Map();
    for (const m of S.machines) {
      if (!this.machByEx.has(m.exerciseId)) this.machByEx.set(m.exerciseId, []);
      this.machByEx.get(m.exerciseId).push(m);
    }
    for (const list of this.machByEx.values()) list.sort((a, b) => a.name.localeCompare(b.name, 'de'));
    this.sessByDate = new Map();
    for (const sess of S.sessions) {
      if (!this.sessByDate.has(sess.date)) this.sessByDate.set(sess.date, []);
      this.sessByDate.get(sess.date).push(sess);
    }
    const { perf, used } = buildPerfIndex(S.sessions);
    this.perf = perf;
    this.used = used;
    this.dirty = false;
  },
  ex(id) { this.ensure(); return this.exById.get(id) || null; },
  mach(id) { this.ensure(); return this.machById.get(id) || null; },
  machinesOf(exId) { this.ensure(); return this.machByEx.get(exId) || []; },
  sessionsOn(date) { this.ensure(); return this.sessByDate.get(date) || []; },
  perfList(exId, machId) { this.ensure(); return this.perf.get(`${exId}|${machId}`) || []; },
  usedList(exId) { this.ensure(); return this.used.get(exId) || []; }
};

/* ---------- Namen & Einheiten (Rückfall auf die Momentaufnahme in der Einheit) ---------- */
export function exerciseName(exerciseId, entry = null) {
  const ex = Idx.ex(exerciseId);
  if (ex) return ex.name;
  return (entry && (entry.exerciseName || entry.labelOverride)) || 'Gelöschte Übung';
}
export function machineName(machineId, entry = null) {
  const m = Idx.mach(machineId);
  if (m) return m.name;
  return (entry && entry.machineName) || 'Gelöschtes Gerät';
}
export function unitOf(machineId, entry = null) {
  const m = Idx.mach(machineId);
  if (m) return m.unit === 'pin' ? 'pin' : 'kg';
  return entry && entry.unit === 'pin' ? 'pin' : 'kg';
}
export const entryUnit = (e) => unitOf(e.machineId, e);
export const categoryOf = (exerciseId) => { const ex = Idx.ex(exerciseId); return ex ? ex.category : 'Sonstiges'; };
export const fmtW = (v) => fmtNum(v, 2);
export const fmtLoadU = (weight, unit) => (unit === 'pin' ? `Pin ${fmtW(weight)}` : `${fmtW(weight)} kg`);
/** „82,5 × 8 +1“ – Werte im laufenden Training stehen als Text da. */
export function fmtSetShort(s) {
  const n = (v) => { const x = parseNum(v); return x === null ? NaN : x; };
  const p = Number(s.partials) > 0 ? ` +${s.partials}` : '';
  return `${fmtNum(n(s.weight))} × ${fmtNum(n(s.reps))}${p}`;
}

export const splitById = (id) => S.splits.find((s) => s.id === id) || null;
export const splitFor = (iso) => splitForDate(S.splits, iso);

/** Trainingstag für Ernährungsziele: gespeichertes Training, für heute und später der Plan. */
export function isTrainingDay(date) {
  if (S.sessions.some((s) => s.date === date && isWorkoutSession(s))) return true;
  if (date >= todayIso()) {
    const logged = S.sessions.some((s) => s.date === date);
    return !logged && plannedTraining(S.splits, date);
  }
  return false;
}

/* ---------- Vorwerte & Geräte ---------- */
export function lastPerf(exerciseId, machineId, date, excludeSessionId = null, untilTs = null) {
  return lastPerformance(Idx.perfList(exerciseId, machineId), date, excludeSessionId, untilTs);
}

/** Zuletzt genutztes Gerät bis zu diesem Tag (nie von später), sonst Standardgerät, sonst das erste. */
export function pickMachineId(exerciseId, preferredId = null, onOrBefore = null) {
  const machines = Idx.machinesOf(exerciseId);
  if (!machines.length) return '';
  const used = Idx.usedList(exerciseId).find((u) => !onOrBefore || u.date <= onOrBefore);
  for (const cand of [used && used.machineId, preferredId]) {
    if (cand && machines.some((m) => m.id === cand)) return cand;
  }
  return machines[0].id;
}

export async function ensureMachine(exerciseId) {
  const list = Idx.machinesOf(exerciseId);
  if (list.length) return list[0];
  const m = { id: uid('m'), exerciseId, name: 'Standard-Gerät', setupNote: '', unit: 'kg' };
  S.machines.push(m);
  Idx.touch();
  await Storage.put('machines', m);
  return m;
}

/** Körpergewicht für den Verbrauch: Gewicht, das am Tag der Einheit galt (letzter Check-in mit Gewicht bis dahin), sonst Steckbrief. */
export function bodyKg(date = todayIso()) {
  const list = (Array.isArray(S.bodyWeights) ? S.bodyWeights : []).filter((w) => Number.isFinite(Number(w.kg)) && Number(w.kg) >= 30 && Number(w.kg) <= 350)
    .slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  let hit = null;
  for (const w of list) { if (w.date <= date) hit = w; else break; }
  if (!hit && list.length) hit = list[0];
  return hit ? Number(hit.kg) : (S.settings.startWeightKg || 75);
}

/* ---------- Speichern ---------- */
export async function putExercise(x) {
  const i = S.exercises.findIndex((e) => e.id === x.id);
  if (i >= 0) S.exercises[i] = x; else S.exercises.push(x);
  Idx.touch();
  await Storage.put('exercises', x);
}
export async function putMachine(m) {
  const i = S.machines.findIndex((e) => e.id === m.id);
  if (i >= 0) S.machines[i] = m; else S.machines.push(m);
  Idx.touch();
  await Storage.put('machines', m);
}
export async function putSplits(list) {
  list.forEach((s) => { const i = S.splits.findIndex((x) => x.id === s.id); if (i >= 0) S.splits[i] = s; else S.splits.push(s); });
  S.splits.sort((a, b) => a.order - b.order);
  await Storage.putMany('splits', list);
}
/** Reihenfolge der Trainingstage festschreiben (lückenlos 1…n). */
export async function renumberSplits() {
  S.splits.forEach((s, i) => { s.order = i + 1; });
  await Storage.putMany('splits', S.splits);
}
export async function putSession(rec) {
  const i = S.sessions.findIndex((s) => s.id === rec.id);
  if (i >= 0) S.sessions[i] = rec; else S.sessions.push(rec);
  sortSessions(S.sessions);
  Idx.touch();
  await Storage.put('sessions', rec);
  S.counts.sessions = S.sessions.length;
}
export async function removeSession(id) {
  const sess = S.sessions.find((s) => s.id === id) || null;
  if (!sess) return null;
  S.sessions = S.sessions.filter((s) => s.id !== id);
  Idx.touch();
  await Storage.del('sessions', id);
  S.counts.sessions = S.sessions.length;
  return sess;
}
export async function saveVolumeTargets() { await Storage.setMeta('volumeTargets', S.volumeTargets); }

/**
 * Workout-Entwürfe liegen im Meta-Objekt „drafts“ neben der Netto-Analyse.
 * Gespeichert wird immer das ganze Objekt – fremde Schlüssel bleiben erhalten.
 */
export async function saveWorkoutDrafts() {
  const base = S.drafts && typeof S.drafts === 'object' && !Array.isArray(S.drafts) ? S.drafts : {};
  const next = {};
  for (const [k, v] of Object.entries(base)) if (!isWorkoutDraftKey(k)) next[k] = v;
  for (const [k, d] of Object.entries(S.workoutDrafts)) next[k] = d;
  S.drafts = next;
  await Storage.setMeta('drafts', next);
}
export const saveDraftsSoon = debounce(() => { saveWorkoutDrafts().catch((e) => console.error(e)); }, 300);

/* ---------- Eingabefelder ---------- */
export const toInput = (v) => (v === null || v === undefined || v === '' ? '' : numToInput(v));
