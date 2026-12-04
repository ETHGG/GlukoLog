/* ==========================================================================
   GlukoLog · Tab „Ernährung“ (Ansicht und Aktionen)
   Kohlenhydrate im Fokus. Keine Einteilung in gut/schlecht, keine GI-Werte.
   Alle fremden Texte (eigene Eingaben, Open Food Facts, Importe) laufen durch html`` und
   werden maskiert – auch in title und aria-label.
   ========================================================================== */

import { isTrainingDay } from './training-state.js';
import { html, raw, icon, fmtNum, fmtInt, parseIntDe as parseNum, numToInput, todayIso, addDays, fmtDate, uid, haptic, TIME_RE, plural, debounce } from './utils.js';
import { Storage } from './storage.js';
import { moduleOn } from './settings.js';
import { NOT_MEDICAL } from './constants.js';
import { fmtGlucose, classify, unitLabel } from './glucose.js';
import {
  S, Actions, render, Form, fieldVal, chipGroup, showFormError, closeSheetIf, nowTime, dayLabel
} from './core.js';
import { openSheet, closeSheet, closeAllSheets, refreshSheet, topSheet, confirmDialog, toast, infoButton } from './ui.js';
import {
  NUTRI_KEYS, GOAL_KEYS, NUTRI_META, ENTRY_MAX_GRAMS, RECIPE_MAX_GRAMS, MAX_PORTIONS, r1, normFood, normEntry, normPer100, normGoalList, normTemplate,
  valuesFor, sumEntries, netCalc, searchFoods, foodByBarcode, goalFor, groupByMeal, mealReaction, mealTs, templateFromEntries, templateTotals,
  copyEntries, matchRemaining
} from './nutrition.js';
import { openScanner, submitManualCode, fetchProduct, searchProducts, OFF_NOTICE } from './scanner.js';

/* ---------- Formatierung ---------- */
/** Nährwert: kcal ganzzahlig, Gramm mit höchstens einer Nachkommastelle; unbekannt = „–“. */
export const fmtN = (k, v) => (v === null || v === undefined ? '–' : k === 'kcal' ? fmtInt(v) : fmtNum(r1(v), 1));
const unitOf = (k) => (k === 'kcal' ? 'kcal' : 'g');
const withUnit = (k, v) => (v === null || v === undefined ? '–' : `${fmtN(k, v)} ${unitOf(k)}`);
const amountText = (e) => (e.quick ? (e.portion ? `${fmtNum(e.portion.count, 2)} × Portion` : '1 Portion') : e.portion ? `${fmtNum(e.portion.count, 2)} × ${e.portion.label} (${fmtNum(e.grams, 1)} g)` : `${fmtNum(e.grams, 1)} g`);

/* ---------- Speichern ---------- */
const saveFoods = () => Storage.setMeta('nutriFoods', S.nutriFoods);
const saveLog = () => Storage.setMeta('nutriLog', S.nutriLog);
const saveGoals = () => Storage.setMeta('nutriGoals', S.nutriGoals);
const saveTemplates = () => Storage.setMeta('nutriTemplates', S.nutriTemplates);
function draftsObj() { return S.drafts && typeof S.drafts === 'object' && !Array.isArray(S.drafts) ? S.drafts : (S.drafts ? { legacy: S.drafts } : {}); }
async function saveNetDraft(d) {
  const next = { ...draftsObj() };
  if (d) next.netAnalysis = d; else delete next.netAnalysis;
  S.drafts = next;
  await Storage.setMeta('drafts', next);
}
const counts = () => { S.counts.nutriFoods = S.nutriFoods.length; S.counts.nutriLog = S.nutriLog.length; S.counts.nutriTemplates = S.nutriTemplates.length; };

/* ---------- Tag & Ziele ---------- */
export { isTrainingDay };
export const dayEntries = (date) => S.nutriLog.filter((e) => e.date === date);
export function daySummary(date, exceptId = null) {
  const sum = sumEntries(dayEntries(date).filter((e) => e.id !== exceptId));
  const goal = goalFor(S.nutriGoals, date, isTrainingDay(date));
  return { ...sum, goal };
}
const remainingOf = (sum, goal) => {
  const out = {};
  for (const k of GOAL_KEYS) out[k] = goal && goal[k] !== null ? goal[k] - sum.totals[k] : null;
  return out;
};

/* ---------- Ansicht ---------- */
function goalBar(k, value, goal) {
  const pct = goal ? Math.min(100, (value / goal) * 100) : 0;
  const over = goal && value > goal;
  return html`<div class="goal-row" data-key="gr-${k}">
    <div class="goal-label"><span>${NUTRI_META[k].label}</span><span class="num">${fmtN(k, value)}${goal ? html` <span class="muted">/ ${fmtN(k, goal)}</span>` : ''} ${unitOf(k)}</span></div>
    ${goal ? html`<div class="goal-track" aria-hidden="true"><span class="goal-fill ${over ? 'over' : ''}" style="width:${raw(pct.toFixed(1))}%"></span></div>
      <div class="goal-sub small muted">${over ? html`<span aria-hidden="true">↑</span> ${fmtN(k, value - goal)} ${unitOf(k)} über deinem Ziel` : `noch ${fmtN(k, goal - value)} ${unitOf(k)} bis zum Ziel`}</div>` : ''}
  </div>`;
}

export function viewFood() {
  const iso = S.foodDay;
  const isToday = iso === todayIso();
  const entries = dayEntries(iso);
  const sum = daySummary(iso);
  const g = sum.goal;
  const groups = groupByMeal(entries);
  const missingKeys = NUTRI_KEYS.filter((k) => sum.missing[k] > 0);
  return html`
    <div class="today-head" data-key="food-head">
      <div class="grow"><h1 class="page-title">Ernährung</h1><p class="page-sub" style="margin:0">${dayLabel(iso)}, ${fmtDate(iso, 'numeric')}</p></div>
      <div class="day-nav">
        <button type="button" class="icon-btn" data-act="food-day" data-step="-1" aria-label="Vortag">${icon('back')}</button>
        ${isToday ? '' : html`<button type="button" class="icon-btn" data-act="food-day" data-step="0" aria-label="Zu heute">Heute</button>`}
        <button type="button" class="icon-btn" data-act="food-day" data-step="1" aria-label="Nächster Tag" ${isToday ? raw('disabled') : ''}>${icon('chev')}</button>
      </div>
    </div>
    <section class="card" data-key="food-sum" aria-labelledby="h-fsum">
      <h2 class="card-title" id="h-fsum">${icon('food')}<span class="grow">Tagessumme</span><button type="button" class="link" data-act="food-goals">Ziele</button></h2>
      <div class="carb-hero"><span class="hero-value">${fmtN('carbs', sum.totals.carbs)}</span><span class="hero-unit">g Kohlenhydrate${g && g.carbs ? html` <span class="muted">von ${fmtN('carbs', g.carbs)} g</span>` : ''}</span></div>
      ${goalBar('carbs', sum.totals.carbs, g && g.carbs)}
      ${goalBar('kcal', sum.totals.kcal, g && g.kcal)}
      ${goalBar('protein', sum.totals.protein, g && g.protein)}
      ${goalBar('fat', sum.totals.fat, g && g.fat)}
      ${goalBar('fiber', sum.totals.fiber, g && g.fiber)}
      <div class="goal-row" data-key="gr-sugar"><div class="goal-label"><span>davon Zucker</span><span class="num">${fmtN('sugar', sum.totals.sugar)} g</span></div></div>
      ${missingKeys.length ? html`<p class="hint">${missingKeys.map((k) => `${NUTRI_META[k].label}: bei ${plural(sum.missing[k], 'Eintrag', 'Einträgen')} unbekannt`).join(' · ')} – die Summe ist dort ein Mindestwert.</p>` : ''}
      <p class="hint">${g ? `Deine Ziele ab ${fmtDate(g.from, 'numeric')}${g.training ? ' · Trainingstag' : ''}.` : 'Noch keine Tagesziele – unter „Ziele“ eintragen.'}</p>
    </section>

    <div class="food-actions" data-key="food-actions">
      <button type="button" class="food-act" data-act="food-search">${icon('search')}<span>Suchen</span></button>
      <button type="button" class="food-act" data-act="food-scan">${icon('scan')}<span>Scannen</span></button>
      <button type="button" class="food-act" data-act="food-quick-entry">${icon('bolt')}<span>Schnell</span></button>
      <button type="button" class="food-act" data-act="food-copy-day">${icon('copy')}<span>Vortag</span></button>
      <button type="button" class="food-act" data-act="food-templates">${icon('list')}<span>Vorlagen</span></button>
      <button type="button" class="food-act" data-act="net-open">${icon('pot')}<span>Netto-Analyse</span></button>
      <button type="button" class="food-act" data-act="food-match">${icon('puzzle')}<span>Restbudget</span></button>
      <button type="button" class="food-act" data-act="food-library">${icon('food')}<span>Lebensmittel</span></button>
    </div>

    ${groups.length ? groups.map((gr) => mealCard(gr, iso)) : html`<section class="card" data-key="food-empty"><div class="empty"><p>${isToday ? 'Heute noch nichts eingetragen.' : 'An diesem Tag nichts eingetragen.'}</p><button type="button" class="btn primary" data-act="food-search">${icon('plus')}<span>Essen eintragen</span></button></div></section>`}
    <p class="disclaimer">Keine Einteilung in „gut“ oder „schlecht“ – nur deine Zahlen.<br>${NOT_MEDICAL}</p>`;
}

function mealCard(gr, iso) {
  const st = S.settings;
  const showBg = moduleOn(st, 'glucose');
  const react = showBg ? mealReaction(S.glucose, mealTs(iso, gr.firstTime)) : null;
  return html`<section class="card meal-card" data-key="meal-${gr.id}" aria-labelledby="h-meal-${gr.id}">
    <h2 class="card-title" id="h-meal-${gr.id}"><span class="grow">${gr.name} <span class="muted small num">${gr.firstTime}${gr.lastTime !== gr.firstTime ? `–${gr.lastTime}` : ''}</span></span>
      <span class="meal-sum num">${withUnit('carbs', gr.sum.totals.carbs)} KH</span></h2>
    <div class="list flat">${gr.entries.map((e) => {
      const v = valuesFor(e.per100, e.grams);
      return html`<button type="button" class="row" data-key="ne-${e.id}" data-act="food-entry-edit" data-id="${e.id}" aria-label="${e.name}, ${amountText(e)}, ${withUnit('carbs', v.carbs)} Kohlenhydrate. Bearbeiten">
        <span class="row-main"><span class="row-title">${e.name}${e.kind === 'recipe' ? html` <span class="tag">Gericht</span>` : ''}${e.quick ? html` <span class="tag">schnell</span>` : ''}</span>
        <span class="row-sub"><span class="num">${e.time}</span> · ${amountText(e)} · ${withUnit('kcal', v.kcal)}</span></span>
        <span class="row-value num">${withUnit('carbs', v.carbs)}<span class="sr-only"> Kohlenhydrate</span></span></button>`;
    })}</div>
    ${react ? html`<p class="meal-bg small">${icon('drop')}<span>${react.before || react.peak ? html`Blutzucker davor ${react.before ? fmtGlucose(react.before.mgdl, st.glucoseUnit, true) : '–'} · höchster Wert in 3 Std. danach ${react.peak ? html`${fmtGlucose(react.peak.mgdl, st.glucoseUnit, true)} <span class="muted">(${classify(react.peak.mgdl, st).label}${react.delta !== null ? `, ${react.delta >= 0 ? '+' : '−'}${fmtGlucose(Math.abs(react.delta), st.glucoseUnit)}` : ''})</span>` : '–'}` : 'Kein Blutzuckerwert rund um diese Mahlzeit.'}</span>${infoButton('meal', 'Erklärung: Blutzucker rund um Mahlzeiten')}</p>` : ''}
    <div class="meal-foot"><button type="button" class="link" data-act="tpl-from-meal" data-meal="${gr.id}">Als Vorlage sichern</button></div>
  </section>`;
}

/** Für „Heute“: KH, kcal und Ziel eines Tages. */
export function foodDayKv(iso) {
  const s = daySummary(iso);
  return { carbs: s.totals.carbs, kcal: s.totals.kcal, n: s.n, goalCarbs: s.goal ? s.goal.carbs : null };
}

/** Für „Statistik“: Blutzucker rund um Mahlzeiten im Zeitraum (nur beschreibend). */
export function mealReactionCard(from, to) {
  const st = S.settings;
  const days = new Set();
  const rows = [];
  for (const e of S.nutriLog) {
    const ts = mealTs(e.date, e.time);
    if (ts < from || ts > to) continue;
    days.add(e.date);
  }
  for (const d of [...days].sort().reverse()) {
    for (const gr of groupByMeal(dayEntries(d)).reverse()) {
      const r = mealReaction(S.glucose, mealTs(d, gr.firstTime));
      if (!r.before && !r.peak) continue;
      rows.push({ d, gr, r });
      if (rows.length >= 12) break;
    }
    if (rows.length >= 12) break;
  }
  return html`<section class="card" data-key="meal-react" aria-labelledby="h-mr">
    <h2 class="card-title" id="h-mr">${icon('food')}<span class="grow">Rund um Mahlzeiten</span>${infoButton('meal', 'Erklärung: Blutzucker rund um Mahlzeiten')}</h2>
    ${rows.length ? html`<div class="list flat">${rows.slice(0, S.mealAll ? rows.length : 5).map(({ d, gr, r }) => html`<div class="row" data-key="mr-${d}-${gr.id}">
      <span class="row-main"><span class="row-title">${fmtDate(d, 'short')} · ${gr.name} <span class="muted num">${gr.firstTime}</span></span>
      <span class="row-sub">${withUnit('carbs', gr.sum.totals.carbs)} KH · davor ${r.before ? fmtGlucose(r.before.mgdl, st.glucoseUnit, true) : '–'} · höchster danach ${r.peak ? fmtGlucose(r.peak.mgdl, st.glucoseUnit, true) : '–'}</span></span>
      ${r.delta !== null ? html`<span class="row-value num">${r.delta >= 0 ? '+' : '−'}${fmtGlucose(Math.abs(r.delta), st.glucoseUnit)}<span class="row-unit">${unitLabel(st.glucoseUnit)}</span></span>` : ''}
    </div>`)}</div>
    ${rows.length > 5 ? html`<button type="button" class="link" data-act="meal-all">${S.mealAll ? 'Weniger zeigen' : `Alle ${rows.length} zeigen`}</button>` : ''}` : html`<p class="muted">Noch keine Mahlzeiten mit Blutzuckerwerten davor oder danach in diesem Zeitraum.</p>`}
  </section>`;
}
Actions['meal-all'] = () => { S.mealAll = !S.mealAll; render(); };

/* ---------- Navigation ---------- */
Actions['food-day'] = (el) => {
  const step = Number(el.dataset.step);
  if (step === 0) S.foodDay = todayIso();
  else { const n = addDays(S.foodDay, step); if (n <= todayIso()) S.foodDay = n; }
  render();
};
const ctxDate = () => (S.tab === 'food' ? S.foodDay : S.tab === 'today' ? S.day : todayIso());
const defaultTime = (date) => (date === todayIso() ? nowTime() : '12:00');

/* ---------- Suche & Auswahl ---------- */
/** mode 'track': Tippen öffnet die Mengenangabe. mode 'pick': onPick(food) (Zutat der Netto-Analyse). */
let Pick = { mode: 'track', onPick: null, date: null };
let Off = { state: 'idle', results: [], error: '', ctrl: null, query: '' };

function openFoodSearch(mode = 'track', onPick = null, date = ctxDate()) {
  Pick = { mode, onPick, date };
  S.foodQuery = '';
  Off = { state: 'idle', results: [], error: '', ctrl: null, query: '' };
  openSheet({
    id: 'food-search',
    title: mode === 'pick' ? 'Zutat wählen' : `Essen eintragen · ${dayLabel(date)}`,
    body: () => {
      const res = searchFoods(S.nutriFoods, S.foodQuery, 40);
      const q = S.foodQuery.trim();
      return html`
        <div class="field"><label for="fs-q" class="sr-only">Lebensmittel suchen</label>
          <div class="search-box">${icon('search')}<input class="input" id="fs-q" name="q" type="search" placeholder="Name oder Marke" autocomplete="off" enterkeyhint="search" data-input="food-q" value="${S.foodQuery}" autofocus></div></div>
        <div class="chip-row">
          <button type="button" class="chip" data-act="food-scan">${icon('scan')}<span>Scannen</span></button>
          <button type="button" class="chip" data-act="food-new">${icon('plus')}<span>Neu</span></button>
          ${mode === 'track' ? html`<button type="button" class="chip" data-act="food-quick-entry">${icon('bolt')}<span>Schnell</span></button>
          <button type="button" class="chip" data-act="net-open">${icon('pot')}<span>Gericht</span></button>` : ''}
        </div>
        ${res.length ? html`<p class="section-label">${q ? 'Deine Lebensmittel' : 'Oft genutzt'}</p><div class="list flat">${res.map((f) => foodRow(f, 'food-pick'))}</div>`
          : html`<p class="muted">${q ? 'Nichts in deinen Lebensmitteln gefunden.' : 'Noch keine eigenen Lebensmittel. Scanne eine Verpackung, suche online oder lege eins an.'}</p>`}
        ${q.length >= 2 ? html`<div class="off-box" data-key="off-box">
          ${Off.state === 'idle' || Off.query !== q ? html`<button type="button" class="btn" data-act="off-search">${icon('search')}<span>„${q.slice(0, 30)}“ online suchen</span></button><p class="hint">${OFF_NOTICE}</p>` : ''}
          ${Off.state === 'loading' && Off.query === q ? html`<p class="muted" role="status">Suche bei Open Food Facts …</p>` : ''}
          ${Off.state === 'error' && Off.query === q ? html`<p class="error-text" role="status">${Off.error}</p>` : ''}
          ${Off.state === 'done' && Off.query === q ? (Off.results.length ? html`<p class="section-label">Open Food Facts · vor dem Speichern prüfen</p><div class="list flat">${Off.results.map((p, i) => html`<button type="button" class="row" data-key="off-${i}" data-act="off-pick" data-idx="${i}">
              <span class="row-main"><span class="row-title">${p.name}</span><span class="row-sub">${p.brand ? `${p.brand} · ` : ''}je 100 g: ${withUnit('carbs', p.per100.carbs)} KH · ${withUnit('kcal', p.per100.kcal)}</span></span>${icon('chev', 'chev')}</button>`)}</div>` : html`<p class="muted">Online nichts gefunden.</p>`) : ''}
        </div>` : ''}`;
    },
    onClose: () => { if (Off.ctrl) Off.ctrl.abort(); }
  });
}
function foodRow(f, act) {
  return html`<button type="button" class="row" data-key="fr-${f.id}" data-act="${act}" data-id="${f.id}">
    <span class="row-main"><span class="row-title">${f.name}${f.kind === 'recipe' ? html` <span class="tag">Gericht</span>` : ''}</span>
    <span class="row-sub">${f.brand ? `${f.brand} · ` : ''}je ${f.quick ? 'Portion' : '100 g'}: ${withUnit('carbs', f.per100.carbs)} KH · ${withUnit('kcal', f.per100.kcal)}</span></span>${icon('chev', 'chev')}</button>`;
}
const refreshSearch = debounce(() => refreshSheet('food-search'), 120);
Actions['food-q'] = (el) => { S.foodQuery = el.value.slice(0, 80); refreshSearch(); };
Actions['food-search'] = () => { closeSheetIf('quick'); openFoodSearch('track'); };
Actions['food-pick'] = (el) => {
  const f = S.nutriFoods.find((x) => x.id === el.dataset.id);
  if (!f) return;
  if (Pick.mode === 'pick') { closeSheetIf('food-search'); if (Pick.onPick) Pick.onPick(f); return; }
  openAmount({ food: f, date: Pick.date || ctxDate() });
};
Actions['off-search'] = async () => {
  const q = S.foodQuery.trim();
  if (q.length < 2) return;
  if (Off.ctrl) Off.ctrl.abort();
  const ctrl = new AbortController();
  Off = { state: 'loading', results: [], error: '', ctrl, query: q };
  refreshSheet('food-search');
  try {
    const list = await searchProducts(q, ctrl.signal);
    if (ctrl.signal.aborted) return;
    Off = { state: 'done', results: list.filter((p) => !(p.barcode && foodByBarcode(S.nutriFoods, p.barcode))), error: '', ctrl: null, query: q };
  } catch (e) {
    if (ctrl.signal.aborted && Off.ctrl !== ctrl) return;
    Off = { state: 'error', results: [], error: navigator.onLine ? 'Open Food Facts ist gerade nicht erreichbar.' : 'Keine Internetverbindung.', ctrl: null, query: q };
  }
  refreshSheet('food-search');
};
Actions['off-pick'] = (el) => {
  const p = Off.results[Number(el.dataset.idx)];
  if (p) openFoodEditor({ prefill: p, then: Pick.mode === 'pick' ? 'pick' : 'track' });
};

/* ---------- Scanner ---------- */
Actions['food-scan'] = () => {
  const mode = topSheet() && topSheet().id === 'food-search' ? Pick.mode : 'track';
  if (mode === 'track' && !(topSheet() && topSheet().id === 'food-search')) Pick = { mode: 'track', onPick: null, date: ctxDate() };
  openScanner((code) => handleBarcode(code));
};
Actions['scan-manual'] = () => { const err = submitManualCode(); if (err) toast(err); };

async function handleBarcode(code) {
  const clean = String(code).replace(/\D/g, '');
  const known = foodByBarcode(S.nutriFoods, clean);
  if (known) {
    if (Pick.mode === 'pick') { closeSheetIf('food-search'); if (Pick.onPick) Pick.onPick(known); }
    else openAmount({ food: known, date: Pick.date || ctxDate() });
    return;
  }
  const ctrl = new AbortController();
  let waitClosed = false;   // nicht an der Klasse „open“ ablesen: die kommt erst im nächsten Bild – eine schnelle Antwort wäre sonst verloren
  const wait = openSheet({ id: 'off-wait', title: 'Produkt wird gesucht …', body: () => html`<p role="status">Barcode <span class="num">${clean}</span> bei Open Food Facts.</p><p class="hint">${OFF_NOTICE}</p>`, onClose: () => { waitClosed = true; ctrl.abort(); } });
  const res = await fetchProduct(clean, ctrl.signal);
  if (res.aborted || waitClosed) return;
  closeSheet(wait);
  const then = Pick.mode === 'pick' ? 'pick' : 'track';
  if (res.ok) openFoodEditor({ prefill: res.prefill, then });
  else openFoodEditor({ prefill: { barcode: clean, per100: {}, portions: [] }, then, reason: res.reason });
}

/* ---------- Menge eintragen ---------- */
let Amt = null;   // { food?, entry?, date, unit: 'g'|portionId, amount }
function openAmount({ food = null, entry = null, date = ctxDate(), grams = null }) {
  const src = entry || food;
  const portions = entry ? (food ? food.portions : []) : food.portions;
  let unit = 'g';
  let amount = grams !== null ? numToInput(grams) : '';
  if (entry) {
    if (entry.quick) { unit = 'portion'; amount = numToInput(entry.portion ? entry.portion.count : 1); }
    else if (entry.portion) {
      const p = portions.find((x) => x.label === entry.portion.label && Math.abs(x.grams * entry.portion.count - entry.grams) < 0.6);
      if (p) { unit = p.id; amount = numToInput(entry.portion.count); } else amount = numToInput(entry.grams);
    } else amount = numToInput(entry.grams);
  } else if (food.quick) { unit = 'portion'; amount = '1'; }
  else if (grams === null && portions.length) { unit = portions[0].id; amount = '1'; }
  Amt = { food, entry, date: entry ? entry.date : date, unit, portions, time: entry ? entry.time : defaultTime(date), per100: { ...src.per100 }, quick: Boolean(src.quick) };
  Form.values = { amtUnit: unit };
  openSheet({
    id: 'amount',
    title: entry ? 'Eintrag bearbeiten' : src.name,
    body: () => amountBody(amount),
    foot: () => html`${entry ? html`<button type="button" class="btn" data-act="food-entry-delete" data-id="${entry.id}">${icon('trash')}<span>Löschen</span></button>` : html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button>`}
      <button type="button" class="btn primary" data-act="food-entry-save"><span>${entry ? 'Sichern' : 'Eintragen'}</span></button>`
  });
}
function amtGrams(amountStr) {
  const a = parseNum(amountStr);
  if (a === null || a <= 0) return null;
  if (Amt.quick) return 100 * a;                       // Schnell-Eintrag: 1 Portion = 100 Recheneinheiten
  if (Amt.unit === 'g') return a;
  const p = Amt.portions.find((x) => x.id === Amt.unit);
  return p ? p.grams * a : null;
}
function amountBody(initial) {
  const sheet = topSheet() && topSheet().id === 'amount' ? topSheet().el : null;
  const inp = sheet && sheet.querySelector('[name="amount"]');
  const amountStr = inp ? inp.value : initial;      // beim ersten Zeichnen gibt es das Feld noch nicht
  const grams = amtGrams(amountStr);
  const v = grams ? valuesFor(Amt.per100, grams) : null;
  const base = daySummary(Amt.date, Amt.entry ? Amt.entry.id : null);
  const g = base.goal;
  const after = (k) => base.totals[k] + (v && v[k] !== null ? v[k] : 0);
  const src = Amt.entry || Amt.food;
  const unitOpts = Amt.quick ? [] : [{ value: 'g', label: 'Gramm' }, ...Amt.portions.map((p) => ({ value: p.id, label: `${p.label} (${fmtNum(p.grams, 1)} g)` }))];
  return html`
    ${Amt.entry ? html`<p class="row-title" style="margin:0 0 6px">${src.name}</p>` : ''}
    ${src.brand ? html`<p class="muted" style="margin:0 0 8px">${src.brand}</p>` : ''}
    <p class="hint" style="margin-top:0">Je ${Amt.quick ? 'Portion' : '100 g'}: ${NUTRI_KEYS.map((k) => `${NUTRI_META[k].short} ${withUnit(k, Amt.per100[k])}`).join(' · ')}</p>
    ${unitOpts.length > 1 ? html`<div class="field"><span class="field-label">Einheit</span>${chipGroup('amtUnit', Amt.unit, unitOpts)}</div>` : ''}
    <div class="field-row">
      <div class="field"><label for="amt-v">${Amt.quick ? 'Portionen' : Amt.unit === 'g' ? 'Menge' : 'Anzahl'}</label><div class="input-unit big"><input class="input" id="amt-v" name="amount" inputmode="decimal" autocomplete="off" data-input="amount-live" value="${initial}" ${raw(Amt.entry ? '' : 'autofocus')}><span class="unit">${Amt.quick ? '×' : Amt.unit === 'g' ? 'g' : '×'}</span></div></div>
      <div class="field"><label for="amt-t">Uhrzeit</label><input class="input" id="amt-t" name="time" type="time" value="${Amt.time}"></div>
    </div>
    <div class="live-box" aria-live="polite" data-key="amt-live">
      ${v ? html`<p><strong>Diese Menge${Amt.quick || Amt.unit === 'g' ? '' : ` (${fmtNum(grams, 1)} g)`}:</strong> ${withUnit('carbs', v.carbs)} KH · ${withUnit('kcal', v.kcal)} · ${withUnit('protein', v.protein)} Eiweiß</p>
        <p><strong>Danach ${Amt.date === todayIso() ? 'heute' : `am ${fmtDate(Amt.date, 'numeric')}`}:</strong> ${fmtN('carbs', after('carbs'))} g KH${g && g.carbs ? ` von ${fmtN('carbs', g.carbs)} g` : ''} / ${fmtN('kcal', after('kcal'))} kcal${g && g.kcal ? ` von ${fmtN('kcal', g.kcal)}` : ''}</p>`
        : html`<p class="muted">Menge eingeben – die Summe für den Tag erscheint hier.</p>`}
    </div>
    <p class="error-text" data-error hidden></p>`;
}
Actions['amount-live'] = () => refreshSheet('amount');
Form.hooks.amtUnit = (value) => {
  if (!Amt) return;
  const prevGrams = amtGrams(fieldVal(topSheet().el, 'amount'));
  Amt.unit = value;
  const inp = topSheet().el.querySelector('[name="amount"]');
  const p = Amt.portions.find((x) => x.id === value);
  if (inp) inp.value = value === 'g' ? (prevGrams ? numToInput(r1(prevGrams)) : '100') : (prevGrams && p ? numToInput(Math.round((prevGrams / p.grams) * 100) / 100) : '1');
  refreshSheet('amount');
};
Actions['food-entry-save'] = async () => {
  if (!Amt) return;
  const el = topSheet().el;
  const grams = amtGrams(fieldVal(el, 'amount'));
  if (grams === null) return showFormError('Bitte eine Menge eingeben, z. B. 150 oder 1,5.');
  if (grams > ENTRY_MAX_GRAMS) return showFormError(`Höchstens ${fmtInt(ENTRY_MAX_GRAMS)} g je Eintrag – bei mehr bitte aufteilen.`);
  const time = TIME_RE.test(fieldVal(el, 'time')) ? fieldVal(el, 'time') : Amt.time;
  const src = Amt.entry || Amt.food;
  const count = parseNum(fieldVal(el, 'amount'));
  const portion = Amt.quick ? (count !== 1 ? { label: 'Portion', count } : undefined) : Amt.unit !== 'g' ? { label: Amt.portions.find((p) => p.id === Amt.unit).label, count } : undefined;
  const rec = normEntry({
    id: Amt.entry ? Amt.entry.id : uid('n'),
    date: Amt.date,
    time,
    createdAt: Amt.entry ? Amt.entry.createdAt : Date.now(),
    foodId: Amt.entry ? Amt.entry.foodId : Amt.food.id,
    name: src.name,
    brand: src.brand,
    kind: src.kind,
    quick: Amt.quick,
    grams,
    per100: Amt.per100,          // Kopie: spätere Änderungen am Lebensmittel ändern diesen Eintrag nicht
    portion
  });
  if (!rec) return showFormError('Der Eintrag ist unvollständig.');
  S.nutriLog = S.nutriLog.filter((e) => e.id !== rec.id).concat(rec);
  await saveLog();
  if (!Amt.entry && Amt.food && S.nutriFoods.some((f) => f.id === Amt.food.id)) {
    S.nutriFoods = S.nutriFoods.map((f) => (f.id === Amt.food.id ? { ...f, uses: (f.uses || 0) + 1, lastUsedAt: Date.now() } : f));
    await saveFoods();
  }
  counts();
  const wasEdit = Boolean(Amt.entry);
  Amt = null;
  closeAllSheets();
  render();
  haptic('success');
  toast(wasEdit ? 'Eintrag gesichert' : `${rec.name} eingetragen · ${withUnit('carbs', valuesFor(rec.per100, rec.grams).carbs)} KH`, { type: 'success' });
};
Actions['food-entry-edit'] = (el) => {
  const e = S.nutriLog.find((x) => x.id === el.dataset.id);
  if (!e) return;
  openAmount({ entry: e, food: S.nutriFoods.find((f) => f.id === e.foodId) || null });
};
Actions['food-entry-delete'] = async (el) => {
  const ok = await confirmDialog({ title: 'Eintrag löschen?', message: 'Der Eintrag wird aus dem Tagebuch entfernt.', ok: 'Löschen', danger: true });
  if (!ok) return;
  const removed = S.nutriLog.find((e) => e.id === el.dataset.id);
  S.nutriLog = S.nutriLog.filter((e) => e.id !== el.dataset.id);
  await saveLog();
  counts();
  closeAllSheets();
  render();
  S.lastRemovedEntry = removed || null;
  toast('Eintrag gelöscht', { action: { label: 'Rückgängig', act: 'food-entry-undo' }, duration: 5000 });
};
Actions['food-entry-undo'] = async () => {
  if (!S.lastRemovedEntry) return;
  S.nutriLog = S.nutriLog.concat(S.lastRemovedEntry);
  S.lastRemovedEntry = null;
  await saveLog();
  counts();
  render();
};

/* ---------- Lebensmittel anlegen / prüfen / bearbeiten ---------- */
let Ed = null;   // { foodId, prefill, then, reason, portions: [{id,label,grams}] }
function openFoodEditor({ prefill = {}, foodId = null, then = 'save', reason = '' }) {
  const base = foodId ? S.nutriFoods.find((f) => f.id === foodId) : null;
  const p = base || prefill;
  Ed = { foodId, then, reason, source: p.source || (base ? base.source : 'manual'), portions: (p.portions || []).map((x) => ({ id: x.id || uid('por'), label: x.label, grams: numToInput(x.grams) })), quick: Boolean(base && base.quick) };
  const per = p.per100 || {};
  openSheet({
    id: 'food-edit',
    title: base ? 'Lebensmittel bearbeiten' : Ed.source === 'off' ? 'Werte prüfen' : 'Neues Lebensmittel',
    body: () => html`
      ${Ed.source === 'off' && !base ? html`<div class="banner info" data-key="off-check">${icon('info')}<div class="banner-body"><p>Werte von Open Food Facts. Bitte mit der Verpackung vergleichen, bevor du sicherst. Leere Felder sind unbekannt.</p></div></div>` : ''}
      ${Ed.reason ? html`<div class="banner warn" data-key="off-reason">${icon('info')}<div class="banner-body"><p>${Ed.reason}</p></div></div>` : ''}
      <div class="field"><label for="fe-name">Name</label><input class="input" id="fe-name" name="name" maxlength="80" value="${p.name || ''}" ${raw(p.name ? '' : 'autofocus')}></div>
      <div class="field-row">
        <div class="field"><label for="fe-brand">Marke (optional)</label><input class="input" id="fe-brand" name="brand" maxlength="60" value="${p.brand || ''}"></div>
        <div class="field"><label for="fe-bc">Barcode (optional)</label><input class="input" id="fe-bc" name="barcode" inputmode="numeric" maxlength="20" value="${p.barcode || ''}"></div>
      </div>
      <p class="section-label">Nährwerte je ${Ed.quick ? 'Portion' : '100 g'} · leer = unbekannt</p>
      <div class="nutri-grid">${NUTRI_KEYS.map((k) => html`<div class="field"><label for="fe-${k}">${NUTRI_META[k].label}</label><div class="input-unit"><input class="input" id="fe-${k}" name="n-${k}" inputmode="decimal" autocomplete="off" value="${per[k] === null || per[k] === undefined ? '' : numToInput(per[k])}"><span class="unit">${unitOf(k)}</span></div></div>`)}</div>
      ${Ed.quick ? '' : html`<p class="section-label">Portionen (bis ${MAX_PORTIONS})</p>
      <div class="portion-list">${Ed.portions.map((x, i) => html`<div class="portion-row" data-key="por-${x.id}">
        <input class="input" name="pl-${x.id}" maxlength="40" value="${x.label}" aria-label="Name der Portion ${i + 1}" placeholder="z. B. Scheibe">
        <div class="input-unit"><input class="input" name="pg-${x.id}" inputmode="decimal" value="${x.grams}" aria-label="Gramm der Portion ${i + 1}"><span class="unit">g</span></div>
        <button type="button" class="icon-btn" data-act="portion-del" data-id="${x.id}" aria-label="Portion ${i + 1} entfernen">${icon('trash')}</button></div>`)}</div>
      ${Ed.portions.length < MAX_PORTIONS ? html`<button type="button" class="link" data-act="portion-add">${icon('plus')} Portion hinzufügen</button>` : ''}`}
      <p class="error-text" data-error hidden></p>`,
    foot: () => html`${base ? html`<button type="button" class="btn" data-act="food-delete" data-id="${base.id}">${icon('trash')}<span>Löschen</span></button>` : html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button>`}
      <button type="button" class="btn primary" data-act="food-save"><span>${Ed.then === 'track' ? 'Sichern & eintragen' : Ed.then === 'pick' ? 'Sichern & übernehmen' : 'Sichern'}</span></button>`
  });
}
function readPortions(el) {
  for (const x of Ed.portions) {
    const l = el.querySelector(`[name="pl-${x.id}"]`);
    const g = el.querySelector(`[name="pg-${x.id}"]`);
    if (l) x.label = l.value;
    if (g) x.grams = g.value;
  }
}
Actions['portion-add'] = () => { readPortions(topSheet().el); Ed.portions.push({ id: uid('por'), label: '', grams: '' }); refreshSheet('food-edit'); };
Actions['portion-del'] = (el) => { readPortions(topSheet().el); Ed.portions = Ed.portions.filter((x) => x.id !== el.dataset.id); refreshSheet('food-edit'); };
Actions['food-new'] = () => openFoodEditor({ prefill: { name: S.foodQuery.trim(), per100: {}, portions: [] }, then: Pick.mode === 'pick' ? 'pick' : topSheet() && topSheet().id === 'food-search' ? 'track' : 'save' });
Actions['food-save'] = async () => {
  const el = topSheet().el;
  readPortions(el);
  const name = fieldVal(el, 'name').trim();
  if (!name) return showFormError('Bitte einen Namen eintragen.');
  const raw0 = {};
  for (const k of NUTRI_KEYS) {
    const t = fieldVal(el, `n-${k}`).trim();
    if (!t) { raw0[k] = null; continue; }
    const v = parseNum(t);
    const max = Ed.quick ? (k === 'kcal' ? 9000 : 1000) : NUTRI_META[k].max;
    if (v === null || v < 0 || v > max) return showFormError(`${NUTRI_META[k].label}: bitte eine Zahl von 0 bis ${fmtInt(max)} je ${Ed.quick ? 'Portion' : '100 g'}.`);
    raw0[k] = v;
  }
  if (raw0.kcal === null && raw0.carbs === null) return showFormError('Bitte mindestens Kalorien oder Kohlenhydrate eintragen.');
  if (raw0.sugar !== null && raw0.carbs !== null && raw0.sugar > raw0.carbs) return showFormError('Zucker kann nicht mehr sein als die Kohlenhydrate.');
  const portions = [];
  for (const x of Ed.portions) {
    if (!x.label.trim() && !String(x.grams).trim()) continue;
    const g = parseNum(x.grams);
    if (!x.label.trim() || g === null || g <= 0 || g > RECIPE_MAX_GRAMS) return showFormError('Jede Portion braucht einen Namen und Gramm (z. B. „Scheibe“ 45 g).');
    portions.push({ id: x.id, label: x.label.trim(), grams: g });
  }
  const barcode = fieldVal(el, 'barcode').replace(/\D/g, '');
  const dup = barcode && S.nutriFoods.find((f) => f.barcode === barcode && f.id !== Ed.foodId);
  if (dup) return showFormError(`Dieser Barcode gehört schon zu „${dup.name}“.`);
  const old = Ed.foodId ? S.nutriFoods.find((f) => f.id === Ed.foodId) : null;
  const food = normFood({ ...(old || {}), id: old ? old.id : uid('food'), name, brand: fieldVal(el, 'brand'), barcode, per100: raw0, portions, source: old ? old.source : Ed.source, updatedAt: Date.now(), createdAt: old ? old.createdAt : Date.now() });
  S.nutriFoods = S.nutriFoods.filter((f) => f.id !== food.id).concat(food);
  await saveFoods();
  counts();
  const then = Ed.then;
  Ed = null;
  closeSheet();
  if (then === 'track') { closeSheetIf('food-search'); openAmount({ food, date: Pick.date || ctxDate() }); }
  else if (then === 'pick') { closeSheetIf('food-search'); if (Pick.onPick) Pick.onPick(food); }
  else { refreshSheet('foods'); toast(old ? 'Gesichert · frühere Einträge bleiben unverändert' : `„${food.name}“ gesichert`, { type: 'success' }); }
  render();
};
Actions['food-delete'] = async (el) => {
  const f = S.nutriFoods.find((x) => x.id === el.dataset.id);
  if (!f) return;
  const ok = await confirmDialog({ title: `„${f.name}“ löschen?`, message: 'Schon eingetragene Mahlzeiten bleiben erhalten.', ok: 'Löschen', danger: true });
  if (!ok) return;
  S.nutriFoods = S.nutriFoods.filter((x) => x.id !== f.id);
  await saveFoods();
  counts();
  closeSheet();
  refreshSheet('foods');
  render();
};

/* ---------- Eigene Lebensmittel ---------- */
Actions['food-library'] = () => {
  S.foodQuery = '';
  openSheet({
    id: 'foods',
    title: 'Meine Lebensmittel',
    body: () => {
      const list = searchFoods(S.nutriFoods, S.foodQuery, 500);
      return html`
        <div class="field"><label for="fl-q" class="sr-only">Suchen</label><div class="search-box">${icon('search')}<input class="input" id="fl-q" type="search" placeholder="Suchen" data-input="foods-q" value="${S.foodQuery}"></div></div>
        <div class="btn-row"><button type="button" class="btn" data-act="food-new">${icon('plus')}<span>Neu</span></button><button type="button" class="btn" data-act="net-open">${icon('pot')}<span>Gericht</span></button></div>
        ${list.length ? html`<div class="list flat" style="margin-top:12px">${list.map((f) => foodRow(f, 'food-open'))}</div>` : html`<p class="muted">Keine Lebensmittel${S.foodQuery ? ' gefunden' : ''}.</p>`}
        <p class="hint">${plural(S.nutriFoods.length, 'Lebensmittel', 'Lebensmittel')} gespeichert.</p>`;
    }
  });
};
const refreshFoods = debounce(() => refreshSheet('foods'), 120);
Actions['foods-q'] = (el) => { S.foodQuery = el.value.slice(0, 80); refreshFoods(); };
Actions['food-open'] = (el) => {
  const f = S.nutriFoods.find((x) => x.id === el.dataset.id);
  if (!f) return;
  Pick = { mode: 'track', onPick: null, date: ctxDate() };
  if (f.kind === 'recipe' && f.recipe) openNet({ food: f });
  else openFoodEditor({ foodId: f.id, then: 'save' });
};

/* ---------- Schnell eintragen ---------- */
Actions['food-quick-entry'] = () => {
  closeSheetIf('quick');
  const date = topSheet() && topSheet().id === 'food-search' ? Pick.date : ctxDate();
  openSheet({
    id: 'quick-entry',
    title: 'Schnell eintragen',
    body: () => html`
      <p class="hint" style="margin-top:0">Für Essen ohne gespeichertes Lebensmittel. Werte für die ganze Portion; leer = unbekannt.</p>
      <div class="field-row">
        <div class="field"><label for="qe-name">Bezeichnung</label><input class="input" id="qe-name" name="name" maxlength="80" placeholder="Schnell-Eintrag"></div>
        <div class="field"><label for="qe-time">Uhrzeit</label><input class="input" id="qe-time" name="time" type="time" value="${defaultTime(date)}"></div>
      </div>
      <div class="nutri-grid">${NUTRI_KEYS.map((k) => html`<div class="field"><label for="qe-${k}">${NUTRI_META[k].label}</label><div class="input-unit"><input class="input" id="qe-${k}" name="n-${k}" inputmode="decimal" ${raw(k === 'carbs' ? 'autofocus' : '')}><span class="unit">${unitOf(k)}</span></div></div>`)}</div>
      <p class="error-text" data-error hidden></p>`,
    foot: () => html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button><button type="button" class="btn primary" data-act="quick-entry-save" data-date="${date}"><span>Eintragen</span></button>`
  });
};
Actions['quick-entry-save'] = async (el) => {
  const sh = topSheet().el;
  const per = {};
  for (const k of NUTRI_KEYS) {
    const t = fieldVal(sh, `n-${k}`).trim();
    if (!t) { per[k] = null; continue; }
    const v = parseNum(t);
    if (v === null || v < 0 || v > (k === 'kcal' ? 9000 : 1000)) return showFormError(`${NUTRI_META[k].label}: bitte eine gültige Zahl.`);
    per[k] = v;
  }
  if (per.kcal === null && per.carbs === null) return showFormError('Bitte mindestens Kohlenhydrate oder Kalorien eintragen.');
  if (per.sugar !== null && per.carbs !== null && per.sugar > per.carbs) return showFormError('Zucker kann nicht mehr sein als die Kohlenhydrate.');
  const time = TIME_RE.test(fieldVal(sh, 'time')) ? fieldVal(sh, 'time') : nowTime();
  // Schnell-Eintrag: grams 100, per100 = Werte je Portion → grams ÷ 100 × Wert = Wert
  const rec = normEntry({ id: uid('n'), date: el.dataset.date, time, createdAt: Date.now(), name: fieldVal(sh, 'name').trim() || 'Schnell-Eintrag', grams: 100, quick: true, per100: per });
  S.nutriLog = S.nutriLog.concat(rec);
  await saveLog();
  counts();
  closeAllSheets();
  render();
  toast(`Eingetragen · ${withUnit('carbs', per.carbs)} KH`, { type: 'success' });
};

/* ---------- Vortag übernehmen ---------- */
Actions['food-copy-day'] = async () => {
  const to = S.foodDay;
  const from = addDays(to, -1);
  const src = dayEntries(from);
  if (!src.length) { toast(`Am ${fmtDate(from, 'numeric')} ist nichts eingetragen.`); return; }
  const sum = sumEntries(src);
  const ok = await confirmDialog({
    title: `${dayLabel(from)} übernehmen?`,
    message: `${plural(src.length, 'Eintrag', 'Einträge')} mit zusammen ${withUnit('carbs', sum.totals.carbs)} KH und ${withUnit('kcal', sum.totals.kcal)} werden zu ${dayLabel(to).toLowerCase() === 'heute' ? 'heute' : fmtDate(to, 'numeric')} kopiert – mit denselben Uhrzeiten.`,
    ok: 'Übernehmen'
  });
  if (!ok) return;
  const copies = copyEntries(src, to);
  S.nutriLog = S.nutriLog.concat(copies);
  await saveLog();
  counts();
  render();
  S.lastCopy = copies.map((c) => c.id);
  toast(`${plural(copies.length, 'Eintrag', 'Einträge')} übernommen`, { action: { label: 'Rückgängig', act: 'food-copy-undo' }, duration: 6000 });
};
Actions['food-copy-undo'] = async () => {
  if (!S.lastCopy) return;
  const ids = new Set(S.lastCopy);
  S.nutriLog = S.nutriLog.filter((e) => !ids.has(e.id));
  S.lastCopy = null;
  await saveLog();
  counts();
  render();
};

/* ---------- Mahlzeiten-Vorlagen ---------- */
Actions['food-templates'] = () => {
  const date = S.foodDay;
  openSheet({
    id: 'templates',
    title: 'Mahlzeiten-Vorlagen',
    body: () => html`
      ${S.nutriTemplates.length ? html`
        <div class="field"><label for="tpl-time">Eintragen um</label><input class="input" id="tpl-time" name="time" type="time" value="${defaultTime(date)}"></div>
        <div class="list flat">${S.nutriTemplates.map((t) => {
          const s = templateTotals(t);
          return html`<div class="row" data-key="tpl-${t.id}">
            <span class="row-main"><span class="row-title">${t.name}</span><span class="row-sub">${t.items.map((i) => i.name).join(', ')}</span><span class="row-sub num">${withUnit('carbs', s.totals.carbs)} KH · ${withUnit('kcal', s.totals.kcal)}</span></span>
            <button type="button" class="btn small" data-act="tpl-apply" data-id="${t.id}" data-date="${date}" aria-label="${t.name} eintragen"><span>Eintragen</span></button>
            <button type="button" class="icon-btn" data-act="tpl-delete" data-id="${t.id}" aria-label="Vorlage ${t.name} löschen">${icon('trash')}</button></div>`;
        })}</div>` : html`<p class="muted">Noch keine Vorlagen. Unter jeder Mahlzeit kannst du sie „Als Vorlage sichern“.</p>`}`
  });
};
Actions['tpl-apply'] = async (el) => {
  const t = S.nutriTemplates.find((x) => x.id === el.dataset.id);
  if (!t) return;
  const time = TIME_RE.test(fieldVal(topSheet().el, 'time')) ? fieldVal(topSheet().el, 'time') : nowTime();
  const copies = copyEntries(t.items, el.dataset.date, time);
  S.nutriLog = S.nutriLog.concat(copies);
  await saveLog();
  counts();
  closeAllSheets();
  render();
  toast(`„${t.name}“ eingetragen · ${withUnit('carbs', sumEntries(copies).totals.carbs)} KH`, { type: 'success' });
};
Actions['tpl-delete'] = async (el) => {
  const t = S.nutriTemplates.find((x) => x.id === el.dataset.id);
  if (!t) return;
  const ok = await confirmDialog({ title: `Vorlage „${t.name}“ löschen?`, message: 'Eingetragene Mahlzeiten bleiben erhalten.', ok: 'Löschen', danger: true });
  if (!ok) return;
  S.nutriTemplates = S.nutriTemplates.filter((x) => x.id !== t.id);
  await saveTemplates();
  counts();
  refreshSheet('templates');
};
Actions['tpl-from-meal'] = (el) => {
  const gr = groupByMeal(dayEntries(S.foodDay)).find((g) => g.id === el.dataset.meal);
  if (!gr) return;
  openSheet({
    id: 'tpl-name',
    title: 'Als Vorlage sichern',
    body: () => html`<p style="margin-top:0">${gr.entries.map((e) => e.name).join(', ')}</p>
      <div class="field"><label for="tn-name">Name der Vorlage</label><input class="input" id="tn-name" name="name" maxlength="60" value="${gr.name}" autofocus></div>
      <p class="error-text" data-error hidden></p>`,
    foot: () => html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button><button type="button" class="btn primary" data-act="tpl-save" data-meal="${gr.id}"><span>Sichern</span></button>`
  });
};
Actions['tpl-save'] = async (el) => {
  const name = fieldVal(topSheet().el, 'name').trim();
  if (!name) return showFormError('Bitte einen Namen eingeben.');
  const gr = groupByMeal(dayEntries(S.foodDay)).find((g) => g.id === el.dataset.meal);
  const tpl = gr && templateFromEntries(name, gr.entries);
  if (!tpl) return;
  S.nutriTemplates = S.nutriTemplates.concat(normTemplate(tpl));
  await saveTemplates();
  counts();
  closeAllSheets();
  toast(`Vorlage „${name}“ gesichert`, { type: 'success' });
};

/* ---------- Netto-Analyse ---------- */
let Net = null;   // { foodId, name, items: [{key,name,foodId,per100,grams}], net, netTouched, draft }
const netDraftSoon = debounce(() => { if (Net && Net.draft) saveNetDraft({ name: Net.name, items: Net.items, net: Net.net, netTouched: Net.netTouched, savedAt: Date.now() }); }, 400);

function openNet({ food = null } = {}) {
  closeSheetIf('food-search');
  const d = !food && draftsObj().netAnalysis;
  Net = food && food.recipe ? {
    foodId: food.id, draft: false, name: food.name,
    items: food.recipe.items.map((it) => ({ key: uid('it'), name: it.name, foodId: it.foodId, per100: { ...it.per100 }, grams: numToInput(it.grams) })),
    net: numToInput(food.recipe.netWeight), netTouched: Math.abs(food.recipe.netWeight - food.recipe.items.reduce((n, it) => n + it.grams, 0)) > 0.05
  } : d && Array.isArray(d.items) ? {
    foodId: null, draft: true, resumed: true, name: String(d.name || ''), items: d.items.map((it) => ({ key: it.key || uid('it'), name: String(it.name || 'Zutat'), foodId: it.foodId || '', per100: normPer100(it.per100), grams: String(it.grams || '') })), net: String(d.net || ''), netTouched: d.netTouched === true
  } : { foodId: null, draft: true, name: '', items: [], net: '', netTouched: false };
  openSheet({
    id: 'net',
    title: food ? 'Gericht bearbeiten' : 'Netto-Analyse',
    body: netBody,
    foot: () => html`<button type="button" class="btn" data-act="net-save" data-then="save"><span>Sichern</span></button><button type="button" class="btn primary" data-act="net-save" data-then="track"><span>Sichern & eintragen</span></button>`,
    onClose: () => { if (Net && Net.draft && !Net.done) saveNetDraft({ name: Net.name, items: Net.items, net: Net.net, netTouched: Net.netTouched, savedAt: Date.now() }); }
  });
}
function netBody() {
  const c = netCalc(Net.items, Net.net, Net.netTouched);
  const loss = Net.netTouched && c.gross > 0 && c.net > 0 ? (1 - c.net / c.gross) * 100 : 0;
  return html`
    <p class="hint" style="margin-top:0">Zutaten mit Rohgewicht eintragen, am Ende das Gewicht des fertigen Gerichts – daraus werden die Werte je 100 g.</p>
    ${Net.resumed ? html`<p class="hint" data-key="net-resumed">${icon('clock')} Angefangenes Gericht fortgesetzt · <button type="button" class="link" data-act="net-discard">Entwurf verwerfen</button></p>` : ''}
    <div class="field"><label for="net-name">Name des Gerichts</label><input class="input" id="net-name" name="name" maxlength="80" data-input="net-name" value="${Net.name}" placeholder="z. B. Linsencurry"></div>
    <p class="section-label">Zutaten (roh)</p>
    <div class="list flat">${Net.items.map((it) => {
      const v = valuesFor(it.per100, parseNum(it.grams) || 0);
      return html`<div class="row net-item" data-key="${it.key}">
        <span class="row-main"><span class="row-title">${it.name}</span><span class="row-sub num">${withUnit('carbs', v.carbs)} KH · ${withUnit('kcal', v.kcal)}</span></span>
        <div class="input-unit net-g"><input class="input" name="g-${it.key}" inputmode="decimal" data-input="net-grams" data-key-item="${it.key}" value="${it.grams}" aria-label="Rohgewicht ${it.name} in Gramm"><span class="unit">g</span></div>
        <button type="button" class="icon-btn" data-act="net-remove" data-key-item="${it.key}" aria-label="${it.name} entfernen">${icon('trash')}</button></div>`;
    })}</div>
    <button type="button" class="btn" data-act="net-add" style="margin-top:8px">${icon('plus')}<span>Zutat hinzufügen</span></button>
    <div class="field-row" style="margin-top:14px">
      <div class="field"><span class="field-label">Brutto (Summe)</span><p class="kv-value num" style="margin:6px 0 0">${fmtNum(r1(c.gross), 1)} g</p></div>
      <div class="field"><label for="net-net">Gewicht fertig</label><div class="input-unit"><input class="input" id="net-net" name="net" inputmode="decimal" data-input="net-net" value="${Net.netTouched ? Net.net : (c.gross ? numToInput(r1(c.gross)) : '')}"><span class="unit">g</span></div></div>
    </div>
    <p class="hint">${Net.netTouched ? html`${loss > 0.05 ? `Kochverlust ${fmtNum(r1(loss), 1)} %. ` : loss < -0.05 ? `Zunahme ${fmtNum(r1(-loss), 1)} % (z. B. Wasser). ` : ''}<button type="button" class="link" data-act="net-reset">Brutto übernehmen</button>` : 'Entspricht dem Brutto – ändern, wenn beim Kochen Wasser verdampft oder Reste bleiben.'}</p>
    <div class="live-box" data-key="net-result" aria-live="polite"><p><strong>Je 100 g fertiges Gericht:</strong> ${NUTRI_KEYS.map((k) => `${NUTRI_META[k].short} ${withUnit(k, c.per100[k])}`).join(' · ')}</p>
      <p class="small muted">Ganzes Gericht: ${withUnit('carbs', c.missing.carbs ? null : c.tot.carbs)} KH · ${withUnit('kcal', c.missing.kcal ? null : c.tot.kcal)}</p></div>
    <p class="error-text" data-error hidden></p>`;
}
const refreshNet = () => refreshSheet('net');
Actions['net-open'] = () => { closeSheetIf('quick'); Pick = { mode: 'track', onPick: null, date: ctxDate() }; openNet(); };
Actions['net-name'] = (el) => { Net.name = el.value.slice(0, 80); netDraftSoon(); };
Actions['net-grams'] = (el) => { const it = Net.items.find((x) => x.key === el.dataset.keyItem); if (it) it.grams = el.value; refreshNet(); netDraftSoon(); };
Actions['net-net'] = (el) => { Net.net = el.value; Net.netTouched = true; refreshNet(); netDraftSoon(); };
Actions['net-reset'] = () => { Net.net = ''; Net.netTouched = false; const i = topSheet().el.querySelector('[name="net"]'); if (i) i.value = ''; refreshNet(); netDraftSoon(); };
Actions['net-remove'] = (el) => { Net.items = Net.items.filter((x) => x.key !== el.dataset.keyItem); refreshNet(); netDraftSoon(); };
Actions['net-add'] = () => {
  const date = Pick.date;
  openFoodSearch('pick', (f) => {
    if (!Net) return;
    Net.items.push({ key: uid('it'), name: f.name, foodId: f.id, per100: { ...f.per100 }, grams: '' });
    refreshNet();
    netDraftSoon();
    const last = Net.items[Net.items.length - 1];
    setTimeout(() => topSheet() && topSheet().el.querySelector(`[name="g-${last.key}"]`)?.focus(), 380);
  }, date);
};
Actions['net-discard'] = async () => {
  await saveNetDraft(null);
  Net = { foodId: null, draft: true, name: '', items: [], net: '', netTouched: false };
  const n = topSheet().el.querySelector('[name="name"]');
  if (n) n.value = '';
  refreshNet();
  toast('Entwurf verworfen');
};
Actions['net-save'] = async (el) => {
  const name = Net.name.trim() || fieldVal(topSheet().el, 'name').trim();
  if (!name) return showFormError('Bitte einen Namen eintragen.');
  if (!Net.items.length) return showFormError('Bitte mindestens eine Zutat hinzufügen.');
  const bad = Net.items.find((it) => { const g = parseNum(it.grams); return g === null || g <= 0 || g > RECIPE_MAX_GRAMS; });
  if (bad) return showFormError(`Bitte das Rohgewicht von „${bad.name}“ eintragen.`);
  const c = netCalc(Net.items, Net.net, Net.netTouched);
  if (!(c.net > 0)) return showFormError('Bitte das Gewicht des fertigen Gerichts eintragen.');
  const over = NUTRI_KEYS.find((k) => c.per100[k] !== null && c.per100[k] > NUTRI_META[k].max + 0.05);
  if (over) return showFormError(`Das fertige Gewicht passt nicht zu den Zutaten (${withUnit(over, c.per100[over])} ${NUTRI_META[over].label} je 100 g). Bitte prüfen.`);
  const old = Net.foodId ? S.nutriFoods.find((f) => f.id === Net.foodId) : null;
  const net = r1(c.net);
  const food = normFood({
    ...(old || {}), id: old ? old.id : uid('food'), kind: 'recipe', source: 'recipe', name, per100: c.per100,
    portions: [{ id: uid('por'), label: 'Ganzes Gericht', grams: net }, ...(old ? old.portions.filter((p) => p.label !== 'Ganzes Gericht') : [])],
    recipe: { items: Net.items.map((it) => ({ name: it.name, foodId: it.foodId, grams: parseNum(it.grams), per100: it.per100 })), netWeight: net },
    createdAt: old ? old.createdAt : Date.now(), updatedAt: Date.now()
  });
  S.nutriFoods = S.nutriFoods.filter((f) => f.id !== food.id).concat(food);
  await saveFoods();
  if (Net.draft) await saveNetDraft(null);
  Net.done = true;
  Net = null;
  counts();
  closeAllSheets();
  render();
  if (el.dataset.then === 'track') openAmount({ food, date: Pick.date || ctxDate(), grams: null });
  else toast(old ? 'Gericht gesichert · frühere Einträge bleiben unverändert' : `„${food.name}“ gesichert`, { type: 'success' });
};

/* ---------- Restbudget ---------- */
Actions['food-match'] = () => {
  const date = S.foodDay;
  openSheet({
    id: 'match',
    title: 'Was noch ins Tagesziel passt',
    body: () => {
      const sum = daySummary(date);
      if (!sum.goal) return html`<p style="margin-top:0">Dafür brauchst du Tagesziele (mindestens Kalorien oder Kohlenhydrate).</p><button type="button" class="btn primary" data-act="food-goals">${icon('target')}<span>Ziele eintragen</span></button>`;
      const rem = remainingOf(sum, sum.goal);
      const list = matchRemaining({ remaining: rem, foods: S.nutriFoods });
      return html`
        <p style="margin-top:0">Noch offen ${dayLabel(date) === 'Heute' ? 'heute' : `am ${fmtDate(date, 'numeric')}`}: ${GOAL_KEYS.filter((k) => rem[k] !== null && ['kcal', 'carbs', 'protein'].includes(k)).map((k) => `${NUTRI_META[k].short} ${rem[k] > 0 ? withUnit(k, rem[k]) : '0'}`).join(' · ') || '–'}</p>
        ${list.length ? html`<div class="list flat">${list.map((m) => html`<div class="row" data-key="m-${m.food.id}">
          <span class="row-main"><span class="row-title">${m.food.name}</span><span class="row-sub num">${m.portion ? `${m.portion.label} · ` : ''}${fmtNum(m.grams, 1)} g → ${withUnit('carbs', m.values.carbs)} KH · ${withUnit('kcal', m.values.kcal)} · ${withUnit('protein', m.values.protein)} Eiweiß</span></span>
          <button type="button" class="btn small" data-act="match-take" data-id="${m.food.id}" data-grams="${m.grams}" aria-label="${m.food.name} eintragen"><span>Eintragen</span></button></div>`)}</div>`
          : html`<p class="muted">Keins deiner Lebensmittel passt gerade in das offene Budget – oder das Tagesziel ist schon erreicht.</p>`}
        <p class="hint">Rein rechnerisch aus deinen eigenen Lebensmitteln: Menge so, dass weder offene Kalorien noch offene Kohlenhydrate überschritten werden. Keine Empfehlung.</p>`;
    }
  });
};
Actions['match-take'] = (el) => {
  const f = S.nutriFoods.find((x) => x.id === el.dataset.id);
  if (!f) return;
  closeSheet();
  openAmount({ food: f, date: S.foodDay, grams: Number(el.dataset.grams) });
};

/* ---------- Ziele ---------- */
Actions['food-goals'] = () => {
  closeSheetIf('match');
  const date = S.foodDay;
  const cur = goalFor(S.nutriGoals, date, false);
  const raw0 = cur ? S.nutriGoals.filter((g) => g.from <= date).slice(-1)[0] : null;
  Form.values = { trainOn: raw0 && raw0.trainOn ? 'yes' : 'no' };
  const val = (v) => (v === null || v === undefined ? '' : numToInput(v));
  openSheet({
    id: 'goals',
    title: 'Ernährungsziele',
    body: () => html`
      <p class="hint" style="margin-top:0">Deine eigenen Tagesziele – stimme sie bei Bedarf mit deinem Arzt oder einer Ernährungsberatung ab. Leere Felder = kein Ziel.</p>
      <div class="field"><label for="go-from">Gültig ab</label><input class="input" id="go-from" name="from" type="date" value="${raw0 && raw0.from === date ? raw0.from : date}"></div>
      <p class="section-label">Ruhetag${Form.values.trainOn === 'yes' ? '' : ' und Trainingstag'}</p>
      <div class="nutri-grid">${GOAL_KEYS.map((k) => html`<div class="field"><label for="go-${k}">${NUTRI_META[k].label}</label><div class="input-unit"><input class="input" id="go-${k}" name="r-${k}" inputmode="${k === 'kcal' ? 'numeric' : 'decimal'}" value="${val(raw0 && raw0[k])}"><span class="unit">${unitOf(k)}</span></div></div>`)}</div>
      <div class="field" style="margin-top:12px"><span class="field-label">Eigene Ziele an Trainingstagen?</span>${chipGroup('trainOn', Form.values.trainOn, [{ value: 'no', label: 'Nein' }, { value: 'yes', label: 'Ja' }])}</div>
      <div ${raw(Form.values.trainOn === 'yes' ? '' : 'hidden')} data-key="go-train">
        <p class="section-label">Trainingstag · leer = wie Ruhetag</p>
        <div class="nutri-grid">${GOAL_KEYS.map((k) => html`<div class="field"><label for="gt-${k}">${NUTRI_META[k].label}</label><div class="input-unit"><input class="input" id="gt-${k}" name="t-${k}" inputmode="${k === 'kcal' ? 'numeric' : 'decimal'}" value="${val(raw0 && raw0.train[k])}"><span class="unit">${unitOf(k)}</span></div></div>`)}</div>
      </div>
      ${S.nutriGoals.length ? html`<p class="section-label">Bisherige Ziele</p><div class="list flat">${S.nutriGoals.slice().reverse().map((g) => html`<div class="row" data-key="goal-${g.from}">
        <span class="row-main"><span class="row-title">ab ${fmtDate(g.from, 'numeric')}</span><span class="row-sub num">${GOAL_KEYS.filter((k) => g[k] !== null).map((k) => `${NUTRI_META[k].short} ${withUnit(k, g[k])}`).join(' · ') || '–'}${g.trainOn ? ' · eigene Trainingstag-Ziele' : ''}</span></span>
        <button type="button" class="icon-btn" data-act="goal-delete" data-from="${g.from}" aria-label="Ziel ab ${fmtDate(g.from, 'numeric')} löschen">${icon('trash')}</button></div>`)}</div>` : ''}
      <p class="error-text" data-error hidden></p>`,
    foot: () => html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button><button type="button" class="btn primary" data-act="goals-save"><span>Sichern</span></button>`
  });
};
Form.hooks.trainOn = () => refreshSheet('goals');
Actions['goals-save'] = async () => {
  const el = topSheet().el;
  const from = fieldVal(el, 'from');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from)) return showFormError('Bitte ein Datum wählen.');
  const g = { from, train: {}, trainOn: Form.values.trainOn === 'yes' };
  for (const k of GOAL_KEYS) {
    for (const [pre, target] of [['r', g], ['t', g.train]]) {
      const t = fieldVal(el, `${pre}-${k}`).trim();
      if (!t) { target[k] = null; continue; }
      target[k] = t;
    }
  }
  const list = normGoalList(S.nutriGoals.filter((x) => x.from !== from).concat(g));
  const saved = list.find((x) => x.from === from);
  if (GOAL_KEYS.every((k) => saved[k] === null) && !(saved.trainOn && GOAL_KEYS.some((k) => saved.train[k] !== null))) return showFormError('Bitte mindestens ein Ziel eintragen.');
  S.nutriGoals = list;
  await saveGoals();
  closeAllSheets();
  render();
  toast('Ziele gesichert', { type: 'success' });
};
Actions['goal-delete'] = async (el) => {
  S.nutriGoals = S.nutriGoals.filter((g) => g.from !== el.dataset.from);
  await saveGoals();
  refreshSheet('goals');
  render();
};

export { openFoodSearch };
