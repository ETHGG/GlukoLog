/**
 * GlukoLog – Apple-Health-Kurzbefehl: tolerantes Lesen der Kurzbefehle-Ausgabe (node --test). Zeitzone Europe/Berlin.
 */
process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';

import { parseShortcutText, parseScDate, scKind, planHealthImport } from '../js/health-math.js';
import { isoTimeToTs } from '../js/utils.js';

test('Datum: deutsche und englische Formate der Kurzbefehle-App', () => {
  const at = (s) => { const r = parseScDate(s); return r && [r.date, r.hasTime ? new Date(r.ts).toTimeString().slice(0, 5) : null]; };
  assert.deepEqual(at('03.12.2026'), ['2026-12-03', null]);
  assert.deepEqual(at('3.12.26'), ['2026-12-03', null]);
  assert.deepEqual(at('03.12.2026, 07:10'), ['2026-12-03', '07:10']);
  assert.deepEqual(at('03.12.2026 um 07:10'), ['2026-12-03', '07:10']);
  assert.deepEqual(at('3. Dez. 2026 um 07:10'), ['2026-12-03', '07:10']);
  assert.deepEqual(at('3. Dezember 2026'), ['2026-12-03', null]);
  assert.deepEqual(at('29. März 2026, 03:30'), ['2026-03-29', '03:30']);
  assert.deepEqual(at('03.12.2026 07:10 Uhr'), ['2026-12-03', '07:10']);
  assert.deepEqual(at('2026-12-03'), ['2026-12-03', null]);
  assert.deepEqual(at('2026-12-03T23:30:00Z'), ['2026-12-04', '00:30'], 'UTC → Ortszeit');
  assert.deepEqual(at('Dec 3, 2026'), null);
  assert.equal(parseScDate('32.12.2026'), null);
  assert.equal(parseScDate('03.12.2026, 25:00'), null);
});

test('Arten: Namen wie in Health und englisch', () => {
  assert.equal(scKind('Ruheherzfrequenz'), 'restingHr');
  assert.equal(scKind('Aktive Energie'), 'activeKcal');
  assert.equal(scKind('Aktive kcal'), 'activeKcal');
  assert.equal(scKind('Körpergewicht'), 'weight');
  assert.equal(scKind('Blutdruck (systolisch)'), 'bpSys');
  assert.equal(scKind('Blood Glucose'), 'glucose');
  assert.equal(scKind('Puls'), null);
});

test('Werte mit Einheit, Tagessummen, Blutdruck aus zwei Zeilen, nicht lesbare Zeilen mit Text', () => {
  const text = [
    'Schritte; 3. Dez. 2026 um 00:00; 7.450 Schritte',
    'Schritte; 02.12.2026, 08:00; 3,200',
    'Schritte; 02.12.2026, 18:00; 1200',
    'Aktive Energie; 02.12.2026; 412,7 kcal',
    'Ruheherzfrequenz; 02.12.2026, 00:00; 61 Schläge/min',
    'Gewicht; 03.12.2026 07:10; 154,2 kg',
    'Gewicht; 01.12.2026 07:10; 340 lb',
    'Blutzucker; 03.12.2026 07:30; 6,9 mmol/L',
    'Blutdruck systolisch; 03.12.2026 07:15; 134 mmHg',
    'Blutdruck diastolisch; 03.12.2026 07:15; 86 mmHg',
    'Blutdruck systolisch; 03.12.2026 20:00; 140',
    'Schlaf; 03.12.2026; 7 Std. 20 Min.',
    'Notiz; heute; viel gelaufen'
  ].join('\n');
  const r = parseShortcutText(text);
  assert.deepEqual(r.data.steps, [{ date: '2026-12-02', value: 4400 }, { date: '2026-12-03', value: 7450 }], 'Tageszeilen addiert');
  assert.deepEqual(r.data.activeKcal, [{ date: '2026-12-02', value: 413 }]);
  assert.deepEqual(r.data.restingHr, [{ date: '2026-12-02', value: 61 }]);
  assert.equal(r.data.weight[0].value, 154.2);
  assert.equal(r.data.weight[1].value, 154.22, 'lb in kg');
  assert.equal(r.data.glucose[0].value, 124, 'mmol/L an der Zahl erkannt');
  assert.deepEqual(r.data.bp.map((b) => [b.sys, b.dia]), [[134, 86]], 'nur vollständige Paare');
  assert.deepEqual(r.data.sleep, [{ date: '2026-12-03', value: 440 }]);
  assert.deepEqual(r.bad, [13]);
  assert.deepEqual(r.badText, ['Notiz; heute; viel gelaufen']);
});

test('Vorschau: Kurzbefehl täglich für 7 Tage – Vorhandenes bleibt, nur Neues kommt dazu', () => {
  const r = parseShortcutText('Schritte; 02.12.2026; 4400\nSchritte; 03.12.2026; 7450\nGewicht; 03.12.2026 07:10; 154,2');
  const existing = { daily: new Map([['2026-12-02', { date: '2026-12-02', steps: 4400 }]]), glucose: [], vitals: [], weights: [{ date: '2026-12-03', kg: 154.4 }] };
  const plan = planHealthImport(r.data, { kinds: ['steps', 'weight'] }, existing);
  assert.deepEqual([...plan.daily.entries()], [['2026-12-03', { steps: 7450 }]]);
  assert.equal(plan.weights.length, 0);
  assert.equal(plan.skipped.steps, 1);
  assert.ok(isoTimeToTs('2026-12-03', '07:10') > 0);
});
