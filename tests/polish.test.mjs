/**
 * GlukoLog – Etappe 7: Befunde der unabhängigen Prüfung (node --test). Feste Daten, Zeitzone Europe/Berlin.
 */
process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';

import { uid, parseIntDe, isoTimeToTs } from '../js/utils.js';
import { normWeightList, mergeCheckins } from '../js/body-math.js';
import { parseGlucoseCsv, outOfRangeWord } from '../js/csv.js';
import { normMedication, withPlanChange, dueOn, planOn, parseSleepMinutes, parseShortcutText, parseIntLoose, planHealthImport } from '../js/health-math.js';
import { adherenceRange } from '../js/stats-math.js';
import { inputToMgdl } from '../js/glucose.js';
import { dayCurveSvg } from '../js/charts.js';
import { normSettings } from '../js/settings.js';

test('uid: auch tausendfach in derselben Millisekunde eindeutig', () => {
  const ids = new Set();
  for (let i = 0; i < 5000; i++) ids.add(uid('x'));
  assert.equal(ids.size, 5000);
});

test('Ganze Zahlen: Tausenderpunkt nur ohne führende Null; englisches Komma im Kurzbefehl', () => {
  assert.equal(parseIntDe('7.450'), 7450);
  assert.equal(parseIntDe('0.450'), 0.45);
  assert.equal(parseIntDe('1.234.567'), 1234567);
  assert.equal(parseIntLoose('7,450'), 7450);
  assert.equal(parseIntLoose('12,345,678'), 12345678);
  assert.equal(parseIntLoose('7.450'), 7450);
  assert.equal(parseIntLoose('412,5'), 412.5);
  const r = parseShortcutText('Schritte; 02.12.2026; 7,450\nAktive kcal; 02.12.2026; 1,210\nSchlaf; 02.12.2026; 7.30');
  assert.equal(r.data.steps[0].value, 7450);
  assert.equal(r.data.activeKcal[0].value, 1210);
  assert.equal(r.data.sleep[0].value, 450);
});

test('Schlaf: 7:30, 7h30 und 7.30 als Stunden:Minuten, Komma als Dezimalstunden', () => {
  assert.equal(parseSleepMinutes('7:30'), 450);
  assert.equal(parseSleepMinutes('7h30'), 450);
  assert.equal(parseSleepMinutes('7.30'), 450);
  assert.equal(parseSleepMinutes('7,5'), 450);
  assert.equal(parseSleepMinutes('7.5'), 450, 'Punkt mit einer Ziffer bleibt Dezimal');
  assert.equal(parseSleepMinutes('7.75'), null, 'keine 75 Minuten');
  assert.equal(parseSleepMinutes('8'), 480);
});

test('Gewicht: mehrere Check-ins am selben Tag werden zusammengeführt, nichts geht verloren', () => {
  const list = normWeightList([
    { id: 'a', date: '2026-12-01', createdAt: 1000, m: { waist_r: 142 }, note: 'Maße' },
    { id: 'b', date: '2026-12-01', createdAt: 2000, kg: 151.4 },
    { id: 'c', date: '2026-12-02', createdAt: 3000, kg: 151 }
  ]);
  assert.equal(list.length, 2);
  assert.equal(list[0].id, 'a');
  assert.equal(list[0].kg, 151.4);
  assert.equal(list[0].m.waist_r, 142);
  assert.equal(list[0].note, 'Maße');
  // Der neuere überschreibt nur seine eigenen Felder, unbekannte Felder bleiben
  const merged = mergeCheckins({ id: 'o', date: '2026-12-01', createdAt: 1, kg: 150, m: { neck: 45 }, src: 'health' }, { id: 'n', date: '2026-12-01', createdAt: 2, m: { neck: 44.5 }, extra: 1 });
  assert.equal(merged.id, 'o');
  assert.equal(merged.kg, 150);
  assert.equal(merged.m.neck, 44.5);
  assert.equal(merged.src, 'health');
  assert.equal(merged.extra, 1);
});

test('Health-Import: Gewicht an einem Tag mit nur Maßen ergänzt den Check-in', () => {
  const existing = { weights: [{ id: 'a', date: '2026-12-01', createdAt: 1, m: { waist_r: 142 } }], daily: new Map(), glucose: [], vitals: [] };
  const plan = planHealthImport({ weight: [{ date: '2026-12-01', ts: isoTimeToTs('2026-12-01', '07:00'), value: 151.2 }] }, { kinds: ['weight'] }, existing);
  assert.equal(plan.weights.length, 1);
  const list = normWeightList(existing.weights.concat(plan.weights));
  assert.equal(list.length, 1);
  assert.equal(list[0].kg, 151.2);
  assert.equal(list[0].m.waist_r, 142);
});

test('Sensor-CSV: LO/HI außerhalb des Messbereichs werden mit Kennzeichen übernommen', () => {
  assert.equal(outOfRangeWord('LO'), 'low');
  assert.equal(outOfRangeWord('High'), 'high');
  assert.equal(outOfRangeWord('niedrig'), 'low');
  assert.equal(outOfRangeWord('120'), '');
  const csv = 'Gerätezeitstempel;Glukosewert-Verlauf mmol/L\n01-12-2026 08:00;6,2\n01-12-2026 08:15;LO\n01-12-2026 08:30;HI\n';
  const r = parseGlucoseCsv(csv);
  assert.equal(r.ok, true);
  assert.deepEqual(r.rows.map((x) => [x.mgdl, x.bound || '']), [[112, ''], [39, 'low'], [401, 'high']]);
  assert.equal(r.outOfRange, 2);
});

test('Medikamentenplan: Änderungen schreiben die Vergangenheit nicht um', () => {
  const created = isoTimeToTs('2026-11-01', '09:00');
  const v1 = normMedication({ id: 'm', name: 'Metformin', times: ['08:00', '20:00'], createdAt: created });
  // Am 03.12. auf nur morgens umgestellt
  const v2 = withPlanChange(v1, { ...v1, times: ['08:00'] }, '2026-12-03');
  assert.deepEqual(v2.history, [{ until: '2026-12-02', times: ['08:00', '20:00'], weekdays: [1, 2, 3, 4, 5, 6, 7], active: true }]);
  assert.equal(dueOn([v2], '2026-12-02').length, 2);
  assert.equal(dueOn([v2], '2026-12-03').length, 1);
  // Zweite Änderung am selben Tag: kein zweiter Verlaufseintrag
  const v3 = withPlanChange(v2, { ...v2, times: ['07:00'] }, '2026-12-03');
  assert.equal(v3.history.length, 1);
  assert.deepEqual(planOn(v3, '2026-12-02').times, ['08:00', '20:00']);
  // Pausiert ab 05.12.: frühere Tage zählen weiter
  const v4 = withPlanChange(v3, { ...v3, active: false }, '2026-12-05');
  assert.equal(v4.history.length, 2);
  assert.equal(dueOn([v4], '2026-12-04').length, 1);
  assert.equal(dueOn([v4], '2026-12-05').length, 0);
  const a = adherenceRange([v4], [], '2026-11-30', '2026-12-05', dueOn);
  assert.equal(a.due, 3 * 2 + 2 * 1, '30.11.–02.12. je 2, 03.–04.12. je 1, ab 05.12. pausiert');
  // Nur Name geändert: kein Verlauf; heute angelegt: kein Verlauf
  assert.equal(withPlanChange(v1, { ...v1, name: 'Metformin 1000' }, '2026-12-03').history, undefined);
  const fresh = normMedication({ id: 'f', name: 'Neu', times: ['08:00'], createdAt: isoTimeToTs('2026-12-03', '08:00') });
  assert.equal(withPlanChange(fresh, { ...fresh, times: ['09:00'] }, '2026-12-03').history, undefined);
  // Verlauf übersteht das Normalisieren (Backup) und Unsinn fällt weg
  assert.equal(normMedication({ ...v4, history: [...v4.history, { until: 'x' }, null] }).history.length, 2);
});

test('mmol/L: unverändert gesicherte Werte behalten den gespeicherten mg/dL-Wert', () => {
  assert.equal(inputToMgdl('6,4', 'mmol', 115), 115);
  assert.equal(inputToMgdl('6,4', 'mmol', 116), 116);
  assert.equal(inputToMgdl('6,5', 'mmol', 115), 117);
  assert.equal(inputToMgdl('6,4', 'mmol'), 115);
  assert.equal(inputToMgdl('', 'mmol', 115), null);
  assert.equal(inputToMgdl('120', 'mgdl', 120), 120);
});

test('Tageskurve am 25-Stunden-Tag zeigt auch den Wert um 23:30', () => {
  const st = normSettings({});
  const svg = dayCurveSvg({ readings: [{ ts: isoTimeToTs('2026-10-25', '23:30'), mgdl: 120, source: 'manual' }], dayIso: '2026-10-25', settings: st });
  assert.match(svg, /<circle/);
});

test('Blutdruck: Einordnung nur gegen das eigene Ziel, mit Zeichen und Text', async () => {
  const { classifyBp } = await import('../js/health-math.js');
  assert.equal(classifyBp(128, 78, normSettings({})), null, 'ohne Ziel keine Einordnung');
  const st = normSettings({ bpTargetSys: 130, bpTargetDia: 80, bpTargetSource: 'doctor' });
  assert.deepEqual(classifyBp(128, 78, st), { zone: 'in', symbol: '●', label: 'unter deinem Ziel' });
  assert.equal(classifyBp(130, 78, st).zone, 'high');
  assert.equal(classifyBp(125, 85, st).symbol, '▲');
  for (const v of [[110, 70], [160, 100]]) assert.doesNotMatch(classifyBp(...v, st).label, /gut|schlecht|gesund|gefährlich|zu hoch/);
});

test('Einordnung Blutzucker: Zeichen ▼ ● ▲, nicht die Trendpfeile', async () => {
  const { classify } = await import('../js/glucose.js');
  const st = normSettings({});
  assert.deepEqual([classify(60, st).symbol, classify(120, st).symbol, classify(250, st).symbol], ['▼', '●', '▲']);
});
