/**
 * GlukoLog – Statistik & Arztbericht-Rechnungen (node --test). Feste Daten, Zeitzone Europe/Berlin.
 */
process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';

import { daysBetweenIso, seriesValues, seriesPoints, correlate, corrWords, trainingWeeks, trainingMinutes, adherenceRange, summarize, measureRange, SERIES } from '../js/stats-math.js';
import { normMedication, dueOn } from '../js/health-math.js';
import { normWeightList } from '../js/body-math.js';
import { normSettings } from '../js/settings.js';
import { addDays, isoTimeToTs } from '../js/utils.js';

const TODAY = '2026-12-03';
const ST = normSettings({ targetLow: 70, targetHigh: 180, hypoLimit: 70 });

test('Tage zwischen zwei Daten inkl. Zeitumstellung', () => {
  assert.equal(daysBetweenIso('2026-10-20', '2026-11-02').length, 14);
  assert.deepEqual(daysBetweenIso('2026-03-28', '2026-03-30'), ['2026-03-28', '2026-03-29', '2026-03-30']);
  assert.deepEqual(daysBetweenIso(TODAY, '2026-12-01'), []);
});

test('Tagesreihen: Blutzucker-Mittel und Anteil im Ziel je Tag, KH als Summe, Schlaf in Stunden', () => {
  const data = {
    glucose: [
      { ts: isoTimeToTs(TODAY, '07:00'), mgdl: 100 }, { ts: isoTimeToTs(TODAY, '12:00'), mgdl: 200 },
      { ts: isoTimeToTs('2026-12-02', '23:30'), mgdl: 60 }
    ],
    nutriLog: [
      { date: TODAY, grams: 200, per100: { carbs: 10, kcal: 100 } },
      { date: TODAY, grams: 50, per100: { carbs: 40, kcal: 300 } }
    ],
    daily: new Map([[TODAY, { date: TODAY, sleepMin: 450, steps: 0 }], ['2026-12-02', { date: '2026-12-02', steps: '' }]])
  };
  assert.equal(seriesValues('glucoseMean', data, ST).get(TODAY), 150);
  assert.equal(seriesValues('glucoseMean', data, ST).get('2026-12-02'), 60, 'späte Messung zählt zum eigenen Tag');
  assert.equal(seriesValues('tir', data, ST).get(TODAY), 50);
  assert.equal(seriesValues('carbs', data, ST).get(TODAY), 40);
  assert.equal(seriesValues('kcal', data, ST).get(TODAY), 350);
  assert.equal(seriesValues('sleep', data, ST).get(TODAY), 7.5);
  assert.equal(seriesValues('steps', data, ST).get(TODAY), 0, '0 Schritte ist ein Wert');
  assert.equal(seriesValues('steps', data, ST).has('2026-12-02'), false, 'leer ist kein Wert');
  for (const s of SERIES) assert.ok(s.label && s.mod);
});

test('Training: Minuten aus gestoppter Dauer, sonst geschätzt; Wochen Mo–So', () => {
  assert.equal(trainingMinutes({ duration: 3600 }), 60);
  assert.equal(trainingMinutes({ entries: [{ sets: [{ type: 'warmup' }, { type: 'normal' }, { type: 'normal' }] }] }), 17);
  const sessions = [
    { date: '2026-11-30', duration: 2700 }, { date: TODAY, duration: 3000 }, { date: '2026-11-29', duration: 1800 },
    { date: '2026-11-25', isRestDay: true }, { date: '2026-11-26', skipKind: 'sick' }
  ];
  const w = trainingWeeks(sessions, '2026-11-20', TODAY);
  assert.deepEqual(w.map((x) => [x.monday, x.count, x.minutes]), [['2026-11-16', 0, 0], ['2026-11-23', 1, 30], ['2026-11-30', 2, 95]]);
  const pts = seriesPoints('training', { sessions }, ST, '2026-11-29', TODAY);
  assert.equal(pts.length, 5, 'Tage ohne Training zählen als 0 Minuten');
});

test('Zusammenhang: r nach Pearson ab 7 gemeinsamen Tagen, Vortag-Versatz', () => {
  const days = daysBetweenIso('2026-11-20', TODAY);
  const a = days.map((d, i) => ({ date: d, value: i }));
  const b = days.map((d, i) => ({ date: d, value: 2 * i + 3 }));
  const c = days.map((d, i) => ({ date: d, value: -i }));
  assert.equal(correlate(a, b).r, 1);
  assert.equal(correlate(a, c).r, -1);
  assert.equal(correlate(a.slice(0, 6), b).r, null);
  assert.equal(correlate(a.slice(0, 6), b).n, 6);
  // B um einen Tag versetzt: a(d) neben b(d−1)
  const lagged = correlate(a, b, 1);
  assert.equal(lagged.n, days.length - 1);
  assert.equal(lagged.r, 1);
  const flat = days.map((d) => ({ date: d, value: 5 }));
  assert.equal(correlate(a, flat).r, null, 'ohne Streuung kein r');
  assert.equal(corrWords(0.05), 'kein erkennbarer gemeinsamer Verlauf');
  assert.equal(corrWords(-0.42), 'mäßig gegenläufig');
  assert.equal(corrWords(0.8), 'deutlich gleichläufig');
  for (const r of [-1, -0.5, 0, 0.2, 1]) assert.doesNotMatch(corrWords(r), /gut|schlecht|gesund|gefährlich|Ursache/);
});

test('Einnahmen im Zeitraum: erst ab dem Anlegen, je Medikament', () => {
  const med = normMedication({ id: 'm1', name: 'Metformin', times: ['08:00', '20:00'], createdAt: isoTimeToTs('2026-12-01', '10:00') });
  const log = [
    { medId: 'm1', date: '2026-12-01', slot: '08:00', status: 'taken' },
    { medId: 'm1', date: '2026-12-01', slot: '20:00', status: 'skipped' },
    { medId: 'm1', date: '2026-12-02', slot: '08:00', status: 'taken' }
  ];
  const a = adherenceRange([med], log, '2026-11-20', TODAY, dueOn);
  assert.equal(a.due, 6, '3 Tage × 2 Zeitpunkte');
  assert.equal(a.taken, 2);
  assert.equal(a.skipped, 1);
  assert.equal(a.per[0].med.name, 'Metformin');
});

test('Zusammenfassung und Umfang im Zeitraum', () => {
  assert.deepEqual(summarize([]), { n: 0, mean: null, min: null, max: null });
  assert.deepEqual(summarize([{ value: 2 }, { value: 4 }]), { n: 2, mean: 3, min: 2, max: 4 });
  const list = normWeightList([
    { date: '2026-10-01', kg: 160, m: { waist_r: 150 } },
    { date: '2026-11-10', kg: 156, m: { waist_r: 145 } },
    { date: addDays(TODAY, -1), kg: 152.5, m: { waist_r: 142.2 } }
  ]);
  const kg = measureRange(list, 'kg', '2026-11-04', TODAY);
  assert.equal(kg.n, 2);
  assert.equal(kg.delta, -3.5);
  assert.equal(measureRange(list, 'waist_r', '2026-11-04', TODAY).delta, -2.8);
  assert.equal(measureRange(list, 'neck', '2026-11-04', TODAY), null);
});
