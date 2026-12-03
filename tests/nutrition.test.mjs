import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normFood, normEntry, normPer100, valuesFor, sumEntries, netCalc, searchFoods, foodByBarcode, offToPrefill,
  normGoalList, goalFor, mealOf, groupByMeal, mealReaction, templateFromEntries, templateTotals, copyEntries, matchRemaining, mealTs
} from '../js/nutrition.js';
import { isoTimeToTs } from '../js/utils.js';

const brot = normFood({ id: 'f1', name: 'Vollkornbrot', brand: 'Bäcker Süß', per100: { kcal: 220, carbs: 40, sugar: 3, protein: 8, fat: 2, fiber: 7 }, portions: [{ id: 'p', label: 'Scheibe', grams: 45 }], uses: 3 });
const quark = normFood({ id: 'f2', name: 'Magerquark', per100: { kcal: 67, carbs: 4, sugar: null, protein: 12, fat: 0.2, fiber: 0 }, barcode: '4000000000001', uses: 10, lastUsedAt: 5 });

test('Fehlende Werte bleiben leer (null), nicht 0; Zucker höchstens KH', () => {
  const p = normPer100({ kcal: '120', carbs: '10,5', sugar: '', protein: undefined, fat: 'x', fiber: '3,5' });
  assert.deepEqual(p, { kcal: 120, carbs: 10.5, sugar: null, protein: null, fat: null, fiber: 3.5 });
  assert.equal(normPer100({ carbs: 5, sugar: 9 }).sugar, 5);
});

test('Formel grams ÷ 100 × Wert – gleich für Einträge, Schnell-Einträge und Vorlagen', () => {
  const e = normEntry({ id: 'e', date: '2026-12-03', time: '08:00', name: 'Brot', grams: 90, per100: brot.per100 });
  assert.equal(valuesFor(e.per100, e.grams).carbs, 36);
  const q = normEntry({ id: 'q', date: '2026-12-03', time: '08:00', name: 'Schnell', grams: 100, quick: true, per100: { kcal: 1500, carbs: 120 } });
  assert.equal(q.per100.kcal, 1500, 'Schnell-Einträge dürfen über 900 kcal je Portion liegen');
  const s = sumEntries([e, q]);
  assert.equal(s.totals.carbs, 156);
  assert.equal(s.missing.sugar, 1);
  assert.equal(s.missing.protein, 1);
  const tpl = templateFromEntries('Frühstück', [e, q]);
  assert.deepEqual(templateTotals(tpl).totals, s.totals);
});

test('Netto-Analyse: Rohgewichte, Endgewicht, fehlende Werte', () => {
  const items = [{ grams: '200', per100: { kcal: 100, carbs: 20, sugar: 2, protein: 5, fat: 1, fiber: 2 } }, { grams: '300', per100: { kcal: 50, carbs: 10, sugar: null, protein: 2, fat: 0, fiber: 1 } }];
  const c = netCalc(items, '', false);
  assert.equal(c.gross, 500);
  assert.equal(c.per100.carbs, (40 + 30) / 500 * 100);
  assert.equal(c.per100.sugar, null);
  const c2 = netCalc(items, '350', true);
  assert.equal(c2.net, 350);
  assert.ok(Math.abs(c2.per100.kcal - (350 / 350) * 100) < 1e-9);
});

test('Suche: Name und Marke, Umlaute, oft genutzte zuerst, Barcode', () => {
  assert.deepEqual(searchFoods([brot, quark], '').map((f) => f.id), ['f2', 'f1']);
  assert.deepEqual(searchFoods([brot, quark], 'suss').map((f) => f.id), ['f1']);
  assert.deepEqual(searchFoods([brot, quark], 'voll brot').map((f) => f.id), ['f1']);
  assert.equal(foodByBarcode([brot, quark], '4000000000001').id, 'f2');
  assert.equal(foodByBarcode([brot, quark], ''), null);
});

test('Open Food Facts: kJ → kcal, Zucker, Portion und Packung, fehlende Werte leer', () => {
  const p = offToPrefill({ product_name_de: 'Müsli <b>', brands: 'A, B', nutriments: { 'energy-kj_100g': 1500, carbohydrates_100g: 60, sugars_100g: '12', proteins_100g: '' }, serving_quantity: 40, product_quantity: 500 }, '12345678');
  assert.equal(p.name, 'Müsli <b>');
  assert.equal(p.brand, 'A');
  assert.equal(p.per100.kcal, Math.round(1500 / 4.184 * 10) / 10);
  assert.equal(p.per100.sugar, 12);
  assert.equal(p.per100.protein, null);
  assert.equal(p.per100.fat, null);
  assert.deepEqual(p.portions.map((x) => [x.label, x.grams]), [['Portion', 40], ['Packung', 500]]);
  assert.deepEqual(offToPrefill({ nutriments: {}, product_quantity: 250 }, '1').portions.map((x) => x.label), ['Packung']);
});

test('Ziele ab Datum, eigene Werte an Trainingstagen', () => {
  const goals = normGoalList([{ from: '2026-11-01', kcal: '2.400', carbs: 200, train: { kcal: 2700, carbs: '' }, trainOn: true }, { from: '2026-12-10', kcal: 2200, carbs: 180 }]);
  assert.equal(goalFor(goals, '2026-10-31'), null);
  assert.equal(goalFor(goals, '2026-12-03').kcal, 2400);
  assert.equal(goalFor(goals, '2026-12-03', true).kcal, 2700);
  assert.equal(goalFor(goals, '2026-12-03', true).carbs, 200, 'leer = wie Ruhetag');
  assert.equal(goalFor(goals, '2026-12-10', true).kcal, 2200);
});

test('Mahlzeiten nach Uhrzeit, nach Mitternacht = spät', () => {
  assert.equal(mealOf('07:30').id, 'breakfast');
  assert.equal(mealOf('10:30').id, 'lunch');
  assert.equal(mealOf('16:00').id, 'snack');
  assert.equal(mealOf('19:00').id, 'dinner');
  assert.equal(mealOf('23:00').id, 'late');
  assert.equal(mealOf('01:00').id, 'late');
  const g = groupByMeal([
    normEntry({ id: 'a', date: '2026-12-03', time: '19:00', name: 'x', grams: 100, per100: { carbs: 10 } }),
    normEntry({ id: 'b', date: '2026-12-03', time: '07:00', name: 'y', grams: 50, per100: { carbs: 10 } })
  ]);
  assert.deepEqual(g.map((x) => x.id), ['breakfast', 'dinner']);
  assert.equal(g[0].sum.totals.carbs, 5);
});

test('Blutzucker um Mahlzeiten: davor ≤ 60 min, Höchstwert in 3 h (Sommerzeit-Tag)', () => {
  const day = '2026-03-29';
  const t = mealTs(day, '12:00');
  const rd = [
    { ts: isoTimeToTs(day, '10:30'), mgdl: 90 },
    { ts: isoTimeToTs(day, '11:30'), mgdl: 100 },
    { ts: isoTimeToTs(day, '13:00'), mgdl: 170 },
    { ts: isoTimeToTs(day, '14:30'), mgdl: 150 },
    { ts: isoTimeToTs(day, '15:30'), mgdl: 200 }
  ];
  const r = mealReaction(rd, t);
  assert.equal(r.before.mgdl, 100);
  assert.equal(r.peak.mgdl, 170);
  assert.equal(r.delta, 70);
  assert.deepEqual(mealReaction([], t), { before: null, peak: null, delta: null });
});

test('Kopieren (Vortag/Vorlage): neue ids, Datum, Werte gleich', () => {
  const e = normEntry({ id: 'e', date: '2026-12-02', time: '08:00', name: 'Brot', grams: 90, per100: brot.per100 });
  const [c] = copyEntries([e], '2026-12-03', null, 1000);
  assert.notEqual(c.id, 'e');
  assert.equal(c.date, '2026-12-03');
  assert.equal(c.time, '08:00');
  assert.deepEqual(c.per100, e.per100);
});

test('Restbudget: überschreitet weder offene kcal noch offene KH', () => {
  const res = matchRemaining({ remaining: { kcal: 300, carbs: 20, protein: 30 }, foods: [brot, quark] });
  assert.ok(res.length >= 1);
  for (const r of res) {
    assert.ok(r.values.kcal <= 300 + 1e-9);
    assert.ok(r.values.carbs <= 20 + 1e-9);
  }
  assert.deepEqual(matchRemaining({ remaining: { kcal: 10, carbs: 1, protein: 0 }, foods: [brot] }), []);
  assert.deepEqual(matchRemaining({ remaining: { kcal: null, carbs: null, protein: null }, foods: [brot] }), []);
});
