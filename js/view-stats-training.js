/* ==========================================================================
   GlukoLog · Statistik, Bereich „Training“
   Konsistenz · Muskel-Heatmap · Verteilung · Verlauf je Übung · Verlauf
   Blutzucker rund ums Training (nur beschreibend, ohne Bewertung).
   ========================================================================== */

import { html, raw, icon, cls, todayIso, addDays, fmtDate, fmtInt, plural, parseIso } from './utils.js';
import { moduleOn } from './settings.js';
import { fmtGlucose } from './glucose.js';
import { lineSvg } from './charts.js';
import { S, Actions, render, zoneBadge, INFO } from './core.js';
import { infoButton } from './ui.js';
import {
  isWorkoutSession, calcConsistency, calcMuscleSymmetry, exerciseProgress, glucoseAroundSession, fmtDurationShort, sessionSummary,
  sessionEnergy, shortSplitName, unitLabel, SKIP_META
} from './training-math.js';
import { exerciseName, machineName, unitOf, entryUnit, bodyKg, fmtLoadU } from './training-state.js';
import { computeMuscleHeatmap, renderHeatmapCard } from './heatmap.js';
import { openDay } from './view-training.js';

const WEEKS = 12;

export function viewTrainingStats() {
  const today = todayIso();
  const workouts = S.sessions.filter(isWorkoutSession);
  if (!S.sessions.length) {
    return html`<section class="card empty" data-key="ts-empty">${icon('dumbbell')}<p><b>Noch kein Training gespeichert</b></p><p class="muted">Sobald du Einheiten einträgst, siehst du hier Konsistenz, Heatmap und Verlauf je Übung.</p>
      <button type="button" class="btn primary" data-act="tab" data-tab="training">${icon('dumbbell')}<span>Zum Training</span></button></section>`;
  }
  return html`
    ${consistencyCard(today)}
    ${heatmapCard(today)}
    ${symmetryCard(today)}
    ${progressCard(workouts)}
    ${moduleOn(S.settings, 'glucose') ? trainingGlucoseCard(addDays(today, -89), today, 'ts-bg') : ''}
    ${historyCard()}`;
}

/* ---------- Konsistenz ---------- */
function consistencyCard(today) {
  const c = calcConsistency(S.sessions, today, WEEKS);
  return html`<section class="card" data-key="ts-cons" aria-labelledby="h-tscons">
    <h2 class="card-title" id="h-tscons">${icon('calendar')}<span class="grow">Konsistenz</span>${infoButton('train-consistency', 'Erklärung: Konsistenz')}</h2>
    <div class="kv">
      <div class="kv-item"><span class="kv-label">Einheiten 28 Tage</span><span class="kv-value num">${c.workouts28}</span></div>
      <div class="kv-item"><span class="kv-label">Wochen in Folge</span><span class="kv-value num">${c.currentStreakWeeks}</span><span class="kv-sub">längste: ${c.bestStreakWeeks}</span></div>
      <div class="kv-item"><span class="kv-label">Geskippt · krank</span><span class="kv-value num">${c.skipped28} · ${c.sick28}</span><span class="kv-sub">letzte 28 Tage</span></div>
    </div>
    <div class="cons-bars" role="img" aria-label="Einheiten je Woche, letzte ${WEEKS} Wochen: ${c.grid.map((w) => `KW ab ${fmtDate(w.monday, 'short')}: ${w.workouts}`).join(', ')}">
      ${c.grid.map((w) => html`<div class="cons-col"><span class="cons-n num">${w.workouts || ''}</span><span class="cons-bar" style="height:${Math.round((w.workouts / c.maxWeek) * 100)}%"></span><span class="cons-lbl num">${parseIso(w.monday).getDate()}.</span></div>`)}
    </div>
    <p class="small muted">Säulen: Einheiten je Woche (Beschriftung: Montag der Woche).</p>
  </section>`;
}

/* ---------- Heatmap ---------- */
function heatmapCard(today) {
  const range = S.hmRange === '4w' ? '4w' : 'week';
  const data = computeMuscleHeatmap({ sessions: S.sessions, exercises: S.exercises, machines: S.machines, volumeTargets: S.volumeTargets, today, range });
  return html`<section class="card" data-key="ts-hm" aria-labelledby="h-tshm">
    <h2 class="card-title" id="h-tshm">${icon('dumbbell')}<span class="grow">Muskel-Heatmap</span>${infoButton('train-heatmap', 'Erklärung: Muskel-Heatmap')}</h2>
    ${renderHeatmapCard(data, { range, selectedId: S.hmSel || 'Brust' })}
    <button type="button" class="link" data-act="vol-targets">${icon('target')} Wochenziele je Muskelgruppe</button>
  </section>`;
}
Actions['hm-range'] = (el) => { S.hmRange = el.dataset.v === '4w' ? '4w' : 'week'; render(); };
Actions['hm-select'] = (el) => { S.hmSel = el.dataset.muscle; render(); };

/* ---------- Verteilung ---------- */
function shareBar(aLabel, a, aShare, bLabel, b, bShare) {
  return html`<div class="share">
    <div class="share-head small"><span>${aLabel} <b class="num">${aShare} %</b> <span class="muted num">(${plural(a, 'Satz', 'Sätze')})</span></span><span>${bLabel} <b class="num">${bShare} %</b></span></div>
    <div class="share-bar" aria-hidden="true"><i style="width:${aShare}%"></i></div>
  </div>`;
}
function symmetryCard(today) {
  const m = calcMuscleSymmetry(S.sessions, S.exercises, today, 28);
  return html`<section class="card" data-key="ts-sym" aria-labelledby="h-tssym">
    <h2 class="card-title" id="h-tssym">${icon('chart')}<span class="grow">Verteilung der Sätze</span>${infoButton('train-symmetry', 'Erklärung: Verteilung der Sätze')}</h2>
    ${m.enough ? html`${shareBar('Drücken', m.push, m.pushShare, 'Ziehen', m.pull, m.pullShare)}${shareBar('Oberkörper', m.upper, m.upperShare, 'Unterkörper', m.lower, m.lowerShare)}
      <p class="small muted">Arbeitssätze der letzten 28 Tage. Nur eine Übersicht – wie du verteilst, entscheidest du.</p>`
      : html`<p class="muted">Für eine Übersicht braucht es mindestens 6 Arbeitssätze in den letzten 28 Tagen.</p>`}
  </section>`;
}

/* ---------- Verlauf je Übung ---------- */
function progressPairs(workouts) {
  const last = new Map();
  for (const s of workouts) for (const e of s.entries) {
    const k = `${e.exerciseId}|${e.machineId}`;
    const prev = last.get(k);
    if (!prev || s.date >= prev.date) last.set(k, { date: s.date, exerciseId: e.exerciseId, machineId: e.machineId, entry: e });
  }
  return [...last.entries()].sort((a, b) => b[1].date.localeCompare(a[1].date));
}
function progressCard(workouts) {
  const pairs = progressPairs(workouts);
  if (!pairs.length) return '';
  const key = pairs.some(([k]) => k === S.progressKey) ? S.progressKey : pairs[0][0];
  const cur = pairs.find(([k]) => k === key)[1];
  const unit = unitOf(cur.machineId, cur.entry);
  const pts = exerciseProgress(S.sessions, cur.exerciseId, cur.machineId);
  const values = pts.map((p) => ({ date: p.date, value: unit === 'pin' ? p.top : p.e1rm }));
  const label = unit === 'pin' ? 'Höchste Stufe' : 'e1RM';
  const best = values.length ? Math.max(...values.map((v) => v.value)) : null;
  const svg = lineSvg(values, { unit: unitLabel(unit), label: `${label} ${exerciseName(cur.exerciseId, cur.entry)}`, digits: 1 });
  return html`<section class="card" data-key="ts-prog" aria-labelledby="h-tsprog">
    <h2 class="card-title" id="h-tsprog">${icon('chart')}<span class="grow">Verlauf je Übung</span>${infoButton('e1rm', 'Erklärung: e1RM')}</h2>
    <select class="input" data-act="ts-prog" aria-label="Übung und Gerät wählen">
      ${pairs.map(([k, v]) => html`<option value="${k}" ${k === key ? raw('selected') : ''}>${exerciseName(v.exerciseId, v.entry)} · ${machineName(v.machineId, v.entry)}</option>`)}
    </select>
    <div class="kv">
      <div class="kv-item"><span class="kv-label">Einheiten</span><span class="kv-value num">${values.length}</span></div>
      <div class="kv-item"><span class="kv-label">Bester ${label}</span><span class="kv-value num">${best === null ? '–' : fmtLoadU(best, unit)}</span></div>
      <div class="kv-item"><span class="kv-label">Zuletzt</span><span class="kv-value num">${values.length ? fmtLoadU(values[values.length - 1].value, unit) : '–'}</span>${values.length ? html`<span class="kv-sub">${fmtDate(values[values.length - 1].date, 'short')}</span>` : ''}</div>
    </div>
    ${svg ? html`<figure class="chart-wrap">${raw(svg)}</figure>` : html`<p class="small muted">Ab zwei Einheiten an diesem Gerät gibt es hier eine Linie.</p>`}
    <p class="small muted">${unit === 'pin' ? 'Pin-Stufen: höchste Stufe je Einheit (kein e1RM, weil Stufen keine kg sind).' : 'Je Einheit der beste Arbeitssatz als geschätztes 1RM.'}</p>
  </section>`;
}
Actions['ts-prog'] = (el) => { S.progressKey = el.value; render(); };

/* ---------- Blutzucker rund ums Training ---------- */
/** Für Einheiten im Zeitraum: letzter Wert davor, erster danach. Auch im Bereich „Blutzucker“ der Statistik. */
export function trainingGlucoseCard(fromIso, toIso, key = 'bg-train') {
  const unit = S.settings.glucoseUnit;
  const rows = S.sessions.filter((s) => isWorkoutSession(s) && s.date >= fromIso && s.date <= toIso)
    .map((s) => ({ s, g: glucoseAroundSession(S.glucose, s) })).filter((x) => x.g.before || x.g.after).reverse();
  if (!rows.length && key === 'bg-train') return '';
  return html`<section class="card" data-key="${key}" aria-labelledby="h-${key}">
    <h2 class="card-title" id="h-${key}">${icon('drop')}<span class="grow">Werte vor/nach Training</span>${infoButton('train-bg', 'Erklärung: Blutzucker rund ums Training')}</h2>
    ${rows.length ? html`<div class="value-list">${rows.slice(0, 15).map(({ s, g }) => html`<div class="row" data-key="${key}-${s.id}">
      <span class="row-main"><span class="row-title">${fmtDate(s.date, 'day')} · ${shortSplitName(s.splitName)}</span>
      <span class="row-sub num">vorher ${g.before ? fmtGlucose(g.before.mgdl, unit, true) : '–'} ${g.before ? zoneBadge(g.before.mgdl) : ''} → nachher ${g.after ? fmtGlucose(g.after.mgdl, unit, true) : '–'} ${g.after ? zoneBadge(g.after.mgdl) : ''}</span></span></div>`)}</div>
      <p class="small muted">Nur beschreibend – wie die Werte aussehen, hängt stark davon ab, wann gemessen wurde.</p>`
      : html`<p class="muted">Noch keine Einheit mit Blutzuckerwert davor oder danach.</p>`}
  </section>`;
}

/* ---------- Verlauf ---------- */
function historyCard() {
  const list = S.sessions.slice().sort((a, b) => (a.date === b.date ? (b.timestamp || 0) - (a.timestamp || 0) : b.date.localeCompare(a.date))).slice(0, 30);
  const kg = bodyKg();
  return html`<section class="card" data-key="ts-hist" aria-labelledby="h-tshist">
    <h2 class="card-title" id="h-tshist">${icon('list')}<span class="grow">Letzte Einträge</span>${infoButton('train-kcal', 'Erklärung: Verbrauch je Einheit')}</h2>
    <div class="value-list">${list.map((s) => {
      const w = isWorkoutSession(s);
      const sum = w ? sessionSummary(s, entryUnit) : null;
      const en = w ? sessionEnergy(s, kg, entryUnit) : null;
      const mark = w ? '✓' : s.skipKind === 'sick' ? 'K' : s.skipKind === 'skip' ? '–' : 'P';
      const name = w ? shortSplitName(s.splitName) : (s.skipKind ? SKIP_META[s.skipKind].label : 'Pausentag');
      return html`<button type="button" class="${cls('row row-btn', !w && 'is-muted')}" data-act="ts-open" data-date="${s.date}" data-key="th-${s.id}">
        <span class="hist-mark" aria-hidden="true">${mark}</span>
        <span class="row-main"><span class="row-title">${fmtDate(s.date, 'day')} · ${name}</span>
        ${w ? html`<span class="row-sub num">${plural(sum.sets, 'Arbeitssatz', 'Arbeitssätze')} · ${plural(sum.exercises, 'Übung', 'Übungen')}${s.duration ? ` · ${fmtDurationShort(s.duration)}` : ''} · ≈ ${fmtInt(en.kcal)} kcal${en.estimatedDuration ? ' (Dauer geschätzt)' : ''}</span>` : ''}</span>
        ${icon('chev', 'row-chev')}</button>`;
    })}</div>
  </section>`;
}
Actions['ts-open'] = (el) => {
  openDay(el.dataset.date);
  S.tab = 'training';
  S.sub = null;
  window.scrollTo(0, 0);
  render();
};
Actions['stats-area'] = (el) => { S.statsArea = ['glucose', 'training', 'nutrition', 'body', 'health'].includes(el.dataset.v) ? el.dataset.v : 'glucose'; window.scrollTo(0, 0); render(); };

/* ---------- Erklärungen ---------- */
Object.assign(INFO, {
  'train-consistency': {
    title: 'Konsistenz',
    text: [
      'Einheiten 28 Tage: gespeicherte Trainings mit mindestens einem Arbeitssatz in den letzten 28 Tagen (heute eingeschlossen). Wochen in Folge: Kalenderwochen (Montag bis Sonntag) mit mindestens einer Einheit, rückwärts gezählt – die laufende Woche zählt erst, wenn darin trainiert wurde.',
      'Geskippt und krank werden getrennt gezählt; krank zählt nicht als ausgelassen. Quelle: eigene Zählung aus deinem Tagebuch.'
    ]
  },
  'train-heatmap': {
    title: 'Muskel-Heatmap',
    text: [
      'Arbeitssätze je Muskelgruppe (ohne Aufwärmsätze) geteilt durch dein Wochenziel, in fünf Stufen (0 %, unter 25 %, unter 50 %, unter 100 %, ab 100 %). Bei „4 Wochen“: letzte 28 Tage gegen das 4-fache Wochenziel. Jede Übung zählt für ihre Kategorie.',
      'Die Wochenziele legst du selbst fest (Vorgabe 10 Sätze, angelehnt an Schoenfeld et al. 2017 zum Zusammenhang von Trainingsvolumen und Muskelzuwachs). Nur eine Zählung, keine Bewertung.'
    ]
  },
  'train-symmetry': {
    title: 'Verteilung der Sätze',
    text: [
      'Drücken = Brust, Schultern, Trizeps. Ziehen = Rücken, Bizeps. Oberkörper = Brust, Rücken, Schultern, Bizeps, Trizeps, Bauch. Unterkörper = Beine, Po. Anteil = Sätze der Gruppe ÷ Sätze beider Gruppen × 100, Arbeitssätze der letzten 28 Tage.',
      'Quelle: eigene Zählung aus deinem Tagebuch.'
    ]
  }
});
