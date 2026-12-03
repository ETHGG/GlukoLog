/**
 * GlukoLog – Logik-Tests ohne Browser (node --test). Zeitzone Europe/Berlin, feste Daten
 * (unabhängig vom heutigen Wochentag).
 */
process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  parseNum, parseIntDe, fmtNum, fmtInt, addDays, weekdayOf, mondayOf, isoTimeToTs, tsToIso, fmtTime, parseTime,
  dayStartTs, fmtDate, html, raw, esc, isValidIso
} from '../js/utils.js';
import { normSettings, currentAge } from '../js/settings.js';
import { buildBackup, parseBackup, mergeData, countData, isGlucoseDuplicate } from '../js/backup.js';
import { fmtGlucose, classify, glucoseToInput, fromUnit } from '../js/glucose.js';
import { DEFAULT_SETTINGS, APP_BUILD } from '../js/constants.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/* ---------- Zahlen ---------- */
test('parseNum liest deutsche Eingaben', () => {
  assert.equal(parseNum('62,5'), 62.5);
  assert.equal(parseNum('62.5'), 62.5);
  assert.equal(parseNum(' 7 '), 7);
  assert.equal(parseNum('1.234,5'), 1234.5);
  assert.equal(parseNum(''), null);
  assert.equal(parseNum('abc'), null);
  assert.equal(parseNum('12,'), 12);
  assert.equal(parseNum(null), null);
});

test('parseIntDe: Tausenderpunkt (Stolperfalle 2)', () => {
  assert.equal(parseIntDe('2.500'), 2500);
  assert.equal(parseIntDe('12.000'), 12000);
  assert.equal(parseIntDe('1.200'), 1200);
  assert.equal(parseIntDe('2500'), 2500);
  assert.equal(parseIntDe('2,5'), 2.5);
  assert.equal(parseIntDe(''), null);
});

test('Zahlen werden deutsch formatiert', () => {
  assert.equal(fmtNum(1234.5, 1), '1.234,5');
  assert.equal(fmtInt(2500), '2.500');
  assert.equal(fmtNum(NaN), '–');
});

/* ---------- Datum & Zeit ---------- */
test('Wochen beginnen am Montag', () => {
  assert.equal(weekdayOf('2026-12-07'), 1);       // Montag
  assert.equal(weekdayOf('2026-12-06'), 7);       // Sonntag
  assert.equal(mondayOf('2026-12-06'), '2026-11-30');
  assert.equal(mondayOf('2026-12-03'), '2026-11-30');
});

test('Datum TT.MM.JJJJ', () => {
  assert.equal(fmtDate('2026-03-05', 'numeric'), '05.03.2026');
  assert.equal(isValidIso('2026-02-30'), false);
});

test('Sommerzeit: Tage in Ortszeit bleiben richtig (Stolperfalle 4)', () => {
  // Umstellung 29.03.2026 (23 h) und 25.10.2026 (25 h)
  assert.equal(addDays('2026-03-28', 1), '2026-03-29');
  assert.equal(addDays('2026-03-29', 1), '2026-03-30');
  assert.equal(addDays('2026-10-25', 1), '2026-10-26');
  assert.equal(addDays('2026-10-24', 2), '2026-10-26');
  assert.equal(dayStartTs('2026-03-30') - dayStartTs('2026-03-29'), 23 * 3600000);
  assert.equal(dayStartTs('2026-10-26') - dayStartTs('2026-10-25'), 25 * 3600000);
  const ts = isoTimeToTs('2026-03-29', '03:30');
  assert.equal(tsToIso(ts), '2026-03-29');
  assert.equal(fmtTime(isoTimeToTs('2026-10-25', '23:59')), '23:59');
  assert.equal(tsToIso(isoTimeToTs('2026-10-25', '23:59')), '2026-10-25');
});

test('Uhrzeit-Eingabe', () => {
  assert.equal(parseTime('7'), '07:00');
  assert.equal(parseTime('7:5'), '07:05');
  assert.equal(parseTime('0730'), '07:30');
  assert.equal(parseTime('7.30'), '07:30');
  assert.equal(parseTime('24:00'), null);
});

/* ---------- Maskierung ---------- */
test('html`` maskiert jeden Wert (Stolperfalle 9)', () => {
  const evil = '<img src=x onerror="alert(1)">';
  const out = String(html`<p title="${evil}">${evil}</p>`);
  assert.ok(!out.includes('<img'));
  assert.ok(out.includes('&lt;img'));
  assert.ok(out.includes('&quot;'));
  assert.equal(String(html`${raw('<b>ok</b>')}`), '<b>ok</b>');
  assert.equal(esc("'"), '&#39;');
  assert.equal(String(html`${['<a>', '<b>']}`), '&lt;a&gt;&lt;b&gt;');
});

/* ---------- Einstellungen ---------- */
test('Steckbrief: Startwerte', () => {
  const s = normSettings(null);
  assert.equal(s.heightCm, 186);
  assert.equal(s.startWeightKg, 156);
  assert.equal(s.targetWeightKg, 120);
  assert.equal(s.sex, 'm');
  assert.equal(s.targetLow, 70);
  assert.equal(s.targetHigh, 180);
  assert.equal(s.targetSource, 'default');
  assert.equal(s.hypoLimit, 70);
  assert.equal(s.hypoPlan, '');
  assert.equal(s.hba1cTarget, 7);
  assert.equal(s.hba1cTargetSource, 'self');
  assert.equal(s.bpTargetSys, null);
  assert.equal(s.waterGoalMl, 2500);
  assert.equal(s.stepsGoal, 6000);
  assert.equal(s.reportDays, 30);
  assert.ok(Object.values(s.modules).every(Boolean));
  assert.equal(Object.keys(s.modules).length, 10);
});

test('Steckbrief: ungültige Werte fallen auf Vorgaben zurück, gültige bleiben', () => {
  const s = normSettings({ heightCm: 900, startWeightKg: 340, targetLow: 200, targetHigh: 100, sex: 'x', modules: { water: false }, extra: 'bleibt' });
  assert.equal(s.heightCm, 186);
  assert.equal(s.startWeightKg, 340);       // großzügige Grenzen: bis 350 kg
  assert.equal(s.targetLow, 70);
  assert.equal(s.targetHigh, 180);
  assert.equal(s.sex, 'm');
  assert.equal(s.modules.water, false);
  assert.equal(s.modules.glucose, true);
  assert.equal(s.extra, 'bleibt');
  assert.equal(normSettings({ waterGoalMl: '2.500' }).waterGoalMl, 2500);
  assert.equal(normSettings({ hba1cTarget: null }).hba1cTarget, null);
  assert.equal(normSettings({ bpTargetSys: 130 }).bpTargetSys, null);   // nur beide zusammen
  assert.equal(normSettings({ bpTargetSys: 130, bpTargetDia: 80 }).bpTargetDia, 80);
});

test('Alter zählt ab der Angabe weiter', () => {
  const s = normSettings({ age: 44, ageAsOf: '2026-12-03' });
  assert.equal(currentAge(s, '2026-12-03'), 44);
  assert.equal(currentAge(s, '2027-12-02'), 44);
  assert.equal(currentAge(s, '2027-12-03'), 45);
});

/* ---------- Blutzucker-Einordnung ---------- */
test('Einordnung nur gegen eigene Zielwerte, immer mit Text und Symbol', () => {
  const s = normSettings(null);
  assert.deepEqual(classify(65, s), { zone: 'low', hypo: true, label: 'unter Zielbereich', symbol: '▼' });
  assert.equal(classify(70, s).zone, 'in');
  assert.equal(classify(180, s).zone, 'in');
  assert.equal(classify(181, s).zone, 'high');
  assert.equal(classify(181, s).label, 'über Zielbereich');
  const own = normSettings({ targetLow: 80, targetHigh: 140, hypoLimit: 65 });
  assert.equal(classify(75, own).zone, 'low');
  assert.equal(classify(75, own).hypo, false);
});

test('Einheiten mg/dL ↔ mmol/L', () => {
  assert.equal(fmtGlucose(126), '126');
  assert.equal(fmtGlucose(126, 'mmol'), '7');
  assert.equal(fmtGlucose(100, 'mmol'), '5,6');
  assert.equal(fmtGlucose(100, 'mmol', true), '5,6\u00a0mmol/L');
  assert.equal(glucoseToInput(100, 'mmol'), '5,6');
  assert.equal(Math.round(fromUnit(5.6, 'mmol')), 101);
});

/* ---------- Backup ---------- */
const sampleDump = () => ({
  glucose: [{ id: 'g1', ts: isoTimeToTs('2026-12-01', '07:30'), mgdl: 128, source: 'manual', context: 'fasting', note: '<b>nüchtern</b>' }],
  vitals: [{ id: 'v1', ts: isoTimeToTs('2026-12-01', '08:00'), sys: 135, dia: 85, pulse: 72 }],
  medlog: [],
  daily: [{ date: '2026-12-01', waterMl: 1500, steps: 4200 }],
  exercises: [], machines: [], splits: [], sessions: [],
  meta: { settings: normSettings({ targetLow: 80 }), nutriLog: [{ id: 'n1', date: '2026-12-01', time: '12:00', name: 'Brot', grams: 60, per100: { kcal: 250, protein: 8, carbs: 45, sugar: 3, fat: 2, fiber: 6 } }], preUpdateSnapshot: { x: 1 }, lastBackupAt: 5 }
});

test('Backup hin und zurück ist verlustfrei', () => {
  const b = buildBackup(sampleDump(), new Date('2026-12-03T10:00:00Z'));
  assert.equal(b.app, 'GLUKOLOG');
  assert.equal(b.version, 1);
  assert.equal(b.exportedAt, '2026-12-03T10:00:00.000Z');
  assert.equal(b.data.meta.preUpdateSnapshot, undefined, 'Schnappschuss gehört nicht ins Backup');
  const p = parseBackup(JSON.stringify(b));
  assert.equal(p.ok, true);
  assert.equal(p.kind, 'glukolog');
  assert.deepEqual(p.data.glucose, sampleDump().glucose);
  assert.deepEqual(p.data.daily, sampleDump().daily);
  assert.deepEqual(p.data.meta.nutriLog, sampleDump().meta.nutriLog);
  assert.equal(p.data.meta.settings.targetLow, 80);
  assert.deepEqual(p.counts, { glucose: 1, vitals: 1, daily: 1, nutriLog: 1, settings: 1 });
});

test('Backup mit Zeilenumbrüchen mitten im Text wird gelesen', () => {
  const json = JSON.stringify(buildBackup(sampleDump()));
  const broken = json.slice(0, 50) + '\n' + json.slice(50);
  assert.equal(parseBackup(broken).ok, true);
});

test('Ungültige Backups werden mit Meldung abgelehnt', () => {
  assert.equal(parseBackup('').ok, false);
  assert.equal(parseBackup('{kaputt').ok, false);
  assert.equal(parseBackup('{"app":"ANDERE"}').ok, false);
  const future = parseBackup(JSON.stringify({ app: 'GLUKOLOG', version: 99, data: {} }));
  assert.equal(future.ok, false);
  assert.match(future.error, /neueren/);
});

test('Ältere / minimale GlukoLog-Backups bleiben einspielbar (fehlende Bereiche = leer)', () => {
  const p = parseBackup(JSON.stringify({ app: 'GLUKOLOG', version: 1, data: { glucose: [{ id: 'a', ts: 1, mgdl: '110' }] } }));
  assert.equal(p.ok, true);
  assert.equal(p.data.glucose[0].mgdl, 110);
  assert.deepEqual(p.data.sessions, []);
  assert.deepEqual(p.data.meta, {});
});

test('Kaputte Datensätze fallen weg, gute bleiben', () => {
  const p = parseBackup(JSON.stringify({ app: 'GLUKOLOG', version: 1, data: {
    glucose: [{ id: 'a', ts: 1, mgdl: 100 }, { id: 'b', mgdl: 100 }, { ts: 3, mgdl: 90 }, { id: 'a', ts: 1, mgdl: 100 }],
    daily: [{ date: '2026-13-01' }, { date: '2026-12-01' }]
  } }));
  assert.equal(p.data.glucose.length, 1);
  assert.equal(p.data.daily.length, 1);
});

test('IRONLOG-Backup (Version 10) wird gelesen: Training, Ernährung, Körper', () => {
  const iron = {
    app: 'IRONLOG_GYM_TRACKER', version: 10, exportedAt: '2026-12-01T10:00:00.000Z',
    data: {
      exercises: [{ id: 'ex1', name: 'Brustpresse', category: 'Brust' }],
      machines: [{ id: 'm1', exerciseId: 'ex1', name: 'Pin', setupNote: '', unit: 'pin' }],
      splits: [{ id: 'd1', order: 1, name: 'Montag', isRest: false, items: [{ exerciseId: 'ex1', targetSets: 2, targetRepRange: '8–12', defaultMachineId: 'm1' }] }],
      sessions: [{ id: 's1', date: '2026-11-30', timestamp: 1, splitId: 'd1', splitName: 'Montag', isRestDay: false, entries: [{ exerciseId: 'ex1', machineId: 'm1', sets: [{ weight: 7, reps: 12, type: 'normal', partials: 0, drops: [] }] }] }],
      drafts: {}, volumeTargets: { Brust: 6 },
      nutrition: {
        foods: [{ id: 'f1', name: 'Haferflocken', per100: { kcal: 370, carbs: 59, protein: 13, fat: 7, fiber: 10 }, portions: [] }],
        entries: [{ id: 'e1', date: '2026-11-30', time: '08:00', name: 'Haferflocken', grams: 50, per100: { kcal: 370, carbs: 59, protein: 13, fat: 7, fiber: 10 } }],
        goals: [{ from: '2026-11-01', kcal: 2500 }],
        weights: [{ id: 'w1', date: '2026-11-30', kg: 156.2, m: { waist_r: 150 } }],
        profile: { heightCm: 186, sex: 'm' },
        weightGoals: { target: { kg: 120 }, milestones: [] }
      }
    }
  };
  const p = parseBackup(JSON.stringify(iron));
  assert.equal(p.ok, true);
  assert.equal(p.kind, 'ironlog');
  assert.equal(p.data.sessions.length, 1);
  assert.equal(p.data.sessions[0].entries[0].sets[0].weight, 7);
  assert.equal(p.data.exercises.length, 1);
  assert.equal(p.data.meta.nutriFoods[0].per100.sugar, null, 'fehlender Zucker bleibt leer, nicht 0');
  assert.equal(p.data.meta.nutriLog[0].per100.carbs, 59);
  assert.equal(p.data.meta.bodyWeights[0].kg, 156.2);
  assert.equal(p.data.meta.volumeTargets.Brust, 6);
  assert.equal(p.data.meta.settings, undefined, 'IRONLOG überschreibt den Steckbrief nicht');
  const old = parseBackup(JSON.stringify({ app: 'IRONLOG_GYM_TRACKER', version: 8, data: { exercises: [], machines: [], splits: [], sessions: [] } }));
  assert.equal(old.ok, true);
  assert.equal(parseBackup(JSON.stringify({ app: 'IRONLOG_GYM_TRACKER', version: 11, data: {} })).ok, false);
});

test('Ergänzen: Vorhandenes bleibt, Dubletten (±1 min, gleicher Wert) werden übersprungen', () => {
  const cur = sampleDump();
  const t = cur.glucose[0].ts;
  const inc = {
    glucose: [
      { id: 'other-id', ts: t + 30000, mgdl: 128 },        // Dublette
      { id: 'g1', ts: t, mgdl: 999 },                      // gleiche id → vorhanden bleibt
      { id: 'g2', ts: t + 3600000, mgdl: 150 }
    ],
    vitals: [], medlog: [], daily: [{ date: '2026-12-01', waterMl: 9 }, { date: '2026-12-02', waterMl: 500 }],
    exercises: [], machines: [], splits: [], sessions: [],
    meta: { nutriLog: [{ id: 'n1' }, { id: 'n2', date: '2026-12-02' }], settings: normSettings({ targetLow: 60 }), bodyProfile: { heightCm: 180 } }
  };
  const { add, meta, added } = mergeData(cur, inc);
  assert.deepEqual(add.glucose.map((g) => g.id), ['g2']);
  assert.deepEqual(add.daily.map((d) => d.date), ['2026-12-02']);
  assert.deepEqual(meta.nutriLog.map((n) => n.id), ['n1', 'n2']);
  assert.equal(meta.settings, undefined, 'vorhandene Einstellungen bleiben');
  assert.deepEqual(meta.bodyProfile, { heightCm: 180 });
  assert.deepEqual(added, { glucose: 1, daily: 1, nutriLog: 1 });
  assert.equal(isGlucoseDuplicate({ ts: 0, mgdl: 100 }, { ts: 61000, mgdl: 100 }), false);
});

test('countData zählt nur Bereiche mit Inhalt', () => {
  assert.deepEqual(countData({ glucose: [], meta: {} }), {});
});

/* ---------- Build-Kennung & Service Worker ---------- */
test('Build-Kennung ist überall gleich', () => {
  const idx = readFileSync(join(root, 'index.html'), 'utf8');
  const sw = readFileSync(join(root, 'sw.js'), 'utf8');
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const metaBuild = /<meta name="glukolog-build" content="([^"]+)"/.exec(idx)[1];
  const swBuild = /const BUILD = '([^']+)'/.exec(sw)[1];
  assert.equal(metaBuild, APP_BUILD);
  assert.equal(swBuild, APP_BUILD);
  assert.equal(pkg.version, APP_BUILD);
  assert.match(sw, new RegExp(`Build ${APP_BUILD.replace(/\./g, '\\.')}`));
});

test('Service Worker: jede App-Datei steht in ASSETS und existiert (Stolperfalle 10)', () => {
  const sw = readFileSync(join(root, 'sw.js'), 'utf8');
  const list = /const ASSETS = \[([\s\S]*?)\];/.exec(sw)[1].match(/'([^']+)'/g).map((s) => s.slice(1, -1));
  const want = [
    ...readdirSync(join(root, 'js')).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`),
    ...readdirSync(join(root, 'css')).filter((f) => f.endsWith('.css')).map((f) => `css/${f}`),
    ...readdirSync(join(root, 'icons')).filter((f) => f.endsWith('.png')).map((f) => `icons/${f}`),
    'vendor/zxing-browser.min.js', 'manifest.webmanifest', './'
  ];
  for (const f of want) assert.ok(list.includes(f), `fehlt in ASSETS: ${f}`);
  for (const f of list) if (f !== './') assert.ok(existsSync(join(root, f)), `existiert nicht: ${f}`);
  // Alles, was index.html lädt, ist im Cache
  const idx = readFileSync(join(root, 'index.html'), 'utf8');
  for (const m of idx.matchAll(/(?:href|src)="([^"#]+)"/g)) {
    if (/^https?:/.test(m[1])) assert.fail(`externe Adresse in index.html: ${m[1]}`);
    assert.ok(list.includes(m[1]), `index.html lädt ${m[1]}, fehlt in ASSETS`);
  }
});

test('Keine externen Skripte, Schriften oder CDNs (100 % offline)', () => {
  const files = [
    'index.html', 'sw.js', 'manifest.webmanifest',
    ...readdirSync(join(root, 'js')).map((f) => `js/${f}`),
    ...readdirSync(join(root, 'css')).map((f) => `css/${f}`)
  ];
  for (const f of files) {
    const t = readFileSync(join(root, f), 'utf8');
    const urls = (t.match(/https?:\/\/[^\s'"`)<>]+/g) || []).filter((u) => !/^https:\/\/world\.openfoodfacts\.org/.test(u) && !/^http:\/\/www\.w3\.org\//.test(u));
    assert.deepEqual(urls, [], `externe Adresse in ${f}`);
    assert.ok(!/@import|@font-face/.test(t) || !f.endsWith('.css'), `Web-Schrift/Import in ${f}`);
  }
});

test('Pflichthinweis „kein Medizinprodukt“ vorhanden', () => {
  const app = readFileSync(join(root, 'js/app.js'), 'utf8');
  assert.ok(app.includes('NOT_MEDICAL'));
  assert.equal(DEFAULT_SETTINGS.hypoPlan, '');
});
