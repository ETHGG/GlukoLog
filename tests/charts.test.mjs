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

test('TIR-Balken: Breiten entsprechen den Anteilen', () => {
  const svg = tirBarSvg({ tbr54: 0, tbr: 25, tir: 50, tar: 25, tar250: 0 }, 400);
  assert.ok(svg.includes('class="seg-low" x="0" y="0" width="100"'));
  assert.ok(svg.includes('class="seg-in" x="100" y="0" width="200"'));
  assert.ok(svg.includes('class="seg-high" x="300" y="0" width="100"'));
});

test('Tagesprofil: ohne Werte und mit Werten ohne NaN', () => {
  assert.ok(!/NaN/.test(profileSvg([], st)));
  assert.ok(!/NaN/.test(profileSvg(dailyProfile(readings), st)));
});
