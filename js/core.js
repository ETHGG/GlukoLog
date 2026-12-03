/* ==========================================================================
   GlukoLog · Gemeinsamer Kern: Zustand, Aktionen-Tabelle, Formular-Hilfen.
   app.js und die Bereichs-Module (Ernährung, Training, Körper …) teilen sich das.
   ========================================================================== */

import { html, raw, icon, cls, todayIso, addDays, fmtDate, haptic, pad2, fmtTime } from './utils.js';
import { HYPO_PLAN_HINT } from './constants.js';
import { fmtGlucose, classify } from './glucose.js';
import { Storage } from './storage.js';
import { normSettings } from './settings.js';
import { topSheet, closeSheet, toast } from './ui.js';

/* ---------- Zustand ---------- */
export const S = {
  ready: false,
  tab: 'today',
  sub: null,              // Unterseite im Tab „Mehr“: 'settings' | 'data'
  settings: normSettings(null),
  lastBackupAt: null,
  seenChangelog: null,
  snapshot: null,         // { takenAt, fromBuild, toBuild, counts }
  counts: {},
  updateReady: false,
  swReg: null,
  importPreview: null,    // Ergebnis von parseBackup, solange das Lade-Sheet offen ist
  day: todayIso(),        // angezeigter Tag auf „Heute“
  kpiDays: 14,            // Zeitraum der Kennzahlen
  showAllValues: false,
  glucose: [],            // alle Blutzuckerwerte, nach Zeit sortiert
  vitals: [],
  medlog: [],
  daily: new Map(),
  sessions: [],
  nutriLog: [],
  labValues: [],
  hasDemo: false,
  csv: null,              // Zustand des CSV-Imports
  nutriFoods: [],
  nutriGoals: [],
  nutriTemplates: [],
  foodDay: todayIso(),    // angezeigter Tag im Tab „Ernährung“
  foodQuery: '',
  netDraft: null,
  drafts: null,           // Meta „drafts“ (Netto-Analyse, Trainings-Entwürfe)
  bodyWeights: [],
  exercises: [],
  machines: [],
  splits: [],
  volumeTargets: {},
  workoutDrafts: {},
  draft: null,            // offener Trainingstag
  trainingDay: null,
  hmRange: 'week',
  hmSel: null,
  medications: [],
  weightGoals: null,      // meta „weightGoals“ (null: noch keine – dann aus dem Steckbrief)
  medDay: null,           // angezeigter Tag der Medikamente (null = heute)
  hi: null,               // Zustand des Apple-Health-Imports
  bwShowAll: false,
  bpShowAll: false,
  wgEdit: null,
  medEditTimes: null,
  statsArea: 'glucose',   // Statistik: 'glucose' | 'training' | 'nutrition' | 'body' | 'health'
  statsDays: 30,          // Zeitraum der Bereiche Ernährung, Körper, Gesundheit
  corrA: 'glucoseMean',
  corrB: 'carbs',
  corrLag: false,
  reportDays: null,       // Arztbericht: null = Vorgabe aus den Einstellungen
  progressKey: null
};
/** data-act → Funktion(el, event). Jedes Modul trägt seine Aktionen hier ein. */
export const Actions = {};

/* ---------- Zeichnen: app.js meldet die Hauptansicht an ---------- */
let renderer = () => {};
export const setRenderer = (fn) => { renderer = fn; };
export const render = () => renderer();


export const pageHead = (title, sub = '') => html`<h1 class="page-title">${title}</h1>${sub ? html`<p class="page-sub">${sub}</p>` : html`<div style="height:12px"></div>`}`;

export function closeSheetIf(id) { const t = topSheet(); if (t && t.id === id) closeSheet(t); }

/* ---------- Tageswerte (Wasser, Stimmung) ---------- */
export async function updateDaily(date, patchObj) {
  const cur = S.daily.get(date) || { date };
  const next = { ...cur, ...patchObj };
  await Storage.put('daily', next);
  S.daily.set(date, next);
  return next;
}

export const nowTime = () => { const d = new Date(); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };

export const dayLabel = (iso) => (iso === todayIso() ? 'Heute' : iso === addDays(todayIso(), -1) ? 'Gestern' : fmtDate(iso, 'day'));

export function navRow({ act, iconName, title, sub = '', value = '', data = {}, color = null, danger = false }) {
  const attrs = Object.entries(data).map(([k, v]) => raw(` data-${k}="${String(v).replace(/"/g, '&quot;')}"`));
  return html`<button type="button" class="${cls('row', danger && 'danger')}" data-act="${act}"${attrs}>
    <span class="row-icon" ${color ? raw(`style="background:${color}"`) : ''}>${icon(iconName)}</span>
    <span class="row-main"><span class="row-title">${title}</span>${sub ? html`<span class="row-sub">${sub}</span>` : ''}</span>
    ${value ? html`<span class="row-value">${value}</span>` : ''}
    ${icon('chev', 'chev')}
  </button>`;
}

/* ---------- Formular-Hilfen ---------- */
export const fieldVal = (sheetEl, name) => {
  const el = sheetEl.querySelector(`[name="${name}"]`);
  return el ? el.value : '';
};
export const chipGroup = (name, value, options) => html`<div class="chips" role="group">${options.map((o) => html`<button type="button" class="chip" data-act="pick" data-name="${name}" data-value="${o.value}" aria-pressed="${String(String(value) === String(o.value))}">${o.label}</button>`)}</div>`;

/** Einfacher Formular-Zustand für Sheets: Auswahl-Chips setzen Werte, Textfelder bleiben im DOM. */
export const Form = { values: {}, hooks: {} };
Actions.pick = (el) => {
  Form.values[el.dataset.name] = el.dataset.value;
  for (const b of el.parentElement.querySelectorAll('[data-act="pick"]')) b.setAttribute('aria-pressed', String(b === el));
  haptic();
  const hook = Form.hooks[el.dataset.name];
  if (hook) hook(el.dataset.value, el);
};

export function showFormError(msg) {
  const el = topSheet()?.el.querySelector('[data-error]');
  if (!el) { toast(msg); return; }
  el.textContent = msg;
  el.hidden = false;
  haptic('warn');
}

/* ---------- Blutzucker-Bausteine (Heute, Training) ---------- */
/** Ruhiger Hinweis unter der Unterzucker-Grenze – zeigt nur dein eigenes Vorgehen. */
export function hypoBanner(reading) {
  const st = S.settings;
  if (!reading || reading.mgdl >= st.hypoLimit) return '';
  return html`<section class="banner calm" data-key="hypo-banner" role="status">${icon('alert')}<div class="banner-body">
    <p class="banner-title">Wert unter deiner Unterzucker-Grenze (${fmtGlucose(st.hypoLimit, st.glucoseUnit, true)})</p>
    <p>${fmtGlucose(reading.mgdl, st.glucoseUnit, true)} um ${fmtTime(reading.ts)} Uhr.</p>
    ${st.hypoPlan ? html`<p class="hypo-plan"><strong>Dein Vorgehen:</strong> ${st.hypoPlan}</p>` : html`<p>${HYPO_PLAN_HINT} <button type="button" class="link" data-act="open-hypo-plan">Jetzt eintragen</button></p>`}
  </div></section>`;
}

export function zoneBadge(mgdl) {
  const c = classify(mgdl, S.settings);
  return html`<span class="zone zone-${c.zone}"><span aria-hidden="true">${c.symbol}</span> ${c.label}</span>`;
}

/** Erklärungen hinter den Info-Knöpfen: Formel und Quelle. Module tragen ihre Einträge hier ein. */
export const INFO = {};
