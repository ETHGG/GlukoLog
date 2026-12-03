/* ==========================================================================
   GlukoLog · Ernährung – reine Logik (ohne DOM, getestet in tests/nutrition.test.mjs)
   Kohlenhydrate im Fokus, alles in Gramm. Keine Einteilung in gut/schlecht, keine GI-Werte.

   Speicher (meta): nutriFoods [Lebensmittel], nutriLog [Einträge], nutriGoals [Ziele ab Datum],
   nutriTemplates [Mahlzeiten-Vorlagen], drafts.netAnalysis (Entwurf der Netto-Analyse).
   Einträge speichern eine Kopie der 100-g-Werte: Wird ein Lebensmittel später korrigiert,
   bleiben frühere Tage unverändert.
   Fehlende Werte (z. B. Zucker unbekannt) bleiben null – nie stillschweigend 0.
   Schnell-Einträge: grams 100, per100 = Werte je Portion → dieselbe Formel grams ÷ 100 × Wert.
   ========================================================================== */

import { parseNum, parseIntDe, uid, str, isValidIso, clamp, TIME_RE, isoTimeToTs } from './utils.js';

export const NUTRI_KEYS = ['kcal', 'carbs', 'sugar', 'protein', 'fat', 'fiber'];
export const GOAL_KEYS = ['kcal', 'carbs', 'protein', 'fat', 'fiber'];
export const NUTRI_META = {
  kcal: { label: 'Kalorien', short: 'Kalorien', unit: 'kcal', digits: 0, max: 900 },
  carbs: { label: 'Kohlenhydrate', short: 'KH', unit: 'g', digits: 1, max: 100 },
  sugar: { label: 'davon Zucker', short: 'Zucker', unit: 'g', digits: 1, max: 100 },
  protein: { label: 'Eiweiß', short: 'Eiweiß', unit: 'g', digits: 1, max: 100 },
  fat: { label: 'Fett', short: 'Fett', unit: 'g', digits: 1, max: 100 },
  fiber: { label: 'Ballaststoffe', short: 'Ballaststoffe', unit: 'g', digits: 1, max: 100 }
};
export const ENTRY_MAX_GRAMS = 5000;
export const RECIPE_MAX_GRAMS = 50000;
export const MAX_PORTIONS = 12;

export const r1 = (v) => Math.round((Number(v) || 0) * 10) / 10;

/** Nicht negative Zahl (null = leer oder unlesbar). Zahlen werden direkt übernommen, Text über parseNum. */
export function nonNeg(v, max = Infinity) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? (Number.isFinite(v) ? v : null) : parseNum(v);
  if (n === null || n < 0) return null;
  return Math.min(n, max);
}

/** 100-g-Werte; loose = Werte je Portion (Schnell-Einträge) dürfen größer sein. Leere Werte bleiben null. */
export function normPer100(p, loose = false) {
  const src = p && typeof p === 'object' ? p : {};
  const out = {};
  for (const k of NUTRI_KEYS) {
    const v = nonNeg(src[k], loose ? (k === 'kcal' ? 9000 : 1000) : NUTRI_META[k].max);
    out[k] = v === null ? null : (k === 'kcal' ? Math.round(v * 10) / 10 : r1(v));
  }
  if (out.sugar !== null && out.carbs !== null && out.sugar > out.carbs) out.sugar = out.carbs;
  return out;
}

export function normPortion(p) {
  if (!p || typeof p !== 'object') return null;
  const grams = nonNeg(p.grams, RECIPE_MAX_GRAMS);
  const label = str(p.label).trim().slice(0, 40);
  if (!grams || !label) return null;
  return { id: str(p.id) || uid('por'), label, grams: r1(grams) };
}

export function normRecipeItem(it) {
  if (!it || typeof it !== 'object') return null;
  const grams = nonNeg(it.grams, RECIPE_MAX_GRAMS);
  if (!grams) return null;
  return { name: str(it.name).trim().slice(0, 80) || 'Zutat', foodId: str(it.foodId), grams: r1(grams), per100: normPer100(it.per100) };
}

export function normFood(f) {
  if (!f || typeof f !== 'object' || !f.id) return null;
  const name = str(f.name).trim().slice(0, 80);
  if (!name) return null;
  const seen = new Set();
  const portions = [];
  for (const p of (Array.isArray(f.portions) ? f.portions : []).map(normPortion).filter(Boolean)) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    portions.push(p);
  }
  const out = {
    id: str(f.id),
    kind: f.kind === 'recipe' ? 'recipe' : 'product',
    name,
    brand: str(f.brand).trim().slice(0, 60),
    barcode: str(f.barcode).replace(/\D/g, '').slice(0, 20),
    per100: normPer100(f.per100, f.quick === true),
    portions: portions.slice(0, MAX_PORTIONS),
    source: ['off', 'manual', 'recipe', 'ironlog'].includes(f.source) ? f.source : 'manual',
    createdAt: Number.isFinite(Number(f.createdAt)) ? Number(f.createdAt) : Date.now(),
    updatedAt: Number.isFinite(Number(f.updatedAt)) ? Number(f.updatedAt) : 0,
    lastUsedAt: Number.isFinite(Number(f.lastUsedAt)) ? Number(f.lastUsedAt) : 0,
    uses: Math.max(0, parseInt(f.uses, 10) || 0)
  };
  if (f.quick === true && out.kind === 'product') out.quick = true;
  if (out.kind === 'recipe' && f.recipe && typeof f.recipe === 'object') {
    const items = (Array.isArray(f.recipe.items) ? f.recipe.items : []).map(normRecipeItem).filter(Boolean);
    const net = nonNeg(f.recipe.netWeight, RECIPE_MAX_GRAMS);
    out.recipe = { items, netWeight: net ? r1(net) : r1(items.reduce((n, it) => n + it.grams, 0)) };
  }
  return out;
}
export const normFoodList = (list) => (Array.isArray(list) ? list.map(normFood).filter(Boolean) : []);

export function normEntry(e) {
  if (!e || typeof e !== 'object' || !e.id || !isValidIso(e.date)) return null;
  const grams = nonNeg(e.grams, ENTRY_MAX_GRAMS);
  if (!grams) return null;
  const out = {
    id: str(e.id),
    date: e.date,
    time: TIME_RE.test(e.time) ? e.time : '12:00',
    createdAt: Number.isFinite(Number(e.createdAt)) ? Number(e.createdAt) : 0,
    foodId: str(e.foodId),
    name: str(e.name).trim().slice(0, 80) || 'Lebensmittel',
    grams: r1(grams),
    per100: normPer100(e.per100, e.quick === true)
  };
  if (str(e.brand).trim()) out.brand = str(e.brand).trim().slice(0, 60);
  if (e.kind === 'recipe') out.kind = 'recipe';
  if (e.quick === true) out.quick = true;
  if (e.portion && typeof e.portion === 'object' && str(e.portion.label).trim()) {
    out.portion = { label: str(e.portion.label).trim().slice(0, 40), count: Math.round(clamp(Number(e.portion.count) || 1, 0.01, 99) * 100) / 100 };
  }
  return out;
}
export const normEntryList = (list) => (Array.isArray(list) ? list.map(normEntry).filter(Boolean) : []);

/* ---------- Ziele (ab Datum; eigene Werte für Trainingstage möglich) ---------- */
function goalValue(k, v) {
  // kcal-Ziele sind ganze Zahlen: „2.400“ heißt zweitausendvierhundert (Tausenderpunkt)
  const n = k === 'kcal' && typeof v === 'string' ? nonNeg(parseIntDe(v), 20000) : nonNeg(v, k === 'kcal' ? 20000 : 2000);
  return n ? (k === 'kcal' ? Math.round(n) : r1(n)) : null;
}
export function normGoal(g) {
  if (!g || typeof g !== 'object' || !isValidIso(g.from)) return null;
  const out = { from: g.from };
  for (const k of GOAL_KEYS) out[k] = goalValue(k, g[k]);
  const t = g.train && typeof g.train === 'object' ? g.train : {};
  out.train = {};
  for (const k of GOAL_KEYS) out.train[k] = goalValue(k, t[k]);
  out.trainOn = g.trainOn === true;
  return out;
}
export function normGoalList(list) {
  const byFrom = new Map();
  for (const g of (Array.isArray(list) ? list : []).map(normGoal).filter(Boolean)) byFrom.set(g.from, g);
  return [...byFrom.values()].sort((a, b) => a.from.localeCompare(b.from));
}
/** Gültiges Ziel für einen Tag: letzter Eintrag mit from ≤ Tag. Trainingstag: eigene Werte, leere wie Ruhetag. */
export function goalFor(goals, date, isTraining = false) {
  let g = null;
  for (const x of goals) if (x.from <= date) g = x;
  if (!g) return null;
  const out = { from: g.from, training: Boolean(isTraining && g.trainOn) };
  for (const k of GOAL_KEYS) out[k] = out.training && g.train[k] !== null ? g.train[k] : g[k];
  return out;
}

/* ---------- Rechnen ---------- */
/** Werte für eine Menge: grams ÷ 100 × Wert. null bleibt null. */
export function valuesFor(per100, grams) {
  const f = (Number(grams) || 0) / 100;
  const out = {};
  for (const k of NUTRI_KEYS) {
    const v = per100 ? per100[k] : null;
    out[k] = v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v) * f;
  }
  return out;
}
export const entryValues = (e) => valuesFor(e.per100, e.grams);

/** Summe; missing[k] = Anzahl Einträge ohne diesen Wert (dann ist die Summe ein Mindestwert). */
export function sumEntries(list) {
  const totals = {};
  const missing = {};
  for (const k of NUTRI_KEYS) { totals[k] = 0; missing[k] = 0; }
  for (const e of list) {
    const v = entryValues(e);
    for (const k of NUTRI_KEYS) { if (v[k] === null) missing[k]++; else totals[k] += v[k]; }
  }
  return { totals, missing, n: list.length };
}

/** Netto-Analyse: Zutaten roh (Gramm), Endgewicht → Werte je 100 g des fertigen Gerichts. */
export function netCalc(items, netInput, netTouched) {
  let gross = 0;
  const tot = {};
  const missing = {};
  for (const k of NUTRI_KEYS) { tot[k] = 0; missing[k] = false; }
  for (const it of items) {
    const g = nonNeg(it.grams, RECIPE_MAX_GRAMS) || 0;
    gross += g;
    const v = valuesFor(it.per100, g);
    for (const k of NUTRI_KEYS) { if (v[k] === null) { if (g > 0) missing[k] = true; } else tot[k] += v[k]; }
  }
  const net = netTouched ? (nonNeg(netInput, RECIPE_MAX_GRAMS) || 0) : gross;
  const per100 = {};
  for (const k of NUTRI_KEYS) per100[k] = net > 0 && !missing[k] ? (tot[k] / net) * 100 : null;
  return { gross, net, tot, per100, missing };
}

/* ---------- Suche ---------- */
const fold = (s) => str(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');

/** Lokale Suche über Name und Marke; oft und kürzlich genutzte zuerst. Ohne Suchtext: alle nach Nutzung. */
export function searchFoods(foods, query, limit = 60) {
  const q = fold(query).trim();
  const tokens = q ? q.split(/\s+/) : [];
  const scored = [];
  for (const f of foods) {
    const hay = fold(`${f.name} ${f.brand || ''}`);
    if (tokens.length && !tokens.every((t) => hay.includes(t))) continue;
    if (q && /^\d{6,}$/.test(q) && f.barcode !== q && !hay.includes(q)) continue;
    let score = Math.min(f.uses || 0, 50) * 2 + (f.lastUsedAt ? 5 : 0);
    if (q && fold(f.name).startsWith(tokens[0])) score += 40;
    scored.push({ f, score, last: f.lastUsedAt || 0 });
  }
  scored.sort((a, b) => b.score - a.score || b.last - a.last || a.f.name.localeCompare(b.f.name, 'de'));
  return scored.slice(0, limit).map((x) => x.f);
}
export const foodByBarcode = (foods, code) => {
  const c = str(code).replace(/\D/g, '');
  return c ? foods.find((f) => f.barcode === c) || null : null;
};

/* ---------- Open Food Facts → Vorbelegung (nur Lesen der Antwort, kein Netz) ---------- */
export function offToPrefill(p, code) {
  const n = (p && p.nutriments) || {};
  const num = (...keys) => {
    for (const k of keys) {
      if (n[k] === '' || n[k] === null || n[k] === undefined) continue;
      const v = Number(n[k]);
      if (Number.isFinite(v) && v >= 0) return v;
    }
    return null;
  };
  let kcal = num('energy-kcal_100g');
  if (kcal === null) { const kj = num('energy-kj_100g', 'energy_100g'); if (kj !== null) kcal = kj / 4.184; }
  const raw = { kcal, carbs: num('carbohydrates_100g'), sugar: num('sugars_100g'), protein: num('proteins_100g'), fat: num('fat_100g'), fiber: num('fiber_100g') };
  const portions = [];
  const sq = Number(p && p.serving_quantity);
  if (Number.isFinite(sq) && sq > 0 && sq <= ENTRY_MAX_GRAMS) portions.push({ id: uid('por'), label: 'Portion', grams: r1(sq) });
  const pq = Number(p && p.product_quantity);
  if (Number.isFinite(pq) && pq > 0 && pq <= ENTRY_MAX_GRAMS && !(portions.length && Math.abs(pq - sq) <= 0.5)) portions.push({ id: uid('por'), label: 'Packung', grams: r1(pq) });
  const name = str(p && (p.product_name_de || p.product_name || p.generic_name)).trim().slice(0, 80);
  const brand = str(p && p.brands).split(',')[0].trim().slice(0, 60);
  return { name, brand, barcode: str(code || (p && p.code)).replace(/\D/g, '').slice(0, 20), per100: normPer100(raw), portions, source: 'off' };
}

/* ---------- Mahlzeiten ---------- */
export const MEALS = [
  { id: 'breakfast', name: 'Frühstück', from: '04:00' },
  { id: 'lunch', name: 'Mittagessen', from: '10:30' },
  { id: 'snack', name: 'Nachmittag', from: '14:30' },
  { id: 'dinner', name: 'Abendessen', from: '17:30' },
  { id: 'late', name: 'Spät', from: '21:30' }
];
export function mealOf(time) {
  const t = TIME_RE.test(time) ? time : '12:00';
  if (t < MEALS[0].from) return MEALS[MEALS.length - 1];
  let m = MEALS[0];
  for (const x of MEALS) if (t >= x.from) m = x;
  return m;
}
/** Einträge eines Tages nach Mahlzeit gruppiert, zeitlich sortiert. */
export function groupByMeal(entries) {
  const groups = [];
  const sorted = entries.slice().sort((a, b) => a.time.localeCompare(b.time) || (a.createdAt || 0) - (b.createdAt || 0));
  for (const e of sorted) {
    const m = mealOf(e.time);
    // Späte Einträge nach Mitternacht (vor 04:00) gehören ans Ende
    const key = m.id;
    let g = groups.find((x) => x.id === key);
    if (!g) { g = { ...m, entries: [] }; groups.push(g); }
    g.entries.push(e);
  }
  const order = (g) => MEALS.findIndex((m) => m.id === g.id);
  groups.sort((a, b) => order(a) - order(b));
  for (const g of groups) {
    g.sum = sumEntries(g.entries);
    const times = g.entries.map((e) => e.time).sort();
    g.firstTime = times[0];
    g.lastTime = times[times.length - 1];
  }
  return groups;
}

/**
 * Blutzucker rund um eine Mahlzeit (nur beschreibend):
 * davor = letzter Wert bis 60 min vor dem Essen, höchster Wert in den 3 Stunden danach.
 */
export function mealReaction(readings, mealTs) {
  let before = null;
  let peak = null;
  for (const r of readings) {
    if (r.ts <= mealTs && r.ts >= mealTs - 60 * 60000 && (!before || r.ts > before.ts)) before = r;
    if (r.ts > mealTs && r.ts <= mealTs + 3 * 3600000 && (!peak || r.mgdl > peak.mgdl)) peak = r;
  }
  return { before, peak, delta: before && peak ? peak.mgdl - before.mgdl : null };
}
export const mealTs = (date, time) => isoTimeToTs(date, TIME_RE.test(time) ? time : '12:00');

/* ---------- Vorlagen ---------- */
export function normTemplate(t) {
  if (!t || typeof t !== 'object') return null;
  const name = str(t.name).trim().slice(0, 60);
  if (!name) return null;
  const items = [];
  for (const it of Array.isArray(t.items) ? t.items : []) {
    if (!it || typeof it !== 'object') continue;
    const itemName = str(it.name).trim().slice(0, 80);
    const grams = nonNeg(it.grams, ENTRY_MAX_GRAMS);
    if (!itemName || !grams) continue;
    const item = { name: itemName, grams: r1(grams), per100: normPer100(it.per100, it.quick === true) };
    if (it.foodId) item.foodId = str(it.foodId);
    if (it.quick) item.quick = true;
    if (it.portion && typeof it.portion === 'object' && str(it.portion.label)) item.portion = { label: str(it.portion.label).slice(0, 40), count: Number(it.portion.count) || 1 };
    items.push(item);
  }
  if (!items.length) return null;
  return { id: str(t.id) || uid('tpl'), name, items, createdAt: Number.isFinite(Number(t.createdAt)) ? Number(t.createdAt) : Date.now() };
}
export const normTemplateList = (list) => (Array.isArray(list) ? list.map(normTemplate).filter(Boolean).slice(0, 80) : []);
/** Vorlage summiert mit derselben Formel wie Einträge (grams ÷ 100 × Wert). */
export const templateTotals = (tpl) => sumEntries(tpl.items);
export function templateFromEntries(name, entries) {
  return normTemplate({ id: uid('tpl'), name, items: entries.map((e) => ({ name: e.name, grams: e.grams, per100: e.per100, foodId: e.foodId, quick: e.quick, portion: e.portion })), createdAt: Date.now() });
}
/** Einträge aus Vorlagen oder anderen Tagen kopieren: neue ids, neues Datum, Werte unverändert. */
export function copyEntries(items, date, time = null, now = Date.now()) {
  return items.map((it, i) => normEntry({ ...it, id: uid('n'), date, time: time || it.time || '12:00', createdAt: now + i })).filter(Boolean);
}

/* ---------- Restbudget-Matcher ---------- */
/**
 * Welche eigenen Lebensmittel passen in das, was vom Tagesziel noch offen ist?
 * Menge so, dass weder die offenen kcal noch die offenen KH überschritten werden.
 * Rein rechnerisch, ohne Bewertung von Lebensmitteln.
 */
export function matchRemaining({ remaining, foods, maxResults = 6 }) {
  const remK = remaining.kcal === null ? null : Math.max(0, remaining.kcal);
  const remC = remaining.carbs === null ? null : Math.max(0, remaining.carbs);
  const remP = remaining.protein === null ? null : Math.max(0, remaining.protein);
  if (remK === null && remC === null) return [];
  if ((remK !== null && remK < 40) || (remC !== null && remC < 3 && remK === null)) return [];
  const out = [];
  for (const f of foods) {
    if (f.quick) continue;
    const p = f.per100;
    if (!(p.kcal > 5) || p.carbs === null) continue;
    let g = 400;
    if (remK !== null) g = Math.min(g, (remK / p.kcal) * 100);
    if (remC !== null && p.carbs > 0) g = Math.min(g, (remC / p.carbs) * 100);
    const portion = f.portions.find((x) => x.grams <= g && x.grams >= 20);
    let grams = Math.floor(g / 5) * 5;
    if (portion && grams - portion.grams < 15) grams = portion.grams;
    if (grams < 20) continue;
    const v = valuesFor(p, grams);
    const fillK = remK ? v.kcal / remK : 0;
    const fillP = remP && v.protein !== null ? Math.min(1, v.protein / remP) : 0;
    const score = fillK * 70 + fillP * 30 + Math.min(f.uses || 0, 10);
    out.push({ food: f, grams: r1(grams), values: v, score, portion: portion && grams === portion.grams ? portion : null });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, maxResults);
}
