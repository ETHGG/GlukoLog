/**
 * GlukoLog – Blutzucker: Kennzahlen gegen Handrechnung, Einordnung, CSV-Import (Sommerzeit, Dubletten).
 */
process.env.TZ = 'Europe/Berlin';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { glucoseStats, gmiFromMean, hypoEvents, dailyProfile, percentile, trendArrow, plausibility, demoReadings, readingsOn } from '../js/glucose.js';
import { parseGlucoseCsv, parseDateTime, dedupeAgainst, splitCsvLine } from '../js/csv.js';
import { normSettings } from '../js/settings.js';
import { isoTimeToTs, tsToIso, fmtTime } from '../js/utils.js';

const fx = (f) => readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'fixtures', f), 'utf8');
const S = normSettings(null);
const T0 = isoTimeToTs('2026-12-01', '00:00');
const MIN = 60000;

test('Plausibilität: 20–600 ok, sonst Rückfrage, Unsinn ungültig', () => {
  assert.equal(plausibility(100), 'ok');
  assert.equal(plausibility(20), 'ok');
  assert.equal(plausibility(600), 'ok');
  assert.equal(plausibility(19), 'ask');
  assert.equal(plausibility(650), 'ask');
  assert.equal(plausibility(5), 'invalid');
  assert.equal(plausibility(null), 'invalid');
});

test('Kennzahlen aus Handmessungen gegen Handrechnung', () => {
  // 50, 60, 100, 150, 200, 260  → Mittelwert 136,67; SD (n−1) = 82,62; VK 60,46 % (nachgerechnet mit Python statistics)
  const r = [50, 60, 100, 150, 200, 260].map((v, i) => ({ ts: T0 + i * 3600000, mgdl: v, source: 'manual' }));
  const s = glucoseStats(r, T0, T0 + 86400000 - 1, S);
  assert.equal(s.n, 6);
  assert.equal(s.basis, 'manual');
  assert.ok(Math.abs(s.mean - 136.6667) < 1e-3);
  assert.ok(Math.abs(s.sd - 82.62364) < 1e-4, String(s.sd));
  assert.ok(Math.abs(s.cv - 60.45633) < 1e-4, String(s.cv));
  assert.ok(Math.abs(s.tir - 33.3333) < 1e-3);     // 100, 150
  assert.ok(Math.abs(s.tbr - 33.3333) < 1e-3);     // 50, 60
  assert.ok(Math.abs(s.tbr54 - 16.6667) < 1e-3);   // 50
  assert.ok(Math.abs(s.tar - 33.3333) < 1e-3);     // 200, 260
  assert.ok(Math.abs(s.tar250 - 16.6667) < 1e-3);  // 260
  assert.equal(s.gmi, null);
  assert.equal(s.gmiReason, 'nur mit Sensordaten');
});

test('TIR + TBR + TAR = 100 % und richtet sich nach eigenen Zielen', () => {
  const r = [65, 72, 140, 175, 185, 300].map((v, i) => ({ ts: T0 + i * MIN, mgdl: v, source: 'manual' }));
  const s = glucoseStats(r, T0, T0 + 86400000, S);
  assert.ok(Math.abs(s.tir + s.tbr + s.tar - 100) < 1e-9);
  assert.ok(Math.abs(s.tir - 50) < 1e-9);
  const own = glucoseStats(r, T0, T0 + 86400000, normSettings({ targetLow: 80, targetHigh: 160 }));
  assert.ok(Math.abs(own.tir - 100 / 6) < 1e-9);
});

test('GMI = 3,31 + 0,02392 × Mittelwert, nur ab 14 Tagen Sensordaten mit 70 % Abdeckung', () => {
  assert.ok(Math.abs(gmiFromMean(154) - 6.99368) < 1e-9);
  const days = 14;
  const full = [];
  for (let t = T0; t < T0 + days * 86400000; t += 15 * MIN) full.push({ ts: t, mgdl: 154, source: 'sensor' });
  const s = glucoseStats(full, T0, T0 + days * 86400000, S);
  assert.equal(s.basis, 'sensor');
  assert.ok(s.coverage > 0.99);
  assert.ok(Math.abs(s.gmi - 6.99368) < 1e-6);
  // nur 13 Tage Zeitraum
  assert.equal(glucoseStats(full, T0 + 86400000, T0 + 14 * 86400000, S).gmi, null);
  assert.equal(glucoseStats(full, T0 + 86400000, T0 + 14 * 86400000, S).gmiReason, 'erst ab 14 Tagen');
  // Abdeckung 60 %: jeden 5. Wert von 2 entfernen
  const sparse = full.filter((_, i) => i % 5 < 3);
  const sp = glucoseStats(sparse, T0, T0 + days * 86400000, S);
  assert.equal(sp.gmi, null);
  assert.equal(sp.gmiReason, 'Sensor-Abdeckung unter 70 %');
});

test('Sensordaten haben Vorrang vor Handmessungen in den Kennzahlen', () => {
  const r = [{ ts: T0, mgdl: 300, source: 'manual' }, { ts: T0 + 5 * MIN, mgdl: 100, source: 'sensor' }, { ts: T0 + 20 * MIN, mgdl: 120, source: 'sensor' }];
  const s = glucoseStats(r, T0, T0 + 3600000, S);
  assert.equal(s.basis, 'sensor');
  assert.equal(s.mean, 110);
});

test('Unterzuckerungen werden zu Ereignissen zusammengefasst', () => {
  const r = [80, 68, 60, 66, 90, 65].map((v, i) => ({ ts: T0 + i * 15 * MIN, mgdl: v }));
  r.push({ ts: T0 + 5 * 3600000, mgdl: 50 });
  const ev = hypoEvents(r, 70);
  assert.equal(ev.length, 3);
  assert.deepEqual([ev[0].n, ev[0].min], [3, 60]);
  assert.equal(ev[2].min, 50);
});

test('Tagesprofil: Perzentile je Stunde', () => {
  assert.equal(percentile([1, 2, 3, 4], 50), 2.5);
  assert.equal(percentile([10], 95), 10);
  const r = [];
  for (let d = 0; d < 5; d++) r.push({ ts: T0 + d * 86400000 + 8 * 3600000 + 10 * MIN, mgdl: 100 + d * 10 });
  const p = dailyProfile(r);
  assert.equal(p.length, 1);
  assert.equal(p[0].slot, 8);
  assert.equal(p[0].p50, 120);
  assert.equal(p[0].p25, 110);
  assert.equal(p[0].p5, 102);
});

test('Trendpfeil nur aus Sensordaten', () => {
  const r = [{ ts: T0, mgdl: 100, source: 'sensor' }, { ts: T0 + 15 * MIN, mgdl: 130, source: 'sensor' }];
  assert.equal(trendArrow(r).arrow, '↑');          // 2 mg/dL/min
  r[1].mgdl = 105;
  assert.equal(trendArrow(r).arrow, '→');
  r[1].mgdl = 40;
  assert.equal(trendArrow(r).arrow, '⇊');
  assert.equal(trendArrow([{ ts: T0, mgdl: 100, source: 'manual' }, { ts: T0 + 15 * MIN, mgdl: 140, source: 'manual' }]), null);
  assert.equal(trendArrow([{ ts: T0, mgdl: 100, source: 'sensor' }, { ts: T0 + 60 * MIN, mgdl: 140, source: 'sensor' }]), null);
});

test('Beispieldaten sind markiert und deterministisch', () => {
  const a = demoReadings(T0, 14);
  const b = demoReadings(T0, 14);
  assert.deepEqual(a, b);
  assert.ok(a.every((r) => r.demo === true));
  assert.ok(a.length > 14 * 90);
  assert.ok(a.every((r) => r.mgdl > 30 && r.mgdl < 400));
});

/* ---------- CSV ---------- */
test('CSV-Zeilen mit Anführungszeichen', () => {
  assert.deepEqual(splitCsvLine('a,"b, c","d ""e"""', ','), ['a', 'b, c', 'd "e"']);
});

test('Datumsformate und Sommerzeit', () => {
  assert.equal(fmtTime(parseDateTime('29-03-2026 03:00')), '03:00');
  assert.equal(parseDateTime('29-03-2026 03:00') - parseDateTime('29-03-2026 01:45'), 15 * MIN);   // Umstellung 2→3 Uhr
  assert.equal(parseDateTime('2026-12-01T06:00:00Z'), Date.UTC(2026, 11, 1, 6, 0));
  assert.equal(parseDateTime('2026-12-01T07:00:00+01:00'), Date.UTC(2026, 11, 1, 6, 0));
  assert.equal(parseDateTime('2026-07-01T12:00:00'), Date.UTC(2026, 6, 1, 10, 0));                   // Sommerzeit
  assert.equal(parseDateTime('12/01/2026 07:30 PM', 'mdy'), new Date(2026, 11, 1, 19, 30).getTime());
  assert.equal(parseDateTime('01.12.2026 07:30'), new Date(2026, 11, 1, 7, 30).getTime());
  assert.equal(parseDateTime('31.02.2026 07:30'), null);
  assert.equal(parseDateTime('Quatsch'), null);
});

test('LibreView (deutsch): Kopfzeile nach Metadaten, Verlauf + Scan, Notizen übersprungen, Sommerzeit', () => {
  const r = parseGlucoseCsv(fx('libreview-de.csv'));
  assert.equal(r.ok, true);
  assert.equal(r.delimiter, ',');
  assert.equal(r.unit, 'mgdl');
  assert.equal(r.order, 'dmy');
  assert.deepEqual(r.rows.map((x) => [fmtTime(x.ts), x.mgdl]), [['01:45', 110], ['03:00', 105], ['03:15', 104], ['03:15', 104], ['08:00', 180], ['12:00', 62]]);
  assert.ok(r.rows.every((x) => x.source === 'sensor'));
  assert.equal(tsToIso(r.rows[0].ts), '2026-03-29');
  // Scan-Wert 03:15 doppelt zum Verlaufswert → fällt beim Abgleich weg
  const d = dedupeAgainst(r.rows, []);
  assert.equal(d.fresh.length, 5);
  assert.equal(d.duplicates, 1);
});

test('Dexcom (englisch): nur EGV, Alarme/Insulin übersprungen, „Low“ als unter Messbereich', () => {
  const r = parseGlucoseCsv(fx('dexcom-en.csv'));
  assert.equal(r.ok, true);
  assert.deepEqual(r.rows.map((x) => x.mgdl), [140, 39, 98]);
  assert.equal(r.rows[1].bound, 'low');
  assert.equal(r.outOfRange, 1);
  assert.equal(r.skipped >= 2, true);
  assert.equal(fmtTime(r.rows[0].ts), '01:55');
  assert.equal(tsToIso(r.rows[2].ts), '2026-10-25');
});

test('Andere: Semikolon, getrennte Datum/Uhrzeit-Spalten, mmol/L an den Werten erkannt', () => {
  const r = parseGlucoseCsv(fx('generic-mmol.csv'));
  assert.equal(r.ok, true);
  assert.equal(r.delimiter, ';');
  assert.equal(r.unit, 'mmol');
  assert.deepEqual(r.rows.map((x) => x.mgdl), [112, 177, 106]);
  assert.equal(fmtTime(r.rows[1].ts), '12:15');
});

test('Tabulator und Zeitzonen-Offset', () => {
  const r = parseGlucoseCsv(fx('tab-offset.tsv'));
  assert.equal(r.ok, true);
  assert.equal(r.delimiter, '\t');
  assert.deepEqual(r.rows.map((x) => x.ts), [Date.UTC(2026, 11, 1, 6), Date.UTC(2026, 11, 1, 6)]);
});

test('Mehrdeutiges Datum (nur Tage ≤ 12) wird gemeldet und lässt sich umstellen', () => {
  const csv = 'Date,Glucose mg/dL\n01/02/2026 08:00,100\n03/04/2026 08:00,110\n';
  const r = parseGlucoseCsv(csv);
  assert.equal(r.ambiguousOrder, true);
  assert.equal(r.order, 'mdy');
  assert.equal(tsToIso(r.rows[0].ts), '2026-01-02');
  const r2 = parseGlucoseCsv(csv, { order: 'dmy' });
  assert.equal(tsToIso(r2.rows[0].ts), '2026-02-01');
  assert.equal(r2.ambiguousOrder, false);
});

test('Dubletten gegen vorhandene Werte (±1 min, gleicher Wert); nur ergänzen', () => {
  const existing = [{ ts: T0, mgdl: 100 }, { ts: T0 + 30 * MIN, mgdl: 120 }];
  const rows = [{ ts: T0 + 40000, mgdl: 100 }, { ts: T0 + 30 * MIN, mgdl: 121 }, { ts: T0 + 90 * MIN, mgdl: 130 }];
  const d = dedupeAgainst(rows, existing);
  assert.equal(d.duplicates, 1);
  assert.deepEqual(d.fresh.map((x) => x.mgdl), [121, 130]);
});

test('Keine Glukose-Spalte → verständliche Meldung', () => {
  const r = parseGlucoseCsv('Name,Wert\nA,1\nB,2\n');
  assert.equal(r.ok, false);
  assert.match(r.error, /Keine Spalten/);
  assert.equal(parseGlucoseCsv('').ok, false);
});

test('Werte eines Tages in Ortszeit', () => {
  const r = [{ ts: isoTimeToTs('2026-12-01', '23:59'), mgdl: 1 }, { ts: isoTimeToTs('2026-12-02', '00:01'), mgdl: 2 }];
  assert.deepEqual(readingsOn(r, '2026-12-02').map((x) => x.mgdl), [2]);
});
