import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dayCurveSvg, dayCurveSummary, tirBarSvg, profileSvg } from '../js/charts.js';
import { normSettings } from '../js/settings.js';
import { isoTimeToTs } from '../js/utils.js';
import { dailyProfile } from '../js/glucose.js';

const st = normSettings({});
const day = '2026-03-29'; // Sommerzeit-Umstellung
const readings = [
  { id: 'a', ts: isoTimeToTs(day, '01:45'), mgdl: 110, source: 'sensor' },
  { id: 'b', ts: isoTimeToTs(day, '03:00'), mgdl: 62, source: 'manual' },
  { id: 'c', ts: isoTimeToTs(day, '12:00'), mgdl: 210, source: 'manual' }
];

test('Tageskurve: Formen je Einordnung, Markierungstext maskiert, DST-Tag', () => {
  const svg = dayCurveSvg({ readings, dayIso: day, settings: st, markers: [{ ts: isoTimeToTs(day, '12:00'), kind: 'meal', label: 'x', short: '<script>' }] });
  assert.ok(svg.includes('class="pt low"'));
  assert.ok(svg.includes('class="pt high"'));
  assert.ok(!svg.includes('<script>'));
  assert.ok(svg.includes('&lt;script&gt;'));
  assert.ok(!/NaN|undefined/.test(svg));
});

test('Tageskurve: Textzusammenfassung', () => {
  const t = dayCurveSummary({ readings, settings: st });
  assert.match(t, /^3 Werte, davon 1 im Zielbereich\. Niedrigster 62\smg\/dL um 03:00, höchster 210\smg\/dL um 12:00\./);
  assert.equal(dayCurveSummary({ readings: [], settings: st }), 'Keine Blutzuckerwerte an diesem Tag.');
});

test('TIR-Balken: Breiten entsprechen den Anteilen, 2 px Abstand zwischen den Teilen', () => {
  const svg = tirBarSvg({ tbr54: 0, tbr: 25, tir: 50, tar: 25, tar250: 0 }, 404);
  assert.ok(svg.includes('class="seg-low" x="0" y="0" width="100"'));
  assert.ok(svg.includes('class="seg-in" x="102" y="0" width="200"'));
  assert.ok(svg.includes('class="seg-high" x="304" y="0" width="100"'));
  assert.ok(!svg.includes('seg-vlow'), 'leere Teile werden nicht gezeichnet');
});

test('Achsenwerte: runde Schritte', async () => {
  const { niceTicks } = await import('../js/charts.js');
  assert.deepEqual(niceTicks(111.3, 116.8, 3), [112, 114, 116]);
  assert.deepEqual(niceTicks(0, 9000, 2), [0, 5000]);
  assert.deepEqual(niceTicks(5, 5), [5]);
});

test('Zwei Reihen: eine Achse (gleiche Einheit) bzw. zwei gestapelte Felder, Werte zum Antippen, kein NaN', async () => {
  const { pairLineSvg, stackSvg, lineSvg, barSvg } = await import('../js/charts.js');
  const a = [{ date: '2026-12-01', value: 130 }, { date: '2026-12-02', value: 128 }];
  const b = [{ date: '2026-12-01', value: 82 }, { date: '2026-12-02', value: 80 }];
  const p = pairLineSvg(a, b, { from: '2026-11-25', to: '2026-12-03', shortA: 'sys', shortB: 'dia', unit: 'mmHg' });
  assert.ok(p.includes('data-tip=') && p.includes('130/82'));
  assert.equal((p.match(/class="ax-/g) || []).length, 0, 'keine zweite Achse');
  const s = stackSvg(a, [{ date: '2026-12-01', value: 6.5 }, { date: '2026-12-02', value: 7 }], { from: '2026-11-25', to: '2026-12-03', labelA: 'Ø <b>', labelB: 'Schlaf', unitB: 'h', digitsB: 1 });
  assert.ok(s.includes('&lt;b&gt;') && !s.includes('<b>'), 'Beschriftung maskiert');
  for (const svg of [p, s, lineSvg(a, { unit: 'kg' }), barSvg(a, { from: '2026-11-25', to: '2026-12-03', goal: 129 })]) assert.ok(!/NaN|undefined|Infinity/.test(svg), svg.slice(0, 80));
});

test('Tagesprofil: ohne Werte und mit Werten ohne NaN', () => {
  assert.ok(!/NaN/.test(profileSvg([], st)));
  assert.ok(!/NaN/.test(profileSvg(dailyProfile(readings), st)));
});
