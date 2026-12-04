/* ==========================================================================
   GlukoLog · App (Zustand, Ansichten, Aktionen)
   Rendering: html`` (maskiert) + patch() (DOM-Abgleich mit data-key, Fokus bleibt).
   Ereignisse: Delegation data-act → Actions[…].
   ========================================================================== */

import {
  APP_VERSION, APP_BUILD, MODULES, ACCENTS, APPEARANCES, THEME_KEY, SOURCE_LABEL, SOURCE_SHORT, HYPO_PLAN_HINT, NOT_MEDICAL,
  CHANGELOG, STORE_LABELS, RECORD_STORES, LIMITS, DAY_MS
} from './constants.js';
import {
  $, html, raw, icon, patch, todayIso, fmtDate, fmtNum, fmtInt, parseNum, parseIntDe, numToInput, plural, haptic,
  addDays, isoTimeToTs, tsToIso, fmtTime, parseTime, dayStartTs, isValidIso, uid, pad2
} from './utils.js';
import { Storage } from './storage.js';
import { normSettings, currentAge, moduleOn } from './settings.js';
import { buildBackup, parseBackup, mergeData, countData } from './backup.js';
import {
  fmtGlucose, glucoseToInput, inputToMgdl, unitLabel, classify, plausibility, CONTEXTS, contextName, glucoseStats, hypoEvents,
  dailyProfile, trendArrow, readingsOn, latestReading, demoReadings
} from './glucose.js';
import { parseGlucoseCsv, dedupeAgainst, OUT_NOTE } from './csv.js';
import { dayCurveSvg, dayCurveSummary, tirBarSvg, profileSvg, initChartTips } from './charts.js';
import { normFoodList, normEntryList, normGoalList, normTemplateList, valuesFor, sumEntries } from './nutrition.js';
import { viewFood, foodDayKv, mealReactionCard } from './view-food.js';
import { normSession, dedupeById, sortSessions } from './training-math.js';
import { loadTraining } from './training-state.js';
import { viewPlan, viewLibrary, initDragSort } from './view-plan.js';
import { viewTraining, flushTrainingDrafts, cancelTrainingDrafts } from './view-training.js';
import { viewTrainingStats, trainingGlucoseCard } from './view-stats-training.js';
import { normWeightList } from './body-math.js';
import { viewBody, bodyTodayKv, syncTargetFromProfile } from './view-body.js';
import { viewHealth, loadHealth, medsTodayKv, sleepTodayKv } from './view-health.js';
import { viewNutritionStats, viewBodyStats, viewHealthStats, correlationCard, daysSeg } from './view-stats-more.js';
import { viewReport } from './view-report.js';
import { openIntro, introHint, viewHelp } from './view-intro.js';
import {
  S, Actions, render, setRenderer, Form, fieldVal, chipGroup, showFormError, closeSheetIf, pageHead, navRow, updateDaily, nowTime, dayLabel,
  hypoBanner, zoneBadge, INFO
} from './core.js';
import {
  openSheet, closeSheet, closeAllSheets, refreshSheet, topSheet, confirmDialog, toast,
  makeFile, canShareFile, shareFile, downloadBlob, readFileText, infoButton, switchHtml
} from './ui.js';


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
  S.introDone = meta.introDone || null;
  S.snapshot = meta.preUpdateSnapshot ? snapshotInfo(meta.preUpdateSnapshot) : null;
  if (!meta.settings) await Storage.setMeta('settings', S.settings);
  S.nutriLog = normEntryList(meta.nutriLog);
  S.nutriFoods = normFoodList(meta.nutriFoods);
  S.nutriGoals = normGoalList(meta.nutriGoals);
  S.nutriTemplates = normTemplateList(meta.nutriTemplates);
  S.drafts = meta.drafts || null;
  S.labValues = Array.isArray(meta.labValues) ? meta.labValues : [];
  S.bodyWeights = normWeightList(meta.bodyWeights);
  S.weightGoals = meta.weightGoals && typeof meta.weightGoals === 'object' ? meta.weightGoals : null;
  loadHealth(meta);
  await loadRecords();
  await loadTraining(meta);
  // Offener Trainingstag: unveränderte Ansicht neu aufbauen; bearbeitete Einheit, die es nicht mehr gibt, verwerfen
  const d = S.draft;
  if (d && ((d.editingSessionId && (!d.editDirty || !S.sessions.some((x) => x.id === d.editingSessionId))) || (!d.editingSessionId && !d.touched))) S.draft = null;
  await refreshCounts(meta);
  return meta;
}

async function loadRecords() {
  S.glucose = (await Storage.getAll('glucose')).sort((a, b) => a.ts - b.ts);
  S.hasDemo = S.glucose.some((r) => r.demo);
  S.vitals = (await Storage.getAll('vitals')).sort((a, b) => a.ts - b.ts);
  S.medlog = (await Storage.getAll('medlog')).sort((a, b) => a.ts - b.ts);
  S.daily = new Map((await Storage.getAll('daily')).map((d) => [d.date, d]));
  S.sessions = sortSessions(dedupeById((await Storage.getAll('sessions')).map(normSession).filter(Boolean)));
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
/** Kurzform der Quelle für Listenzeilen (die ausführliche Quelle steht im Zielwerte-Blatt). */
const SUB_TITLES = { settings: 'Einstellungen', data: 'Daten & Backup', plan: 'Trainingsplan', library: 'Übungen & Geräte', body: 'Körper & Gewicht', health: 'Gesundheit', report: 'Arztbericht', help: 'Hilfe' };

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

function renderView() {
  if (!S.ready) return;
  renderTopbar();
  const view = $('#view');
  let out;
  if (S.tab === 'more' && S.sub === 'settings') out = viewSettings();
  else if (S.tab === 'more' && S.sub === 'data') out = viewData();
  else if (S.tab === 'more' && S.sub === 'plan') out = viewPlan();
  else if (S.tab === 'more' && S.sub === 'library') out = viewLibrary();
  else if (S.tab === 'more' && S.sub === 'body') out = viewBody();
  else if (S.tab === 'more' && S.sub === 'health') out = viewHealth();
  else if (S.tab === 'more' && S.sub === 'report') out = viewReport();
  else if (S.tab === 'more' && S.sub === 'help') out = viewHelp();
  else if (S.tab === 'today') out = viewToday();
  else if (S.tab === 'food') out = moduleOn(S.settings, 'nutrition') ? viewFood() : viewPlaceholder('food');
  else if (S.tab === 'training') out = moduleOn(S.settings, 'training') ? viewTraining() : viewPlaceholder('training');
  else if (S.tab === 'stats') out = viewStats();
  else out = viewMore();
  patch(view, out);
  const fab = $('#fab');
  if (fab) fab.hidden = !(S.tab === 'today' || S.tab === 'stats' || S.tab === 'food');
}

/* ---------- Gemeinsame Teile ---------- */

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


/* ---------- Heute ---------- */


function dayMarkers(iso) {
  const out = [];
  if (moduleOn(S.settings, 'nutrition')) {
    const byTime = new Map();
    for (const e of S.nutriLog.filter((x) => x.date === iso)) {
      const k = e.time || '12:00';
      byTime.set(k, (byTime.get(k) || 0) + entryCarbs(e));
    }
    for (const [time, carbs] of byTime) out.push({ ts: isoTimeToTs(iso, time), kind: 'meal', label: `Mahlzeit ${fmtInt(carbs)} g KH`, short: `${fmtInt(carbs)} g` });
  }
  if (moduleOn(S.settings, 'training')) {
    for (const s of S.sessions.filter((x) => x.date === iso && !x.isRestDay)) out.push({ ts: s.timestamp || isoTimeToTs(iso, '18:00'), kind: 'training', label: 'Training' });
  }
  if (moduleOn(S.settings, 'meds')) {
    for (const m of S.medlog.filter((x) => tsToIso(x.ts) === iso)) out.push({ ts: m.ts, kind: 'med', label: 'Medikament' });
  }
  return out.sort((a, b) => a.ts - b.ts);
}
const entryCarbs = (e) => valuesFor(e.per100, e.grams).carbs || 0;

function viewToday() {
  const st = S.settings;
  const unit = st.glucoseUnit;
  const iso = S.day;
  const isToday = iso === todayIso();
  const dayReadings = readingsOn(S.glucose, iso).sort((a, b) => a.ts - b.ts);
  const latest = isToday ? latestReading(S.glucose.filter((r) => r.ts <= Date.now())) : dayReadings[dayReadings.length - 1] || null;
  const latestToday = latest && tsToIso(latest.ts) === iso ? latest : null;
  const trend = latestToday && latestToday.source === 'sensor' ? trendArrow(S.glucose.filter((r) => r.ts <= latestToday.ts && r.ts > latestToday.ts - 3600000)) : null;
  const markers = dayMarkers(iso);
  const dayStats = glucoseStats(dayReadings, dayStartTs(iso), dayStartTs(addDays(iso, 1)) - 1, st);
  const hypos = hypoEvents(dayReadings, st.hypoLimit);
  const daily = S.daily.get(iso) || {};
  const food = foodDayKv(iso);
  const vit = S.vitals.filter((v) => tsToIso(v.ts) === iso).sort((a, b) => a.ts - b.ts);
  return html`
    <div class="today-head" data-key="today-head">
      <div class="grow"><h1 class="page-title">${dayLabel(iso)}</h1><p class="page-sub" style="margin:0">${fmtDate(iso, iso.slice(0, 4) === todayIso().slice(0, 4) ? 'full' : 'long')}</p></div>
      <div class="day-nav">
        <button type="button" class="icon-btn" data-act="day-prev" aria-label="Vortag">${icon('back')}</button>
        ${isToday ? '' : html`<button type="button" class="icon-btn" data-act="day-today" aria-label="Zu heute">Heute</button>`}
        <button type="button" class="icon-btn" data-act="day-next" aria-label="Nächster Tag" ${isToday ? raw('disabled') : ''}>${icon('chev')}</button>
      </div>
    </div>
    ${updateBanner()}
    ${totalRecords() > 0 ? introHint() : ''}
    ${S.hasDemo ? html`<div class="banner info" data-key="demo-banner">${icon('sparkle')}<div class="banner-body"><p class="banner-title">Beispieldaten sind an</p><p>Ausschalten unter Mehr › Einstellungen.</p></div></div>` : ''}
    ${moduleOn(st, 'glucose') ? hypoBanner(latestToday) : ''}
    ${backupReminder()}
    ${moduleOn(st, 'glucose') ? html`
      <section class="card" data-key="today-glucose" aria-labelledby="h-glucose">
        <h2 class="card-title" id="h-glucose">${icon('drop')}<span class="grow">Blutzucker</span><button type="button" class="link" data-act="glucose-new">Eintragen</button></h2>
        ${latestToday ? html`
          <button type="button" class="hero" data-act="glucose-edit" data-id="${latestToday.id}" aria-label="Letzter Wert ${fmtGlucose(latestToday.mgdl, unit, true)} um ${fmtTime(latestToday.ts)} Uhr, ${classify(latestToday.mgdl, st).label}${trend ? `, ${trend.label}` : ''}. Bearbeiten">
            <span class="hero-value">${fmtGlucose(latestToday.mgdl, unit)}</span>
            <span class="hero-unit">${unitLabel(unit)}${trend ? html` <span class="trend" title="${trend.label}">${trend.arrow}</span>` : ''}</span>
            <span class="hero-meta">${zoneBadge(latestToday.mgdl)} <span class="muted">um ${fmtTime(latestToday.ts)} Uhr${latestToday.context ? ` · ${contextName(latestToday.context)}` : ''}</span></span>
          </button>
          ${trend ? html`<p class="hint" style="margin:4px 0 0">Trendpfeil aus den Sensorwerten${infoBtn('trend')}</p>` : ''}` : html`<div class="empty" style="padding:8px 8px 12px"><p>${isToday ? 'Heute noch kein Wert.' : 'An diesem Tag kein Wert.'}</p><button type="button" class="btn primary" data-act="glucose-new">${icon('plus')}<span>Blutzucker eintragen</span></button></div>`}
        <figure class="chart-wrap" style="margin:8px 0 0">
          ${raw(dayCurveSvg({ readings: dayReadings, dayIso: iso, settings: st, markers }))}
          <figcaption class="sr-only">${dayCurveSummary({ readings: dayReadings, settings: st, markers })}</figcaption>
        </figure>
        <p class="legend small muted"><span><span class="lg lg-in" aria-hidden="true">●</span> im Ziel</span> <span><span class="lg lg-low" aria-hidden="true">▼</span> unter</span> <span><span class="lg lg-high" aria-hidden="true">▲</span> über</span></p>
        <p class="source-tag">Zielbereich ${fmtGlucose(st.targetLow, unit)}–${fmtGlucose(st.targetHigh, unit, true)} · ${SOURCE_LABEL[st.targetSource]}</p>
        ${dayReadings.length ? html`<div class="value-list">${dayReadings.slice().reverse().map((r) => html`<button type="button" class="row" data-key="g-${r.id}" data-act="glucose-edit" data-id="${r.id}">
            <span class="row-main"><span class="row-title"><span class="num">${fmtTime(r.ts)}</span> · ${fmtGlucose(r.mgdl, unit, true)}</span><span class="row-sub">${classify(r.mgdl, st).label}${r.context ? ` · ${contextName(r.context)}` : ''}${r.source === 'sensor' ? ' · Sensor' : ''}${r.note ? ` · ${r.note}` : ''}</span></span>
            <span class="zone-dot zone-${classify(r.mgdl, st).zone}" aria-hidden="true">${classify(r.mgdl, st).symbol}</span>
          </button>`).slice(0, S.showAllValues ? 500 : 6)}</div>
          ${dayReadings.length > 6 && !S.showAllValues ? html`<button type="button" class="link" data-act="show-all-values">Alle ${dayReadings.length} Werte zeigen</button>` : ''}` : ''}
      </section>` : ''}

    <section class="card" data-key="today-card" aria-labelledby="h-day">
      <h2 class="card-title" id="h-day">${icon('today')}<span class="grow">Tageskarte</span></h2>
      <div class="kv">
        ${moduleOn(st, 'glucose') ? html`
          <div class="kv-item"><div class="kv-label">${dayStats.basis === 'sensor' ? 'Zeit im Zielbereich' : 'Im Zielbereich'}${infoBtn('tir')}</div><div class="kv-value">${dayStats.n ? `${fmtNum(dayStats.tir, 0)} %` : '–'}</div><div class="kv-sub">${dayStats.n ? (dayStats.basis === 'sensor' ? 'der Sensorzeit' : `von ${dayStats.n} ${dayStats.n === 1 ? 'Messung' : 'Messungen'}`) : 'keine Werte'}</div></div>
          <div class="kv-item"><div class="kv-label">Mittelwert${infoBtn('mean')}</div><div class="kv-value">${dayStats.n ? fmtGlucose(dayStats.mean, unit) : '–'}</div><div class="kv-sub">${unitLabel(unit)}</div></div>
          <div class="kv-item"><div class="kv-label">Unter\u00adzuckerungen${infoBtn('hypo-events')}</div><div class="kv-value">${fmtInt(hypos.length)}</div><div class="kv-sub">unter ${fmtGlucose(st.hypoLimit, unit, true)}</div></div>` : ''}
        ${moduleOn(st, 'nutrition') ? html`<div class="kv-item"><div class="kv-label">Kohlenhydrate</div><div class="kv-value">${food.n ? `${fmtInt(food.carbs)} g` : '–'}</div><div class="kv-sub">${food.n ? `${fmtInt(food.kcal)} kcal${food.goalCarbs ? ` · Ziel ${fmtInt(food.goalCarbs)} g KH` : ''}` : 'noch nichts eingetragen'}</div></div>` : ''}
        ${moduleOn(st, 'water') ? html`<div class="kv-item"><div class="kv-label">Wasser</div><div class="kv-value">${fmtInt(daily.waterMl || 0)} ml</div><div class="kv-sub">${st.waterGoalMl ? `Ziel ${fmtInt(st.waterGoalMl)} ml` : ''}</div>
          <div class="mini-btns"><button type="button" class="chip" data-act="water-add" data-ml="250">+250</button><button type="button" class="chip" data-act="water-add" data-ml="500">+500</button></div></div>` : ''}
        ${moduleOn(st, 'activity') ? html`<div class="kv-item"><div class="kv-label">Schritte</div><div class="kv-value">${daily.steps ? fmtInt(daily.steps) : '–'}</div><div class="kv-sub">${st.stepsGoal ? `Ziel ${fmtInt(st.stepsGoal)}` : ''}</div></div>` : ''}
        ${moduleOn(st, 'bp') ? html`<div class="kv-item"><div class="kv-label">Blutdruck</div><div class="kv-value">${vit.length ? `${vit[vit.length - 1].sys}/${vit[vit.length - 1].dia}` : '–'}</div><div class="kv-sub">${vit.length ? `${fmtTime(vit[vit.length - 1].ts)} Uhr${vit.length > 1 ? ` · ${vit.length} Messungen` : ''}` : 'mmHg'}</div></div>` : ''}
        ${moduleOn(st, 'mood') ? html`<div class="kv-item"><div class="kv-label">Stimmung · Energie</div><div class="kv-value">${daily.mood ? `${daily.mood}/5` : '–'} · ${daily.energy ? `${daily.energy}/5` : '–'}</div><div class="kv-sub">1 = sehr schlecht, 5 = sehr gut</div></div>` : ''}
        ${moduleOn(st, 'meds') ? medsTodayKv() : ''}
        ${moduleOn(st, 'sleep') ? sleepTodayKv() : ''}
        ${moduleOn(st, 'body') ? bodyTodayKv() : ''}
      </div>
    </section>

    ${moduleOn(st, 'glucose') ? glucoseKpiCard('today') : ''}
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

/* ---------- Kennzahlen (Heute und Statistik) ---------- */
const PERIODS = [1, 7, 14, 30, 90];
function periodRange(days) {
  const now = Date.now();
  if (days === 1) return [dayStartTs(todayIso()), now];
  return [now - days * DAY_MS, now];
}

function glucoseKpiCard(where) {
  const st = S.settings;
  const unit = st.glucoseUnit;
  const days = S.kpiDays;
  const [from, to] = periodRange(days);
  const s = glucoseStats(S.glucose, from, to, st);
  const lab = latestLab('hba1c');
  const pct = (v) => (v === null ? '–' : `${fmtNum(v, v > 0 && v < 1 ? 1 : 0)} %`);
  return html`
    <section class="card" data-key="kpi-${where}" aria-labelledby="h-kpi-${where}">
      <h2 class="card-title" id="h-kpi-${where}">${icon('chart')}<span class="grow">Kennzahlen</span></h2>
      <div class="seg seg-tight" role="group" aria-label="Zeitraum">${PERIODS.map((d) => html`<button type="button" data-act="kpi-days" data-days="${d}" aria-pressed="${String(days === d)}">${d === 1 ? 'Heute' : `${d} T`}</button>`)}</div>
      ${!s.n ? html`<p class="muted">Keine Blutzuckerwerte in diesem Zeitraum.</p>` : html`
        <p class="hint">${s.basis === 'sensor' ? `Grundlage: ${fmtInt(s.n)} Sensorwerte${s.coverage !== null ? ` · Abdeckung ${fmtNum(s.coverage * 100, 0)} %` : ''}` : `Grundlage: ${fmtInt(s.n)} ${s.n === 1 ? 'Einzelmessung' : 'Einzelmessungen'} – Anteile beziehen sich auf die Messungen, nicht auf die Zeit.`}</p>
        <div class="tir-wrap">${raw(tirBarSvg(s))}</div>
        <p class="sr-only">Im Zielbereich ${pct(s.tir)}, darunter ${pct(s.tbr)}, darüber ${pct(s.tar)}.</p>
        <table class="kpi-table">
          <tr><th scope="row">Im Zielbereich (${fmtGlucose(st.targetLow, unit)}–${fmtGlucose(st.targetHigh, unit)})${infoBtn('tir')}</th><td><span class="lg lg-in" aria-hidden="true">●</span> ${pct(s.tir)}</td></tr>
          <tr><th scope="row">Unter Zielbereich${infoBtn('tbr')}</th><td><span class="lg lg-low" aria-hidden="true">▼</span> ${pct(s.tbr)}</td></tr>
          <tr><th scope="row">davon unter ${fmtGlucose(54, unit)}</th><td>${pct(s.tbr54)}</td></tr>
          <tr><th scope="row">Über Zielbereich${infoBtn('tir')}</th><td><span class="lg lg-high" aria-hidden="true">▲</span> ${pct(s.tar)}</td></tr>
          <tr><th scope="row">davon über ${fmtGlucose(250, unit)}</th><td>${pct(s.tar250)}</td></tr>
          <tr><th scope="row">Mittelwert${infoBtn('mean')}</th><td>${fmtGlucose(s.mean, unit, true)}</td></tr>
          <tr><th scope="row">Standardabweichung${infoBtn('sd')}</th><td>${s.sd === null ? '–' : fmtGlucose(s.sd, unit, true)}</td></tr>
          <tr><th scope="row">Variationskoeffizient${infoBtn('cv')}</th><td>${s.cv === null ? '–' : `${fmtNum(s.cv, 1)} %`}</td></tr>
          <tr><th scope="row">Geschätzter HbA1c (GMI)${infoBtn('gmi')}</th><td>${s.gmi === null ? html`<span class="muted small">${s.gmiReason}</span>` : `${fmtNum(s.gmi, 1)} %`}</td></tr>
          <tr><th scope="row">Labor-HbA1c${infoBtn('hba1c')}</th><td>${lab ? html`${fmtNum(lab.value, 1)} %<span class="muted small kpi-sub">${fmtDate(lab.date, 'numeric')}</span>` : html`<span class="muted small">noch keiner</span>`}</td></tr>
        </table>`}
      <div class="btn-row" style="margin-top:12px">
        <button type="button" class="btn" data-act="lab-new"><span>Laborwert eintragen</span></button>
        ${where === 'stats' ? html`<button type="button" class="btn" data-act="csv-import">${icon('upload')}<span>Sensor-CSV</span></button>` : ''}
      </div>
      ${st.hba1cTarget !== null ? html`<p class="hint">Dein HbA1c-Ziel: ${fmtNum(st.hba1cTarget, 1)} % (${SOURCE_LABEL[st.hba1cTargetSource]}).</p>` : ''}
    </section>`;
}

const latestLab = (type) => S.labValues.filter((l) => l.type === type).sort((a, b) => b.date.localeCompare(a.date))[0] || null;

/* ---------- Statistik › Blutzucker ---------- */
const STATS_AREAS = [
  { id: 'glucose', label: 'Blutzucker', on: (st) => moduleOn(st, 'glucose') },
  { id: 'training', label: 'Training', on: (st) => moduleOn(st, 'training') },
  { id: 'nutrition', label: 'Ernährung', on: (st) => moduleOn(st, 'nutrition') },
  { id: 'body', label: 'Körper', on: (st) => moduleOn(st, 'body') },
  { id: 'health', label: 'Gesundheit', on: (st) => ['sleep', 'activity', 'water', 'meds', 'bp', 'mood'].some((m) => moduleOn(st, m)) }
];
function viewStats() {
  const st = S.settings;
  const areas = STATS_AREAS.filter((a) => a.on(st));
  if (!areas.length) return viewPlaceholder('stats');
  const area = areas.some((a) => a.id === S.statsArea) ? S.statsArea : areas[0].id;
  const tr = moduleOn(st, 'training');
  const seg = areas.length > 1 ? html`<div class="chips stats-area" role="group" aria-label="Bereich" data-key="stats-area">${areas.map((a) => html`<button type="button" class="chip" data-act="stats-area" data-v="${a.id}" aria-pressed="${String(area === a.id)}">${a.label}</button>`)}</div>` : '';
  const label = areas.find((a) => a.id === area).label;
  const tail = html`${correlationCard()}<div class="btn-row" style="margin:4px 0 14px" data-key="stats-report"><button type="button" class="btn" data-act="go-sub" data-sub="report">${icon('share')}<span>Arztbericht</span></button></div><p class="disclaimer">${NOT_MEDICAL}</p>`;
  if (area === 'training') return html`${pageHead('Statistik', label)}${seg}${viewTrainingStats()}${tail}`;
  if (area === 'nutrition') return html`${pageHead('Statistik', label)}${seg}${daysSeg()}${viewNutritionStats()}${tail}`;
  if (area === 'body') return html`${pageHead('Statistik', label)}${seg}${daysSeg()}${viewBodyStats()}${tail}`;
  if (area === 'health') return html`${pageHead('Statistik', label)}${seg}${daysSeg()}${viewHealthStats()}${tail}`;
  const days = S.kpiDays;
  const [from, to] = periodRange(days);
  const inRange = S.glucose.filter((r) => r.ts >= from && r.ts <= to);
  const s = glucoseStats(S.glucose, from, to, st);
  const prof = dailyProfile(s.basis === 'sensor' ? inRange.filter((r) => r.source === 'sensor') : inRange);
  const hypos = hypoEvents(inRange, st.hypoLimit);
  return html`
    ${pageHead('Statistik', 'Blutzucker')}
    ${seg}
    ${glucoseKpiCard('stats')}
    <section class="card" data-key="profile-card" aria-labelledby="h-prof">
      <h2 class="card-title" id="h-prof">${icon('clock')}<span class="grow">Tagesprofil</span>${infoBtn('profile')}</h2>
      ${prof.length ? html`<figure class="chart-wrap">${raw(profileSvg(prof, st))}<figcaption class="sr-only">Tagesprofil über ${days} Tage: ${prof.map((p) => `${pad2(Math.floor(p.fromMin / 60))} Uhr Median ${fmtGlucose(p.p50, st.glucoseUnit)}`).join(', ')}.</figcaption></figure>
        <p class="legend small muted"><span>Linie: Median</span> <span>dunkel: 25–75 %</span> <span>hell: 5–95 %</span></p>` : html`<p class="muted">Noch keine Werte im Zeitraum.</p>`}
    </section>
    <section class="card" data-key="hypo-card" aria-labelledby="h-hypo">
      <h2 class="card-title" id="h-hypo">${icon('alert')}<span class="grow">Unterzuckerungen</span>${infoBtn('hypo-events')}</h2>
      ${hypos.length ? html`<div class="value-list">${hypos.slice().reverse().slice(0, 20).map((e) => html`<div class="row" data-key="h-${e.start}"><span class="row-main"><span class="row-title">${fmtDate(tsToIso(e.start), 'day')} · ${fmtTime(e.start)} Uhr</span><span class="row-sub">tiefster Wert ${fmtGlucose(e.min, st.glucoseUnit, true)}${e.n > 1 ? ` · ${e.n} Werte bis ${fmtTime(e.end)}` : ''}</span><span class="row-sub">${hypoContext(e.start)}</span></span></div>`)}</div>`
        : html`<p class="muted">Keine Werte unter ${fmtGlucose(st.hypoLimit, st.glucoseUnit, true)} im Zeitraum.</p>`}
    </section>
    ${moduleOn(st, 'nutrition') ? mealReactionCard(from, to) : ''}
    ${tr ? trainingGlucoseCard(tsToIso(from), tsToIso(to)) : ''}
    ${tail}`;
}

/** Was war vor einer Unterzuckerung (4 h davor)? Nur beschreibend. */
function hypoContext(ts) {
  const from = ts - 4 * 3600000;
  const parts = [];
  const meals = S.nutriLog.filter((e) => { const t = isoTimeToTs(e.date, e.time || '12:00'); return t >= from && t <= ts; });
  if (meals.length) parts.push(`davor gegessen: ${fmtInt(sumEntries(meals).totals.carbs)} g KH`);
  const sess = S.sessions.filter((x) => !x.isRestDay && x.timestamp >= from && x.timestamp <= ts);
  if (sess.length) parts.push('Training davor');
  const meds = S.medlog.filter((m) => m.ts >= from && m.ts <= ts);
  if (meds.length) parts.push(`${meds.length} Medikamenten-Einnahme${meds.length > 1 ? 'n' : ''} davor`);
  return parts.length ? parts.join(' · ') : 'In den 4 Stunden davor nichts eingetragen.';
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

/* ---------- Heute: Navigation ---------- */
Actions['day-prev'] = () => { S.day = addDays(S.day, -1); S.showAllValues = false; render(); };
Actions['day-next'] = () => { if (S.day < todayIso()) { S.day = addDays(S.day, 1); S.showAllValues = false; render(); } };
Actions['day-today'] = () => { S.day = todayIso(); render(); };
Actions['show-all-values'] = () => { S.showAllValues = true; render(); };
Actions['kpi-days'] = (el) => { S.kpiDays = Number(el.dataset.days); render(); };

/* ---------- Schnellerfassung „+“ (höchstens drei Tipps) ---------- */
Actions.quick = () => {
  const st = S.settings;
  const tiles = [
    { mod: 'glucose', act: 'glucose-new', iconName: 'drop', label: 'Blutzucker', color: '#ff3b30' },
    { mod: 'nutrition', act: 'food-search', iconName: 'food', label: 'Essen', color: '#34c759' },
    { mod: 'meds', act: 'med-quick', iconName: 'pill', label: 'Medikament', color: '#ff2d55' },
    { mod: 'body', act: 'bw-new', iconName: 'scale', label: 'Gewicht', color: '#5856d6' },
    { mod: 'bp', act: 'bp-new', iconName: 'heart', label: 'Blutdruck', color: '#af52de' },
    { mod: 'mood', act: 'mood-new', iconName: 'smile', label: 'Stimmung', color: '#ff9500' },
    { mod: ['activity', 'sleep', 'body', 'bp'], act: 'hi-clip', iconName: 'upload', label: 'Health holen', color: '#ff2d55' }
  ].filter((t) => (Array.isArray(t.mod) ? t.mod.some((m) => moduleOn(st, m)) : moduleOn(st, t.mod)));
  openSheet({
    id: 'quick',
    title: 'Schnell eintragen',
    body: () => html`
      <div class="quick-grid">${tiles.map((t) => html`<button type="button" class="quick-tile" data-act="${t.later ? 'later' : t.act}" data-later="${t.later || ''}">
        <span class="row-icon" style="background:${raw(t.color)}">${icon(t.iconName)}</span><span>${t.label}</span>${t.later ? html`<span class="small muted">${t.later}</span>` : ''}</button>`)}</div>
      ${moduleOn(st, 'water') ? html`<div class="field" style="margin-top:14px"><span class="field-label">Wasser (heute ${fmtInt((S.daily.get(todayIso()) || {}).waterMl || 0)} ml)</span>
        <div class="btn-row"><button type="button" class="btn" data-act="water-add" data-ml="250" data-close="1">${icon('water')}<span>+250 ml</span></button><button type="button" class="btn" data-act="water-add" data-ml="500" data-close="1">${icon('water')}<span>+500 ml</span></button></div></div>` : ''}`
  });
};
Actions.later = (el) => toast(`Kommt mit ${el.dataset.later}.`);

/* ---------- Blutzucker eintragen / bearbeiten ---------- */

function openGlucoseSheet(rec = null, opts = {}) {
  const st = S.settings;
  const unit = st.glucoseUnit;
  const iso = rec ? tsToIso(rec.ts) : (isValidIso(opts.date) ? opts.date : S.day);
  const time = rec ? fmtTime(rec.ts) : (iso === todayIso() ? nowTime() : (opts.time || '12:00'));
  Form.values = { context: rec ? rec.context || '' : (opts.context || guessContext()) };
  openSheet({
    id: 'glucose',
    title: rec ? 'Blutzucker bearbeiten' : 'Blutzucker eintragen',
    body: () => html`
      <div class="field"><label for="g-val">Wert</label><div class="input-unit big"><input class="input" id="g-val" name="value" inputmode="decimal" enterkeyhint="done" autocomplete="off" value="${rec ? glucoseToInput(rec.mgdl, unit) : ''}" ${rec ? '' : raw('autofocus')}><span class="unit">${unitLabel(unit)}</span></div></div>
      <div class="field-row">
        <div class="field"><label for="g-date">Datum</label><input class="input" id="g-date" name="date" type="date" value="${iso}" max="${todayIso()}"></div>
        <div class="field"><label for="g-time">Uhrzeit</label><input class="input" id="g-time" name="time" type="time" value="${time}"></div>
      </div>
      <div class="field"><span class="field-label">Situation</span>${chipGroup('context', Form.values.context, CONTEXTS.map((c) => ({ value: c.id, label: c.name })))}</div>
      <div class="field"><label for="g-note">Notiz (optional)</label><input class="input" id="g-note" name="note" maxlength="200" value="${rec ? rec.note || '' : ''}"></div>
      ${rec && rec.source === 'sensor' ? html`<p class="hint">Sensorwert aus einem Import.</p>` : ''}
      <p class="error-text" data-error hidden></p>`,
    foot: () => html`${rec ? html`<button type="button" class="btn" data-act="glucose-delete" data-id="${rec.id}" aria-label="Wert löschen">${icon('trash')}<span>Löschen</span></button>` : html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button>`}
      <button type="button" class="btn primary" data-act="glucose-save" data-id="${rec ? rec.id : ''}"><span>Sichern</span></button>`
  });
}
/** Vorschlag für die Situation nach Uhrzeit (änderbar). */
function guessContext() {
  const h = new Date().getHours();
  if (h >= 0 && h < 5) return 'night';
  return '';
}
Actions['glucose-new'] = (el) => { closeSheetIf('quick'); openGlucoseSheet(null, el && el.dataset ? { context: el.dataset.context || '', date: el.dataset.date || '', time: el.dataset.time || '' } : {}); };
Actions['glucose-edit'] = (el) => { const r = S.glucose.find((x) => x.id === el.dataset.id); if (r) openGlucoseSheet(r); };

Actions['glucose-save'] = async (el) => {
  const sheet = topSheet().el;
  const unit = S.settings.glucoseUnit;
  const old0 = el.dataset.id ? S.glucose.find((x) => x.id === el.dataset.id) : null;
  const mgdl = inputToMgdl(fieldVal(sheet, 'value'), unit, old0 ? old0.mgdl : null);
  const p = plausibility(mgdl);
  if (p === 'invalid') return showFormError(`Bitte einen Wert eingeben (${unit === 'mmol' ? 'z. B. 6,4' : 'z. B. 115'} ${unitLabel(unit)}).`);
  const date = fieldVal(sheet, 'date') || S.day;
  const time = parseTime(fieldVal(sheet, 'time')) || nowTime();
  const ts = isoTimeToTs(date, time);
  if (!isValidIso(date)) return showFormError('Bitte ein gültiges Datum wählen.');
  if (ts > Date.now() + 5 * 60000) return showFormError('Der Zeitpunkt liegt in der Zukunft.');
  if (p === 'ask') {
    const ok = await confirmDialog({ title: 'Ungewöhnlicher Wert', message: `${fmtGlucose(mgdl, unit, true)} liegt außerhalb von ${fmtGlucose(20, unit)}–${fmtGlucose(600, unit, true)}. Stimmt der Wert?`, ok: 'Ja, sichern', cancel: 'Korrigieren' });
    if (!ok) return;
  }
  const id = el.dataset.id;
  const old = id ? S.glucose.find((x) => x.id === id) : null;
  const rec = { ...(old || {}), id: old ? old.id : uid('g'), ts, mgdl, source: old ? old.source : 'manual', context: Form.values.context || '', note: fieldVal(sheet, 'note').trim().slice(0, 200) };
  await Storage.put('glucose', rec);
  S.glucose = S.glucose.filter((x) => x.id !== rec.id).concat(rec).sort((a, b) => a.ts - b.ts);
  S.day = tsToIso(ts);
  closeAllSheets();
  S.counts.glucose = S.glucose.length;
  render();
  const c = classify(mgdl, S.settings);
  toast(`${fmtGlucose(mgdl, unit, true)} gesichert · ${c.label}`, { type: 'success' });
};

Actions['glucose-delete'] = async (el) => {
  const ok = await confirmDialog({ title: 'Wert löschen?', message: 'Der Blutzuckerwert wird gelöscht.', ok: 'Löschen', danger: true });
  if (!ok) return;
  await Storage.del('glucose', el.dataset.id);
  S.glucose = S.glucose.filter((x) => x.id !== el.dataset.id);
  S.counts.glucose = S.glucose.length;
  closeAllSheets();
  render();
  toast('Wert gelöscht');
};

Actions['water-add'] = async (el) => {
  const ml = Number(el.dataset.ml) || 0;
  const date = S.tab === 'today' && !el.dataset.close ? S.day : todayIso();
  const cur = (S.daily.get(date) || {}).waterMl || 0;
  await updateDaily(date, { waterMl: cur + ml });
  if (el.dataset.close) closeSheetIf('quick');
  render();
  haptic();
  toast(`+${fmtInt(ml)} ml Wasser · ${fmtInt(cur + ml)} ml`, { action: { label: 'Rückgängig', act: 'water-undo' }, duration: 5000 });
  S.lastWater = { date, before: cur };
};
Actions['water-undo'] = async () => {
  if (!S.lastWater) return;
  await updateDaily(S.lastWater.date, { waterMl: S.lastWater.before });
  S.lastWater = null;
  render();
};

const MOOD_LABELS = ['sehr schlecht', 'eher schlecht', 'mittel', 'eher gut', 'sehr gut'];
Actions['mood-new'] = () => {
  closeSheetIf('quick');
  const date = S.tab === 'today' ? S.day : todayIso();
  const cur = S.daily.get(date) || {};
  Form.values = { mood: cur.mood || '', energy: cur.energy || '' };
  openSheet({
    id: 'mood',
    title: `Stimmung & Energie · ${dayLabel(date)}`,
    body: () => html`
      <div class="field"><span class="field-label">Stimmung</span>${chipGroup('mood', Form.values.mood, MOOD_LABELS.map((l, i) => ({ value: i + 1, label: `${i + 1} · ${l}` })))}</div>
      <div class="field"><span class="field-label">Energie</span>${chipGroup('energy', Form.values.energy, MOOD_LABELS.map((l, i) => ({ value: i + 1, label: `${i + 1} · ${l}` })))}</div>
      <div class="field"><label for="m-note">Notiz zum Tag (optional)</label><input class="input" id="m-note" name="note" maxlength="300" value="${cur.note || ''}"></div>`,
    foot: () => html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button><button type="button" class="btn primary" data-act="mood-save" data-date="${date}"><span>Sichern</span></button>`
  });
};
Actions['mood-save'] = async (el) => {
  const note = fieldVal(topSheet().el, 'note').trim().slice(0, 300);
  const toLvl = (v) => { const n = Number(v); return n >= 1 && n <= 5 ? n : null; };
  await updateDaily(el.dataset.date, { mood: toLvl(Form.values.mood), energy: toLvl(Form.values.energy), note });
  closeAllSheets();
  render();
  toast('Gesichert', { type: 'success' });
};

/* ---------- Blutdruck ---------- */
Actions['bp-new'] = () => {
  closeSheetIf('quick');
  const iso = S.tab === 'today' ? S.day : todayIso();
  openSheet({
    id: 'bp',
    title: 'Blutdruck eintragen',
    body: () => html`
      <div class="field-row three">
        <div class="field"><label for="bp-sys">Systolisch</label><input class="input" id="bp-sys" name="sys" inputmode="numeric" autofocus></div>
        <div class="field"><label for="bp-dia">Diastolisch</label><input class="input" id="bp-dia" name="dia" inputmode="numeric"></div>
        <div class="field"><label for="bp-pulse">Puls</label><input class="input" id="bp-pulse" name="pulse" inputmode="numeric" placeholder="optional"></div>
      </div>
      <p class="hint" style="margin-top:-6px">in mmHg · Puls in Schlägen pro Minute</p>
      <div class="field-row">
        <div class="field"><label for="bp-date">Datum</label><input class="input" id="bp-date" name="date" type="date" value="${iso}" max="${todayIso()}"></div>
        <div class="field"><label for="bp-time">Uhrzeit</label><input class="input" id="bp-time" name="time" type="time" value="${iso === todayIso() ? nowTime() : '08:00'}"></div>
      </div>
      <p class="error-text" data-error hidden></p>`,
    foot: () => html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button><button type="button" class="btn primary" data-act="bp-save"><span>Sichern</span></button>`
  });
};
Actions['bp-save'] = async () => {
  const el = topSheet().el;
  const sys = parseNum(fieldVal(el, 'sys'));
  const dia = parseNum(fieldVal(el, 'dia'));
  const pulseRaw = fieldVal(el, 'pulse').trim();
  const pulse = parseNum(pulseRaw);
  if (sys === null || dia === null || sys < LIMITS.sys[0] || sys > LIMITS.sys[1] || dia < LIMITS.dia[0] || dia > LIMITS.dia[1] || dia >= sys) return showFormError('Bitte beide Werte eingeben, z. B. 135 und 85.');
  if (pulseRaw && (pulse === null || pulse < 25 || pulse > 250)) return showFormError('Puls bitte zwischen 25 und 250.');
  const date = fieldVal(el, 'date') || todayIso();
  const ts = isoTimeToTs(date, parseTime(fieldVal(el, 'time')) || nowTime());
  const rec = { id: uid('bp'), ts, sys: Math.round(sys), dia: Math.round(dia), pulse: pulseRaw ? Math.round(pulse) : null };
  await Storage.put('vitals', rec);
  S.vitals = S.vitals.concat(rec).sort((a, b) => a.ts - b.ts);
  closeAllSheets();
  render();
  toast(`${rec.sys}/${rec.dia} mmHg gesichert`, { type: 'success' });
};

/* ---------- Laborwerte (HbA1c) ---------- */
Actions['lab-new'] = () => {
  openSheet({
    id: 'lab',
    title: 'HbA1c-Laborwert',
    body: () => html`
      <div class="field-row">
        <div class="field"><label for="lab-val">HbA1c</label><div class="input-unit"><input class="input" id="lab-val" name="value" inputmode="decimal" autofocus><span class="unit">%</span></div></div>
        <div class="field"><label for="lab-date">Datum</label><input class="input" id="lab-date" name="date" type="date" value="${todayIso()}" max="${todayIso()}"></div>
      </div>
      ${S.labValues.length ? html`<div class="list">${S.labValues.slice().sort((a, b) => b.date.localeCompare(a.date)).map((l) => html`<div class="row" data-key="lab-${l.id}"><span class="row-main"><span class="row-title">${fmtNum(l.value, 1)} %</span><span class="row-sub">${fmtDate(l.date, 'numeric')}</span></span><button type="button" class="icon-btn" data-act="lab-delete" data-id="${l.id}" aria-label="Laborwert vom ${fmtDate(l.date, 'numeric')} löschen">${icon('trash')}</button></div>`)}</div>` : ''}
      <p class="error-text" data-error hidden></p>`,
    foot: () => html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button><button type="button" class="btn primary" data-act="lab-save"><span>Sichern</span></button>`
  });
};
Actions['lab-save'] = async () => {
  const el = topSheet().el;
  const v = parseNum(fieldVal(el, 'value'));
  const date = fieldVal(el, 'date');
  if (v === null || v < LIMITS.hba1c[0] || v > LIMITS.hba1c[1]) return showFormError('Bitte den HbA1c in Prozent eingeben (z. B. 7,2).');
  if (!isValidIso(date)) return showFormError('Bitte ein Datum wählen.');
  S.labValues = S.labValues.concat({ id: uid('lab'), type: 'hba1c', date, value: Math.round(v * 10) / 10 });
  await Storage.setMeta('labValues', S.labValues);
  closeAllSheets();
  render();
  toast('Laborwert gesichert', { type: 'success' });
};
Actions['lab-delete'] = async (el) => {
  S.labValues = S.labValues.filter((l) => l.id !== el.dataset.id);
  await Storage.setMeta('labValues', S.labValues);
  refreshSheet('lab');
  render();
};

/* ---------- Sensor-CSV importieren ---------- */
Actions['csv-import'] = () => {
  S.csv = null;
  openSheet({
    id: 'csv',
    title: 'Sensordaten importieren',
    body: () => {
      const c = S.csv;
      const unit = S.settings.glucoseUnit;
      if (!c || !c.res) {
        return html`<p style="margin-top:0">CSV-Export deines Sensors bzw. Messgeräts wählen (z. B. LibreView, Dexcom Clarity). Vorhandene Werte bleiben unverändert, doppelte werden übersprungen.</p>
          <div class="field"><label for="csv-file">CSV-Datei</label><input class="input" id="csv-file" type="file" accept=".csv,.txt,.tsv,text/csv,text/plain" data-act="csv-file"></div>
          <p class="error-text" data-error ${c && c.error ? '' : raw('hidden')}>${c && c.error ? c.error : ''}</p>
          <p class="hint">Einen eigenen Leser für deinen Sensor baue ich, sobald du eine Beispieldatei hast.</p>`;
      }
      const r = c.res;
      const first = c.fresh[0];
      const last = c.fresh[c.fresh.length - 1];
      return html`
        <table class="preview-table">
          <tr><td>Gefundene Werte</td><td>${fmtInt(r.rows.length)}</td></tr>
          <tr><td>Neu</td><td>${fmtInt(c.fresh.length)}</td></tr>
          <tr><td>Schon vorhanden / doppelt</td><td>${fmtInt(c.duplicates)}</td></tr>
          <tr><td>Übersprungene Zeilen</td><td>${fmtInt(r.skipped)}</td></tr>
          ${r.outOfRange ? html`<tr><td>Außerhalb des Messbereichs (LO/HI)</td><td>${fmtInt(r.outOfRange)}</td></tr>` : ''}
          <tr><td>Einheit in der Datei</td><td>${unitLabel(r.unit)}</td></tr>
          ${first ? html`<tr><td>Zeitraum</td><td>${fmtDate(tsToIso(first.ts), 'numeric')} – ${fmtDate(tsToIso(last.ts), 'numeric')}</td></tr>` : ''}
        </table>
        ${r.ambiguousOrder || c.orderForced ? html`<div class="field" style="margin-top:14px"><span class="field-label">Datumsformat in der Datei</span>
          ${chipGroup('csvOrder', r.order, [{ value: 'dmy', label: 'Tag/Monat/Jahr' }, { value: 'mdy', label: 'Monat/Tag/Jahr' }])}
          <p class="hint">Die Datei lässt beides zu. Prüfe den ersten Wert unten.</p></div>` : ''}
        ${c.fresh.length ? html`<p class="section-label">Erste Werte</p><div class="list">${c.fresh.slice(0, 5).map((x, i) => html`<div class="row" data-key="csv-${i}"><span class="row-main"><span class="row-title">${fmtDate(tsToIso(x.ts), 'numeric')} · ${fmtTime(x.ts)} Uhr</span></span><span class="row-value">${fmtGlucose(x.mgdl, unit, true)}</span></div>`)}</div>` : html`<p class="muted">Keine neuen Werte – alles war schon da.</p>`}
        ${r.outOfRange ? html`<p class="hint">„LO“ wird als 39 mg/dL, „HI“ als 401 mg/dL gespeichert – mit Hinweis im Eintrag, weil der Sensor den genauen Wert nicht kennt.</p>` : ''}
        <p class="hint">Zeiten ohne Zeitzonenangabe gelten als Ortszeit dieses Geräts (inkl. Sommerzeit).</p>`;
    },
    foot: () => (S.csv && S.csv.res ? html`<button type="button" class="btn" data-act="csv-reset"><span>Andere Datei</span></button><button type="button" class="btn primary" data-act="csv-apply" ${S.csv.fresh.length ? '' : raw('disabled')}><span>${fmtInt(S.csv.fresh.length)} übernehmen</span></button>` : null),
    onClose: () => { S.csv = null; }
  });
};
function csvAnalyse(text, order) {
  const res = parseGlucoseCsv(text, order ? { order } : {});
  if (!res.ok) { S.csv = { text, error: res.error }; refreshSheet('csv'); return; }
  const { fresh, duplicates } = dedupeAgainst(res.rows, S.glucose);
  S.csv = { text, res, fresh, duplicates, orderForced: Boolean(order) };
  refreshSheet('csv');
}
Actions['csv-file'] = async (el, ev) => {
  if (ev.type !== 'change' || !el.files || !el.files[0]) return;
  try { csvAnalyse(await readFileText(el.files[0])); } catch (_) { S.csv = { error: 'Die Datei konnte nicht gelesen werden.' }; refreshSheet('csv'); }
};
Actions['csv-reset'] = () => { S.csv = null; refreshSheet('csv'); };
Form.hooks.csvOrder = (value) => { if (S.csv && S.csv.text) csvAnalyse(S.csv.text, value); };
Actions['csv-apply'] = async () => {
  const c = S.csv;
  if (!c || !c.fresh.length) return;
  const recs = c.fresh.map((r) => ({ id: uid('s'), ts: r.ts, mgdl: r.mgdl, source: r.source, context: '', note: r.bound ? OUT_NOTE[r.bound] : '' }));
  await Storage.putMany('glucose', recs);
  S.glucose = S.glucose.concat(recs).sort((a, b) => a.ts - b.ts);
  S.counts.glucose = S.glucose.length;
  S.csv = null;
  closeAllSheets();
  render();
  toast(`${plural(recs.length, 'Wert', 'Werte')} übernommen`, { type: 'success' });
};

/* ---------- Beispieldaten ---------- */
Actions['toggle-demo'] = async (el) => {
  if (el.checked) {
    const recs = demoReadings(Date.now());
    await Storage.putMany('glucose', recs);
    toast('Beispieldaten eingefügt (14 Tage)');
  } else {
    await Storage.delMany('glucose', S.glucose.filter((r) => r.demo).map((r) => r.id));
    toast('Beispieldaten entfernt');
  }
  await loadRecords();
  await refreshCounts();
  render();
};

/* ---------- Mehr ---------- */

function viewMore() {
  const unseen = S.seenChangelog !== APP_VERSION;
  return html`
    ${pageHead('Mehr')}
    ${updateBanner()}
    ${isStandalone() ? '' : html`<div class="banner info" data-key="install-hint">${icon('phone')}<div class="banner-body"><p class="banner-title">Zum Home-Bildschirm hinzufügen</p><p>Dann startet GlukoLog wie eine App und Safari löscht deine Daten nicht nach 7 Tagen ohne Besuch.</p><button type="button" class="link" data-act="open-install">So geht’s</button></div></div>`}
    <div class="list" data-key="more-main">
      ${navRow({ act: 'go-sub', data: { sub: 'settings' }, iconName: 'gear', title: 'Einstellungen', sub: 'Steckbrief, Zielwerte, Module, Erscheinungsbild', color: '#8e8e93' })}
      ${moduleOn(S.settings, 'training') ? navRow({ act: 'go-sub', data: { sub: 'plan' }, iconName: 'calendar', title: 'Trainingsplan', sub: S.splits.length ? `${S.splits.length} ${S.splits.length === 1 ? 'Trainingstag' : 'Trainingstage'} im Plan` : 'Noch kein Plan', color: '#34c759' }) : ''}
      ${moduleOn(S.settings, 'training') ? navRow({ act: 'go-sub', data: { sub: 'library' }, iconName: 'dumbbell', title: 'Übungen & Geräte', sub: `${S.exercises.length} ${S.exercises.length === 1 ? 'Übung' : 'Übungen'}`, color: '#30b0c7' }) : ''}
      ${navRow({ act: 'go-sub', data: { sub: 'data' }, iconName: 'database', title: 'Daten & Backup', sub: S.lastBackupAt ? `Letztes Backup ${fmtDate(todayLocal(S.lastBackupAt), 'numeric')}` : 'Noch kein Backup', color: '#0a84ff' })}
    </div>
    <div class="list" data-key="more-health">
      ${moduleOn(S.settings, 'body') ? navRow({ act: 'go-sub', data: { sub: 'body' }, iconName: 'scale', title: 'Körper & Gewicht', sub: S.bodyWeights.length ? `${S.bodyWeights.length} ${S.bodyWeights.length === 1 ? 'Check-in' : 'Check-ins'}` : 'Gewicht, Umfänge, Ziel', color: '#5856d6' }) : ''}
      ${navRow({ act: 'go-sub', data: { sub: 'health' }, iconName: 'heart', title: 'Gesundheit', sub: 'Medikamente, Schlaf, Puls, Blutdruck, Apple Health', color: '#ff2d55' })}
    </div>
    <div class="list" data-key="more-report">
      ${navRow({ act: 'go-sub', data: { sub: 'report' }, iconName: 'chart', title: 'Arztbericht', sub: `druckbar · Vorgabe ${S.settings.reportDays} Tage`, color: '#5856d6' })}
    </div>
    <div class="list" data-key="more-help">
      ${navRow({ act: 'go-sub', data: { sub: 'help' }, iconName: 'info', title: 'Hilfe & Anleitungen', sub: 'Installieren, Sichern, Sensor-CSV, Apple Health, Arztbericht', color: '#34c759' })}
      ${navRow({ act: 'intro-open', iconName: 'sparkle', title: 'Einführung', sub: 'Fünf kurze Seiten zum Start', color: '#ff9500' })}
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
      ${navRow({ act: 'open-targets', iconName: 'target', title: 'Blutzucker-Zielbereich', sub: SOURCE_SHORT[st.targetSource], value: `${fmtGlucose(st.targetLow, unit)}–${fmtGlucose(st.targetHigh, unit)}`, color: '#34c759' })}
      ${navRow({ act: 'open-targets', iconName: 'alert', title: 'Unterzucker-Grenze', sub: SOURCE_SHORT[st.hypoSource], value: `unter ${fmtGlucose(st.hypoLimit, unit)}`, color: '#ff3b30' })}
      ${navRow({ act: 'open-hypo-plan', iconName: 'edit', title: 'Vorgehen bei Unterzucker', sub: st.hypoPlan ? st.hypoPlan : HYPO_PLAN_HINT, color: '#ff9500' })}
      ${navRow({ act: 'open-targets', iconName: 'drop', title: 'HbA1c-Ziel', sub: st.hba1cTarget === null ? 'noch keins' : SOURCE_SHORT[st.hba1cTargetSource], value: st.hba1cTarget === null ? '–' : `${fmtNum(st.hba1cTarget, 1)} %`, color: '#5856d6' })}
      ${navRow({ act: 'open-targets', iconName: 'heart', title: 'Blutdruck-Ziel', sub: st.bpTargetSys === null ? 'noch keins – Werte ohne Einordnung' : `${SOURCE_SHORT[st.bpTargetSource] || 'selbst genannt'} · Messungen werden dagegen eingeordnet`, value: st.bpTargetSys === null ? '–' : `${st.bpTargetSys}/${st.bpTargetDia}`, color: '#ff2d55' })}
      ${navRow({ act: 'open-targets', iconName: 'water', title: 'Tagesziele', sub: `Wasser ${st.waterGoalMl === null ? '–' : `${fmtInt(st.waterGoalMl)} ml`} · Schritte ${st.stepsGoal === null ? '–' : fmtInt(st.stepsGoal)}`, color: '#0a84ff' })}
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
      <div class="row" data-key="demo-row"><span class="row-icon" style="background:#8e8e93">${icon('sparkle')}</span><span class="row-main"><span class="row-title">Beispieldaten</span><span class="row-sub">14 Tage Beispiel-Blutzucker zum Ausprobieren; lassen sich wieder entfernen</span></span>${switchHtml({ act: 'toggle-demo', checked: S.hasDemo, label: 'Beispieldaten' })}</div>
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
    <section class="card" data-key="import-card">
      <h2 class="card-title">${icon('drop')}<span class="grow">Sensordaten</span></h2>
      <p class="muted" style="margin-top:0">CSV-Export von LibreView, Dexcom Clarity oder anderen – nur ergänzen, Dubletten werden übersprungen.</p>
      <button type="button" class="btn" data-act="csv-import">${icon('upload')}<span>CSV importieren</span></button>
      <button type="button" class="btn" data-act="hi-open" style="margin-top:8px">${icon('heart')}<span>Apple Health importieren</span></button>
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
  const targetChanged = st.targetWeightKg !== S.settings.targetWeightKg;
  await saveSettings(st);
  if (targetChanged) { await syncTargetFromProfile(st.targetWeightKg); render(); }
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
  const g = (name) => inputToMgdl(fieldVal(el, name), unit, S.settings[name]);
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
// Geschütztes Leerzeichen davor: der Info-Knopf bricht nie allein in eine neue Zeile.
const infoBtn = (k) => html`\u00a0${infoButton(k, `Erklärung: ${INFO[k].title}`)}`;
const LAB_NOTE = 'Rechenwert aus deinen eingetragenen Daten – ersetzt keinen Laborwert und keine ärztliche Auswertung.';
Object.assign(INFO, {
  tir: {
    title: 'Zeit im Zielbereich (TIR)',
    text: [
      'Anteil deiner Werte im eigenen Zielbereich (Vorgabe 70–180 mg/dL), daneben darunter (TBR) und darüber (TAR).',
      'Mit Sensordaten: Anteil der Messzeit. Mit Handmessungen: Anteil der Messungen – das ist nur ein grober Anhalt, weil meist zu bestimmten Zeiten gemessen wird.',
      'Quelle: Battelino T. et al., „Clinical Targets for CGM Data Interpretation: Recommendations From the International Consensus on Time in Range“, Diabetes Care 2019. Die Werte 70–180 sind eine allgemeine Vorgabe – stimme deine Zielwerte mit deinem Arzt ab.'
    ]
  },
  tbr: {
    title: 'Unter dem Zielbereich (TBR)',
    text: [
      'Anteil der Werte unter deiner Untergrenze. In Klammern: Anteil unter 54 mg/dL (3,0 mmol/L), wie im Konsens getrennt ausgewiesen.',
      'Quelle: Battelino T. et al., Diabetes Care 2019.'
    ]
  },
  mean: {
    title: 'Mittelwert',
    text: [
      'Arithmetisches Mittel aller Werte im gewählten Zeitraum: Summe ÷ Anzahl. Mit Sensordaten werden nur Sensorwerte gemittelt, sonst deine Handmessungen.',
      'Quelle: mittlere Glukose als Kennzahl nach Battelino T. et al., Diabetes Care 2019 (Time-in-Range-Konsens).'
    ]
  },
  sd: {
    title: 'Standardabweichung (SD)',
    text: [
      'Wie weit die Werte im Mittel um den Mittelwert streuen: SD = √( Σ (Wert − Mittelwert)² ÷ (Anzahl − 1) ) – die Stichproben-Standardabweichung, in derselben Einheit wie die Werte.',
      'Quelle: Danne T. et al., „International Consensus on Use of Continuous Glucose Monitoring“, Diabetes Care 2017.'
    ]
  },
  'hypo-events': {
    title: 'Unterzuckerungen (Zählung)',
    text: [
      'Gezählt werden Ereignisse, nicht einzelne Werte: Werte unter deiner Unterzucker-Grenze, die höchstens 30 Minuten auseinanderliegen, bilden ein Ereignis. Angezeigt werden Beginn, tiefster Wert und Anzahl der Werte.',
      'Das ist eine einfache eigene Zählung. Die Konsens-Definition für Sensordaten verlangt zusätzlich mindestens 15 Minuten unter der Grenze (Danne T. et al., „International Consensus on Use of Continuous Glucose Monitoring“, Diabetes Care 2017) – mit Handmessungen lässt sich die Dauer nicht bestimmen.'
    ]
  },
  cv: {
    title: 'Variationskoeffizient (CV)',
    text: [
      'Schwankung der Werte: CV = Standardabweichung ÷ Mittelwert × 100 %. Die Standardabweichung ist die Stichproben-Standardabweichung.',
      'Quelle: Danne T. et al., „International Consensus on Use of Continuous Glucose Monitoring“, Diabetes Care 2017; Battelino T. et al., Diabetes Care 2019.'
    ]
  },
  gmi: {
    title: 'GMI (Glukose-Management-Indikator)',
    text: [
      'Schätzt aus dem Sensor-Mittelwert, wo ein HbA1c ungefähr liegen könnte: GMI (%) = 3,31 + 0,02392 × Mittelwert in mg/dL.',
      'Wird nur gezeigt bei mindestens 14 Tagen Sensordaten mit mindestens 70 % Abdeckung. Aus Handmessungen wird kein GMI berechnet.',
      'Quelle: Bergenstal R. M. et al., „Glucose Management Indicator (GMI)“, Diabetes Care 2018. Der GMI kann deutlich vom Labor-HbA1c abweichen.'
    ]
  },
  profile: {
    title: 'Tagesprofil',
    text: [
      'Alle Werte des Zeitraums nach Uhrzeit in Stundenfenster sortiert. Linie: Median (50 %). Dunkle Fläche: mittlere Hälfte (25–75 %). Helle Fläche: 5–95 %.',
      'Angelehnt an das „Ambulante Glukoseprofil“ (AGP), Battelino T. et al., Diabetes Care 2019. Bei wenigen Handmessungen ist das Profil nur grob.'
    ]
  },
  trend: {
    title: 'Trendpfeil',
    text: [
      'Nur bei Sensordaten: Änderung gegenüber dem Wert vor 10–20 Minuten, umgerechnet auf mg/dL pro Minute. → unter 1 · ↗/↘ 1–2 · ↑/↓ 2–3 · ⇈/⇊ über 3 mg/dL pro Minute.',
      'Rechnet nur rückwärts und sagt nichts über den weiteren Verlauf voraus.'
    ]
  },
  meal: {
    title: 'Blutzucker rund um Mahlzeiten',
    text: [
      'Davor: dein letzter Blutzuckerwert bis 60 Minuten vor dem ersten Eintrag der Mahlzeit. Danach: der höchste Wert in den 3 Stunden nach diesem Zeitpunkt. Die Differenz ist einfach „höchster danach minus davor“.',
      'Nur beschreibend – hängt stark davon ab, wann gemessen wurde. Mit Sensordaten ist der Höchstwert genauer als mit einzelnen Messungen.'
    ]
  },
  hba1c: {
    title: 'HbA1c (Laborwert)',
    text: ['Hier trägst du den HbA1c aus deinem Laborbefund ein. GlukoLog rechnet damit nichts aus, sondern zeigt ihn neben deinen eigenen Werten an. Das Ziel 7,0 % hast du selbst genannt.']
  }
});
Actions.info = (el) => {
  const i = INFO[el.dataset.keyInfo];
  if (!i) return;
  openSheet({ id: 'info', title: i.title, body: () => html`${[].concat(i.text).map((t, n) => html`<p ${n ? '' : raw('style="margin-top:0"')}>${t}</p>`)}<p class="hint">${LAB_NOTE}</p><p class="hint">${NOT_MEDICAL}</p>` });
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
  cancelTrainingDrafts();
  // Offene „Rückgängig“-Hinweise weg, damit nichts Altes in die leere Datenbank zurückgeschrieben wird
  const toastWrap = document.getElementById('toasts');
  if (toastWrap) toastWrap.replaceChildren();
  Object.assign(S, { lastWater: null, lastRemovedEntry: null, lastCopy: null });
  await Storage.clearAll();
  try { localStorage.removeItem(THEME_KEY); } catch (_) { /* egal */ }
  // Auch im Arbeitsspeicher alles zurück (loadAll liest die nun leere Datenbank)
  Object.assign(S, { importPreview: null, csv: null, hi: null, medDay: null, wgEdit: null, weightGoals: null, medications: [], netDraft: null, drafts: null, draft: null, trainingDay: null, hmSel: null, progressKey: null, introStep: 0, helpOpen: null, mealAll: false, sub: null, tab: 'today', day: todayIso(), foodDay: todayIso(), foodQuery: '' });
  await loadAll();
  await Storage.setMeta('appBuild', APP_BUILD);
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

/** Live-Eingaben (Suche, Mengen-Vorschau): data-input → Actions[…]. */
function onInput(ev) {
  const el = ev.target.closest('[data-input]');
  if (!el) return;
  const fn = Actions[el.dataset.input];
  if (fn) Promise.resolve(fn(el, ev)).catch((e) => console.error(e));
}

function onScroll() {
  const tb = $('#topbar');
  if (tb) tb.classList.toggle('scrolled', window.scrollY > 40);
}

/* ---------- Start ---------- */
async function boot() {
  initChartTips();
  // Diagramme sind auf die Kartenbreite gerechnet: bei Drehen/Größenänderung neu zeichnen
  let rsT = null;
  let rsW = document.documentElement.clientWidth;
  window.addEventListener('resize', () => {
    clearTimeout(rsT);
    rsT = setTimeout(() => { const w = document.documentElement.clientWidth; if (w !== rsW) { rsW = w; render(); } }, 200);
  });
  // Farbschema hat das Start-Skript (theme-boot.js) schon gesetzt – erst nach dem Laden erneut anwenden
  await Storage.init();
  Storage.onWriteError = () => toast('Speichern fehlgeschlagen – ist der Gerätespeicher voll?');
  const meta = await loadAll();
  const firstStart = !meta.settings && !meta.introDone;
  applyTheme();
  // Neue Version zum ersten Mal gestartet: Schnappschuss, falls er vor dem Update nicht möglich war
  if (meta.appBuild && meta.appBuild !== APP_BUILD) {
    const snap = meta.preUpdateSnapshot;
    if (!snap || snap.takenAt < Date.now() - 10 * 60000) { try { await takeSnapshot('update'); } catch (_) { /* weiter */ } }
  }
  if (meta.appBuild !== APP_BUILD) await Storage.setMeta('appBuild', APP_BUILD);
  S.ready = true;
  setRenderer(renderView);
  document.addEventListener('click', onEvent);
  document.addEventListener('change', onEvent);
  document.addEventListener('input', onInput);
  window.addEventListener('scroll', onScroll, { passive: true });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushTrainingDrafts(); });
  window.addEventListener('pagehide', () => flushTrainingDrafts());
  initDragSort();
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && topSheet()) closeSheet(); });
  render();
  if (firstStart) openIntro(0);   // Einführung beim allerersten Start
  registerSW();
  window.__GLUKOLOG__ = { S, Storage, render, build: APP_BUILD };
}

boot().catch((e) => {
  console.error(e);
  const v = document.getElementById('view');
  if (v) v.innerHTML = '<div class="card" style="margin-top:80px"><h2>GlukoLog konnte nicht starten</h2><p>Bitte die Seite neu laden. Deine Daten bleiben erhalten.</p></div>';
});
