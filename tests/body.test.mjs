/**
 * GlukoLog – Körper & Gesundheit (node --test). Feste Daten, Zeitzone Europe/Berlin.
 */
process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';

import {
  normWeight, normWeightList, mergeCheckins, checkinDeltas, weightStats, weightTrend, weightForecast, normWeightGoals, weightGoalStatus,
  withWeightTarget, navyBodyFat, mifflinBmr, bodyAnchor, waistToHeight, bodyMetrics, milestoneSteps, bodyFigureModel, bodyFigureZones,
  FIGURE_CLASSES, estimateTdee
} from '../js/body-math.js';
import {
  normMedication, dueOn, dayAdherence, medStreak, bpAverages, parseSleepMinutes, fmtSleep, parseHealthDate, HealthScanner,
  parseShortcutText, planHealthImport, zipEntries, pickExportEntry, readHealthFile
} from '../js/health-math.js';
import { parseBackup } from '../js/backup.js';
import { addDays, isoTimeToTs } from '../js/utils.js';

const TODAY = '2026-12-03';
const PROFILE = { heightCm: 186, sex: 'm', age: 44 };

/* ---------- Check-ins ---------- */
test('Check-in: Grenzen 30–350 kg und 10–250 cm, unbekannte Felder bleiben erhalten', () => {
  assert.equal(normWeight({ date: TODAY, kg: 29 }), null);
  assert.equal(normWeight({ date: TODAY, kg: 351 }), null);
  const w = normWeight({ id: 'x', date: TODAY, kg: '156,4', m: { waist_r: '142,0', neck: 300, arm_r: 9 }, source: 'health', extraFeld: 7 });
  assert.equal(w.kg, 156.4);
  assert.deepEqual(w.m, { waist_r: 142 });
  assert.equal(w.source, 'health');
  assert.equal(w.extraFeld, 7);
  // altes IRONLOG-Format: „waist“ ohne Zustand zählt als entspannt
  assert.deepEqual(normWeight({ date: TODAY, m: { waist: 100 } }).m, { waist_r: 100 });
});

test('Check-in: zweiter am selben Tag ergänzt, Deltas zum jeweiligen Vorwert', () => {
  const morning = normWeight({ id: 'a', date: TODAY, createdAt: 1, kg: 152 });
  const evening = normWeight({ id: 'b', date: TODAY, createdAt: 2, m: { waist_r: 140 } });
  const merged = mergeCheckins(morning, evening);
  assert.equal(merged.id, 'a');
  assert.equal(merged.kg, 152);
  assert.equal(merged.m.waist_r, 140);
  const list = normWeightList([{ id: 'p', date: '2026-11-26', kg: 153.5, m: { waist_r: 142.5 } }, merged]);
  assert.deepEqual(checkinDeltas(list, merged), { kg: -1.5, waist_r: -2.5 });
});

/* ---------- Kennzahlen ---------- */
test('Navy-Körperfett, Mifflin, Katch-McArdle, WHtR, BMI mit Steckbrief', () => {
  const bf = navyBodyFat({ sex: 'm', heightCm: 186, neck: 46, waist: 142 });
  // 495 / (1,0324 − 0,19077·log10(96) + 0,15456·log10(186)) − 450
  const exp = 495 / (1.0324 - 0.19077 * Math.log10(96) + 0.15456 * Math.log10(186)) - 450;
  assert.equal(bf, Math.round(exp * 10) / 10);
  assert.equal(navyBodyFat({ sex: 'w', heightCm: 170, neck: 34, waist: 80 }), null, 'Frauen brauchen die Hüfte');
  assert.equal(mifflinBmr({ kg: 156, heightCm: 186, age: 44, sex: 'm' }), Math.round(1560 + 1162.5 - 220 + 5));
  const a = bodyAnchor(PROFILE, 152, { neck: 46, waist: 142 });
  assert.equal(a.method, 'katch');
  assert.equal(a.bmr, Math.round(370 + 21.6 * 152 * (1 - bf / 100)));
  assert.equal(bodyAnchor(PROFILE, 152, {}).method, 'mifflin');
  assert.equal(waistToHeight(142, 186), 0.76);
  const m = bodyMetrics(normWeightList([{ date: TODAY, kg: 152, m: { neck: 46, waist_r: 142 } }]), PROFILE, TODAY);
  assert.equal(m.bmi, Math.round((152 / 1.86 ** 2) * 10) / 10);
  assert.equal(m.bodyFat, bf);
  assert.deepEqual(bodyMetrics([], PROFILE, TODAY).missingForBf, ['Hals', 'Taille']);
});

test('Figur: Zonen mit Zeichen und Text, nie nur Farbe', () => {
  const list = normWeightList([{ date: TODAY, kg: 152, m: { waist_r: 142, arm_r: 42, arm_t: 44.5 } }]);
  const z = bodyFigureZones(bodyFigureModel(list, PROFILE));
  assert.equal(z.waist, 'fat-vhigh');
  assert.equal(z.armL, 'mus-mid');
  for (const c of Object.values(FIGURE_CLASSES)) { assert.ok(c.symbol); assert.ok(c.label); }
  for (const c of Object.values(FIGURE_CLASSES)) assert.doesNotMatch(c.label, /gesund|gefährlich|schlecht|gut\b/i);
});

/* ---------- Ziele, Trend, Prognose ---------- */
const series = (n, startKg, perDay, step = 2) => normWeightList(Array.from({ length: n }, (_, i) => ({ date: addDays(TODAY, -(n - 1 - i) * step), kg: Math.round((startKg + perDay * i * step) * 10) / 10 })));

test('Zwischenziele alle 5 kg zwischen Start und Ziel', () => {
  assert.deepEqual(milestoneSteps(156, 120, 5), [155, 150, 145, 140, 135, 130, 125]);
  assert.deepEqual(milestoneSteps(150, 120, 5), [145, 140, 135, 130, 125]);
  assert.deepEqual(milestoneSteps(80, 90, 5), [85]);
  assert.deepEqual(milestoneSteps(122, 120, 5), []);
});

test('Zielstatus: erreichte Etappen mit Datum, nächste Etappe, Fortschritt', () => {
  const w = series(10, 156, -0.15);        // 156 → 153,3 über 18 Tage
  const g = normWeightGoals({ target: { kg: 120, startKg: 156, startDate: w[0].date, setAt: w[0].date }, milestones: [{ kg: 155 }, { kg: 150 }, { kg: 160 }] });
  const st = weightGoalStatus(g, w, TODAY);
  assert.equal(st.dir, -1);
  const m155 = st.steps.find((s) => s.kg === 155);
  assert.ok(m155.reachedAt);
  assert.equal(st.next.kg, 150);
  assert.ok(st.steps.find((s) => s.kg === 160).off, '160 liegt nicht auf dem Weg');
  assert.ok(st.progress > 0 && st.progress < 0.1);
  // Ziel ändern in dieselbe Richtung: Start bleibt
  assert.equal(withWeightTarget(g, 125, w, TODAY).target.startKg, 156);
});

test('Trend und Prognose: Spanne, Stillstand, falsche Richtung, zu wenige Daten', () => {
  const down = series(12, 156, -0.1);
  const t = weightTrend(down, TODAY);
  assert.ok(t.ok);
  assert.ok(Math.abs(t.ratePerWeek + 0.7) < 0.05, `Rate ${t.ratePerWeek}`);
  const fc = weightForecast(t, 150, TODAY, -1);
  assert.equal(fc.status, 'ok');
  assert.ok(fc.days.min <= fc.days.mid && fc.days.mid <= fc.days.max);
  assert.equal(weightForecast(weightTrend(series(12, 150, 0), TODAY), 120, TODAY, -1).status, 'stall');
  assert.equal(weightForecast(weightTrend(series(12, 150, 0.1), TODAY), 120, TODAY, -1).status, 'wrong');
  assert.equal(weightForecast(weightTrend(series(3, 150, -0.1), TODAY), 120, TODAY, -1).status, 'few');
  // weit entferntes Ziel bei langsamem Tempo: Plateau statt Scheingenauigkeit
  assert.equal(weightForecast(weightTrend(series(12, 156, -0.03), TODAY), 60, TODAY, -1).status, 'plateau');
});

test('Gewichtsstatistik: Ø 7 Tage und Vorwoche', () => {
  const w = series(14, 156, -0.1, 1);
  const s = weightStats(w, TODAY);
  assert.equal(s.latest.date, TODAY);
  assert.ok(s.weekDelta < 0);
});

test('Energiebilanz: ohne Daten Startwert aus Körperdaten, mit Daten aus Bilanz', () => {
  const w = series(15, 156, -0.1, 2);
  const kcal = new Map();
  for (let i = 1; i <= 28; i++) kcal.set(addDays(TODAY, -i), 2400);
  const r = estimateTdee(w, kcal, TODAY, [], PROFILE);
  assert.ok(r.ok);
  assert.equal(r.source, 'data');
  // 0,1 kg/Tag Verlust ≈ 770 kcal Defizit → Verbrauch über der Aufnahme
  assert.ok(r.tdee > 2600 && r.tdee < 3600, `tdee ${r.tdee}`);
  const p = estimateTdee(normWeightList([{ date: TODAY, kg: 152 }]), new Map(), TODAY, [], PROFILE);
  assert.equal(p.source, 'prior');
});

test('IRONLOG-Backup mit Körper-Check-ins und Zielen bleibt lesbar', () => {
  const iron = { app: 'IRONLOG_GYM_TRACKER', version: 9, data: { sessions: [], nutrition: { weights: [{ id: 'w1', date: '2026-11-01', kg: 158, m: { waist: 145 } }], weightGoals: { target: { kg: 120, setAt: '2026-11-01' }, milestones: [{ kg: 150 }] } } } };
  const res = parseBackup(JSON.stringify(iron));
  assert.ok(res.ok, res.error);
  const list = normWeightList(res.data.meta.bodyWeights);
  assert.equal(list[0].kg, 158);
  assert.equal(list[0].m.waist_r, 145);
  assert.equal(normWeightGoals(res.data.meta.weightGoals).target.kg, 120);
});

/* ---------- Medikamente ---------- */
const MEDS = [
  normMedication({ id: 'm1', name: 'Metformin', amount: 'laut Rezept', times: ['20:00', '08:00'], weekdays: [1, 2, 3, 4, 5, 6, 7] }),
  normMedication({ id: 'm2', name: 'Vitamin D', kind: 'supp', times: [], weekdays: [1] })
];
const log = (medId, date, slot, status = 'taken') => ({ id: `${medId}${date}${slot}`, ts: isoTimeToTs(date, slot || '12:00'), date, medId, slot, status });

test('Medikamente: fällige Zeitpunkte je Wochentag, sortiert', () => {
  assert.deepEqual(MEDS[0].times, ['08:00', '20:00']);
  assert.equal(normMedication({ name: '  ' }), null);
  // 03.12.2026 ist ein Donnerstag: nur Metformin
  assert.deepEqual(dueOn(MEDS, TODAY).map((d) => `${d.med.id}@${d.slot}`), ['m1@08:00', 'm1@20:00']);
  // 30.11.2026 ist ein Montag: Vitamin D ohne Uhrzeit dazu
  assert.deepEqual(dueOn(MEDS, '2026-11-30').map((d) => `${d.med.id}@${d.slot}`), ['m1@08:00', 'm1@20:00', 'm2@']);
  assert.deepEqual(dayAdherence(MEDS, [log('m1', TODAY, '08:00'), log('m1', TODAY, '20:00', 'skipped')], TODAY), { due: 2, taken: 1, skipped: 1, open: 0 });
});

test('Medikamente: Serie – offener heutiger Tag unterbricht nicht, Lücke schon', () => {
  const l = [];
  for (let i = 1; i <= 4; i++) { const d = addDays(TODAY, -i); for (const x of dueOn(MEDS, d)) l.push(log(x.med.id, d, x.slot)); }
  assert.equal(medStreak(MEDS, l, TODAY), 4);
  const withToday = l.concat(log('m1', TODAY, '08:00'), log('m1', TODAY, '20:00'));
  assert.equal(medStreak(MEDS, withToday, TODAY), 5);
  const gap = l.filter((x) => x.date !== addDays(TODAY, -2));
  assert.equal(medStreak(MEDS, gap, TODAY), 1);
  assert.equal(medStreak(MEDS, l, TODAY, addDays(TODAY, -2)), 2, 'nur ab Plan-Beginn');
});

/* ---------- Blutdruck, Schlaf ---------- */
test('Blutdruck: Schnitt morgens/abends getrennt', () => {
  const v = [
    { ts: isoTimeToTs('2026-12-02', '07:00'), sys: 140, dia: 90 },
    { ts: isoTimeToTs('2026-12-03', '08:00'), sys: 130, dia: 84 },
    { ts: isoTimeToTs('2026-12-02', '21:00'), sys: 126, dia: 80 },
    { ts: isoTimeToTs('2026-12-02', '14:00'), sys: 150, dia: 95 }
  ];
  const a = bpAverages(v, isoTimeToTs('2026-11-26', '00:00'), isoTimeToTs(TODAY, '23:59'));
  assert.deepEqual(a.morning, { sys: 135, dia: 87, n: 2 });
  assert.deepEqual(a.evening, { sys: 126, dia: 80, n: 1 });
  assert.equal(a.all.n, 4);
});

test('Schlaf: 7:30, 7,5, 450 Minuten', () => {
  assert.equal(parseSleepMinutes('7:30'), 450);
  assert.equal(parseSleepMinutes('7,5'), 450);
  assert.equal(parseSleepMinutes('7.5 h'), 450);
  assert.equal(parseSleepMinutes('450'), 450);
  assert.equal(parseSleepMinutes('7:75'), null);
  assert.equal(parseSleepMinutes('abc'), null);
  assert.equal(fmtSleep(445), '7:25 h');
});

/* ---------- Apple Health ---------- */
const rec = (type, start, end, value, extra = '') => `<Record type="${type}" sourceName="${extra || 'iPhone'}" unit="${type.includes('Mass') ? 'kg' : type.includes('Glucose') ? 'mmol&lt;180.1558800000541&gt;/L' : 'count'}" startDate="${start}" endDate="${end}" value="${value}"/>\n`;
const XML = `<?xml version="1.0" encoding="UTF-8"?>\n<HealthData locale="de_DE">\n<Me HKCharacteristicTypeIdentifierBiologicalSex="HKBiologicalSexMale"/>\n`
  + rec('HKQuantityTypeIdentifierStepCount', '2026-12-02 09:00:00 +0100', '2026-12-02 10:00:00 +0100', 3000)
  + rec('HKQuantityTypeIdentifierStepCount', '2026-12-02 18:00:00 +0100', '2026-12-02 19:00:00 +0100', 2000)
  + rec('HKQuantityTypeIdentifierStepCount', '2026-12-02 09:00:00 +0100', '2026-12-02 19:00:00 +0100', 4500, 'Apple Watch')
  + rec('HKQuantityTypeIdentifierRestingHeartRate', '2026-12-02 06:00:00 +0100', '2026-12-02 06:00:00 +0100', 62)
  + rec('HKQuantityTypeIdentifierRestingHeartRate', '2026-12-02 22:00:00 +0100', '2026-12-02 22:00:00 +0100', 66)
  + rec('HKQuantityTypeIdentifierBodyMass', '2026-12-02 07:10:00 +0100', '2026-12-02 07:10:00 +0100', 154.2)
  + rec('HKQuantityTypeIdentifierBloodPressureSystolic', '2026-12-02 07:15:00 +0100', '2026-12-02 07:15:00 +0100', 134)
  + rec('HKQuantityTypeIdentifierBloodPressureDiastolic', '2026-12-02 07:15:00 +0100', '2026-12-02 07:15:00 +0100', 86)
  + rec('HKQuantityTypeIdentifierBloodGlucose', '2026-12-02 07:30:00 +0100', '2026-12-02 07:30:00 +0100', 7.1)
  + '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Watch" startDate="2026-12-02 23:00:00 +0100" endDate="2026-12-03 03:00:00 +0100" value="HKCategoryValueSleepAnalysisAsleepCore"/>\n'
  + '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Watch" startDate="2026-12-03 02:30:00 +0100" endDate="2026-12-03 06:30:00 +0100" value="HKCategoryValueSleepAnalysisAsleepDeep"/>\n'
  + '<Record type="HKCategoryTypeIdentifierSleepAnalysis" sourceName="Watch" startDate="2026-12-02 22:30:00 +0100" endDate="2026-12-03 07:00:00 +0100" value="HKCategoryValueSleepAnalysisInBed"/>\n'
  + rec('HKQuantityTypeIdentifierHeartRate', '2026-12-02 07:30:00 +0100', '2026-12-02 07:30:00 +0100', 90)
  + '</HealthData>\n';

test('Health-Datum mit Zeitzone', () => {
  assert.equal(parseHealthDate('2026-12-02 07:15:00 +0100'), Date.parse('2026-12-02T07:15:00+01:00'));
  assert.equal(parseHealthDate('2026-07-02 07:15:00 +0200'), Date.parse('2026-07-02T05:15:00Z'));
  assert.equal(parseHealthDate('Unsinn'), null);
});

test('Health-XML in beliebigen Stücken: Quellen nicht addiert, Schlaf als Vereinigung, Einheiten umgerechnet', () => {
  for (const size of [7, 50, 100000]) {
    const sc = new HealthScanner();
    for (let i = 0; i < XML.length; i += size) sc.push(XML.slice(i, i + size));
    const r = sc.finish().result();
    assert.deepEqual(r.steps, [{ date: '2026-12-02', value: 5000 }], `Stückgröße ${size}`);
    assert.deepEqual(r.restingHr, [{ date: '2026-12-02', value: 64 }]);
    assert.equal(r.weight[0].value, 154.2);
    assert.equal(r.bp[0].sys, 134); assert.equal(r.bp[0].dia, 86);
    assert.equal(r.glucose[0].value, Math.round(7.1 * 18.016));
    assert.deepEqual(r.sleep, [{ date: '2026-12-03', value: 450 }], '23:00–06:30 ohne „im Bett“');
    assert.equal(sc.records, 12, 'Herzfrequenz wird überlesen');
  }
});

test('Kurzbefehl-Text: Formate, Fehlerzeilen', () => {
  const r = parseShortcutText('Schritte; 02.12.2026; 7.450\nSchlaf;03.12.2026;7:20\nBlutdruck; 03.12.2026 07:15; 134/86\nGewicht\t2026-12-03 07:10\t154,2\nBlutzucker; 03.12.2026 07:30; 6,8; mmol\nfoo; 1; 2\nRuhepuls; 32.12.2026; 60');
  assert.deepEqual(r.data.steps, [{ date: '2026-12-02', value: 7450 }]);
  assert.deepEqual(r.data.sleep, [{ date: '2026-12-03', value: 440 }]);
  assert.equal(r.data.bp[0].ts, isoTimeToTs('2026-12-03', '07:15'));
  assert.equal(r.data.weight[0].value, 154.2);
  assert.equal(r.data.glucose[0].value, Math.round(6.8 * 18.016));
  assert.deepEqual(r.bad, [6, 7]);
});

test('Import-Plan: Zeitraum, Arten, Dubletten und unplausible Werte übersprungen', () => {
  const data = {
    steps: [{ date: '2026-12-02', value: 5000 }, { date: '2026-12-01', value: 9000 }, { date: '2026-10-01', value: 100 }],
    activeKcal: [], restingHr: [{ date: '2026-12-02', value: 300 }],
    weight: [{ date: '2026-12-02', ts: isoTimeToTs('2026-12-02', '07:10'), value: 154.2 }, { date: '2026-12-01', ts: isoTimeToTs('2026-12-01', '07:00'), value: 20 }],
    bp: [{ date: '2026-12-02', ts: isoTimeToTs('2026-12-02', '07:15'), sys: 134, dia: 86 }],
    glucose: [{ date: '2026-12-02', ts: isoTimeToTs('2026-12-02', '07:30'), value: 128 }],
    sleep: [{ date: '2026-12-03', value: 450 }]
  };
  const existing = {
    daily: new Map([['2026-12-01', { date: '2026-12-01', steps: 8000 }]]),
    glucose: [{ ts: isoTimeToTs('2026-12-02', '07:30') + 20000, mgdl: 130 }],
    vitals: [], weights: []
  };
  const plan = planHealthImport(data, { from: '2026-11-04', to: TODAY, kinds: ['steps', 'restingHr', 'weight', 'bp', 'glucose', 'sleep'] }, existing);
  assert.deepEqual(plan.counts, { steps: 1, sleep: 1, weight: 1, bp: 1 });
  assert.deepEqual(plan.skipped, { steps: 1, restingHr: 1, weight: 1, glucose: 1 });
  assert.deepEqual(plan.daily.get('2026-12-02'), { steps: 5000 });
  assert.equal(plan.weights[0].source, 'health');
  const none = planHealthImport(data, { from: null, to: TODAY, kinds: ['bp'] }, existing);
  assert.equal(none.total, 1);
});

/** Kleines ZIP (deflate) wie der Health-Export: apple_health_export/export.xml + export_cda.xml */
function makeZip(files) {
  const parts = []; const central = []; let off = 0;
  for (const [name, text] of files) {
    const raw = Buffer.from(text, 'utf8');
    const comp = deflateRawSync(raw);
    const nb = Buffer.from(name, 'utf8');
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nb.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    parts.push(lh, nb, comp);
    central.push(ch, nb);
    off += 30 + nb.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}

test('export.zip: Zentralverzeichnis lesen, export.xml wählen, entpackt streamen', async () => {
  const zip = makeZip([['apple_health_export/export_cda.xml', '<cda/>'], ['apple_health_export/export.xml', XML]]);
  const file = new File([zip], 'export.zip', { type: 'application/zip' });
  const entries = await zipEntries(file);
  assert.equal(entries.length, 2);
  assert.equal(pickExportEntry(entries).name, 'apple_health_export/export.xml');
  const seen = [];
  const res = await readHealthFile(file, { onProgress: (p) => seen.push(p) });
  assert.equal(res.records, 12);
  assert.deepEqual(res.data.steps, [{ date: '2026-12-02', value: 5000 }]);
  assert.equal(seen[seen.length - 1], 1);
  // export.xml direkt
  const xml = await readHealthFile(new File([XML], 'export.xml', { type: 'text/xml' }));
  assert.equal(xml.records, 12);
  // kein ZIP, keine XML-Datensätze
  await assert.rejects(() => zipEntries(new File(['hallo'], 'x.zip')), /Keine ZIP-Datei/);
  // abbrechen
  const ac = new AbortController(); ac.abort();
  await assert.rejects(() => readHealthFile(file, { signal: ac.signal }), (e) => e.name === 'AbortError');
});
