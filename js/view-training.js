/* ==========================================================================
   GlukoLog · Tab „Training“ (aus IRONLOG übernommen und angepasst)
   Wochenleiste · Trainingstag · Übungskarten · Sätze · Bestwerte · Abschluss · Recap
   Vorwerte nie von später; beim Bearbeiten zählen nur frühere Einheiten.
   ========================================================================== */

import {
  html, raw, icon, cls, todayIso, addDays, fmtDate, fmtNum, fmtInt, parseNum, parseIntDe, numToInput, plural, haptic, uid, clamp,
  mondayOf, isoWeek, fmtWeekRange, parseIso, isValidIso, fmtTime, debounce, ringSvg, tsToIso, dayStartTs
} from './utils.js';
import { moduleOn } from './settings.js';
import { NOT_MEDICAL } from './constants.js';
import { fmtGlucose } from './glucose.js';
import { S, Actions, render, fieldVal, showFormError, closeSheetIf, hypoBanner, zoneBadge, INFO } from './core.js';
import { openSheet, closeSheet, refreshSheet, topSheet, confirmDialog, toast, choice, makeFile, canShareFile, shareFile, downloadBlob, infoButton, switchHtml } from './ui.js';
import {
  SET_TYPES, SET_TYPE_NAMES, SKIP_KINDS, SKIP_META, WEEKDAYS_SHORT, MAX_TIMER_SEC, draftKey, newDraftSet, setHasInput, isRealSet,
  isWorkoutSession, capForgottenTimer, draftElapsedSec, fmtTimer, fmtDurationShort, detectSetPR, prLabel, sessionPRs, sessionEnergy,
  sessionSummary, shortSplitName, glucoseAroundSession, unitLabel
} from './training-math.js';
import {
  Idx, exerciseName, machineName, unitOf, entryUnit, categoryOf, fmtW, fmtLoadU, fmtSetShort, splitById, splitFor, lastPerf, pickMachineId,
  ensureMachine, bodyKg, putMachine, putSession, removeSession, saveWorkoutDrafts, saveDraftsSoon
} from './training-state.js';
import { openExercisePicker, openMachineEditorFor } from './view-plan.js';
import { triggerPrBurst } from './ui-motion.js';
import { RECAP_STYLES, buildRecapData, renderRecapCanvas, recapAccent, recapBlob } from './recap.js';

const renderSoon = debounce(() => { if (S.tab === 'training') render(); }, 250);

/* ======================================================================
   Entwürfe
   ====================================================================== */
function buildSetRows(exerciseId, machineId, targetSets, date) {
  const last = lastPerf(exerciseId, machineId, date);
  const prevWarm = last ? last.sets.filter((s) => s.type === 'warmup') : [];
  const prevWork = last ? last.sets.filter((s) => s.type !== 'warmup') : [];
  const workCount = Math.max(targetSets || 2, prevWork.length);
  const rows = prevWarm.map(() => newDraftSet('warmup', 0));
  for (let i = 0; i < workCount; i++) {
    const prev = prevWork[i] || null;
    rows.push(newDraftSet(prev ? prev.type : 'normal', prev && prev.type === 'dropset' ? (prev.drops || []).length : 0));
  }
  return rows;
}

function newDraftEntry(exerciseId, { targetSets = 2, targetRepRange = '', preferredMachineId = null, date }) {
  const machineId = pickMachineId(exerciseId, preferredMachineId, date);
  return {
    entryId: uid('ent'), exerciseId, labelOverride: exerciseName(exerciseId), targetRepRange: targetRepRange || `${targetSets} WS`,
    targetSets, machineId, collapsed: false, sets: buildSetRows(exerciseId, machineId, targetSets, date)
  };
}

function buildDraft(split, date) {
  if (!split) return { splitId: '', splitName: 'Training', isRest: false, date, entries: [], touched: false, free: true };
  if (split.isRest) return { splitId: split.id, splitName: split.name, isRest: true, date, entries: [], touched: false };
  const entries = split.items.filter((it) => Idx.ex(it.exerciseId)).map((it) => newDraftEntry(it.exerciseId, {
    targetSets: it.targetSets || 2, targetRepRange: it.targetRepRange, preferredMachineId: it.defaultMachineId, date
  }));
  return { splitId: split.id, splitName: split.name, isRest: false, date, entries, touched: false };
}

function draftFromSession(sess) {
  return {
    editingSessionId: sess.id, editDirty: false, duration: sess.duration || 0,
    splitId: sess.splitId && splitById(sess.splitId) ? sess.splitId : '',
    splitName: sess.splitName || 'Training', isRest: Boolean(sess.isRestDay), date: sess.date, touched: false,
    entries: sess.entries.map((e) => ({
      entryId: uid('ent'), exerciseId: e.exerciseId, labelOverride: exerciseName(e.exerciseId, e),
      machineName: machineName(e.machineId, e), unit: unitOf(e.machineId, e),
      targetRepRange: `${e.sets.length} WS`, targetSets: e.sets.length || 2, machineId: e.machineId, collapsed: false,
      sets: e.sets.map((s) => (isRealSet(s) ? {
        sid: uid('s'), weight: numToInput(s.weight), reps: numToInput(s.reps), type: s.type || 'normal', partials: Number(s.partials) || 0,
        drops: (s.drops || []).map((d) => ({ weight: numToInput(d.weight), reps: numToInput(d.reps) })), completed: true
      } : newDraftSet(s.type || 'normal')))
    }))
  };
}

function preferredSession(date, splitId = null) {
  const logs = Idx.sessionsOn(date);
  if (!logs.length) return null;
  if (splitId) { const m = logs.find((s) => s.splitId === splitId); if (m) return m; }
  return logs.find(isWorkoutSession) || logs[0];
}

/** Öffnet einen Tag: gespeicherte Einheit → angefangener Entwurf → frischer Entwurf aus dem Plan. */
export function openDay(date, splitId = null) {
  const day = isValidIso(date) ? date : todayIso();
  S.trainingDay = day;
  if (splitId !== null) {
    const started = S.workoutDrafts[draftKey(day, splitId)];
    if (started) { S.draft = started; return; }
    const logged = Idx.sessionsOn(day).find((s) => s.splitId === splitId);
    S.draft = logged ? draftFromSession(logged) : buildDraft(splitById(splitId), day);
    return;
  }
  const logged = preferredSession(day);
  if (logged) { S.draft = draftFromSession(logged); return; }
  const natural = splitFor(day);
  const key = draftKey(day, natural ? natural.id : '');
  const anyKey = Object.keys(S.workoutDrafts).find((k) => k.startsWith(`${day}_`));
  S.draft = S.workoutDrafts[key] || (anyKey && S.workoutDrafts[anyKey]) || buildDraft(natural, day);
}

function ensureDraft() {
  if (!S.trainingDay) S.trainingDay = todayIso();
  if (!S.draft || S.draft.date !== S.trainingDay) openDay(S.trainingDay);
}

/** Nach jeder Eingabe: Entwurf merken und (gebündelt) sichern. */
function touch(now = false) {
  const d = S.draft;
  if (!d) return;
  if (d.editingSessionId) d.editDirty = true;
  else {
    d.touched = true;
    S.workoutDrafts[draftKey(d.date, d.splitId)] = d;
    if (now) { saveDraftsSoon.cancel(); saveWorkoutDrafts().catch((e) => console.error(e)); } else saveDraftsSoon();
  }
}
export const flushTrainingDrafts = () => saveDraftsSoon.flush();
export const cancelTrainingDrafts = () => saveDraftsSoon.cancel();

/** Die Daten haben sich geändert (Import, Löschen): offene Ansicht neu aufbauen, sofern nichts eingetippt ist. */
export function resetTrainingView() {
  if (S.draft && !S.draft.touched && !S.draft.editDirty) S.draft = null;
}

/* ======================================================================
   Sätze
   ====================================================================== */
function prScope(d = S.draft) {
  const own = d.editingSessionId ? S.sessions.find((x) => x.id === d.editingSessionId) : null;
  return { excludeSessionId: d.editingSessionId || null, untilDate: d.date, untilTs: own ? (own.timestamp || 0) : null };
}

function ghostSet(entry, j) {
  const set = entry.sets[j];
  if (!set) return null;
  const sc = prScope();
  const last = lastPerf(entry.exerciseId, entry.machineId, S.draft.date, sc.excludeSessionId, sc.untilTs);
  if (!last || !last.sets.length) return null;
  if (set.type === 'warmup') {
    const k = entry.sets.slice(0, j).filter((s) => s.type === 'warmup').length;
    return last.sets.filter((s) => s.type === 'warmup')[k] || null;
  }
  const k = entry.sets.slice(0, j).filter((s) => s.type !== 'warmup').length;
  return last.sets.filter((s) => s.type !== 'warmup')[k] || null;
}

/** Abhaken: leere Felder übernehmen den grauen Vorwert („wie letztes Mal“ = ein Tipp). */
function completeSet(entry, j) {
  const set = entry.sets[j];
  const ghost = ghostSet(entry, j);
  let w = parseNum(set.weight);
  let r = parseNum(set.reps);
  if (w === null && String(set.weight).trim() !== '') return { ok: false, msg: 'Das Gewicht ist keine lesbare Zahl.' };
  if (r === null && String(set.reps).trim() !== '') return { ok: false, msg: 'Die Wiederholungen sind keine lesbare Zahl.' };
  const typedW = w !== null;
  const typedR = r !== null;
  if (!typedW && ghost) w = Number(ghost.weight);
  if (!typedR && ghost) r = Number(ghost.reps);
  if (w === null || !Number.isFinite(w) || w < 0 || w > 1000) return { ok: false, msg: 'Bitte das Gewicht eintragen.' };
  if (r === null || !Number.isFinite(r) || r <= 0 || r > 200) return { ok: false, msg: 'Bitte die Wiederholungen eintragen.' };
  const before = (!typedW || !typedR) ? { weight: set.weight, reps: set.reps, partials: set.partials } : null;
  set.weight = numToInput(w);
  set.reps = numToInput(r);
  if (set.partials === null || set.partials === undefined) set.partials = !typedW && !typedR && ghost ? clamp(Number(ghost.partials) || 0, 0, 5) : 0;
  if (set.type === 'dropset' && !typedW && !typedR && ghost && Array.isArray(ghost.drops)) {
    set.drops.forEach((d, k) => { const g = ghost.drops[k]; if (!g) return; if (d.weight === '') d.weight = numToInput(g.weight); if (d.reps === '') d.reps = numToInput(g.reps); });
  }
  set.completed = true;
  delete set.adopted;
  if (before) Object.defineProperty(set, 'adopted', { value: before, enumerable: false, configurable: true, writable: true });
  return { ok: true };
}
function uncompleteSet(set) {
  set.completed = false;
  const a = set.adopted;
  delete set.adopted;
  if (a) { set.weight = a.weight; set.reps = a.reps; set.partials = a.partials; }
}

function cleanDraftSet(s) {
  const w = parseNum(s.weight);
  const r = parseNum(s.reps);
  if (w === null || r === null || !(r > 0) || w < 0) return null;
  const drops = s.type === 'dropset'
    ? (s.drops || []).map((d) => ({ weight: parseNum(d.weight), reps: parseNum(d.reps) })).filter((d) => d.weight !== null && d.reps !== null && d.reps > 0)
    : [];
  return { weight: w, reps: r, type: SET_TYPES.includes(s.type) ? s.type : 'normal', partials: Math.max(0, parseInt(s.partials, 10) || 0), drops };
}

function setCounts(d) {
  let total = 0; let checked = 0; let filledOpen = 0; let anyValid = 0;
  for (const e of d.entries) for (const s of e.sets) {
    const valid = Boolean(cleanDraftSet(s));
    if (valid) anyValid++;
    if (s.type === 'warmup') continue;
    total++;
    if (s.completed && valid) checked++; else if (valid) filledOpen++;
  }
  return { total, checked, filledOpen, anyValid };
}

/** Andere abgehakte Sätze derselben Übung am selben Gerät vor diesem (dieselbe Leistung zählt nur einmal). */
function siblingSets(entry, j) {
  const out = [];
  for (const e of S.draft.entries) {
    if (e === entry) break;
    if (e.exerciseId === entry.exerciseId && e.machineId === entry.machineId) out.push(...e.sets);
  }
  return out.concat(entry.sets.slice(0, j));
}
function setPR(entry, s, j) {
  if (!s.completed) return null;
  return detectSetPR({ sessions: S.sessions, exerciseId: entry.exerciseId, machineId: entry.machineId, set: s, ...prScope(), earlierSets: siblingSets(entry, j) });
}

/* ======================================================================
   Speichern
   ====================================================================== */
function entriesFromDraft(d, includeOpen) {
  const original = d.editingSessionId ? S.sessions.find((x) => x.id === d.editingSessionId) : null;
  const out = [];
  for (const e of d.entries) {
    const sets = e.sets.filter((s) => s.completed || includeOpen).map(cleanDraftSet).filter(Boolean);
    if (!sets.length) continue;
    const stored = original ? original.entries.find((x) => x.exerciseId === e.exerciseId && x.machineId === e.machineId) : null;
    const snap = { exerciseName: e.labelOverride || (stored && stored.exerciseName), machineName: e.machineName || (stored && stored.machineName), unit: e.unit || (stored && stored.unit) };
    out.push({ exerciseId: e.exerciseId, machineId: e.machineId, exerciseName: exerciseName(e.exerciseId, snap), machineName: machineName(e.machineId, snap), unit: unitOf(e.machineId, snap), sets });
  }
  return out;
}

async function finishDraft(includeOpen) {
  const d = S.draft;
  const existing = d.editingSessionId ? S.sessions.find((s) => s.id === d.editingSessionId) : null;
  const entries = entriesFromDraft(d, includeOpen);
  const split = splitById(d.splitId);
  const name = String(d.splitName || (split && split.name) || 'Training').replace(/\s*\(Abgehakt\)\s*$/i, '');
  const duration = existing ? (Number(d.duration) || 0) : draftElapsedSec(d);
  const rec = { ...(existing || {}), id: existing ? existing.id : uid('sess'), date: d.date, timestamp: existing ? existing.timestamp : stampFor(d.date), splitId: d.splitId || '', splitName: name, isRestDay: false, entries };
  delete rec.skipKind;
  if (duration > 0) rec.duration = Math.min(MAX_TIMER_SEC, Math.round(duration)); else delete rec.duration;
  await putSession(rec);
  const key = draftKey(d.date, d.splitId);
  if (S.workoutDrafts[key] === d) delete S.workoutDrafts[key];
  await saveWorkoutDrafts();
  S.draft = draftFromSession(rec);
  return { rec, existing };
}

/** Zeitstempel einer neuen Einheit: jetzt – beim Nachtragen eines früheren Tages 18:00 Uhr dieses Tages. */
function stampFor(date) {
  if (date === todayIso()) return Date.now();
  const d = parseIso(date);
  d.setHours(18, 0, 0, 0);
  return d.getTime();
}

/** Tag ohne Training: Pause, geskippt oder krank. */
async function logDayKind(kind) {
  const d = S.draft;
  const existing = d.editingSessionId ? S.sessions.find((s) => s.id === d.editingSessionId) : null;
  if (existing && isWorkoutSession(existing)) { toast('An diesem Tag ist ein Training gespeichert. Lösche es zuerst über „Weitere Aktionen“.'); return; }
  if (!existing && d.touched && d.entries.some((e) => e.sets.some(setHasInput))) {
    if (!(await confirmDialog({ title: 'Eingaben verwerfen?', message: 'Für diesen Tag sind schon Sätze eingetragen. Sie werden verworfen.', ok: 'Verwerfen', danger: true }))) return;
  }
  const split = splitById(d.splitId);
  const rec = {
    id: existing ? existing.id : uid('sess'), date: d.date, timestamp: existing ? existing.timestamp : stampFor(d.date),
    splitId: d.splitId || 'rest_day', splitName: kind === 'rest' ? ((split && split.isRest && split.name) || 'Pausentag') : (d.splitName || 'Training'),
    isRestDay: true, entries: []
  };
  if (SKIP_KINDS.includes(kind)) rec.skipKind = kind;
  await putSession(rec);
  const key = draftKey(d.date, d.splitId);
  if (S.workoutDrafts[key]) { delete S.workoutDrafts[key]; await saveWorkoutDrafts(); }
  S.draft = draftFromSession(rec);
  render();
  toast(kind === 'rest' ? 'Pausentag eingetragen' : `${SKIP_META[kind].label} eingetragen`, { type: 'success' });
}

/* ======================================================================
   Ansicht
   ====================================================================== */
const DAY_MARK = { workout: ['✓', 'Training gespeichert'], draft: ['•', 'Entwurf begonnen'], rest: ['P', 'Pause'], skip: ['–', 'Geskippt'], sick: ['K', 'Krank'] };

function dayState(iso) {
  const logs = Idx.sessionsOn(iso);
  if (logs.some(isWorkoutSession)) return 'workout';
  const kinded = logs.find((x) => x.skipKind);
  if (kinded) return kinded.skipKind;
  if (logs.length) return 'rest';
  if (Object.keys(S.workoutDrafts).some((k) => k.startsWith(`${iso}_`))) return 'draft';
  return '';
}

function weekStrip(date) {
  const today = todayIso();
  const monday = mondayOf(date);
  return html`<section class="card week-card" data-key="week-strip" aria-label="Woche">
    <div class="wk-head">
      <div><b>KW ${isoWeek(date)}</b> <span class="small muted num">${fmtWeekRange(monday)}</span></div>
      <div class="wk-nav">
        <button type="button" class="icon-btn" data-act="tr-week" data-dir="-1" aria-label="Vorherige Woche">${icon('back')}</button>
        <button type="button" class="icon-btn" data-act="tr-week" data-dir="1" aria-label="Nächste Woche">${icon('chev')}</button>
        <label class="icon-btn datepick" aria-label="Datum wählen">${icon('calendar')}<input type="date" class="datepick-input" value="${date}" data-act="tr-date" aria-label="Datum wählen"></label>
      </div>
    </div>
    <div class="wk-days" role="group" aria-label="Tag wählen">
      ${WEEKDAYS_SHORT.map((wd, i) => {
        const iso = addDays(monday, i);
        const st = dayState(iso);
        const mark = DAY_MARK[st];
        return html`<button type="button" class="${cls('wk-day', iso === date && 'is-sel', iso === today && 'is-today')}" data-act="tr-day" data-date="${iso}" aria-pressed="${String(iso === date)}"
          aria-label="${fmtDate(iso, 'full')}${iso === today ? ', heute' : ''}${mark ? `, ${mark[1]}` : ''}">
          <span class="wk-wd">${wd}</span><span class="wk-num num">${parseIso(iso).getDate()}</span><span class="wk-mark" aria-hidden="true">${mark ? mark[0] : ''}</span></button>`;
      })}
    </div>
    <p class="wk-legend small muted" aria-hidden="true">✓ Training · • Entwurf · P Pause · – geskippt · K krank</p>
    ${date !== today ? html`<button type="button" class="link" data-act="tr-today">${icon('undo')} Zu heute</button>` : ''}
  </section>`;
}

function splitChips(d) {
  if (!S.splits.length) return '';
  const logged = new Set(Idx.sessionsOn(d.date).map((s) => s.splitId));
  return html`<div class="chips chip-row tr-splits" role="group" aria-label="Trainingstag wählen" data-key="split-chips">
    ${S.splits.map((s) => html`<button type="button" class="chip" data-act="tr-split" data-id="${s.id}" aria-pressed="${String(s.id === d.splitId)}">${s.isRest ? icon('moon') : ''}<span>${shortSplitName(s.name)}</span>${logged.has(s.id) ? html`<span aria-label=", gespeichert"> ✓</span>` : ''}</button>`)}
  </div>`;
}

function glucoseCard(d) {
  const st = S.settings;
  if (!moduleOn(st, 'glucose')) return '';
  const unit = st.glucoseUnit;
  const sess = d.editingSessionId ? S.sessions.find((x) => x.id === d.editingSessionId) : null;
  const sorted = S.glucose;
  if (sess && isWorkoutSession(sess)) {
    const g = glucoseAroundSession(sorted, sess);
    return html`<section class="card tr-bg" data-key="tr-bg" aria-labelledby="h-trbg">
      <h2 class="card-title" id="h-trbg">${icon('drop')}<span class="grow">Blutzucker rund ums Training</span>${infoButton('train-bg', 'Erklärung: Blutzucker rund ums Training')}</h2>
      <div class="kv">
        <div class="kv-item"><span class="kv-label">Vorher</span><span class="kv-value num">${g.before ? fmtGlucose(g.before.mgdl, unit, true) : '–'}</span>${g.before ? html`<span class="kv-sub">${zoneBadge(g.before.mgdl)} · ${fmtTime(g.before.ts)}</span>` : ''}</div>
        <div class="kv-item"><span class="kv-label">Nachher</span><span class="kv-value num">${g.after ? fmtGlucose(g.after.mgdl, unit, true) : '–'}</span>${g.after ? html`<span class="kv-sub">${zoneBadge(g.after.mgdl)} · ${fmtTime(g.after.ts)}</span>` : ''}</div>
      </div>
      ${g.after ? '' : html`<button type="button" class="btn block" data-act="glucose-new" data-context="after_sport" data-date="${d.date}">${icon('drop')}<span>Wert nach dem Training</span></button>`}
      ${hypoBanner(g.after || g.before)}
    </section>`;
  }
  const dayEnd = dayStartTs(addDays(d.date, 1));
  const cutoff = d.date === todayIso() ? Date.now() - 12 * 3600000 : dayStartTs(d.date);
  let last = null;
  for (let i = sorted.length - 1; i >= 0; i--) { const r = sorted[i]; if (r.ts < dayEnd && r.ts >= cutoff) { last = r; break; } }
  const started = d.entries.some((e) => e.sets.some((s) => s.completed));
  return html`<section class="card tr-bg" data-key="tr-bg" aria-labelledby="h-trbg">
    <h2 class="card-title" id="h-trbg">${icon('drop')}<span class="grow">Letzter Blutzucker</span></h2>
    ${last ? html`<p class="tr-bg-line"><span class="num tr-bg-val">${fmtGlucose(last.mgdl, unit, true)}</span> ${zoneBadge(last.mgdl)} <span class="muted small">${tsToIso(last.ts) === todayIso() ? 'heute' : fmtDate(tsToIso(last.ts), 'short')}, ${fmtTime(last.ts)} Uhr</span></p>`
      : html`<p class="muted small">${d.date === todayIso() ? 'In den letzten 12 Stunden kein Wert.' : 'An diesem Tag kein Wert.'}</p>`}
    ${hypoBanner(last)}
    <button type="button" class="btn block" data-act="glucose-new" data-context="${started ? 'after_sport' : 'before_sport'}" data-date="${d.date}">${icon('drop')}<span>${started ? 'Wert nach dem Training' : 'Wert vor dem Training'}</span></button>
  </section>`;
}

export function viewTraining() {
  ensureDraft();
  const d = S.draft;
  if (d.timerStartedAt && capForgottenTimer(d)) touch(true);
  const saved = Boolean(d.editingSessionId);
  const savedSess = saved ? S.sessions.find((x) => x.id === d.editingSessionId) : null;
  const split = splitById(d.splitId);
  const rest = Boolean((d.isRest || (split && split.isRest)) && d.entries.length === 0);
  const counts = setCounts(d);
  const title = rest ? (savedSess && savedSess.skipKind ? SKIP_META[savedSess.skipKind].label : 'Pausentag') : shortSplitName(saved ? d.splitName : (split ? split.name : d.splitName));
  const badge = saved ? (d.editDirty ? html`<span class="tag warn">Ungespeichert</span>` : html`<span class="tag ok">✓ Gespeichert</span>`) : (d.touched ? html`<span class="tag">Entwurf</span>` : '');
  queueMicrotask(syncTimer);

  if (!S.exercises.length && !S.splits.length && !d.entries.length && !saved) {
    return html`<h1 class="page-title">Training</h1><div style="height:12px"></div>
      ${weekStrip(d.date)}
      <section class="card empty" data-key="tr-start">${icon('dumbbell')}
        <p><b>Noch kein Trainingsplan</b></p>
        <p class="muted">Lege deinen Plan an (Wochentage, Übungen, Ziel-Sätze) – oder übernimm deine Daten aus IRONLOG über ein Backup.</p>
        <div class="btn-row"><button type="button" class="btn primary" data-act="go-sub" data-sub="plan">${icon('plus')}<span>Plan anlegen</span></button>
        <button type="button" class="btn" data-act="go-sub" data-sub="data">${icon('database')}<span>IRONLOG-Backup</span></button></div>
      </section>
      ${glucoseCard(d)}
      <p class="disclaimer">${NOT_MEDICAL}</p>`;
  }

  return html`
    <h1 class="page-title">Training</h1><div style="height:12px"></div>
    ${weekStrip(d.date)}
    ${splitChips(d)}
    <section class="tr-head" data-key="tr-head">
      <div class="tr-titles">
        <p class="small muted">${dayLabelLong(d.date)}${saved && d.duration > 0 ? ` · ${fmtDurationShort(d.duration)}` : ''}</p>
        <h2 class="tr-title"><span>${title}</span> ${badge}</h2>
        ${!rest ? timerButton(d, saved) : ''}
      </div>
      ${counts.total > 0 ? html`<div class="tr-ring" role="img" aria-label="${counts.checked} von ${counts.total} Arbeitssätzen abgehakt">${raw(ringSvg(counts.checked / counts.total, 64, 6))}<span class="tr-ring-text num"><b>${counts.checked}</b>/${counts.total}</span></div>` : ''}
    </section>
    ${saved && d.editDirty ? html`<div class="banner warn" data-key="tr-dirty">${icon('alert')}<div class="banner-body"><p class="banner-title">Ungespeicherte Änderungen</p><p>Unten speichern oder verwerfen.</p><button type="button" class="btn" data-act="tr-discard"><span>Verwerfen</span></button></div></div>` : ''}
    ${glucoseCard(d)}
    ${saved && savedSess && isWorkoutSession(savedSess) && !d.editDirty ? html`<div class="banner info" data-key="tr-recap">${icon('image')}<div class="banner-body"><p class="banner-title">Workout-Recap</p><p>Karte mit Kennzahlen und Bestwerten zum Teilen.</p><button type="button" class="btn" data-act="recap-open"><span>Recap öffnen</span></button></div></div>` : ''}
    ${rest ? restCard(d, savedSess) : (d.entries.length ? html`<div class="ex-list" data-key="ex-list">${d.entries.map((e, i) => exerciseCard(e, i, d))}</div>`
      : html`<section class="card empty" data-key="tr-free">${icon('dumbbell')}<p>${d.free ? 'Für diesen Tag ist im Plan nichts vorgesehen.' : 'Noch keine Übungen für diesen Tag.'}</p><p class="small muted">Wähle oben einen Trainingstag, füge Übungen hinzu – oder trag den Tag als Pause, geskippt oder krank ein.</p></section>`)}
    <div class="tr-actions" data-key="tr-actions">
      <button type="button" class="btn block" data-act="tr-add-ex">${icon('plus')}<span>Übung hinzufügen</span></button>
      ${rest ? '' : finishButton(d, counts)}
      <button type="button" class="btn ghost block" data-act="tr-more">${icon('more')}<span>Weitere Aktionen</span></button>
    </div>
    <p class="disclaimer">${NOT_MEDICAL}</p>`;
}

function dayLabelLong(iso) {
  const t = todayIso();
  const rel = iso === t ? 'Heute · ' : iso === addDays(t, -1) ? 'Gestern · ' : iso === addDays(t, 1) ? 'Morgen · ' : '';
  return `${rel}${fmtDate(iso, 'full')}`;
}

function timerButton(d, saved) {
  if (saved) {
    const anyDone = d.entries.some((e) => e.sets.some((s) => s.completed));
    if (!anyDone) return '';
    return html`<button type="button" class="tr-timer num" data-act="tr-timer" aria-label="${d.duration > 0 ? `Trainingsdauer ${fmtDurationShort(d.duration)}. Tippen zum Ändern` : 'Trainingsdauer nachtragen'}">${icon('clock')}<span>${d.duration > 0 ? fmtTimer(d.duration) : 'Dauer +'}</span></button>`;
  }
  const sec = draftElapsedSec(d);
  const running = Boolean(d.timerStartedAt);
  return html`<button type="button" class="${cls('tr-timer num', running && 'is-running', !running && sec > 0 && 'is-paused')}" data-act="tr-timer" aria-label="Trainingsdauer ${fmtTimer(sec)}${running ? ', läuft' : sec > 0 ? ', angehalten' : ''}. Tippen zum Steuern">
    <span class="tr-timer-dot" aria-hidden="true"></span><span data-timer>${fmtTimer(sec)}</span></button>`;
}

function finishButton(d, counts) {
  if (d.editingSessionId) {
    return html`<button type="button" class="btn primary block big" data-act="tr-finish" ${d.editDirty ? '' : raw('disabled')}>${icon('check')}<span>${d.editDirty ? 'Änderungen speichern' : 'Gespeichert'}</span></button>`;
  }
  return html`<button type="button" class="${cls('btn block big', counts.anyValid ? 'primary' : '')}" data-act="tr-finish">${icon('check')}<span>Training abschließen</span></button>`;
}

function restCard(d, savedSess) {
  if (savedSess && savedSess.skipKind) {
    const m = SKIP_META[savedSess.skipKind];
    return html`<section class="card empty" data-key="tr-rest">${icon(savedSess.skipKind === 'sick' ? 'heart' : 'skip')}<p><b>${m.label}</b></p><p class="muted">${m.text}</p>
      <button type="button" class="btn" data-act="tr-unlog">${icon('undo')}<span>Markierung entfernen</span></button></section>`;
  }
  if (savedSess) {
    return html`<section class="card empty" data-key="tr-rest">${icon('moon')}<p><b>Pausentag eingetragen</b></p>
      <button type="button" class="btn" data-act="tr-unlog">${icon('undo')}<span>Markierung entfernen</span></button></section>`;
  }
  return html`<section class="card empty" data-key="tr-rest">${icon('moon')}<p><b>Pausentag laut Plan</b></p><p class="muted">Trag den Tag ein – oder füge trotzdem Übungen hinzu.</p>
    <button type="button" class="btn primary" data-act="tr-kind" data-kind="rest">${icon('check')}<span>Pausentag eintragen</span></button></section>`;
}

function exerciseCard(entry, i, d) {
  const ex = Idx.ex(entry.exerciseId);
  const name = exerciseName(entry.exerciseId, entry);
  const machines = Idx.machinesOf(entry.exerciseId);
  const machine = Idx.mach(entry.machineId);
  const unit = unitOf(entry.machineId, entry);
  const sc = prScope(d);
  const last = lastPerf(entry.exerciseId, entry.machineId, d.date, sc.excludeSessionId, sc.untilTs);
  const work = entry.sets.filter((s) => s.type !== 'warmup');
  const done = work.filter((s) => s.completed).length;
  const allDone = work.length > 0 && done === work.length;
  const collapsed = Boolean(entry.collapsed);
  let n = 0;
  const chipTexts = entry.sets.map((s) => (s.type === 'warmup' ? 'W' : (n++, s.type === 'dropset' ? 'D' : String(n))));
  const doneSummary = entry.sets.filter((s) => s.completed).map(fmtSetShort).join(' · ');
  return html`<article class="${cls('card ex-card', allDone && 'is-done', collapsed && 'is-collapsed')}" data-key="${entry.entryId}" data-entry="${i}">
    <header class="ex-head">
      <button type="button" class="ex-toggle" data-act="ex-toggle" aria-expanded="${String(!collapsed)}">
        <span class="ex-titles">
          <span class="small muted">${ex ? categoryOf(entry.exerciseId) : 'nicht mehr in der Bibliothek'} · <span class="num">${allDone ? '✓ ' : ''}${done}/${work.length}</span></span>
          <span class="ex-name">${name}</span>
          ${collapsed ? html`<span class="small muted num">${machineName(entry.machineId, entry)} · ${doneSummary || plural(work.length, 'Satz geplant', 'Sätze geplant')}</span>` : ''}
        </span>
        ${icon('down', 'ex-chev')}
      </button>
      <button type="button" class="icon-btn" data-act="ex-menu" aria-label="Aktionen für ${name}">${icon('more')}</button>
    </header>
    ${collapsed ? '' : html`<div class="ex-body">
      ${ex ? html`<div class="ex-machine">
        <select class="input" data-act="ex-machine" aria-label="Gerät für ${name}">
          ${machine ? '' : html`<option value="${entry.machineId}" selected>${machineName(entry.machineId, entry)} (gelöscht)</option>`}
          ${machines.map((m) => html`<option value="${m.id}" ${m.id === entry.machineId ? raw('selected') : ''}>${m.name}</option>`)}
          <option value="__new">+ Neues Gerät …</option>
        </select>
        ${machine ? html`<button type="button" class="btn small unit-btn" data-act="ex-unit" aria-label="Einheit ${unit === 'pin' ? 'Pin-Stufen' : 'Kilogramm'}. Tippen wechselt zu ${unit === 'pin' ? 'Kilogramm' : 'Pin-Stufen'}">${unitLabel(unit)} ⇄</button>` : html`<span class="tag">${unitLabel(unit)}</span>`}
      </div>
      ${machine ? html`<button type="button" class="${cls('ex-note small', !machine.setupNote && 'muted')}" data-act="ex-note">${icon('edit')}<span>${machine.setupNote || 'Einstellung notieren (Sitz, Polster …)'}</span></button>` : ''}
      ${last ? html`<p class="small muted num ex-last">Zuletzt (${fmtDate(last.date, 'short')}): <b>${(last.sets.filter((s) => s.type !== 'warmup').length ? last.sets.filter((s) => s.type !== 'warmup') : last.sets).map(fmtSetShort).join(' · ')}</b></p>` : html`<p class="small muted ex-last">Noch keine Vorwerte an diesem Gerät – die erste Einheit ist dein Ausgangswert.</p>`}` : html`<p class="small muted">${machineName(entry.machineId, entry)} · ${unitLabel(unit)}</p>`}
      <div class="set-head small muted" aria-hidden="true"><span>Satz</span><span>${unitLabel(unit)}</span><span>Wdh.</span><span>Teil</span><span>✓</span></div>
      ${entry.sets.map((s, j) => setRow(entry, s, j, chipTexts[j], unit))}
      <button type="button" class="btn small ghost" data-act="set-add">${icon('plus')}<span>Satz hinzufügen</span></button>
    </div>`}
  </article>`;
}

function setRow(entry, s, j, chip, unit) {
  const ghost = ghostSet(entry, j);
  const explicitP = s.partials !== null && s.partials !== undefined;
  const shownP = explicitP ? Number(s.partials) : (ghost ? Number(ghost.partials) || 0 : 0);
  const k = j + 1;
  const pr = setPR(entry, s, j);
  const attrs = raw('autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"');
  return html`<div class="${cls('set', `set-${s.type}`, s.completed && 'is-done')}" data-key="${s.sid}" data-set="${j}">
    <div class="set-row">
      <button type="button" class="set-chip" data-act="set-menu" aria-label="Satz ${k}: ${SET_TYPE_NAMES[s.type]}. Satztyp ändern oder entfernen">${chip}</button>
      <input class="input set-in num" type="text" inputmode="decimal" ${attrs} value="${s.weight}" placeholder="${ghost ? numToInput(ghost.weight) : ''}" aria-label="${unit === 'pin' ? 'Pin-Stufe' : 'Gewicht in kg'}, Satz ${k}" data-input="set-field" data-field="weight">
      <input class="input set-in num" type="text" inputmode="numeric" ${attrs} value="${s.reps}" placeholder="${ghost ? numToInput(ghost.reps) : ''}" aria-label="Wiederholungen, Satz ${k}" data-input="set-field" data-field="reps">
      <button type="button" class="${cls('set-part num', shownP > 0 && 'on', !explicitP && 'ghost')}" data-act="set-partials" aria-label="Teilwiederholungen ${shownP}${explicitP ? '' : ' (Vorwert)'}. Tippen erhöht, nach 5 zurück auf 0">+${shownP}</button>
      <button type="button" class="set-check" data-act="set-toggle" aria-pressed="${String(s.completed)}" aria-label="${s.completed ? `Satz ${k} wieder öffnen` : `Satz ${k} abhaken`}">${icon('check')}</button>
    </div>
    ${pr && pr.isPR ? html`<p class="pr-badge">★ ${prLabel(pr, unit, fmtW)}</p>` : ''}
    ${s.type === 'dropset' ? html`<div class="drops">${(s.drops || []).map((dr, m) => {
      const g = ghost && ghost.drops ? ghost.drops[m] : null;
      return html`<div class="drop-row" data-drop="${m}"><span class="small muted" aria-hidden="true">↓</span>
        <input class="input set-in num" type="text" inputmode="decimal" ${attrs} value="${dr.weight}" placeholder="${g ? numToInput(g.weight) : ''}" aria-label="Drop-Stufe ${m + 1}: ${unit === 'pin' ? 'Pin-Stufe' : 'Gewicht'}" data-input="drop-field" data-field="weight">
        <input class="input set-in num" type="text" inputmode="numeric" ${attrs} value="${dr.reps}" placeholder="${g ? numToInput(g.reps) : ''}" aria-label="Drop-Stufe ${m + 1}: Wiederholungen" data-input="drop-field" data-field="reps">
        <button type="button" class="icon-btn" data-act="drop-remove" aria-label="Drop-Stufe ${m + 1} entfernen">${icon('x')}</button></div>`;
    })}<button type="button" class="btn small ghost" data-act="drop-add">${icon('plus')}<span>Drop-Stufe</span></button></div>` : ''}
  </div>`;
}

/* ======================================================================
   Timer
   ====================================================================== */
let timerInt = null;
function syncTimer() {
  const d = S.draft;
  const on = Boolean(S.tab === 'training' && d && d.timerStartedAt && !d.editingSessionId);
  if (on && !timerInt) {
    timerInt = setInterval(() => {
      const el = document.querySelector('[data-timer]');
      const cur = S.draft;
      if (!el || !cur || !cur.timerStartedAt || S.tab !== 'training') { clearInterval(timerInt); timerInt = null; return; }
      if (capForgottenTimer(cur)) { touch(true); render(); return; }
      el.textContent = fmtTimer(draftElapsedSec(cur));
    }, 1000);
  } else if (!on && timerInt) { clearInterval(timerInt); timerInt = null; }
}

Actions['tr-timer'] = () => {
  const d = S.draft;
  if (d.editingSessionId) return openDurationSheet(d);
  const sec = draftElapsedSec(d);
  const running = Boolean(d.timerStartedAt);
  openSheet({
    id: 'tr-timer',
    title: 'Trainingsdauer',
    body: () => html`<p class="tr-timer-big num">${fmtTimer(draftElapsedSec(d))}</p><p class="small muted">Startet von selbst mit dem ersten abgehakten Satz und hält nach 3,5 Stunden an.</p>
      <div class="btn-row">${running ? html`<button type="button" class="btn" data-act="tr-timer-pause">${icon('pause')}<span>Anhalten</span></button>` : html`<button type="button" class="btn primary" data-act="tr-timer-start">${icon('play')}<span>${sec > 0 ? 'Fortsetzen' : 'Starten'}</span></button>`}
      ${sec > 0 ? html`<button type="button" class="btn" data-act="tr-timer-reset">${icon('undo')}<span>Zurücksetzen</span></button>` : ''}</div>
      <div class="field"><label for="tr-min">Dauer von Hand (Minuten)</label><div class="input-row"><input class="input" id="tr-min" name="min" inputmode="numeric" value="${sec > 0 ? Math.round(sec / 60) : ''}"><button type="button" class="btn" data-act="tr-timer-set"><span>Übernehmen</span></button></div></div>
      <p class="error-text" data-error hidden></p>`
  });
};
Actions['tr-timer-start'] = () => { const d = S.draft; d.timerStartedAt = Date.now(); d.timerManual = true; touch(true); closeSheet(); render(); };
Actions['tr-timer-pause'] = () => { const d = S.draft; d.timerElapsed = draftElapsedSec(d); delete d.timerStartedAt; touch(true); closeSheet(); render(); };
Actions['tr-timer-reset'] = () => { const d = S.draft; delete d.timerStartedAt; delete d.timerElapsed; d.timerManual = true; touch(true); closeSheet(); render(); };
Actions['tr-timer-set'] = () => {
  const v = parseIntDe(fieldVal(topSheet().el, 'min'));
  if (v === null || v < 1 || v > MAX_TIMER_SEC / 60) return showFormError('Bitte 1 bis 210 Minuten eingeben.');
  const d = S.draft;
  delete d.timerStartedAt;
  d.timerElapsed = v * 60;
  d.timerManual = true;
  touch(true);
  closeSheet();
  render();
};
function openDurationSheet(d) {
  openSheet({
    id: 'tr-dur',
    title: 'Trainingsdauer',
    body: () => html`<div class="field"><label for="tr-dmin">Dauer (Minuten)</label><input class="input" id="tr-dmin" name="min" inputmode="numeric" value="${d.duration > 0 ? Math.round(d.duration / 60) : ''}"></div><p class="hint">Höchstens 210 Minuten (3,5 Stunden). Leer lassen für „ohne Dauer“.</p><p class="error-text" data-error hidden></p>`,
    foot: () => html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button><button type="button" class="btn primary" data-act="tr-dur-save"><span>Übernehmen</span></button>`
  });
}
Actions['tr-dur-save'] = () => {
  const raw0 = fieldVal(topSheet().el, 'min').trim();
  const v = raw0 ? parseIntDe(raw0) : 0;
  if (v === null || v < 0 || v > MAX_TIMER_SEC / 60) return showFormError('Bitte 0 bis 210 Minuten eingeben.');
  S.draft.duration = v * 60;
  touch();
  closeSheet();
  render();
};

/* ======================================================================
   Aktionen: Navigation
   ====================================================================== */
function leaveDraftCheck() {
  const d = S.draft;
  if (d && d.editingSessionId && d.editDirty) {
    return confirmDialog({ title: 'Änderungen verwerfen?', message: 'Die Änderungen an der gespeicherten Einheit sind noch nicht gesichert.', ok: 'Verwerfen', danger: true });
  }
  return Promise.resolve(true);
}
async function goDay(iso, splitId = null) {
  if (!(await leaveDraftCheck())) return;
  saveDraftsSoon.flush();
  openDay(iso, splitId);
  render();
}
Actions['tr-day'] = (el) => goDay(el.dataset.date);
Actions['tr-week'] = (el) => goDay(addDays(S.trainingDay || todayIso(), 7 * Number(el.dataset.dir)));
Actions['tr-today'] = () => goDay(todayIso());
Actions['tr-date'] = (el) => { if (isValidIso(el.value)) goDay(el.value); };
Actions['tr-split'] = async (el) => {
  const d = S.draft;
  if (d.splitId === el.dataset.id) return;
  await goDay(d.date, el.dataset.id);
};
Actions['tr-discard'] = () => {
  const d = S.draft;
  const sess = S.sessions.find((x) => x.id === d.editingSessionId);
  S.draft = sess ? draftFromSession(sess) : null;
  render();
  toast('Änderungen verworfen');
};

/* ---------- Übungen ---------- */
const ctx = (el) => {
  const card = el.closest('[data-entry]');
  const entry = card ? S.draft.entries[Number(card.dataset.entry)] : null;
  const row = el.closest('[data-set]');
  const j = row ? Number(row.dataset.set) : -1;
  return { entry, j, set: entry && j >= 0 ? entry.sets[j] : null, i: card ? Number(card.dataset.entry) : -1 };
};

Actions['tr-add-ex'] = () => {
  openExercisePicker(async (exId) => {
    await ensureMachine(exId);
    const d = S.draft;
    if (d.isRest) d.isRest = false;
    d.entries.push(newDraftEntry(exId, { targetSets: 2, date: d.date }));
    touch(true);
    render();
    toast(`${exerciseName(exId)} hinzugefügt`);
  }, 'Übung hinzufügen');
};
Actions['ex-toggle'] = (el) => { const { entry } = ctx(el); if (!entry) return; entry.collapsed = !entry.collapsed; touch(); render(); };
Actions['ex-machine'] = async (el) => {
  const { entry } = ctx(el);
  if (!entry) return;
  if (el.value === '__new') { el.value = entry.machineId; openMachineEditorFor(null, entry.exerciseId); return; }
  entry.machineId = el.value;
  delete entry.machineName;
  delete entry.unit;
  if (!entry.sets.some(setHasInput)) entry.sets = buildSetRows(entry.exerciseId, entry.machineId, entry.targetSets, S.draft.date);
  touch();
  render();
};
Actions['ex-unit'] = async (el) => {
  const { entry } = ctx(el);
  const m = entry && Idx.mach(entry.machineId);
  if (!m) return;
  const next = m.unit === 'pin' ? 'kg' : 'pin';
  const ok = await confirmDialog({ title: `Einheit auf ${next === 'pin' ? 'Pin-Stufen' : 'kg'} stellen?`, message: `Gilt für das Gerät „${m.name}“ überall. Gespeicherte Werte bleiben unverändert.`, ok: 'Umstellen' });
  if (!ok) return;
  await putMachine({ ...m, unit: next });
  render();
};
Actions['ex-note'] = (el) => {
  const { entry } = ctx(el);
  const m = entry && Idx.mach(entry.machineId);
  if (m) openMachineEditorFor(m, m.exerciseId);
};
Actions['ex-menu'] = async (el) => {
  const { entry, i } = ctx(el);
  if (!entry) return;
  const d = S.draft;
  const v = await choice({
    title: exerciseName(entry.exerciseId, entry),
    options: [
      ...(i > 0 ? [{ value: 'up', label: 'Nach oben' }] : []),
      ...(i < d.entries.length - 1 ? [{ value: 'down', label: 'Nach unten' }] : []),
      { value: 'remove', label: 'Aus dieser Einheit entfernen', kind: 'danger' }
    ]
  });
  if (!v) return;
  if (v === 'up' || v === 'down') {
    const j = v === 'up' ? i - 1 : i + 1;
    [d.entries[i], d.entries[j]] = [d.entries[j], d.entries[i]];
  } else if (v === 'remove') {
    const [gone] = d.entries.splice(i, 1);
    Undo.entry = { d, i, gone };
    toast(`${exerciseName(gone.exerciseId, gone)} entfernt`, { action: { label: 'Rückgängig', act: 'ex-undo' } });
  }
  touch(true);
  render();
};
const Undo = { entry: null };
Actions['ex-undo'] = () => {
  const u = Undo.entry;
  Undo.entry = null;
  if (!u || u.d !== S.draft) return;
  u.d.entries.splice(Math.min(u.i, u.d.entries.length), 0, u.gone);
  touch(true);
  render();
};

/* ---------- Sätze ---------- */
Actions['set-field'] = (el) => {
  const { set } = ctx(el);
  if (!set) return;
  set[el.dataset.field] = el.value.slice(0, 12);
  delete set.adopted;
  touch();
  renderSoon();
};
Actions['drop-field'] = (el) => {
  const { set } = ctx(el);
  const m = Number(el.closest('[data-drop]').dataset.drop);
  if (!set || !set.drops[m]) return;
  set.drops[m][el.dataset.field] = el.value.slice(0, 12);
  touch();
};
Actions['drop-add'] = (el) => { const { set } = ctx(el); if (!set) return; set.drops.push({ weight: '', reps: '' }); touch(); render(); };
Actions['drop-remove'] = (el) => { const { set } = ctx(el); const m = Number(el.closest('[data-drop]').dataset.drop); if (!set) return; set.drops.splice(m, 1); touch(); render(); };
Actions['set-partials'] = (el) => {
  const { entry, j, set } = ctx(el);
  if (!set) return;
  const ghost = ghostSet(entry, j);
  const cur = set.partials !== null && set.partials !== undefined ? Number(set.partials) : (ghost ? Number(ghost.partials) || 0 : 0);
  set.partials = set.partials === null || set.partials === undefined ? cur : (cur + 1) % 6;
  if (set.partials === cur && (set.partials === null || cur === Number(set.partials))) set.partials = (cur + 1) % 6;
  haptic();
  touch();
  render();
};
Actions['set-add'] = (el) => {
  const { entry } = ctx(el);
  if (!entry) return;
  entry.sets.push(newDraftSet('normal'));
  entry.collapsed = false;
  touch();
  render();
};
Actions['set-menu'] = async (el) => {
  const { entry, j, set } = ctx(el);
  if (!set) return;
  const v = await choice({
    title: `Satz ${j + 1}`,
    options: [
      ...SET_TYPES.filter((t) => t !== set.type).map((t) => ({ value: t, label: `Als ${SET_TYPE_NAMES[t]}` })),
      { value: 'copy', label: 'Darunter kopieren' },
      { value: 'remove', label: 'Satz entfernen', kind: 'danger' }
    ]
  });
  if (!v) return;
  if (SET_TYPES.includes(v)) {
    set.type = v;
    if (v === 'dropset' && !set.drops.length) set.drops = [{ weight: '', reps: '' }];
    if (v !== 'dropset') set.drops = [];
  } else if (v === 'copy') {
    entry.sets.splice(j + 1, 0, { ...set, sid: uid('s'), completed: false, drops: set.drops.map((x) => ({ ...x })) });
  } else if (v === 'remove') {
    entry.sets.splice(j, 1);
  }
  touch(true);
  render();
};

Actions['set-toggle'] = (el, ev) => {
  const { entry, j, set } = ctx(el);
  if (!set) return;
  const d = S.draft;
  if (set.completed) {
    uncompleteSet(set);
    if (!d.editingSessionId && !d.timerManual && !(Number(d.timerElapsed) > 0) && !d.entries.some((e) => e.sets.some((s) => s.completed))) delete d.timerStartedAt;
    touch(true);
    render();
    return;
  }
  const res = completeSet(entry, j);
  if (!res.ok) { toast(res.msg); haptic('warn'); return; }
  haptic();
  if (!d.editingSessionId && !d.timerStartedAt && !(Number(d.timerElapsed) > 0)) d.timerStartedAt = Date.now();
  const work = entry.sets.filter((s) => s.type !== 'warmup');
  const pr = setPR(entry, set, j);
  const point = ev && Number.isFinite(ev.clientX) ? { x: ev.clientX, y: ev.clientY } : null;
  if (work.length && work.every((s) => s.completed)) entry.collapsed = true;
  touch(true);
  render();
  if (pr && pr.isPR) celebrate(entry, set, pr, point);
};

function celebrate(entry, set, pr, point) {
  const unit = unitOf(entry.machineId, entry);
  const btn = document.querySelector(`[data-key="${set.sid}"] .set-check`);
  triggerPrBurst(btn, pr.isWeightPR ? (unit === 'pin' ? 'STUFEN-PR' : 'GEWICHTS-PR') : (unit === 'pin' ? 'BESTWERT' : 'e1RM-PR'), point);
  try { if (navigator.vibrate) navigator.vibrate([30, 60, 30, 60, 60]); } catch (_) { /* nicht unterstützt */ }
  const old = pr.isWeightPR ? `bisher ${fmtLoadU(pr.prevBestWeight, unit)}` : `bisher ${fmtLoadU(pr.prevBestE1rm, unit)} e1RM`;
  toast(`Neuer Bestwert – ${exerciseName(entry.exerciseId, entry)}: ${prLabel(pr, unit, fmtW)} (${old})`, { duration: 5000 });
}

/* ---------- Abschließen ---------- */
Actions['tr-finish'] = async () => {
  const d = S.draft;
  if (d.date > todayIso()) { toast('Dieser Tag liegt in der Zukunft – eintragen geht ab dem Tag selbst.'); return; }
  const c = setCounts(d);
  if (!c.anyValid) { toast('Noch keine Sätze mit Gewicht und Wiederholungen eingetragen.'); haptic('warn'); return; }
  let includeOpen = true;
  if (c.filledOpen > 0) {
    const v = await choice({
      title: 'Nicht abgehakte Sätze',
      message: `${plural(c.filledOpen, 'Satz ist', 'Sätze sind')} ausgefüllt, aber nicht abgehakt.`,
      options: [{ value: 'all', label: 'Alle ausgefüllten speichern', kind: 'primary' }, { value: 'checked', label: 'Nur abgehakte speichern' }]
    });
    if (!v) return;
    includeOpen = v === 'all';
    if (!includeOpen && !c.checked) { toast('Kein Satz abgehakt – nichts zu speichern.'); return; }
  }
  const { rec, existing } = await finishDraft(includeOpen);
  render();
  if (existing) { toast('Änderungen gespeichert', { type: 'success' }); return; }
  haptic('success');
  openAfterSheet(rec);
};

function sessionKcal(sess) { return sessionEnergy(sess, bodyKg(sess.date), entryUnit); }

function openAfterSheet(rec) {
  const sum = sessionSummary(rec, entryUnit);
  const prs = sessionPRs(S.sessions, rec);
  const en = sessionKcal(rec);
  openSheet({
    id: 'tr-after',
    title: 'Training gespeichert',
    body: () => html`
      <div class="kv">
        <div class="kv-item"><span class="kv-label">Arbeitssätze</span><span class="kv-value num">${sum.sets}</span></div>
        <div class="kv-item"><span class="kv-label">Übungen</span><span class="kv-value num">${sum.exercises}</span></div>
        <div class="kv-item"><span class="kv-label">Dauer</span><span class="kv-value num">${rec.duration ? fmtDurationShort(rec.duration) : '–'}</span></div>
        <div class="kv-item"><span class="kv-label">Verbrauch\u00a0${infoButton('train-kcal', 'Erklärung: Verbrauch je Einheit')}</span><span class="kv-value num">≈ ${fmtInt(en.kcal)} kcal</span></div>
      </div>
      ${prs.length ? html`<p class="section-label">Neue Bestwerte</p><ul class="pr-list">${prs.map((p) => html`<li>★ ${exerciseName(p.exerciseId)}: ${p.kind === 'weight' ? `${fmtLoadU(p.weight, unitOf(p.machineId))} × ${fmtNum(p.reps)}` : `e1RM ${fmtLoadU(p.e1rm, unitOf(p.machineId))} (+${fmtNum(p.deltaE1rm, 1)})`}</li>`)}</ul>` : ''}
      ${moduleOn(S.settings, 'glucose') ? html`<p class="hint">Möchtest du einen Blutzuckerwert nach dem Training festhalten? Das ist freiwillig.</p>
        <button type="button" class="btn block" data-act="glucose-new" data-context="after_sport" data-date="${rec.date}">${icon('drop')}<span>Blutzucker nach dem Training</span></button>` : ''}`,
    foot: () => html`<button type="button" class="btn" data-act="sheet-close"><span>Fertig</span></button><button type="button" class="btn primary" data-act="recap-open"><span>Recap</span></button>`
  });
}

Actions['tr-more'] = async () => {
  const d = S.draft;
  const saved = d.editingSessionId ? S.sessions.find((x) => x.id === d.editingSessionId) : null;
  const opts = [];
  if (!saved || !isWorkoutSession(saved)) {
    opts.push({ value: 'rest', label: 'Als Pausentag eintragen' }, { value: 'skip', label: 'Als geskippt eintragen' }, { value: 'sick', label: 'Als krank eintragen' });
  }
  if (!saved && d.touched) opts.push({ value: 'reset', label: 'Eingaben zurücksetzen', kind: 'danger' });
  if (saved) opts.push({ value: 'delete', label: isWorkoutSession(saved) ? 'Einheit löschen' : 'Markierung entfernen', kind: 'danger' });
  const v = await choice({ title: 'Weitere Aktionen', options: opts });
  if (!v) return;
  if (d.date > todayIso() && ['rest', 'skip', 'sick'].includes(v)) { toast('Dieser Tag liegt in der Zukunft.'); return; }
  if (v === 'rest' || v === 'skip' || v === 'sick') return logDayKind(v);
  if (v === 'reset') {
    if (!(await confirmDialog({ title: 'Eingaben zurücksetzen?', message: 'Alle Eingaben dieses Tages werden verworfen.', ok: 'Zurücksetzen', danger: true }))) return;
    delete S.workoutDrafts[draftKey(d.date, d.splitId)];
    await saveWorkoutDrafts();
    S.draft = null;
    openDay(d.date, d.splitId || null);
    render();
    return;
  }
  if (v === 'delete') return deleteSaved(saved);
};
Actions['tr-unlog'] = () => { const d = S.draft; const s = S.sessions.find((x) => x.id === d.editingSessionId); if (s) deleteSaved(s); };
Actions['tr-kind'] = (el) => logDayKind(el.dataset.kind);

const Deleted = { sess: null };
async function deleteSaved(sess) {
  if (isWorkoutSession(sess) && !(await confirmDialog({ title: 'Einheit löschen?', message: `„${shortSplitName(sess.splitName)}“ vom ${fmtDate(sess.date, 'numeric')} wird gelöscht.`, ok: 'Löschen', danger: true }))) return;
  await removeSession(sess.id);
  Deleted.sess = sess;
  S.draft = null;
  openDay(sess.date);
  render();
  toast(isWorkoutSession(sess) ? 'Einheit gelöscht' : 'Markierung entfernt', { action: { label: 'Rückgängig', act: 'tr-undelete' } });
}
Actions['tr-undelete'] = async () => {
  const s = Deleted.sess;
  Deleted.sess = null;
  if (!s) return;
  await putSession(s);
  S.draft = null;
  openDay(s.date);
  render();
};

/* ======================================================================
   Workout-Recap (1080 × 1350) – Datei vorab erzeugen, Teilen direkt im Tippen
   ====================================================================== */
const Recap = { style: 'oled', withBg: true, file: null, busy: false, sessId: null, gen: 0 };

function recapSession() { return S.sessions.find((x) => x.id === Recap.sessId) || null; }

function accentHex() {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  return recapAccent(/^#[0-9a-f]{6}$/i.test(v) ? v : '#30d158');
}

async function drawRecap() {
  const sheet = topSheet();
  const canvas = sheet && sheet.id === 'recap' ? sheet.el.querySelector('canvas') : null;
  const sess = recapSession();
  if (!canvas || !sess) return;
  const gen = ++Recap.gen;
  Recap.file = null;
  const unit = S.settings.glucoseUnit;
  const g = glucoseAroundSession(S.glucose, sess);
  const glucose = Recap.withBg && moduleOn(S.settings, 'glucose') && (g.before || g.after)
    ? { before: g.before ? fmtGlucose(g.before.mgdl, unit, true) : null, after: g.after ? fmtGlucose(g.after.mgdl, unit, true) : null } : null;
  const data = buildRecapData({ session: sess, sessions: S.sessions, exercises: S.exercises, machines: S.machines, kcal: sessionKcal(sess).kcal, glucose });
  renderRecapCanvas(canvas, data, { style: Recap.style, accent: accentHex() });
  try {
    const blob = await recapBlob(canvas);
    if (gen !== Recap.gen) return;
    Recap.file = makeFile(blob, `glukolog-training-${sess.date}.png`, 'image/png');
    const btn = topSheet() && topSheet().el.querySelector('[data-act="recap-share"]');
    if (btn) btn.disabled = false;
  } catch (e) { console.warn(e); }
}

Actions['recap-open'] = () => {
  const d = S.draft;
  const sid = d && d.editingSessionId;
  const sess = sid && S.sessions.find((x) => x.id === sid);
  if (!sess || !isWorkoutSession(sess)) { toast('Erst speichern, dann gibt es den Recap.'); return; }
  closeSheetIf('tr-after');
  Recap.sessId = sess.id;
  Recap.file = null;
  openSheet({
    id: 'recap',
    title: 'Workout-Recap',
    body: () => {
      const g = glucoseAroundSession(S.glucose, sess);
      return html`<div class="seg seg-tight" role="group" aria-label="Stil">${RECAP_STYLES.map((s) => html`<button type="button" data-act="recap-style" data-v="${s.id}" aria-pressed="${String(Recap.style === s.id)}">${s.label}</button>`)}</div>
        <div class="recap-preview"><canvas width="1080" height="1350" role="img" aria-label="Recap-Karte: ${shortSplitName(sess.splitName)}, ${fmtDate(sess.date, 'numeric')}"></canvas></div>
        ${moduleOn(S.settings, 'glucose') ? html`<div class="row"><span class="row-main"><span class="row-title">Blutzucker vor/nach zeigen</span><span class="row-sub">${g.before || g.after ? 'nur die Werte, ohne Bewertung' : 'keine Werte rund um diese Einheit'}</span></span>${switchHtml({ act: 'recap-bg', checked: Recap.withBg, label: 'Blutzucker vor/nach zeigen' })}</div>` : ''}`;
    },
    foot: () => html`<button type="button" class="btn" data-act="sheet-close"><span>Schließen</span></button><button type="button" class="btn primary" data-act="recap-share" disabled><span>Teilen</span></button>`
  });
  requestAnimationFrame(() => { drawRecap(); });
};
Actions['recap-style'] = (el) => { Recap.style = el.dataset.v; refreshSheet('recap'); drawRecap(); };
Actions['recap-bg'] = (el) => { Recap.withBg = el.checked; drawRecap(); };
/** Ein Export pro Tippen; navigator.share direkt im Tippen (Datei liegt schon bereit). Abbrechen ist kein Fehler. */
Actions['recap-share'] = (el) => {
  if (Recap.busy) return;
  const file = Recap.file;
  if (!file) { toast('Einen Moment – die Karte wird noch erstellt.'); return; }
  Recap.busy = true;
  el.disabled = true;
  const done = () => { Recap.busy = false; el.disabled = false; };
  if (canShareFile(file)) {
    shareFile(file, 'Workout-Recap').then((r) => { if (r === 'failed') { downloadBlob(file, file.name); toast('Teilen ging nicht – die Karte wurde gespeichert.'); } }).finally(done);
  } else {
    downloadBlob(file, file.name);
    toast('Karte gespeichert');
    setTimeout(done, 800);
  }
};

/* ======================================================================
   Erklärungen
   ====================================================================== */
Object.assign(INFO, {
  'train-kcal': {
    title: 'Verbrauch je Einheit',
    text: [
      'Geschätzt: (MET − 1) × Körpergewicht in kg × Dauer in Stunden. MET zwischen 4,5 und 6,5 – höher, je dichter die Arbeitssätze und je mehr Gewicht je Minute bewegt wurde. Ohne gemessene Dauer: Arbeitssätze × 3,5 Minuten + 10 Minuten.',
      'Quelle der MET-Werte: Ainsworth et al., Compendium of Physical Activities (2011/2024), Krafttraining. Es ist eine grobe Schätzung, keine Messung.'
    ]
  },
  'train-bg': {
    title: 'Blutzucker rund ums Training',
    text: ['Vorher: dein letzter Wert bis 60 Minuten vor Beginn der Einheit (Beginn = Ende minus Dauer). Nachher: dein erster Wert bis 2 Stunden nach dem Ende. Nur beschreibend – hängt davon ab, wann gemessen wurde.']
  },
  e1rm: {
    title: 'Geschätztes 1RM (e1RM)',
    text: ['Bis 10 Wiederholungen nach Brzycki: Gewicht × 36 / (37 − Wdh.), darüber nach Epley: Gewicht × (1 + Wdh. / 30). Teilwiederholungen zählen halb. Ein neuer Bestwert zählt erst ab 0,15 kg bzw. 0,5 % über dem bisherigen; die erste Einheit an einem Gerät ist der Ausgangswert, Aufwärmsätze zählen nicht.']
  }
});

export { sessionKcal, draftFromSession };
