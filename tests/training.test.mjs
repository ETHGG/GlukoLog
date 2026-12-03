/**
 * GlukoLog – Training (node --test). Feste Daten, Zeitzone Europe/Berlin.
 */
process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  calcE1RM, e1rmBeats, detectSetPR, sessionPRs, buildPerfIndex, lastPerformance, splitWeekdays, splitForDate, plannedTraining,
  sessionEnergy, normDraft, normSession, normSplit, capForgottenTimer, draftElapsedSec, MAX_TIMER_SEC, prLabel, calcConsistency,
  calcMuscleSymmetry, glucoseAroundSession, workoutDraftsFrom, isWorkoutDraftKey, draftKey, shortSplitName, sortSessions, exerciseProgress
} from '../js/training-math.js';
import { parseBackup, buildBackup } from '../js/backup.js';
import { fmtNum, isoTimeToTs } from '../js/utils.js';

const fmt = (v) => fmtNum(v, 2);
const set = (weight, reps, type = 'normal', extra = {}) => ({ weight, reps, type, partials: 0, drops: [], ...extra });
const sess = (id, date, sets, extra = {}) => ({
  id, date, timestamp: isoTimeToTs(date, '18:00'), splitId: 'a', splitName: 'Push', isRestDay: false,
  entries: [{ exerciseId: 'bench', machineId: 'm1', sets }], ...extra
});

test('e1RM: Brzycki bis 10 Wdh., Epley darüber, Teilwiederholungen halb', () => {
  assert.equal(calcE1RM(100, 1), 100);
  assert.equal(Math.round(calcE1RM(100, 5) * 10) / 10, 112.5);          // 100 × 36 / 32
  assert.equal(Math.round(calcE1RM(100, 12) * 10) / 10, 140);           // 100 × (1 + 12/30)
  assert.equal(calcE1RM(100, 4, 2), calcE1RM(100, 5));
  assert.equal(calcE1RM(0, 10), 0);
  assert.equal(e1rmBeats(100.1, 100), false, 'unter 0,15 kg kein Bestwert');
  assert.equal(e1rmBeats(100.2, 100), true);
  assert.equal(e1rmBeats(10.04, 10), false, 'bei kleinen Lasten 0,5 %');
});

test('Bestwerte: erste Einheit ist Ausgangswert, Aufwärmen zählt nicht, gleiche Leistung nur einmal', () => {
  const sessions = [sess('s1', '2026-11-02', [set(80, 8), set(80, 7)])];
  const base = { sessions, exerciseId: 'bench', machineId: 'm1' };
  assert.deepEqual(detectSetPR({ ...base, sessions: [], set: set(80, 8) }), { isPR: false, firstBaseline: true });
  assert.equal(detectSetPR({ ...base, set: set(90, 3, 'warmup') }).isPR, false);
  const w = detectSetPR({ ...base, set: set(82.5, 5) });
  assert.equal(w.isPR, true);
  assert.equal(w.isWeightPR, true);
  assert.equal(prLabel(w, 'kg', fmt), 'Gewichts-PR · 82,5 kg');
  const e = detectSetPR({ ...base, set: set(80, 10) });
  assert.equal(e.isPR && !e.isWeightPR, true);
  assert.match(prLabel(e, 'kg', fmt), /^e1RM-PR · /);
  assert.equal(prLabel({ ...w }, 'pin', fmt), 'Stufen-PR · Pin 82,5');
  // Derselbe Satz heute schon abgehakt → zweites Mal kein Bestwert
  const earlier = [{ ...set(82.5, 5), completed: true }];
  assert.equal(detectSetPR({ ...base, set: set(82.5, 5), earlierSets: earlier }).isPR, false);
});

test('Bestwerte beim Bearbeiten: spätere Einheiten zählen nicht', () => {
  const sessions = [
    sess('late', '2026-11-20', [set(100, 5)]),
    sess('mid', '2026-11-10', [set(85, 5)]),
    sess('early', '2026-11-02', [set(80, 5)])
  ];
  // Bearbeite „mid“: Vergleich nur mit „early“ → 85 kg ist Bestwert, obwohl später 100 kg folgten
  const pr = detectSetPR({ sessions, exerciseId: 'bench', machineId: 'm1', set: set(85, 5), excludeSessionId: 'mid', untilDate: '2026-11-10', untilTs: sessions[1].timestamp });
  assert.equal(pr.isPR, true);
  assert.equal(pr.prevBestWeight, 80);
  const prs = sessionPRs(sessions, sessions[1]);
  assert.equal(prs.length, 1);
  assert.equal(prs[0].prevBestE1rm, Math.round(calcE1RM(80, 5) * 10) / 10);
});

test('Vorwerte: nie von später, am selben Tag nur vorher gespeicherte, Aufwärm-Einheit als Rückfall', () => {
  const s3 = sess('s3', '2026-11-20', [set(100, 5)]);
  const s2b = sess('s2b', '2026-11-10', [set(90, 5)], { timestamp: isoTimeToTs('2026-11-10', '19:00') });
  const s2 = sess('s2', '2026-11-10', [set(85, 5)], { timestamp: isoTimeToTs('2026-11-10', '08:00') });
  const s1 = sess('s1', '2026-11-02', [set(40, 10, 'warmup')]);
  const list = buildPerfIndex(sortSessions([s1, s2, s2b, s3])).perf.get('bench|m1');
  assert.equal(lastPerformance(list).sessionId, 's3');
  assert.equal(lastPerformance(list, '2026-11-15').sessionId, 's2b');
  assert.equal(lastPerformance(list, '2026-11-10', 's2b', s2b.timestamp).sessionId, 's2');
  assert.equal(lastPerformance(list, '2026-11-10', 's2', s2.timestamp).sessionId, 's1', 'die Abend-Einheit liegt nach der bearbeiteten');
  assert.equal(lastPerformance(list, '2026-11-05').sessionId, 's1');
  assert.equal(lastPerformance(list, '2026-11-01'), null);
});

test('Wochentage: feste Auswahl, sonst aus dem Namen; Datum → Trainingstag', () => {
  const push = normSplit({ id: 'p', name: 'Mo/Do – Push', items: [{ exerciseId: 'bench', targetSets: 3 }] });
  const pull = normSplit({ id: 'q', name: 'Pull', items: [{ exerciseId: 'row' }], weekdays: [2, 5, 5, 9] });
  const rest = normSplit({ id: 'r', name: 'Pause', isRest: true, items: [], weekdays: [7] });
  assert.deepEqual([...splitWeekdays(push)].sort(), [1, 4]);
  assert.deepEqual(pull.weekdays, [2, 5], 'ungültige und doppelte Tage fallen weg');
  const splits = [push, pull, rest];
  assert.equal(splitForDate(splits, '2026-11-30').id, 'p');   // Montag
  assert.equal(splitForDate(splits, '2026-12-01').id, 'q');   // Dienstag
  assert.equal(splitForDate(splits, '2026-12-02'), null);     // Mittwoch
  assert.equal(plannedTraining(splits, '2026-12-06'), false, 'Pausentag ist kein Training');
  assert.equal(shortSplitName('Mo/Do – Push'), 'Push');
  // Sommerzeit-Wechsel: Sonntag bleibt Sonntag
  assert.equal(splitForDate(splits, '2026-03-29').id, 'r');
  assert.equal(splitForDate(splits, '2026-10-25').id, 'r');
});

test('Verbrauch: (MET − 1) × kg × h, MET 4,5–6,5, ohne Dauer geschätzt', () => {
  const s = sess('s', '2026-11-02', [set(80, 8), set(80, 8), set(80, 8), set(80, 8), set(80, 8), set(80, 8)], { duration: 3600 });
  const en = sessionEnergy(s, 156, (e) => e.unit || 'kg');
  assert.ok(en.met >= 4.5 && en.met <= 6.5);
  assert.ok(Math.abs(en.kcal - (en.met - 1) * 156) <= 156 * 0.05, 'MET ist auf eine Stelle gerundet');
  assert.equal(en.estimatedDuration, false);
  const noDur = sessionEnergy({ ...s, duration: undefined }, 156, () => 'kg');
  assert.equal(noDur.minutes, 6 * 3.5 + 10);
  assert.equal(noDur.estimatedDuration, true);
  assert.equal(sessionEnergy({ ...s, entries: [] }, 156, () => 'kg').kcal, 0);
});

test('Timer: hält nach 3,5 Stunden an', () => {
  const t0 = Date.UTC(2026, 10, 2, 10, 0, 0);
  const d = { timerStartedAt: t0, timerElapsed: 0 };
  assert.equal(draftElapsedSec(d, t0 + 90 * 1000), 90);
  assert.equal(capForgottenTimer(d, t0 + 3600 * 1000), false);
  assert.equal(capForgottenTimer(d, t0 + 5 * 3600 * 1000), true);
  assert.equal(d.timerStartedAt, undefined);
  assert.equal(draftElapsedSec(d, t0 + 9 * 3600 * 1000), MAX_TIMER_SEC);
  assert.equal(normSession({ id: 'x', date: '2026-11-02', duration: 99999, entries: [] }).duration, MAX_TIMER_SEC);
});

test('Entwürfe: nur Trainings-Schlüssel, Netto-Analyse bleibt außen vor', () => {
  const meta = {
    netAnalysis: { name: 'Suppe' },
    [draftKey('2026-11-02', 'p')]: { date: '2026-11-02', splitId: 'p', entries: [{ exerciseId: 'bench', machineId: 'm1', sets: [{ weight: '80', reps: '', type: 'normal' }] }] },
    [draftKey('2026-11-03', 'p')]: { date: '2026-11-03', splitId: 'p', entries: [{ exerciseId: 'bench', machineId: 'm1', sets: [{ weight: '', reps: '' }] }] }
  };
  assert.equal(isWorkoutDraftKey('netAnalysis'), false);
  assert.equal(isWorkoutDraftKey('2026-11-02_p'), true);
  const drafts = workoutDraftsFrom(meta);
  assert.deepEqual(Object.keys(drafts), ['2026-11-02_p'], 'leere Entwürfe fallen weg');
  const n = normDraft(drafts['2026-11-02_p']);
  assert.equal(n.entries[0].sets[0].weight, '80');
  assert.equal(normDraft({ date: 'kaputt' }), null);
});

test('Konsistenz und Verteilung: krank zählt nicht als ausgelassen; Wochen ab Montag', () => {
  const today = '2026-12-03';
  const list = [
    sess('a', '2026-12-01', [set(80, 8), set(80, 8), set(80, 8)]),
    sess('b', '2026-11-24', [set(80, 8)]),
    sess('c', '2026-11-17', [set(80, 8)]),
    { id: 'k', date: '2026-11-26', isRestDay: true, skipKind: 'sick', entries: [] },
    { id: 's', date: '2026-11-27', isRestDay: true, skipKind: 'skip', entries: [] }
  ];
  const c = calcConsistency(list, today, 12);
  assert.equal(c.workouts28, 3);
  assert.equal(c.currentStreakWeeks, 3);
  assert.equal(c.skipped28, 1);
  assert.equal(c.sick28, 1);
  assert.equal(c.grid[11].monday, '2026-11-30');
  const m = calcMuscleSymmetry(list, [{ id: 'bench', category: 'Brust' }], today);
  assert.equal(m.push, 5);
  assert.equal(m.pushShare, 100);
  assert.equal(m.enough, true);
  assert.equal(exerciseProgress(list, 'bench', 'm1').length, 3);
});

test('Blutzucker rund ums Training: letzter Wert davor (≤ 60 Min. vor Beginn), erster danach (≤ 2 Std.)', () => {
  const s = sess('a', '2026-12-01', [set(80, 8)], { duration: 3600 });
  const end = s.timestamp;
  const r = (min, mgdl) => ({ ts: end + min * 60000, mgdl });
  const g = glucoseAroundSession([r(-200, 100), r(-100, 110), r(-70, 120), r(30, 95), r(90, 140), r(200, 150)], s);
  assert.equal(g.before.mgdl, 120, 'jüngster Wert bis 60 Min. vor Beginn');
  assert.equal(glucoseAroundSession([r(-130, 100)], s).before, null, 'älter als 60 Min. vor Beginn zählt nicht');
  assert.equal(g.after.mgdl, 95);
  assert.deepEqual(glucoseAroundSession([], s), { before: null, after: null });
});

test('IRONLOG-Backup mit Training: Pläne, Geräte, Einheiten und Wochentage bleiben erhalten', () => {
  const iron = {
    app: 'IRONLOG_GYM_TRACKER', version: 9, exportedAt: '2026-11-01T10:00:00.000Z',
    data: {
      exercises: [{ id: 'bench', name: 'Bankdrücken', category: 'Brust' }],
      machines: [{ id: 'm1', exerciseId: 'bench', name: 'Langhantel', setupNote: 'Bank 3', unit: 'kg' }],
      splits: [{ id: 'p', order: 1, name: 'Mo – Push', isRest: false, items: [{ exerciseId: 'bench', targetSets: 3, targetRepRange: '6–8', defaultMachineId: 'm1' }] }],
      sessions: [sess('s1', '2026-10-30', [set(80, 8), set(40, 10, 'warmup')], { duration: 3000 })]
    }
  };
  const p = parseBackup(JSON.stringify(iron));
  assert.equal(p.ok, true);
  assert.equal(p.kind, 'ironlog');
  assert.equal(p.data.splits[0].items[0].defaultMachineId, 'm1');
  assert.equal(p.data.machines[0].setupNote, 'Bank 3');
  assert.equal(p.data.sessions[0].entries[0].sets.length, 2);
  // Rundreise über ein GlukoLog-Backup, inklusive neuem Feld „weekdays“
  const dump = { meta: { settings: {} }, ...Object.fromEntries(['glucose', 'vitals', 'medlog', 'daily'].map((k) => [k, []])), exercises: p.data.exercises, machines: p.data.machines, splits: [{ ...p.data.splits[0], weekdays: [1, 4] }], sessions: p.data.sessions };
  const back = parseBackup(JSON.stringify(buildBackup(dump)));
  assert.equal(back.ok, true);
  assert.deepEqual(back.data.splits[0].weekdays, [1, 4]);
  assert.equal(back.data.sessions[0].duration, 3000);
});
