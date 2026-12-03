/* ==========================================================================
   GlukoLog · App (Zustand, Ansichten, Aktionen)
   Rendering: html`` (maskiert) + patch() (DOM-Abgleich mit data-key, Fokus bleibt).
   Ereignisse: Delegation data-act → Actions[…].
   ========================================================================== */

import {
  APP_VERSION, APP_BUILD, MODULES, ACCENTS, APPEARANCES, THEME_KEY, SOURCE_LABEL, HYPO_PLAN_HINT, NOT_MEDICAL,
  CHANGELOG, STORE_LABELS, RECORD_STORES, LIMITS, DAY_MS
} from './constants.js';
import {
  $, html, raw, icon, patch, cls, todayIso, fmtDate, fmtNum, fmtInt, parseNum, parseIntDe, numToInput, plural, haptic
} from './utils.js';
import { Storage } from './storage.js';
import { normSettings, currentAge, moduleOn } from './settings.js';
import { buildBackup, parseBackup, mergeData, countData } from './backup.js';
import { fmtGlucose, glucoseToInput, fromUnit, unitLabel } from './glucose.js';
import {
  openSheet, closeSheet, closeAllSheets, refreshSheet, topSheet, confirmDialog, toast,
  makeFile, canShareFile, shareFile, downloadBlob, readFileText, infoButton, switchHtml
} from './ui.js';

/* ---------- Zustand ---------- */
const S = {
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
  importPreview: null     // Ergebnis von parseBackup, solange das Lade-Sheet offen ist
};
const Actions = {};

/* ---------- Farbschema ---------- */
function applyTheme() {
  const r = document.documentElement;
  const { appearance, accent } = S.settings;
  if (appearance === 'light' || appearance === 'dark') r.setAttribute('data-theme', appearance); else r.removeAttribute('data-theme');
  r.setAttribute('data-accent', accent);
  try { localStorage.setItem(THEME_KEY, JSON.stringify({ appearance, accent })); } catch (_) { /* privat */ }
}

/* ---------- Laden ---------- */
async function loadAll() {
  const meta = await Storage.getAllMeta();
  S.settings = normSettings(meta.settings);
  S.lastBackupAt = meta.lastBackupAt || null;
  S.seenChangelog = meta.seenChangelog || null;
  S.snapshot = meta.preUpdateSnapshot ? snapshotInfo(meta.preUpdateSnapshot) : null;
  if (!meta.settings) await Storage.setMeta('settings', S.settings);
  await refreshCounts(meta);
  return meta;
}

async function refreshCounts(meta = null) {
  const m = meta || await Storage.getAllMeta();
  const c = {};
  for (const s of RECORD_STORES) c[s] = await Storage.count(s);
  for (const k of ['nutriFoods', 'nutriLog', 'bodyWeights', 'medications', 'labValues', 'nutriTemplates']) c[k] = Array.isArray(m[k]) ? m[k].length : 0;
  S.counts = c;
}
const totalRecords = () => Object.values(S.counts).reduce((a, b) => a + (b || 0), 0);

function snapshotInfo(snap) {
  if (!snap || !snap.payload) return null;
  return { takenAt: snap.takenAt, fromBuild: snap.fromBuild || '?', toBuild: snap.toBuild || '?', counts: countData(snap.payload.data || {}) };
}

async function saveSettings(next) {
  S.settings = normSettings(next);
  applyTheme();
  await Storage.setMeta('settings', S.settings);
  render();
}

/* ---------- Schnappschuss (vor Updates und vor dem Einspielen) ---------- */
async function takeSnapshot(reason, toBuild = APP_BUILD) {
  const dump = await Storage.dumpAll();
  const payload = buildBackup(dump);
  const hasData = Object.keys(countData(payload.data)).some((k) => k !== 'settings');
  if (!hasData && reason !== 'import') return null;
  const snap = { takenAt: Date.now(), reason, fromBuild: dump.meta.appBuild || APP_BUILD, toBuild, payload };
  await Storage.setMeta('preUpdateSnapshot', snap);
  S.snapshot = snapshotInfo(snap);
  return snap;
}

/* ---------- Kopfzeile & Tabs ---------- */
const TAB_TITLES = { today: 'Heute', food: 'Ernährung', training: 'Training', stats: 'Statistik', more: 'Mehr' };
const SUB_TITLES = { settings: 'Einstellungen', data: 'Daten & Backup' };

function renderTopbar() {
  const title = S.sub ? SUB_TITLES[S.sub] : TAB_TITLES[S.tab];
  patch($('#topbar'), html`
    ${S.sub ? html`<button type="button" class="icon-btn glass" data-act="back" aria-label="Zurück zu Mehr">${icon('back')}<span>Mehr</span></button>` : ''}
    <span class="spacer"></span>
    <span class="topbar-title" aria-hidden="true">${title}</span>
    <span class="spacer"></span>
    ${S.sub ? html`<span style="width:44px"></span>` : ''}`);
  for (const b of document.querySelectorAll('#tabbar .tab')) {
    if (b.dataset.tab === S.tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
}

function render() {
  if (!S.ready) return;
  renderTopbar();
  const view = $('#view');
  let out;
  if (S.tab === 'more' && S.sub === 'settings') out = viewSettings();
  else if (S.tab === 'more' && S.sub === 'data') out = viewData();
  else if (S.tab === 'today') out = viewToday();
  else if (S.tab === 'food') out = viewPlaceholder('food');
  else if (S.tab === 'training') out = viewPlaceholder('training');
  else if (S.tab === 'stats') out = viewPlaceholder('stats');
  else out = viewMore();
  patch(view, out);
}

/* ---------- Gemeinsame Teile ---------- */
const pageHead = (title, sub = '') => html`<h1 class="page-title">${title}</h1>${sub ? html`<p class="page-sub">${sub}</p>` : html`<div style="height:12px"></div>`}`;

function updateBanner() {
  if (!S.updateReady) return '';
  return html`<div class="banner info" data-key="update-banner">${icon('sparkle')}<div class="banner-body"><p class="banner-title">Neue Version bereit</p><p>Vor dem Neustart sichert GlukoLog automatisch einen Schnappschuss deiner Daten.</p><div style="margin-top:10px"><button type="button" class="btn primary" data-act="apply-update"><span>Neu starten</span></button></div></div></div>`;
}

function backupReminder() {
  if (totalRecords() === 0) return '';
  const age = S.lastBackupAt ? Date.now() - S.lastBackupAt : Infinity;
  if (age < 7 * DAY_MS) return '';
  return html`<div class="banner warn" data-key="backup-reminder">${icon('database')}<div class="banner-body"><p class="banner-title">${S.lastBackupAt ? `Letztes Backup vor ${fmtInt(age / DAY_MS)} Tagen` : 'Noch kein Backup'}</p><p>Deine Daten liegen nur auf diesem Gerät. Sichere sie regelmäßig.</p><div style="margin-top:10px"><button type="button" class="btn primary" data-act="backup-export"><span>Backup sichern</span></button></div></div></div>`;
}

const stageNote = (text) => html`<p class="stage-note">${icon('clock')}<span>${text}</span></p>`;

/* ---------- Heute ---------- */
function viewToday() {
  const st = S.settings;
  const unit = st.glucoseUnit;
  return html`
    ${pageHead('Heute', fmtDate(todayIso(), 'long'))}
    ${updateBanner()}
    ${backupReminder()}
    ${moduleOn(st, 'glucose') ? html`
      <section class="card" data-key="today-glucose" aria-labelledby="h-glucose">
        <h2 class="card-title" id="h-glucose">${icon('drop')}<span class="grow">Blutzucker</span></h2>
        <div class="empty" style="padding:12px 8px">
          <p>Noch kein Wert eingetragen.</p>
          ${stageNote('Eintragen, Tageskurve und Kennzahlen kommen mit Etappe 2.')}
        </div>
        <p class="source-tag">Zielbereich ${fmtGlucose(st.targetLow, unit)}–${fmtGlucose(st.targetHigh, unit, true)} · ${SOURCE_LABEL[st.targetSource]}</p>
      </section>` : ''}
    <section class="card" data-key="today-profile" aria-labelledby="h-profile">
      <h2 class="card-title" id="h-profile">${icon('person')}<span class="grow">Dein Steckbrief</span><button type="button" class="link" data-act="open-profile">Ändern</button></h2>
      <div class="kv">
        <div class="kv-item"><div class="kv-label">Größe</div><div class="kv-value">${fmtNum(st.heightCm, 0)} cm</div></div>
        <div class="kv-item"><div class="kv-label">Startgewicht</div><div class="kv-value">${fmtNum(st.startWeightKg, 1)} kg</div></div>
        <div class="kv-item"><div class="kv-label">Zielgewicht</div><div class="kv-value">${st.targetWeightKg === null ? '–' : `${fmtNum(st.targetWeightKg, 1)} kg`}</div></div>
        <div class="kv-item"><div class="kv-label">HbA1c-Ziel</div><div class="kv-value">${st.hba1cTarget === null ? '–' : `${fmtNum(st.hba1cTarget, 1)} %`}</div></div>
      </div>
    </section>
    <p class="disclaimer">${NOT_MEDICAL}</p>`;
}

const PLACEHOLDERS = {
  food: { icon: 'food', title: 'Ernährung', text: 'Lebensmittel, Barcode-Scanner, Kohlenhydrate in Gramm, Vorlagen und Ziele kommen mit Etappe 3.' },
  training: { icon: 'dumbbell', title: 'Training', text: 'Trainingsplan, Sätze, Bestwerte, Recap und Muskel-Heatmap kommen mit Etappe 4.' },
  stats: { icon: 'chart', title: 'Statistik', text: 'Auswertungen zu Blutzucker, Training, Ernährung, Körper und Gesundheit kommen mit Etappe 6.' }
};
function viewPlaceholder(tab) {
  const p = PLACEHOLDERS[tab];
  return html`
    ${pageHead(p.title)}
    <section class="card"><div class="empty">${icon(p.icon)}<h3>Noch im Bau</h3><p>${p.text}</p></div></section>
    <p class="disclaimer">${NOT_MEDICAL}</p>`;
}

/* ---------- Mehr ---------- */
function navRow({ act, iconName, title, sub = '', value = '', data = {}, color = null, danger = false }) {
  const attrs = Object.entries(data).map(([k, v]) => raw(` data-${k}="${String(v).replace(/"/g, '&quot;')}"`));
  return html`<button type="button" class="${cls('row', danger && 'danger')}" data-act="${act}"${attrs}>
    <span class="row-icon" ${color ? raw(`style="background:${color}"`) : ''}>${icon(iconName)}</span>
    <span class="row-main"><span class="row-title">${title}</span>${sub ? html`<span class="row-sub">${sub}</span>` : ''}</span>
    ${value ? html`<span class="row-value">${value}</span>` : ''}
    ${icon('chev', 'chev')}
  </button>`;
}

function viewMore() {
  const unseen = S.seenChangelog !== APP_VERSION;
  return html`
    ${pageHead('Mehr')}
    ${updateBanner()}
    ${isStandalone() ? '' : html`<div class="banner info" data-key="install-hint">${icon('phone')}<div class="banner-body"><p class="banner-title">Zum Home-Bildschirm hinzufügen</p><p>Dann startet GlukoLog wie eine App und Safari löscht deine Daten nicht nach 7 Tagen ohne Besuch.</p><button type="button" class="link" data-act="open-install">So geht’s</button></div></div>`}
    <div class="list" data-key="more-main">
      ${navRow({ act: 'go-sub', data: { sub: 'settings' }, iconName: 'gear', title: 'Einstellungen', sub: 'Steckbrief, Zielwerte, Module, Erscheinungsbild', color: '#8e8e93' })}
      ${navRow({ act: 'go-sub', data: { sub: 'data' }, iconName: 'database', title: 'Daten & Backup', sub: S.lastBackupAt ? `Letztes Backup ${fmtDate(todayLocal(S.lastBackupAt), 'numeric')}` : 'Noch kein Backup', color: '#0a84ff' })}
    </div>
    <div class="section-label">Kommt in späteren Etappen</div>
    <div class="list" data-key="more-later">
      <div class="row"><span class="row-icon" style="background:#34c759">${icon('dumbbell')}</span><span class="row-main"><span class="row-title">Trainingsplan</span><span class="row-sub">Etappe 4</span></span></div>
      <div class="row"><span class="row-icon" style="background:#ff2d55">${icon('pill')}</span><span class="row-main"><span class="row-title">Medikamente & Supplements</span><span class="row-sub">Etappe 5</span></span></div>
      <div class="row"><span class="row-icon" style="background:#5856d6">${icon('chart')}</span><span class="row-main"><span class="row-title">Arztbericht</span><span class="row-sub">Etappe 6 · Vorgabe ${S.settings.reportDays} Tage</span></span></div>
    </div>
    <div class="list" data-key="more-info">
      ${navRow({ act: 'open-changelog', iconName: 'sparkle', title: 'Was ist neu?', value: unseen ? 'Neu' : `Version ${APP_VERSION}`, color: '#ff9500' })}
      ${navRow({ act: 'open-install', iconName: 'phone', title: 'Installationshilfe', color: '#30b0c7' })}
      ${navRow({ act: 'open-about', iconName: 'info', title: 'Über GlukoLog', color: '#636366' })}
    </div>
    <p class="disclaimer">${NOT_MEDICAL}<br>Version ${APP_VERSION} · Build ${APP_BUILD}</p>`;
}

const todayLocal = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const isStandalone = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;

/* ---------- Einstellungen ---------- */
function viewSettings() {
  const st = S.settings;
  const unit = st.glucoseUnit;
  return html`
    ${pageHead('Einstellungen')}
    <div class="banner info" data-key="not-medical">${icon('info')}<div class="banner-body"><p class="banner-title">${NOT_MEDICAL}</p><p>GlukoLog berechnet, empfiehlt oder ändert keine Dosen und stellt keine Diagnosen. Werte werden nur gegen deine eigenen Zielwerte eingeordnet.</p></div></div>

    <div class="section-label">Steckbrief</div>
    <div class="list" data-key="set-profile">
      ${navRow({ act: 'open-profile', iconName: 'person', title: 'Körper & Person', sub: `${st.sex === 'm' ? 'Männlich' : 'Weiblich'} · ${currentAge(st) ?? '–'} Jahre · ${fmtNum(st.heightCm, 0)} cm · Ziel ${st.targetWeightKg === null ? '–' : `${fmtNum(st.targetWeightKg, 1)} kg`}`, color: '#30b0c7' })}
    </div>

    <div class="section-label">Zielwerte</div>
    <div class="list" data-key="set-targets">
      ${navRow({ act: 'open-targets', iconName: 'target', title: 'Blutzucker-Zielbereich', sub: SOURCE_LABEL[st.targetSource], value: `${fmtGlucose(st.targetLow, unit)}–${fmtGlucose(st.targetHigh, unit)}`, color: '#34c759' })}
      ${navRow({ act: 'open-targets', iconName: 'alert', title: 'Unterzucker-Grenze', sub: SOURCE_LABEL[st.hypoSource], value: `unter ${fmtGlucose(st.hypoLimit, unit)}`, color: '#ff3b30' })}
      ${navRow({ act: 'open-hypo-plan', iconName: 'edit', title: 'Vorgehen bei Unterzucker', sub: st.hypoPlan ? st.hypoPlan : HYPO_PLAN_HINT, color: '#ff9500' })}
      ${navRow({ act: 'open-targets', iconName: 'drop', title: 'HbA1c-Ziel', sub: st.hba1cTarget === null ? 'noch keins' : SOURCE_LABEL[st.hba1cTargetSource], value: st.hba1cTarget === null ? '–' : `${fmtNum(st.hba1cTarget, 1)} %`, color: '#5856d6' })}
      ${navRow({ act: 'open-targets', iconName: 'heart', title: 'Blutdruck-Ziel', sub: st.bpTargetSys === null ? 'noch keins – Werte ohne Einordnung' : SOURCE_LABEL[st.bpTargetSource], value: st.bpTargetSys === null ? '–' : `${st.bpTargetSys}/${st.bpTargetDia}`, color: '#ff2d55' })}
      ${navRow({ act: 'open-targets', iconName: 'water', title: 'Tagesziele', sub: 'Wasser und Schritte', value: `${st.waterGoalMl === null ? '–' : `${fmtInt(st.waterGoalMl)} ml`} · ${st.stepsGoal === null ? '–' : fmtInt(st.stepsGoal)}`, color: '#0a84ff' })}
    </div>

    <div class="section-label">Einheiten</div>
    <div class="card" data-key="set-units">
      <div class="field" style="margin:0">
        <span class="field-label" id="lbl-unit">Blutzucker anzeigen in</span>
        <div class="seg" role="group" aria-labelledby="lbl-unit">
          <button type="button" data-act="set-unit" data-unit="mgdl" aria-pressed="${String(unit === 'mgdl')}">mg/dL</button>
          <button type="button" data-act="set-unit" data-unit="mmol" aria-pressed="${String(unit === 'mmol')}">mmol/L</button>
        </div>
        <p class="hint">Gespeichert wird immer in mg/dL. Kohlenhydrate in Gramm, Gewicht in kg.</p>
      </div>
    </div>

    <div class="section-label">Module</div>
    <div class="list" data-key="set-modules">
      ${MODULES.map((m) => html`<div class="row" data-key="mod-${m.id}"><span class="row-main"><span class="row-title">${m.name}</span></span>${switchHtml({ act: 'toggle-module', checked: st.modules[m.id], label: `${m.name} anzeigen`, data: { module: m.id } })}</div>`)}
    </div>

    <div class="section-label">Erscheinungsbild</div>
    <div class="card" data-key="set-look">
      <div class="field">
        <span class="field-label" id="lbl-app">Hell oder dunkel</span>
        <div class="seg" role="group" aria-labelledby="lbl-app">
          ${APPEARANCES.map((a) => html`<button type="button" data-act="set-appearance" data-value="${a.id}" aria-pressed="${String(st.appearance === a.id)}" aria-label="${a.name}">${a.short}</button>`)}
        </div>
      </div>
      <div class="field" style="margin:0">
        <span class="field-label" id="lbl-acc">Akzentfarbe</span>
        <div class="swatches" role="group" aria-labelledby="lbl-acc">
          ${ACCENTS.map((a) => html`<button type="button" class="swatch" data-act="set-accent" data-value="${a.id}" aria-pressed="${String(st.accent === a.id)}" aria-label="${a.name}" style="background:${raw(ACCENT_SWATCH[a.id])}">${st.accent === a.id ? icon('check') : ''}</button>`)}
        </div>
      </div>
    </div>

    <div class="section-label">App</div>
    <div class="list" data-key="set-app">
      ${navRow({ act: 'open-changelog', iconName: 'sparkle', title: 'Was ist neu?', value: `Version ${APP_VERSION}`, color: '#ff9500' })}
      ${navRow({ act: 'open-install', iconName: 'phone', title: 'Installationshilfe', color: '#30b0c7' })}
      <div class="row"><span class="row-icon" style="background:#8e8e93">${icon('sparkle')}</span><span class="row-main"><span class="row-title">Beispieldaten</span><span class="row-sub">Kommt mit Etappe 2, sobald es Blutzuckerwerte gibt.</span></span></div>
      ${navRow({ act: 'go-sub', data: { sub: 'data' }, iconName: 'database', title: 'Daten & Backup', color: '#0a84ff' })}
    </div>
    <div class="list" data-key="set-reset">
      ${navRow({ act: 'reset-all', iconName: 'reset', title: 'Alles zurücksetzen', sub: 'Löscht alle Daten auf diesem Gerät', color: '#ff3b30', danger: true })}
    </div>
    <p class="disclaimer">${NOT_MEDICAL}</p>`;
}

const ACCENT_SWATCH = { blau: '#0a6cdf', indigo: '#4f46e5', gruen: '#1f8a3c', mint: '#00897b', orange: '#d95f00', pink: '#d6246e', lila: '#8e44c9', graphit: '#48484a' };

/* ---------- Daten & Backup ---------- */
function viewData() {
  const c = S.counts;
  const rows = Object.entries(c).filter(([, n]) => n > 0);
  return html`
    ${pageHead('Daten & Backup', 'Alles bleibt auf diesem Gerät – kein Konto, kein Server.')}
    ${Storage.mode !== 'idb' ? html`<div class="banner warn" data-key="mem-mode">${icon('alert')}<div class="banner-body"><p class="banner-title">Nur vorübergehend gespeichert</p><p>Dieser Browser erlaubt gerade keinen dauerhaften Speicher (z. B. privater Modus). Einträge gehen beim Schließen verloren.</p></div></div>` : ''}
    ${backupReminder()}
    <section class="card" data-key="backup-card">
      <h2 class="card-title">${icon('database')}<span class="grow">Backup</span></h2>
      <p class="muted" style="margin-top:0">${S.lastBackupAt ? `Letztes Backup: ${fmtDate(todayLocal(S.lastBackupAt), 'numeric')}` : 'Noch kein Backup erstellt.'}</p>
      <div class="btn-row">
        <button type="button" class="btn primary" data-act="backup-export">${icon('share')}<span>Backup sichern</span></button>
        <button type="button" class="btn" data-act="backup-import">${icon('upload')}<span>Backup laden</span></button>
      </div>
      <p class="hint">Lädt auch Backups aus IRONLOG (Training, Ernährung, Körper).</p>
    </section>
    <section class="card" data-key="counts-card">
      <h2 class="card-title">Auf diesem Gerät</h2>
      ${rows.length ? html`<table class="preview-table">${rows.map(([k, n]) => html`<tr><td>${STORE_LABELS[k] || k}</td><td>${fmtInt(n)}</td></tr>`)}</table>` : html`<p class="muted" style="margin:0">Noch keine Einträge.</p>`}
    </section>
    ${S.snapshot ? html`<section class="card" data-key="snapshot-card">
      <h2 class="card-title">${icon('reset')}<span class="grow">Schnappschuss</span></h2>
      <p class="muted" style="margin-top:0">Automatisch gesichert am ${fmtDate(todayLocal(S.snapshot.takenAt), 'numeric')} um ${new Date(S.snapshot.takenAt).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} (vor dem Wechsel von ${S.snapshot.fromBuild} auf ${S.snapshot.toBuild}).</p>
      <button type="button" class="btn" data-act="restore-snapshot"><span>Diesen Stand zurückholen</span></button>
    </section>` : ''}
    <div class="banner info" data-key="safari-hint">${icon('info')}<div class="banner-body"><p class="banner-title">Wichtig für Safari</p><p>Safari kann Website-Daten löschen, wenn du die Seite 7 Tage nicht öffnest. Als App auf dem Home-Bildschirm passiert das nicht. Ein Backup außerhalb des Geräts schützt zusätzlich.</p></div></div>
    <p class="disclaimer">${NOT_MEDICAL}</p>`;
}

/* ---------- Formular-Hilfen ---------- */
const fieldVal = (sheetEl, name) => {
  const el = sheetEl.querySelector(`[name="${name}"]`);
  return el ? el.value : '';
};
const chipGroup = (name, value, options) => html`<div class="chips" role="group">${options.map((o) => html`<button type="button" class="chip" data-act="pick" data-name="${name}" data-value="${o.value}" aria-pressed="${String(String(value) === String(o.value))}">${o.label}</button>`)}</div>`;

/** Einfacher Formular-Zustand für Sheets: Auswahl-Chips setzen Werte, Textfelder bleiben im DOM. */
const Form = { values: {} };
Actions.pick = (el) => {
  Form.values[el.dataset.name] = el.dataset.value;
  for (const b of el.parentElement.querySelectorAll('[data-act="pick"]')) b.setAttribute('aria-pressed', String(b === el));
  haptic();
};

const sourceOptions = [
  { value: 'default', label: 'Allgemeine Vorgabe' },
  { value: 'self', label: 'Selbst festgelegt' },
  { value: 'doctor', label: 'Vom Arzt' }
];

/* ---------- Sheet: Körper & Person ---------- */
Actions['open-profile'] = () => {
  const st = S.settings;
  Form.values = { sex: st.sex };
  const entry = openSheet({
    id: 'profile',
    title: 'Körper & Person',
    body: () => html`
      <div class="field"><span class="field-label">Geschlecht (für Körperfett-Formel und Figur)</span>${chipGroup('sex', Form.values.sex, [{ value: 'm', label: 'Männlich' }, { value: 'w', label: 'Weiblich' }])}</div>
      <div class="field-row">
        <div class="field"><label for="f-age">Alter</label><div class="input-unit"><input class="input" id="f-age" name="age" inputmode="numeric" value="${currentAge(st) ?? ''}"><span class="unit">Jahre</span></div></div>
        <div class="field"><label for="f-height">Größe</label><div class="input-unit"><input class="input" id="f-height" name="heightCm" inputmode="decimal" value="${numToInput(st.heightCm)}"><span class="unit">cm</span></div></div>
      </div>
      <div class="field-row">
        <div class="field"><label for="f-start">Startgewicht</label><div class="input-unit"><input class="input" id="f-start" name="startWeightKg" inputmode="decimal" value="${numToInput(st.startWeightKg)}"><span class="unit">kg</span></div></div>
        <div class="field"><label for="f-target">Zielgewicht</label><div class="input-unit"><input class="input" id="f-target" name="targetWeightKg" inputmode="decimal" value="${numToInput(st.targetWeightKg)}"><span class="unit">kg</span></div></div>
      </div>
      <div class="field"><label for="f-diag">Diagnose (Datum, optional)</label><input class="input" id="f-diag" name="diagnosisDate" type="date" value="${st.diagnosisDate || ''}"></div>
      <div class="field"><label for="f-name">Name (optional, z. B. für den Arztbericht)</label><input class="input" id="f-name" name="name" autocomplete="name" value="${st.name}"></div>
      <p class="error-text" data-error hidden></p>`,
    foot: () => html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button><button type="button" class="btn primary" data-act="save-profile"><span>Sichern</span></button>`
  });
  return entry;
};

function showFormError(msg) {
  const el = topSheet()?.el.querySelector('[data-error]');
  if (!el) { toast(msg); return; }
  el.textContent = msg;
  el.hidden = false;
  haptic('warn');
}

Actions['save-profile'] = async () => {
  const el = topSheet().el;
  const st = { ...S.settings };
  const age = parseNum(fieldVal(el, 'age'));
  const h = parseNum(fieldVal(el, 'heightCm'));
  const sw = parseNum(fieldVal(el, 'startWeightKg'));
  const twRaw = fieldVal(el, 'targetWeightKg').trim();
  const tw = parseNum(twRaw);
  const inR = (v, [lo, hi]) => v !== null && v >= lo && v <= hi;
  if (age !== null && !inR(age, LIMITS.age)) return showFormError(`Alter bitte zwischen ${LIMITS.age[0]} und ${LIMITS.age[1]}.`);
  if (!inR(h, LIMITS.heightCm)) return showFormError(`Größe bitte zwischen ${LIMITS.heightCm[0]} und ${LIMITS.heightCm[1]} cm.`);
  if (!inR(sw, LIMITS.weightKg)) return showFormError(`Startgewicht bitte zwischen ${LIMITS.weightKg[0]} und ${LIMITS.weightKg[1]} kg.`);
  if (twRaw && !inR(tw, LIMITS.weightKg)) return showFormError(`Zielgewicht bitte zwischen ${LIMITS.weightKg[0]} und ${LIMITS.weightKg[1]} kg.`);
  st.sex = Form.values.sex === 'w' ? 'w' : 'm';
  st.age = age === null ? null : Math.round(age);
  st.ageAsOf = todayIso();
  st.heightCm = h;
  st.startWeightKg = sw;
  st.targetWeightKg = twRaw ? tw : null;
  st.diagnosisDate = fieldVal(el, 'diagnosisDate') || null;
  st.name = fieldVal(el, 'name').trim();
  await saveSettings(st);
  closeSheet();
  toast('Steckbrief gesichert', { type: 'success' });
};

/* ---------- Sheet: Zielwerte ---------- */
Actions['open-targets'] = () => {
  const st = S.settings;
  const unit = st.glucoseUnit;
  Form.values = { targetSource: st.targetSource, hypoSource: st.hypoSource, hba1cTargetSource: st.hba1cTargetSource, bpTargetSource: st.bpTargetSource || 'self' };
  openSheet({
    id: 'targets',
    title: 'Zielwerte',
    body: () => html`
      <p class="hint" style="margin-top:0">Alle Werte stimmst du mit deinem Arzt ab. GlukoLog ordnet Messungen nur gegen diese Werte ein.</p>
      <h3 class="card-title" style="font-size:1.0625rem">Blutzucker-Zielbereich ${infoButton('tir', 'Woher kommt die Vorgabe?')}</h3>
      <div class="field-row">
        <div class="field"><label for="t-lo">Von</label><div class="input-unit"><input class="input" id="t-lo" name="targetLow" inputmode="decimal" value="${glucoseToInput(st.targetLow, unit)}"><span class="unit">${unitLabel(unit)}</span></div></div>
        <div class="field"><label for="t-hi">Bis</label><div class="input-unit"><input class="input" id="t-hi" name="targetHigh" inputmode="decimal" value="${glucoseToInput(st.targetHigh, unit)}"><span class="unit">${unitLabel(unit)}</span></div></div>
      </div>
      <div class="field"><span class="field-label">Herkunft</span>${chipGroup('targetSource', Form.values.targetSource, sourceOptions)}</div>
      <h3 class="card-title" style="font-size:1.0625rem">Unterzucker-Grenze</h3>
      <div class="field"><label for="t-hypo">Unterzucker unter</label><div class="input-unit"><input class="input" id="t-hypo" name="hypoLimit" inputmode="decimal" value="${glucoseToInput(st.hypoLimit, unit)}"><span class="unit">${unitLabel(unit)}</span></div></div>
      <div class="field"><span class="field-label">Herkunft</span>${chipGroup('hypoSource', Form.values.hypoSource, sourceOptions)}</div>
      <h3 class="card-title" style="font-size:1.0625rem">HbA1c-Ziel</h3>
      <div class="field"><label for="t-a1c">Ziel (leer = keins)</label><div class="input-unit"><input class="input" id="t-a1c" name="hba1cTarget" inputmode="decimal" value="${numToInput(st.hba1cTarget)}"><span class="unit">%</span></div></div>
      <div class="field"><span class="field-label">Herkunft</span>${chipGroup('hba1cTargetSource', Form.values.hba1cTargetSource, sourceOptions.slice(1))}</div>
      <h3 class="card-title" style="font-size:1.0625rem">Blutdruck-Ziel</h3>
      <div class="field-row">
        <div class="field"><label for="t-sys">Systolisch unter</label><div class="input-unit"><input class="input" id="t-sys" name="bpTargetSys" inputmode="numeric" value="${st.bpTargetSys ?? ''}" placeholder="leer"><span class="unit">mmHg</span></div></div>
        <div class="field"><label for="t-dia">Diastolisch unter</label><div class="input-unit"><input class="input" id="t-dia" name="bpTargetDia" inputmode="numeric" value="${st.bpTargetDia ?? ''}" placeholder="leer"><span class="unit">mmHg</span></div></div>
      </div>
      <div class="field"><span class="field-label">Herkunft</span>${chipGroup('bpTargetSource', Form.values.bpTargetSource, sourceOptions.slice(1))}</div>
      <h3 class="card-title" style="font-size:1.0625rem">Tagesziele</h3>
      <div class="field-row">
        <div class="field"><label for="t-water">Wasser</label><div class="input-unit"><input class="input" id="t-water" name="waterGoalMl" inputmode="numeric" value="${st.waterGoalMl === null ? '' : fmtInt(st.waterGoalMl)}" placeholder="leer"><span class="unit">ml</span></div></div>
        <div class="field"><label for="t-steps">Schritte</label><input class="input" id="t-steps" name="stepsGoal" inputmode="numeric" value="${st.stepsGoal === null ? '' : fmtInt(st.stepsGoal)}" placeholder="leer"></div>
      </div>
      <p class="error-text" data-error hidden></p>`,
    foot: () => html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button><button type="button" class="btn primary" data-act="save-targets"><span>Sichern</span></button>`
  });
};

Actions['save-targets'] = async () => {
  const el = topSheet().el;
  const st = { ...S.settings };
  const unit = st.glucoseUnit;
  const g = (name) => { const v = parseNum(fieldVal(el, name)); return v === null ? null : Math.round(fromUnit(v, unit)); };
  const lo = g('targetLow');
  const hi = g('targetHigh');
  const hypo = g('hypoLimit');
  if (lo === null || hi === null || lo < 40 || hi > 400 || hi <= lo) return showFormError(`Bitte einen gültigen Zielbereich eingeben (z. B. ${fmtGlucose(70, unit)}–${fmtGlucose(180, unit)} ${unitLabel(unit)}).`);
  if (hypo === null || hypo < 40 || hypo > 120) return showFormError('Bitte eine gültige Unterzucker-Grenze eingeben.');
  const a1cRaw = fieldVal(el, 'hba1cTarget').trim();
  const a1c = parseNum(a1cRaw);
  if (a1cRaw && (a1c === null || a1c < LIMITS.hba1c[0] || a1c > LIMITS.hba1c[1])) return showFormError('HbA1c-Ziel bitte in Prozent (z. B. 7,0).');
  const sysRaw = fieldVal(el, 'bpTargetSys').trim();
  const diaRaw = fieldVal(el, 'bpTargetDia').trim();
  const sys = parseNum(sysRaw);
  const dia = parseNum(diaRaw);
  if ((sysRaw || diaRaw) && (sys === null || dia === null || sys < LIMITS.sys[0] || sys > LIMITS.sys[1] || dia < LIMITS.dia[0] || dia > LIMITS.dia[1])) return showFormError('Blutdruck-Ziel bitte mit beiden Werten (z. B. 130 und 80) oder ganz leer lassen.');
  const wRaw = fieldVal(el, 'waterGoalMl').trim();
  const sRaw = fieldVal(el, 'stepsGoal').trim();
  const w = parseIntDe(wRaw);
  const steps = parseIntDe(sRaw);
  if (wRaw && (w === null || w < 0 || w > LIMITS.waterGoalMl[1])) return showFormError('Wasser-Ziel bitte in ml (z. B. 2.500).');
  if (sRaw && (steps === null || steps < 0 || steps > LIMITS.stepsGoal[1])) return showFormError('Schritte-Ziel bitte als ganze Zahl (z. B. 6.000).');
  // Werte, die unverändert blieben, behalten ihre Herkunft; geänderte Vorgabewerte gelten als selbst festgelegt
  st.targetSource = Form.values.targetSource;
  if (st.targetSource === 'default' && (lo !== S.settings.targetLow || hi !== S.settings.targetHigh)) st.targetSource = 'self';
  st.hypoSource = Form.values.hypoSource;
  if (st.hypoSource === 'default' && hypo !== S.settings.hypoLimit) st.hypoSource = 'self';
  Object.assign(st, {
    targetLow: lo, targetHigh: hi, hypoLimit: hypo,
    hba1cTarget: a1cRaw ? Math.round(a1c * 10) / 10 : null, hba1cTargetSource: Form.values.hba1cTargetSource,
    bpTargetSys: sysRaw ? Math.round(sys) : null, bpTargetDia: diaRaw ? Math.round(dia) : null, bpTargetSource: Form.values.bpTargetSource,
    waterGoalMl: wRaw ? Math.round(w) : null, stepsGoal: sRaw ? Math.round(steps) : null
  });
  await saveSettings(st);
  closeSheet();
  toast('Zielwerte gesichert', { type: 'success' });
};

/* ---------- Sheet: Vorgehen bei Unterzucker ---------- */
Actions['open-hypo-plan'] = () => {
  openSheet({
    id: 'hypo-plan',
    title: 'Vorgehen bei Unterzucker',
    body: () => html`
      <p class="muted" style="margin-top:0">${HYPO_PLAN_HINT} GlukoLog zeigt diesen Text unverändert an, wenn ein Wert unter deiner Grenze liegt – ohne eigene Ratschläge.</p>
      <div class="field"><label for="h-plan">Dein Vorgehen (mit dem Arzt abgestimmt)</label><textarea class="input" id="h-plan" name="hypoPlan" maxlength="1000">${S.settings.hypoPlan}</textarea></div>`,
    foot: () => html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button><button type="button" class="btn primary" data-act="save-hypo-plan"><span>Sichern</span></button>`
  });
};
Actions['save-hypo-plan'] = async () => {
  const v = fieldVal(topSheet().el, 'hypoPlan').trim();
  await saveSettings({ ...S.settings, hypoPlan: v });
  closeSheet();
  toast('Vorgehen gesichert', { type: 'success' });
};

/* ---------- Einheiten, Module, Aussehen ---------- */
Actions['set-unit'] = (el) => saveSettings({ ...S.settings, glucoseUnit: el.dataset.unit });
Actions['toggle-module'] = (el) => saveSettings({ ...S.settings, modules: { ...S.settings.modules, [el.dataset.module]: el.checked } });
Actions['set-appearance'] = (el) => saveSettings({ ...S.settings, appearance: el.dataset.value });
Actions['set-accent'] = (el) => saveSettings({ ...S.settings, accent: el.dataset.value });

/* ---------- Infos ---------- */
const INFO = {
  tir: {
    title: 'Zielbereich 70–180 mg/dL',
    text: 'Die Vorgabe 70–180 mg/dL und die Unterzucker-Grenze 70 mg/dL stammen aus dem internationalen Konsens zur „Time in Range“ (Battelino et al., Diabetes Care 2019). Das ist eine allgemeine Vorgabe – stimme deine eigenen Zielwerte mit deinem Arzt ab und trage sie hier ein.'
  }
};
Actions.info = (el) => {
  const i = INFO[el.dataset.keyInfo];
  if (!i) return;
  openSheet({ id: 'info', title: i.title, body: () => html`<p style="margin-top:0">${i.text}</p><p class="hint">${NOT_MEDICAL}</p>` });
};

Actions['open-changelog'] = async () => {
  openSheet({
    id: 'changelog',
    title: 'Was ist neu?',
    body: () => html`<div class="changelog">${CHANGELOG.map((c) => html`<h3>Version ${c.v} · ${fmtDate(c.date, 'numeric')}</h3><ul>${c.items.map((t) => html`<li>${t}</li>`)}</ul>`)}</div>`
  });
  if (S.seenChangelog !== APP_VERSION) {
    S.seenChangelog = APP_VERSION;
    await Storage.setMeta('seenChangelog', APP_VERSION);
    render();
  }
};

Actions['open-install'] = () => openSheet({
  id: 'install',
  title: 'Als App installieren',
  body: () => html`
    <p style="margin-top:0">So läuft GlukoLog auf dem iPhone wie eine eigene App – offline und ohne dass Safari deine Daten nach 7 Tagen löscht:</p>
    <ol class="steps-list">
      <li>Öffne GlukoLog in <strong>Safari</strong>.</li>
      <li>Tippe auf <strong>Teilen</strong> (Quadrat mit Pfeil nach oben).</li>
      <li>Wähle <strong>„Zum Home-Bildschirm“</strong> und tippe auf <strong>Hinzufügen</strong>.</li>
      <li>Starte GlukoLog ab jetzt über das Symbol auf dem Home-Bildschirm.</li>
    </ol>
    <p class="hint">Die App und die Daten in Safari und auf dem Home-Bildschirm sind getrennt. Nutze immer das Symbol auf dem Home-Bildschirm. Falls du schon Daten in Safari hast: dort ein Backup sichern und in der App laden.</p>
    <p class="hint">Neue Versionen lädt GlukoLog im Hintergrund; du siehst dann „Neu starten“.</p>`
});

Actions['open-about'] = () => openSheet({
  id: 'about',
  title: 'Über GlukoLog',
  body: () => html`
    <p style="margin-top:0"><strong>${NOT_MEDICAL}</strong></p>
    <p>GlukoLog ist dein Tagebuch für Blutzucker, Essen, Training, Körper und Gesundheitswerte. Es berechnet, empfiehlt oder ändert keine Dosen und stellt keine Diagnosen. Berechnete Kennzahlen ersetzen keinen Laborwert.</p>
    <p>Alle Daten bleiben in diesem Browser auf deinem Gerät. Es gibt kein Konto, keinen Server und keine Analyse-Dienste. Einzige Ausnahme: Wenn du bei Lebensmitteln „Online suchen“ tippst oder einen Barcode scannst, gehen Suchbegriff bzw. Barcode an Open Food Facts.</p>
    <p class="hint">Version ${APP_VERSION} · Build ${APP_BUILD} · Barcode-Erkennung: ZXing (MIT / Apache-2.0, lokal)</p>`
});

/* ---------- Backup sichern ---------- */
async function markBackupDone() {
  S.lastBackupAt = Date.now();
  await Storage.setMeta('lastBackupAt', S.lastBackupAt);
  render();
}

Actions['backup-export'] = async () => {
  // Datei VOR dem Tippen auf „Teilen“ erzeugen – iPhone verlangt navigator.share direkt im Tipp
  const dump = await Storage.dumpAll();
  const payload = buildBackup(dump);
  const json = JSON.stringify(payload);
  const filename = `glukolog-backup-${todayIso()}.json`;
  const file = makeFile(json, filename, 'application/json');
  const shareable = canShareFile(file);
  const counts = countData(payload.data);
  const st = { busy: false, done: false };
  const entry = openSheet({
    id: 'backup-export',
    title: 'Backup sichern',
    body: () => html`
      <p style="margin-top:0">Das Backup enthält alle Einträge und Einstellungen (${fmtInt(Math.max(1, json.length / 1024))} KB). Bewahre es außerhalb dieses Geräts auf, z. B. in „Dateien“ / iCloud Drive oder per Nachricht an dich selbst.</p>
      ${Object.keys(counts).length ? html`<table class="preview-table">${Object.entries(counts).map(([k, n]) => html`<tr><td>${k === 'settings' ? 'Einstellungen' : (STORE_LABELS[k] || k)}</td><td>${fmtInt(n)}</td></tr>`)}</table>` : ''}
      ${st.done ? html`<p class="banner info" style="margin-top:12px">${icon('check')}<span>Backup gesichert.</span></p>` : ''}`,
    foot: () => html`
      ${shareable ? html`<button type="button" class="btn primary" data-act="backup-share"><span>Teilen / In Dateien sichern</span></button>` : ''}
      <button type="button" class="btn ${shareable ? '' : 'primary'}" data-act="backup-download">${icon('download')}<span>Herunterladen</span></button>`
  });
  entry.backup = { file, json, filename, st };
};

Actions['backup-share'] = async () => {
  const entry = topSheet();
  if (!entry || !entry.backup || entry.backup.st.busy) return;   // ein Export pro Tippen
  entry.backup.st.busy = true;
  const res = await shareFile(entry.backup.file, 'GlukoLog-Backup');
  entry.backup.st.busy = false;
  if (res === 'shared') { entry.backup.st.done = true; await markBackupDone(); refreshSheet('backup-export'); toast('Backup gesichert', { type: 'success' }); }
  else if (res === 'failed') toast('Teilen nicht möglich – nutze „Herunterladen“.');
};

Actions['backup-download'] = async () => {
  const entry = topSheet();
  if (!entry || !entry.backup) return;
  downloadBlob(new Blob([entry.backup.json], { type: 'application/json' }), entry.backup.filename);
  const ok = await confirmDialog({ title: 'Download gestartet', message: 'Liegt die Datei jetzt in deinen Downloads bzw. in „Dateien“?', ok: 'Ja, gesichert', cancel: 'Nein' });
  if (ok) { entry.backup.st.done = true; await markBackupDone(); refreshSheet('backup-export'); }
};

/* ---------- Backup laden ---------- */
Actions['backup-import'] = () => {
  S.importPreview = null;
  Form.values = { importMode: 'merge' };
  openSheet({
    id: 'backup-import',
    title: 'Backup laden',
    body: () => {
      const p = S.importPreview;
      return html`
        ${!p ? html`
          <div class="field"><label for="imp-file">Backup-Datei wählen</label><input class="input" id="imp-file" type="file" accept=".json,.txt,application/json,text/plain" data-act="import-file"></div>
          <div class="field"><label for="imp-text">… oder Backup-Text einfügen</label><textarea class="input" id="imp-text" name="importText" placeholder="{&quot;app&quot;:&quot;GLUKOLOG&quot;, …}"></textarea></div>
          <button type="button" class="btn block" data-act="import-check"><span>Prüfen</span></button>
          <p class="error-text" data-error hidden></p>` : html`
          <p style="margin-top:0"><strong>${p.kind === 'ironlog' ? 'IRONLOG-Backup' : 'GlukoLog-Backup'}</strong>${p.exportedAt ? html` vom ${fmtDate(todayLocal(Date.parse(p.exportedAt)), 'numeric')}` : ''}</p>
          ${Object.keys(p.counts).length ? html`<table class="preview-table">${Object.entries(p.counts).map(([k, n]) => html`<tr><td>${k === 'settings' ? 'Einstellungen' : (STORE_LABELS[k] || k)}</td><td>${fmtInt(n)}</td></tr>`)}</table>` : html`<p class="muted">Das Backup enthält keine Einträge.</p>`}
          <div class="field" style="margin-top:16px"><span class="field-label">Wie einspielen?</span>${chipGroup('importMode', Form.values.importMode, [{ value: 'merge', label: 'Ergänzen' }, { value: 'replace', label: 'Ersetzen' }])}
            <p class="hint">Ergänzen: Vorhandenes bleibt, nur Neues kommt dazu (doppelte Blutzuckerwerte werden übersprungen). Ersetzen: Alle Daten auf diesem Gerät werden durch das Backup ersetzt. Vorher wird automatisch ein Schnappschuss gesichert.</p></div>`}`;
    },
    foot: () => (S.importPreview ? html`<button type="button" class="btn" data-act="import-back"><span>Zurück</span></button><button type="button" class="btn primary" data-act="import-apply"><span>Einspielen</span></button>` : null),
    onClose: () => { S.importPreview = null; }
  });
};

async function checkImportText(text) {
  const res = parseBackup(text);
  if (!res.ok) { showFormError(res.error); return; }
  S.importPreview = res;
  refreshSheet('backup-import');
}
Actions['import-file'] = async (el, ev) => {
  if (ev.type !== 'change') return;
  const f = el.files && el.files[0];
  if (!f) return;
  try { await checkImportText(await readFileText(f)); } catch (_) { showFormError('Die Datei konnte nicht gelesen werden.'); }
};
Actions['import-check'] = () => checkImportText(fieldVal(topSheet().el, 'importText'));
Actions['import-back'] = () => { S.importPreview = null; refreshSheet('backup-import'); };

Actions['import-apply'] = async () => {
  const p = S.importPreview;
  if (!p) return;
  const mode = Form.values.importMode === 'replace' ? 'replace' : 'merge';
  if (mode === 'replace') {
    const ok = await confirmDialog({ title: 'Alle Daten ersetzen?', message: 'Alles auf diesem Gerät wird durch das Backup ersetzt. Ein Schnappschuss des jetzigen Stands wird vorher gesichert.', ok: 'Ersetzen', danger: true });
    if (!ok) return;
  }
  try {
    await takeSnapshot('import');
    if (mode === 'replace') {
      const meta = { ...p.data.meta };
      if (!meta.settings) meta.settings = S.settings;
      const replace = Object.fromEntries(RECORD_STORES.map((s) => [s, p.data[s]]));
      const keep = { preUpdateSnapshot: await Storage.getMeta('preUpdateSnapshot'), appBuild: APP_BUILD, lastBackupAt: S.lastBackupAt, seenChangelog: S.seenChangelog };
      await Storage.writeAll({ replace, meta: { ...meta, ...keep }, clearMeta: true });
    } else {
      const cur = await Storage.dumpAll();
      const { add, meta, added } = mergeData(cur, p.data);
      await Storage.writeAll({ add, meta });
      p.added = added;
    }
    await loadAll();
    applyTheme();
    S.importPreview = null;
    closeAllSheets();
    render();
    const n = mode === 'merge' ? Object.values(p.added || {}).reduce((a, b) => a + b, 0) : null;
    toast(mode === 'merge' ? (n ? `${plural(n, 'Eintrag', 'Einträge')} ergänzt` : 'Nichts Neues im Backup – alles war schon da') : 'Backup eingespielt', { type: 'success' });
  } catch (e) {
    console.error(e);
    toast('Einspielen fehlgeschlagen – an deinen Daten wurde nichts geändert.');
  }
};

/* ---------- Schnappschuss zurückholen ---------- */
Actions['restore-snapshot'] = async () => {
  const snap = await Storage.getMeta('preUpdateSnapshot');
  if (!snap || !snap.payload) return;
  const ok = await confirmDialog({ title: 'Stand zurückholen?', message: 'Alle jetzigen Daten werden durch den Schnappschuss ersetzt.', ok: 'Zurückholen', danger: true });
  if (!ok) return;
  const res = parseBackup(JSON.stringify(snap.payload));
  if (!res.ok) { toast('Der Schnappschuss ist beschädigt.'); return; }
  const replace = Object.fromEntries(RECORD_STORES.map((s) => [s, res.data[s]]));
  await Storage.writeAll({ replace, meta: { ...res.data.meta, preUpdateSnapshot: snap, appBuild: APP_BUILD, lastBackupAt: S.lastBackupAt, seenChangelog: S.seenChangelog }, clearMeta: true });
  await loadAll();
  applyTheme();
  render();
  toast('Stand zurückgeholt', { type: 'success' });
};

/* ---------- Alles zurücksetzen (doppelt bestätigt) ---------- */
Actions['reset-all'] = async () => {
  const one = await confirmDialog({ title: 'Alles zurücksetzen?', message: 'Alle Einträge, Einstellungen und Backups-Schnappschüsse auf diesem Gerät werden gelöscht.', ok: 'Weiter', danger: true });
  if (!one) return;
  const two = await confirmDialog({ title: 'Wirklich alles löschen?', message: 'Das kann nicht rückgängig gemacht werden. Hast du ein Backup?', ok: 'Endgültig löschen', danger: true });
  if (!two) return;
  await Storage.clearAll();
  try { localStorage.removeItem(THEME_KEY); } catch (_) { /* egal */ }
  // Auch im Arbeitsspeicher alles zurück
  S.settings = normSettings(null);
  S.lastBackupAt = null;
  S.seenChangelog = null;
  S.snapshot = null;
  S.importPreview = null;
  S.sub = null;
  S.tab = 'today';
  await Storage.setMeta('settings', S.settings);
  await Storage.setMeta('appBuild', APP_BUILD);
  await refreshCounts();
  applyTheme();
  closeAllSheets();
  render();
  toast('Alles zurückgesetzt');
};

/* ---------- Navigation ---------- */
Actions.tab = (el) => {
  const t = el.dataset.tab;
  if (S.tab === t && !S.sub) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
  S.tab = t;
  S.sub = null;
  window.scrollTo(0, 0);
  render();
  haptic();
};
Actions['go-sub'] = (el) => { S.tab = 'more'; S.sub = el.dataset.sub; window.scrollTo(0, 0); render(); };
Actions.back = () => { S.sub = null; window.scrollTo(0, 0); render(); };
Actions['sheet-close'] = () => closeSheet();

/* ---------- Update (Service Worker) ---------- */
function registerSW() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    S.swReg = reg;
    const ready = () => { if (reg.waiting && navigator.serviceWorker.controller) onUpdateReady(); };
    ready();
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      if (w) w.addEventListener('statechange', () => { if (w.state === 'installed') ready(); });
    });
    // Beim Zurückkehren in die App nach Updates sehen
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch((e) => console.warn('[GlukoLog] Service Worker nicht registriert:', e));
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloading || !S.applyingUpdate) return;
    reloading = true;
    location.reload();
  });
}
function onUpdateReady() {
  if (S.updateReady) return;
  S.updateReady = true;
  render();
  toast('Neue Version bereit', { action: { label: 'Neu starten', act: 'apply-update' }, duration: Infinity });
}
Actions['apply-update'] = async () => {
  if (S.applyingUpdate) return;
  S.applyingUpdate = true;
  try { await takeSnapshot('update', 'neu'); } catch (e) { console.warn('[GlukoLog] Schnappschuss fehlgeschlagen:', e); }
  const w = S.swReg && S.swReg.waiting;
  if (w) w.postMessage({ type: 'SKIP_WAITING' });
  else location.reload();
};

/* ---------- Ereignisse ---------- */
function onEvent(ev) {
  const el = ev.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  const isField = el.matches('input, select, textarea');
  if (ev.type === 'click' && isField && el.type !== 'checkbox') return;     // Felder reagieren auf change
  if (ev.type === 'change' && !isField) return;
  if (ev.type === 'click' && el.type === 'checkbox') return;               // Schalter: nur change
  const fn = Actions[act];
  if (!fn) return;
  if (ev.type === 'click') ev.preventDefault();
  Promise.resolve(fn(el, ev)).catch((e) => { console.error(e); toast('Da ist etwas schiefgelaufen. Bitte noch einmal versuchen.'); });
}

function onScroll() {
  const tb = $('#topbar');
  if (tb) tb.classList.toggle('scrolled', window.scrollY > 40);
}

/* ---------- Start ---------- */
async function boot() {
  // Farbschema hat das Start-Skript (theme-boot.js) schon gesetzt – erst nach dem Laden erneut anwenden
  await Storage.init();
  Storage.onWriteError = () => toast('Speichern fehlgeschlagen – ist der Gerätespeicher voll?');
  const meta = await loadAll();
  applyTheme();
  // Neue Version zum ersten Mal gestartet: Schnappschuss, falls er vor dem Update nicht möglich war
  if (meta.appBuild && meta.appBuild !== APP_BUILD) {
    const snap = meta.preUpdateSnapshot;
    if (!snap || snap.takenAt < Date.now() - 10 * 60000) { try { await takeSnapshot('update'); } catch (_) { /* weiter */ } }
  }
  if (meta.appBuild !== APP_BUILD) await Storage.setMeta('appBuild', APP_BUILD);
  S.ready = true;
  document.addEventListener('click', onEvent);
  document.addEventListener('change', onEvent);
  window.addEventListener('scroll', onScroll, { passive: true });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && topSheet()) closeSheet(); });
  render();
  registerSW();
  window.__GLUKOLOG__ = { S, Storage, render, build: APP_BUILD };
}

boot().catch((e) => {
  console.error(e);
  const v = document.getElementById('view');
  if (v) v.innerHTML = '<div class="card" style="margin-top:80px"><h2>GlukoLog konnte nicht starten</h2><p>Bitte die Seite neu laden. Deine Daten bleiben erhalten.</p></div>';
});
