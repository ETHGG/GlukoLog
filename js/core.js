/* ==========================================================================
   GlukoLog · Gemeinsamer Kern: Zustand, Aktionen-Tabelle, Formular-Hilfen.
   app.js und die Bereichs-Module (Ernährung, Training, Körper …) teilen sich das.
   ========================================================================== */

import { html, raw, icon, cls, todayIso, addDays, fmtDate, haptic, pad2 } from './utils.js';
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
  netDraft: null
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
