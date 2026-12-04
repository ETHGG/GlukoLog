/* ==========================================================================
   GlukoLog · Arztbericht (Mehr › Arztbericht, auch aus der Statistik)
   Eine druckbare Seite (Drucken bzw. „Als PDF sichern“ im Teilen-Menü), komplett offline.
   Nur deine Einträge und daraus gerechnete Kennzahlen – ohne Bewertung, ohne Empfehlung.
   ========================================================================== */

import { NOT_MEDICAL, SOURCE_LABEL, APP_VERSION, WEEKDAYS_SHORT } from './constants.js';
import { html, raw, icon, todayIso, addDays, fmtDate, fmtNum, fmtInt, plural, tsToIso, fmtTime, isoWeek, dayStartTs, pad2 } from './utils.js';
import { moduleOn, currentAge } from './settings.js';
import { glucoseStats, hypoEvents, dailyProfile, fmtGlucose, unitLabel } from './glucose.js';
import { tirBarSvg, profileSvg, lineSvg, barSvg } from './charts.js';
import { bodyMetrics } from './body-math.js';
import { dueOn, bpAverages, classifyBp } from './health-math.js';
import { seriesPoints, summarize, trainingWeeks, adherenceRange, measureRange } from './stats-math.js';
import { statsData } from './view-stats-more.js';
import { bodyProfile } from './view-body.js';
import { S, Actions, render } from './core.js';

export const REPORT_DAYS = [14, 30, 90];
const reportDays = () => S.reportDays || S.settings.reportDays || 30;

export function reportRange(days = reportDays(), today = todayIso()) {
  const from = addDays(today, -(days - 1));
  return { from, to: today, fromTs: dayStartTs(from), toTs: dayStartTs(addDays(today, 1)) - 1, days };
}

export function viewReport() {
  const days = reportDays();
  return html`
    <div class="no-print" data-key="report-controls">
      <h1 class="page-title">Arztbericht</h1>
      <p class="page-sub">Zum Ausdrucken oder als PDF – im Druckdialog „Als PDF sichern“ bzw. über Teilen › Drucken.</p>
      <div class="seg seg-tight" role="group" aria-label="Zeitraum">${REPORT_DAYS.map((d) => html`<button type="button" data-act="report-days" data-days="${d}" aria-pressed="${String(days === d)}">${d} Tage</button>`)}</div>
      <div class="btn-row" style="margin:12px 0 18px"><button type="button" class="btn primary" data-act="report-print">${icon('share')}<span>Drucken / als PDF</span></button></div>
    </div>
    ${reportArticle(days)}`;
}

function section(key, title, body) {
  return html`<section class="rep-sec" data-key="rep-${key}"><h2>${title}</h2>${body}</section>`;
}
const none = (t = 'Keine Einträge im Zeitraum.') => html`<p class="rep-none">${t}</p>`;

export function reportArticle(days) {
  const st = S.settings;
  const unit = st.glucoseUnit;
  const r = reportRange(days);
  const data = statsData();
  const age = currentAge(st);
  const parts = [];

  // Kopf
  const who = [st.name, st.sex === 'w' ? 'weiblich' : st.sex === 'm' ? 'männlich' : '', age ? `${age} Jahre` : '', st.heightCm ? `${fmtNum(st.heightCm, 0)} cm` : ''].filter(Boolean).join(' · ');
  parts.push(html`<header class="rep-head">
    <p class="rep-kicker">GlukoLog · Auszug aus meinem Tagebuch</p>
    <h1>${st.name || 'Tagebuch-Bericht'}</h1>
    <p>${who}${st.diagnosisDate ? ` · Typ-2-Diabetes seit ${fmtDate(st.diagnosisDate, 'numeric')}` : ''}</p>
    <p><strong>Zeitraum: ${fmtDate(r.from, 'numeric')} – ${fmtDate(r.to, 'numeric')}</strong> (${r.days} Tage)</p>
  </header>`);

  // Blutzucker
  if (moduleOn(st, 'glucose')) {
    const s = glucoseStats(S.glucose, r.fromTs, r.toTs, st);
    const inR = S.glucose.filter((x) => x.ts >= r.fromTs && x.ts <= r.toTs);
    const pct = (v) => (v === null ? '–' : `${fmtNum(v, v > 0 && v < 1 ? 1 : 0)}\u00a0%`);
    const prof = dailyProfile(s.basis === 'sensor' ? inR.filter((x) => x.source === 'sensor') : inR);
    const hypos = hypoEvents(inR, st.hypoLimit);
    parts.push(section('glucose', 'Blutzucker', s.n ? html`
      <p class="rep-small">Zielbereich ${fmtGlucose(st.targetLow, unit)}–${fmtGlucose(st.targetHigh, unit, true)} (${SOURCE_LABEL[st.targetSource]}) · Unterzucker-Grenze ${fmtGlucose(st.hypoLimit, unit, true)} ·
        Grundlage: ${s.basis === 'sensor' ? `${fmtInt(s.n)} Sensorwerte${s.coverage !== null ? `, Abdeckung ${fmtNum(s.coverage * 100, 0)}\u00a0%` : ''}` : `${fmtInt(s.n)} Einzelmessungen (Anteile beziehen sich auf Messungen, nicht auf Zeit)`}</p>
      <div class="rep-tir">${raw(tirBarSvg(s, 420))}</div>
      <p class="rep-small">Balken von links: unter ${fmtGlucose(54, unit)} · ▼ unter Zielbereich · ● im Zielbereich · ▲ über Zielbereich · über ${fmtGlucose(250, unit)} (Anteile in der Tabelle).</p>
      <table class="rep-table rep-kpi">
        <tr><th>● Im Zielbereich</th><td>${pct(s.tir)}</td><th>Mittelwert</th><td>${fmtGlucose(s.mean, unit, true)}</td></tr>
        <tr><th>▼ Unter Zielbereich</th><td>${pct(s.tbr)}</td><th>Standardabweichung¹</th><td>${s.sd === null ? '–' : fmtGlucose(s.sd, unit, true)}</td></tr>
        <tr><th>davon unter ${fmtGlucose(54, unit)}</th><td>${pct(s.tbr54)}</td><th>Variationskoeffizient²</th><td>${s.cv === null ? '–' : `${fmtNum(s.cv, 1)}\u00a0%`}</td></tr>
        <tr><th>▲ Über Zielbereich</th><td>${pct(s.tar)}</td><th>GMI (geschätzter HbA1c)³</th><td>${s.gmi === null ? s.gmiReason : `${fmtNum(s.gmi, 1)}\u00a0%`}</td></tr>
        <tr><th>davon über ${fmtGlucose(250, unit)}</th><td>${pct(s.tar250)}</td><th>Unterzuckerungen⁴</th><td>${fmtInt(hypos.length)}</td></tr>
      </table>
      ${prof.length ? html`<h3>Tagesprofil (Median, 25–75 %, 5–95 %)</h3><figure class="rep-chart">${raw(profileSvg(prof, st, 420))}<figcaption class="rep-small">Linie: Median je Stundenfenster · dunkle Fläche: mittlere Hälfte (25–75 %) · helle Fläche: 5–95 % · hinterlegtes Band: dein Zielbereich. Mediane: ${prof.map((p) => `${pad2(Math.floor(p.fromMin / 60))}\u00a0Uhr ${fmtGlucose(p.p50, unit)}`).join(', ')}.</figcaption></figure>` : ''}
      ${hypos.length ? html`<h3>Unterzuckerungen (unter ${fmtGlucose(st.hypoLimit, unit, true)})</h3>
        <table class="rep-table rep-list">${hypos.slice().reverse().slice(0, 15).map((e) => html`<tr><td>${fmtDate(tsToIso(e.start), 'numeric')}</td><td>${fmtTime(e.start)}\u00a0Uhr</td><td>tiefster Wert ${fmtGlucose(e.min, unit, true)}</td></tr>`)}</table>
        ${hypos.length > 15 ? html`<p class="rep-small">… und ${hypos.length - 15} weitere.</p>` : ''}` : ''}` : none()));
  }

  // Labor-HbA1c
  const labs = S.labValues.filter((l) => l.type === 'hba1c').sort((a, b) => b.date.localeCompare(a.date));
  parts.push(section('lab', 'Labor-HbA1c', labs.length ? html`<table class="rep-table rep-list">${labs.slice(0, 8).map((l) => html`<tr><td>${fmtDate(l.date, 'numeric')}</td><td>${fmtNum(l.value, 1)}\u00a0%</td></tr>`)}</table>
    ${st.hba1cTarget !== null ? html`<p class="rep-small">HbA1c-Ziel: ${fmtNum(st.hba1cTarget, 1)}\u00a0% (${SOURCE_LABEL[st.hba1cTargetSource]})</p>` : ''}` : none('Noch kein Laborwert eingetragen.')));

  // Gewicht und Taille
  if (moduleOn(st, 'body')) {
    const kg = measureRange(S.bodyWeights, 'kg', r.from, r.to);
    const waist = measureRange(S.bodyWeights, 'waist_r', r.from, r.to);
    const m = bodyMetrics(S.bodyWeights, bodyProfile(), r.to);
    const d = (x, u) => (x.delta === null ? '' : ` (${x.delta > 0 ? '+' : x.delta < 0 ? '−' : '±'}${fmtNum(Math.abs(x.delta), 1)} ${u} seit ${fmtDate(x.first.date, 'numeric')})`);
    parts.push(section('body', 'Gewicht und Taille', kg || waist ? html`
      <table class="rep-table">
        ${kg ? html`<tr><th>Gewicht</th><td>${fmtNum(kg.last.value, 1)}\u00a0kg am ${fmtDate(kg.last.date, 'numeric')}${d(kg, 'kg')}</td></tr>` : ''}
        ${waist ? html`<tr><th>Taille</th><td>${fmtNum(waist.last.value, 1)} cm am ${fmtDate(waist.last.date, 'numeric')}${d(waist, 'cm')}</td></tr>` : ''}
        <tr><th>BMI · Taille ÷ Größe</th><td>${m.bmi === null ? '–' : fmtNum(m.bmi, 1)} · ${m.whtr === null ? '–' : fmtNum(m.whtr, 2)}</td></tr>
      </table>
      ${kg && kg.points.length > 1 ? html`<div class="rep-chart">${raw(lineSvg(kg.points, { unit: 'kg', label: 'Gewicht', noun: 'Messungen', height: 140, width: 420 }))}</div>` : ''}` : none()));
  }

  // Blutdruck
  if (moduleOn(st, 'bp')) {
    const a = bpAverages(S.vitals, r.fromTs, r.toTs);
    const f = (x) => { if (!x) return '–'; const c = classifyBp(x.sys, x.dia, st); return `${x.sys}/${x.dia}\u00a0mmHg (${plural(x.n, 'Messung', 'Messungen')})${c ? ` · ${c.symbol} ${c.label}` : ''}`; };
    parts.push(section('bp', 'Blutdruck', a.n ? html`<table class="rep-table">
      <tr><th>Ø morgens (4–12 Uhr)</th><td>${f(a.morning)}</td></tr><tr><th>Ø abends (ab 17 Uhr)</th><td>${f(a.evening)}</td></tr><tr><th>Ø alle</th><td>${f(a.all)}</td></tr></table>
      ${st.bpTargetSys !== null ? html`<p class="rep-small">Blutdruck-Ziel: unter ${st.bpTargetSys}/${st.bpTargetDia} mmHg (${SOURCE_LABEL[st.bpTargetSource] || 'selbst genannt'})</p>` : ''}` : none()));
  }

  // Medikamente und Einnahme
  if (moduleOn(st, 'meds')) {
    const ad = adherenceRange(S.medications, S.medlog, r.from, r.to, dueOn);
    const extra = S.medlog.filter((l) => l.extra && l.date >= r.from && l.date <= r.to).length;
    parts.push(section('meds', 'Medikamente und Supplements', S.medications.length ? html`
      <table class="rep-table rep-list">${S.medications.map((m) => {
        const p = ad.per.find((x) => x.med.id === m.id);
        return html`<tr><td><strong>${m.name}</strong>${m.amount ? ` · ${m.amount}` : ''}${m.active ? '' : ' · pausiert'}<span class="rep-small rep-block">${m.kind === 'supp' ? 'Supplement' : 'Medikament'} · ${m.times.length ? `${m.times.join(', ')}\u00a0Uhr` : 'ohne Uhrzeit'} · ${m.weekdays.length === 7 ? 'täglich' : m.weekdays.map((x) => WEEKDAYS_SHORT[x - 1]).join(' ')}</span></td>
          <td>${p ? `${fmtInt(p.taken)} von ${fmtInt(p.due)} abgehakt${p.skipped ? `, ${fmtInt(p.skipped)} ausgelassen` : ''}` : '–'}</td></tr>`;
      })}</table>
      ${extra ? html`<p class="rep-small">Außerdem ${plural(extra, 'Einnahme', 'Einnahmen')} außer Plan eingetragen.</p>` : ''}
      <p class="rep-small">Mengen sind eigene Angaben; „abgehakt“ zählt nur die Einträge im Tagebuch.</p>` : none('Kein Plan eingetragen.')));
  }

  // Schritte
  if (moduleOn(st, 'activity')) {
    const steps = seriesPoints('steps', data, st, r.from, r.to);
    const s = summarize(steps);
    parts.push(section('steps', 'Schritte', s.n ? html`<p>Ø <strong>${fmtInt(s.mean)}</strong> Schritte an ${plural(s.n, 'Tag', 'Tagen')} mit Wert${st.stepsGoal ? ` · eigenes Tagesziel ${fmtInt(st.stepsGoal)} an ${fmtInt(steps.filter((p) => p.value >= st.stepsGoal).length)} Tagen erreicht` : ''}.</p>
      <div class="rep-chart">${raw(barSvg(steps, { from: r.from, to: r.to, label: 'Schritte je Tag', goal: st.stepsGoal || null, height: 120, width: 420 }))}</div>` : none()));
  }

  // Training je Woche
  if (moduleOn(st, 'training')) {
    const weeks = trainingWeeks(S.sessions, r.from, r.to);
    const total = weeks.reduce((a, w) => a + w.count, 0);
    parts.push(section('training', 'Training je Woche', total ? html`<table class="rep-table rep-list">${weeks.map((w) => html`<tr><td>KW ${isoWeek(w.monday)} (ab ${fmtDate(w.monday < r.from ? r.from : w.monday, 'short')})</td><td>${plural(w.count, 'Einheit', 'Einheiten')}</td><td>${w.count ? `${fmtInt(w.minutes)} min` : ''}</td></tr>`)}</table>` : none('Kein Training im Zeitraum.')));
  }

  // KH je Tag
  if (moduleOn(st, 'nutrition')) {
    const carbs = seriesPoints('carbs', data, st, r.from, r.to);
    const s = summarize(carbs);
    parts.push(section('carbs', 'Kohlenhydrate je Tag', s.n ? html`<p>Ø <strong>${fmtInt(s.mean)} g</strong> an ${plural(s.n, 'erfasstem Tag', 'erfassten Tagen')} (${fmtInt(s.min)}–${fmtInt(s.max)} g).</p>
      <div class="rep-chart">${raw(barSvg(carbs, { from: r.from, to: r.to, unit: 'g', label: 'Kohlenhydrate je Tag', height: 120, width: 420 }))}</div>` : none()));
  }

  parts.push(html`<section class="rep-sec rep-calc" data-key="rep-calc"><h2>Berechnungen</h2><ol class="rep-small">
    <li>Standardabweichung: Stichproben-SD, √(Σ(Wert − Mittelwert)² ÷ (n − 1)) (Danne T. et al., Diabetes Care 2017).</li>
    <li>Variationskoeffizient: SD ÷ Mittelwert × 100 % (Danne T. et al., Diabetes Care 2017).</li>
    <li>GMI (%) = 3,31 + 0,02392 × Mittelwert in mg/dL; nur ab 14 Tagen Sensordaten mit ≥ 70 % Abdeckung (Bergenstal R. M. et al., Diabetes Care 2018).</li>
    <li>Unterzuckerungen: Werte unter der Grenze mit höchstens 30 min Abstand zählen als ein Ereignis (eigene Zählung, ohne Mindestdauer).</li>
    <li>Anteile im Zielbereich nach dem Time-in-Range-Konsens (Battelino T. et al., Diabetes Care 2019); mit Handmessungen Anteil der Messungen, nicht der Zeit. Tagesprofil: Median, 25–75 % und 5–95 % je Stundenfenster.</li>
    <li>BMI = Gewicht ÷ Größe² (WHO). Blutdruck-Schnitte: arithmetisches Mittel, morgens 4–12 Uhr, abends ab 17 Uhr.</li>
  </ol></section>`);

  parts.push(html`<footer class="rep-foot">
    <p>Zeitraum ${fmtDate(r.from, 'numeric')} – ${fmtDate(r.to, 'numeric')} · erstellt am ${fmtDate(todayIso(), 'numeric')} mit GlukoLog ${APP_VERSION} · Werte in ${unitLabel(unit)}</p>
    <p><strong>${NOT_MEDICAL}</strong> Alle Werte sind eigene Einträge; Rechenwerte wie GMI, BMI oder Durchschnitte ersetzen keine Laborwerte und keine ärztliche Auswertung.</p>
  </footer>`);
  return html`<article class="report" data-key="report" aria-label="Arztbericht">${parts}</article>`;
}

Actions['report-days'] = (el) => { S.reportDays = Number(el.dataset.days); render(); };
Actions['report-print'] = () => {
  // Druckfarben sind immer hell (css/report.css, @media print) – unabhängig vom Erscheinungsbild
  try { window.print(); } catch (_) { /* ohne Druckfunktion: nichts tun */ }
};
