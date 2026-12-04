/* ==========================================================================
   GlukoLog · Körper & Gewicht (Mehr › Körper & Gewicht)
   Check-ins (Gewicht + Umfänge), Kennzahlen mit Formel und Quelle, Figur, Zielgewicht mit Zwischenzielen,
   Trend und Prognose als Spanne, Energiebilanz – alles rein informativ, ohne Bewertung.
   Gespeichert in meta „bodyWeights“ (IRONLOG-Format) und „weightGoals“.
   ========================================================================== */

import { NOT_MEDICAL } from './constants.js';
import { html, raw, esc, icon, cls, todayIso, addDays, fmtDate, fmtNum, fmtInt, parseNum, numToInput, isValidIso, uid, plural, haptic } from './utils.js';
import { Storage } from './storage.js';
import { currentAge, moduleOn } from './settings.js';
import { valuesFor } from './nutrition.js';
import { lineSvg } from './charts.js';
import {
  BODY_SINGLE, BODY_PAIRS, BODY_KEYS, bodyLabel, normWeight, normWeightList, kgList, checkinDeltas, mergeCheckins, hasSidedMeasures,
  weightStats, normWeightGoals, withWeightTarget, weightGoalStatus, weightTrend, weightForecast, fmtForecastSpan, fmtApproxDate, fmtKgRate,
  forecastHint, estimateTdee, bodyFigureModel, bodyFigureGeometry, bodyFigureZones, FIGURE_CLASSES, FIGURE_PARTS, bodyMetrics, milestoneSteps,
  WEIGHT_MIN, WEIGHT_MAX, CM_MIN, CM_MAX, WG
} from './body-math.js';
import { S, Actions, render, Form, fieldVal, showFormError, closeSheetIf, pageHead, INFO } from './core.js';
import { openSheet, closeAllSheets, refreshSheet, topSheet, toast, confirmDialog, infoButton } from './ui.js';

// Geschütztes Leerzeichen davor: der Info-Knopf bricht nie allein in eine neue Zeile.
const infoBtn = (k) => html`\u00a0${infoButton(k, `Erklärung: ${INFO[k].title}`)}`;
const kgTxt = (v, d = 1) => (v === null || v === undefined ? '–' : `${fmtNum(v, d)} kg`);
const sgn = (v, d = 1) => `${v > 0.04 ? '+' : v < -0.04 ? '−' : '±'}${fmtNum(Math.abs(v), d)}`;

export const bodyProfile = () => ({ heightCm: S.settings.heightCm, sex: S.settings.sex, age: currentAge(S.settings) });

/** Gegessene kcal je Tag (für die Energiebilanz). */
export function kcalByDate() {
  const m = new Map();
  for (const e of S.nutriLog) {
    const v = valuesFor(e.per100, e.grams).kcal;
    if (v !== null) m.set(e.date, (m.get(e.date) || 0) + v);
  }
  return m;
}

/** Ziele: gespeicherte oder – solange keine angelegt sind – aus dem Steckbrief (Start-/Zielgewicht, Zwischenziele alle 5 kg). */
export function effectiveGoals() {
  const g = normWeightGoals(S.weightGoals);
  if (g.target || S.weightGoals) return g;
  const st = S.settings;
  if (st.targetWeightKg === null || st.targetWeightKg === undefined) return g;
  const first = kgList(S.bodyWeights)[0];
  const startKg = st.startWeightKg || (first ? first.kg : null);
  const startDate = first ? (first.date < todayIso() ? first.date : todayIso()) : todayIso();
  return normWeightGoals({
    target: { kg: st.targetWeightKg, setAt: startDate, startKg, startDate },
    milestones: milestoneSteps(startKg, st.targetWeightKg, 5).map((kg) => ({ kg }))
  });
}

async function saveWeights(list) {
  S.bodyWeights = normWeightList(list);
  await Storage.setMeta('bodyWeights', S.bodyWeights);
  S.counts.bodyWeights = S.bodyWeights.length;
}
async function saveGoals(g) {
  S.weightGoals = normWeightGoals(g);
  await Storage.setMeta('weightGoals', S.weightGoals);
}

/** Zielgewicht aus dem Steckbrief übernehmen (beim Sichern des Steckbriefs). */
export async function syncTargetFromProfile(kg) {
  const g = effectiveGoals();
  if ((g.target ? g.target.kg : null) === kg) return;
  const next = withWeightTarget(g, kg, S.bodyWeights, todayIso());
  await saveGoals(next);
}

/* ======================================================================
   Seite
   ====================================================================== */
export function viewBody() {
  const today = todayIso();
  const list = S.bodyWeights;
  const ws = weightStats(list, today);
  const goals = effectiveGoals();
  const status = weightGoalStatus(goals, list, today);
  const trend = weightTrend(list, today);
  const m = bodyMetrics(list, bodyProfile(), today);
  return html`
    ${pageHead('Körper & Gewicht', 'Check-ins, Ziel und Kennzahlen')}
    <div class="btn-row" style="margin-bottom:14px" data-key="body-actions">
      <button type="button" class="btn primary" data-act="bw-new">${icon('plus')}<span>Check-in</span></button>
      <button type="button" class="btn" data-act="wg-edit">${icon('target')}<span>Ziel</span></button>
    </div>
    ${weightCard(ws, trend, list, today)}
    ${goalCard(status, trend, today)}
    ${metricsCard(m)}
    ${moduleOn(S.settings, 'nutrition') ? energyCard(today) : ''}
    ${figureCard()}
    ${checkinList(list)}
    <p class="disclaimer">${NOT_MEDICAL}</p>`;
}

function weightCard(ws, trend, list, today) {
  const kgs = kgList(list).filter((w) => w.date >= addDays(today, -89) && w.date <= today);
  return html`
    <section class="card" data-key="bw-weight" aria-labelledby="h-bw">
      <h2 class="card-title" id="h-bw">${icon('scale')}<span class="grow">Gewicht</span>${infoBtn('wg-trend')}</h2>
      ${!ws ? html`<div class="empty" style="padding:8px"><p>Noch kein Gewicht eingetragen.</p><button type="button" class="btn primary" data-act="bw-new">${icon('plus')}<span>Ersten Check-in eintragen</span></button></div>` : html`
        <div class="kv">
          <div class="kv-item"><div class="kv-label">Zuletzt</div><div class="kv-value">${kgTxt(ws.latest.kg)}</div><div class="kv-sub">${fmtDate(ws.latest.date, 'numeric')}</div></div>
          <div class="kv-item"><div class="kv-label">Ø 7 Tage</div><div class="kv-value">${kgTxt(ws.avg7)}</div><div class="kv-sub">${ws.weekDelta === null ? 'Vorwoche: –' : `zur Vorwoche ${sgn(ws.weekDelta)} kg`}</div></div>
          <div class="kv-item"><div class="kv-label">Trend</div><div class="kv-value">${trend.ok ? fmtKgRate(trend.ratePerWeek) : '–'}</div><div class="kv-sub">${trend.ok ? `aus ${plural(trend.n, 'Check-in', 'Check-ins')} (${WG.windowDays} Tage)` : `ab ${WG.minCheckins} Check-ins über ${WG.minSpanDays} Tage`}</div></div>
          <div class="kv-item"><div class="kv-label">28 Tage</div><div class="kv-value">${ws.change28 === null ? '–' : `${sgn(ws.change28)} kg`}</div><div class="kv-sub">erste bis letzte Messung</div></div>
        </div>
        ${kgs.length >= 2 ? html`<figure class="chart-wrap" style="margin:10px 0 0">${raw(lineSvg(kgs.map((w) => ({ date: w.date, value: w.kg })), { unit: 'kg', label: 'Gewicht der letzten 90 Tage', noun: 'Messungen', trend: trend.ok ? trend.smoothed.map((s) => ({ date: s.date, value: s.kg })) : null }))}</figure>
          <p class="legend small muted"><span><span aria-hidden="true">●</span> Messung</span>${trend.ok ? html` <span><span aria-hidden="true">┄</span> geglätteter Trend</span>` : ''}</p>` : ''}`}
    </section>`;
}

function goalCard(status, trend, today) {
  if (!status.hasTarget) {
    return html`<section class="card" data-key="bw-goal" aria-labelledby="h-wg"><h2 class="card-title" id="h-wg">${icon('target')}<span class="grow">Zielgewicht</span></h2>
      <p class="muted">Noch kein Ziel. Du kannst eins im Steckbrief oder hier festlegen.</p><button type="button" class="btn" data-act="wg-edit"><span>Ziel festlegen</span></button></section>`;
  }
  const fc = weightForecast(trend, status.targetKg, today, status.dir);
  const next = status.next && status.next.kind === 'milestone' ? status.next : null;
  const fcNext = next ? weightForecast(trend, next.kg, today, status.dir) : null;
  const hint = forecastHint(fc, trend);
  const pct = status.progress === null ? null : Math.round(status.progress * 100);
  return html`
    <section class="card" data-key="bw-goal" aria-labelledby="h-wg">
      <h2 class="card-title" id="h-wg">${icon('target')}<span class="grow">Ziel ${kgTxt(status.targetKg)}</span><button type="button" class="link" data-act="wg-edit">Ändern</button></h2>
      ${status.startKg === null ? html`<p class="muted">Start ist der erste Check-in nach dem Festlegen.</p>` : html`
        <div class="goal-bar" role="img" aria-label="${`Fortschritt ${pct} Prozent: ${fmtNum(status.doneKg, 1)} von ${fmtNum(status.totalKg, 1)} kg`}"><span style="width:${raw(String(Math.min(100, pct)))}%"></span></div>
        <p class="small"><span class="num">${fmtNum(status.doneKg, 1)}</span> von <span class="num">${fmtNum(status.totalKg, 1)} kg</span> geschafft (${pct} %) · Start ${kgTxt(status.startKg)} am ${fmtDate(status.startDate, 'numeric')}</p>`}
      ${status.reached ? html`<p class="banner-inline ok"><span aria-hidden="true">✓</span> Ziel erreicht am ${fmtDate(status.reachedAt, 'numeric')}.</p>` : ''}
      ${status.steps.length > 1 || status.startKg !== null ? html`<ol class="steps-list">${status.steps.filter((s) => !s.off).map((s) => html`<li class="${cls('step', s.reachedAt && 'done', status.next && status.next.id === s.id && 'next')}" data-key="wgs-${s.id}">
          <span class="step-mark" aria-hidden="true">${s.reachedAt ? '✓' : status.next && status.next.id === s.id ? '→' : '○'}</span>
          <span class="step-main"><span class="num">${kgTxt(s.kg)}</span>${s.kind === 'target' ? ' · Ziel' : ''}</span>
          <span class="step-sub">${s.reachedAt ? `erreicht ${fmtDate(s.reachedAt, 'numeric')}` : s.restKg !== null ? `noch ${fmtNum(s.restKg, 1)} kg` : ''}</span>
        </li>`)}</ol>` : ''}
      ${status.reached ? '' : html`<div class="forecast" data-key="wg-fc">
        <p class="kv-label">Prognose${infoBtn('wg-forecast')}</p>
        ${fc.status === 'ok' ? html`<p><strong>${fmtForecastSpan(fc.days)}</strong> bis ${kgTxt(status.targetKg)}${fmtApproxDate(fc.date, today) ? ` · ${fmtApproxDate(fc.date, today)}` : ''}</p>
          ${fcNext && fcNext.status === 'ok' ? html`<p class="small muted">Nächstes Zwischenziel ${kgTxt(next.kg)}: ${fmtForecastSpan(fcNext.days)}</p>` : ''}
          <p class="small muted">bei gleichbleibendem Verlauf (${fmtKgRate(trend.ratePerWeek)}) – eine Spanne, keine Zusage.</p>`
          : html`<p>${hint.long}</p>`}
      </div>`}
    </section>`;
}

const WHTR_CLASS = (v) => (v === null ? 'none' : v < 0.5 ? 'fat-low' : v < 0.55 ? 'fat-mid' : v < 0.6 ? 'fat-high' : 'fat-vhigh');

function metricsCard(m) {
  const wc = FIGURE_CLASSES[WHTR_CLASS(m.whtr)];
  const item = (label, key, value, sub) => html`<div class="kv-item"><div class="kv-label">${label}${infoBtn(key)}</div><div class="kv-value">${value}</div><div class="kv-sub">${sub}</div></div>`;
  return html`
    <section class="card" data-key="bw-metrics" aria-labelledby="h-bm">
      <h2 class="card-title" id="h-bm">${icon('ruler')}<span class="grow">Kennzahlen</span></h2>
      <div class="kv">
        ${item('BMI', 'bmi', m.bmi === null ? '–' : fmtNum(m.bmi, 1), m.bmi === null ? 'Gewicht und Größe nötig' : 'kg/m²')}
        ${item('Taille ÷ Größe', 'whtr', m.whtr === null ? '–' : fmtNum(m.whtr, 2), m.whtr === null ? 'Taille messen' : html`<span aria-hidden="true">${wc.symbol}</span> ${wc.label}`)}
        ${item('Körperfett (Navy)', 'navy-bf', m.bodyFat === null ? '–' : `${fmtNum(m.bodyFat, 1)} %`, m.bodyFat === null ? (m.missingForBf.length ? `fehlt: ${m.missingForBf.join(', ')}` : 'außerhalb der Formel') : 'Schätzung aus Umfängen')}
        ${item('Fettfreie Masse', 'lbm', m.lbm === null ? '–' : kgTxt(m.lbm), m.lbm === null ? 'braucht Körperfett' : 'Gewicht ohne Fettanteil')}
        ${item('Grundumsatz', 'bmr', m.bmr === null ? '–' : `${fmtInt(m.bmr)} kcal`, m.bmr === null ? 'Gewicht nötig' : m.bmrMethod === 'katch' ? 'Katch-McArdle' : 'Mifflin-St Jeor')}
      </div>
    </section>`;
}

function energyCard(today) {
  const t = estimateTdee(S.bodyWeights, kcalByDate(), today, S.sessions, bodyProfile());
  return html`
    <section class="card" data-key="bw-energy" aria-labelledby="h-be">
      <h2 class="card-title" id="h-be">${icon('bolt')}<span class="grow">Energiebilanz</span>${infoBtn('tdee')}</h2>
      ${!t.ok ? html`<p class="muted">${t.reason || 'Noch zu wenige Daten.'}</p>` : html`
        <div class="kv">
          <div class="kv-item"><div class="kv-label">Verbrauch je Tag</div><div class="kv-value">≈ ${fmtInt(t.tdee)} kcal</div><div class="kv-sub">± ${fmtInt(t.sd)} kcal</div></div>
          <div class="kv-item"><div class="kv-label">Ruhetag · Trainingstag</div><div class="kv-value">${fmtInt(t.rest)}${t.train ? html` · ${fmtInt(t.train)}` : ''}</div><div class="kv-sub">kcal</div></div>
          <div class="kv-item"><div class="kv-label">Ø gegessen</div><div class="kv-value">${t.avgIntake === null ? '–' : `${fmtInt(t.avgIntake)} kcal`}</div><div class="kv-sub">an ${plural(t.trackedDays, 'erfasstem Tag', 'erfassten Tagen')}</div></div>
          <div class="kv-item"><div class="kv-label">Differenz</div><div class="kv-value">${t.balance === null ? '–' : `${t.balance > 0 ? '+' : t.balance < 0 ? '−' : '±'}${fmtInt(Math.abs(t.balance))} kcal`}</div><div class="kv-sub">gegessen minus Verbrauch</div></div>
        </div>
        <p class="hint">${t.confidence.label}. Reine Schätzung aus deinen Einträgen – kein Ziel und keine Empfehlung.</p>`}
    </section>`;
}

/* ---------- Figur ---------- */
const VW = 340;
function figureSvg(model) {
  const g = bodyFigureGeometry(model);
  const zones = bodyFigureZones(model);
  const g0 = model.changed ? bodyFigureGeometry(model, { use: 'start' }) : null;
  const f = (n) => n.toFixed(1);
  const shapes = (geo) => `<path d="${geo.armL}"/><path d="${geo.armR}"/><path d="${geo.body}"/><ellipse cx="${geo.head.cx}" cy="${f(geo.head.cy)}" rx="${f(geo.head.rx)}" ry="${f(geo.head.ry)}"/>${geo.bun ? `<circle cx="${geo.bun.cx}" cy="${f(geo.bun.cy)}" r="${f(geo.bun.r)}"/>` : ''}`;
  const zoneRect = (id) => {
    const c = FIGURE_CLASSES[zones[id]];
    if (!c || !c.color) return '';
    const r = g.zones[id];
    return `<rect x="${f(r.x)}" y="${f(r.y)}" width="${f(r.w)}" height="${f(r.h)}" fill="${c.color}"/>`;
  };
  const order = { r: ['neck', 'chest', 'arm', 'forearm', 'thigh'], l: ['shoulders', 'waist', 'hip', 'calf'] };
  const limbs = ['arm', 'forearm', 'thigh', 'calf'];
  const zoneOf = { shoulders: 'shoulders', chest: 'chest', waist: 'waist', hip: 'hip', arm: 'armL', forearm: 'forearmL', thigh: 'thighL', calf: 'calfR' };
  const dSpan = (d) => (d === null ? '' : `<tspan class="bfig-d" dx="4">${esc(sgn(d))}</tspan>`);
  const labels = [];
  for (const side of ['r', 'l']) {
    let lastY = -99; let prevSided = false;
    for (const id of order[side]) {
      const part = model.parts[id];
      const sided = limbs.includes(id) && model.sides[id].sided;
      const [ax, ay] = g.anchors[id];
      const y = Math.max(ay, lastY + (prevSided ? 40 : 30));
      lastY = y; prevSided = sided;
      const tx = side === 'r' ? VW - 6 : 6;
      const anchor = side === 'r' ? 'end' : 'start';
      const lineEnd = side === 'r' ? VW - 76 : 76;
      const c = zoneOf[id] && FIGURE_CLASSES[zones[zoneOf[id]]];
      const sym = c && c.color ? `${c.symbol} ` : '';
      let vals;
      if (sided) {
        const sv = model.sides[id];
        const line = (sd, dy) => `<text class="bfig-val sm" x="${tx}" y="${f(y + dy)}" text-anchor="${anchor}">${sd} ${esc(sv[sd].value !== null ? `${fmtNum(sv[sd].value, 1)} cm` : '–')}${dSpan(sv[sd].delta)}</text>`;
        vals = line('L', 9) + line('R', 21);
      } else vals = `<text class="bfig-val${part.measured ? '' : ' empty'}" x="${tx}" y="${f(y + 9)}" text-anchor="${anchor}">${esc(part.measured ? `${fmtNum(part.value, 1)} cm` : '–')}${dSpan(part.delta)}</text>`;
      labels.push(`<path class="bfig-lead" d="M${f(ax)} ${f(ay)} L${lineEnd} ${f(y)}"/><circle class="bfig-dot${part.measured ? '' : ' ref'}" cx="${f(ax)}" cy="${f(ay)}" r="2.4"/><text class="bfig-name" x="${tx}" y="${f(y - 4)}" text-anchor="${anchor}">${esc(sym + part.label)}</text>${vals}`);
    }
  }
  const body = ['shoulders', 'chest', 'waist', 'hip', 'thighL', 'thighR', 'calfL', 'calfR'];
  const arms = ['armL', 'armR', 'forearmL', 'forearmR'];
  const summary = FIGURE_PARTS.map(([id, label]) => (model.parts[id].measured ? `${label} ${fmtNum(model.parts[id].value, 1)} cm` : null)).filter(Boolean).join(', ');
  return {
    used: new Set(Object.entries(zones).filter(([k]) => k !== 'whtr').map(([, v]) => v)),
    svg: `<svg class="bfig-svg" viewBox="0 0 ${VW} 300" role="img" aria-label="${esc(`Körperfigur nach deinen Maßen${summary ? `: ${summary}` : ' (noch ohne Maße, Referenzform)'}`)}">
      <defs><clipPath id="bfigBody"><path d="${g.body}"/></clipPath><clipPath id="bfigArms"><path d="${g.armL}"/><path d="${g.armR}"/></clipPath></defs>
      <g class="bfig-fill">${shapes(g)}</g>
      <g clip-path="url(#bfigBody)" opacity=".85">${body.map(zoneRect).join('')}</g>
      <g clip-path="url(#bfigArms)" opacity=".85">${arms.map(zoneRect).join('')}</g>
      <g class="bfig-stroke">${shapes(g)}</g>
      ${g0 ? `<g class="bfig-start"><path d="${g0.body}"/></g>` : ''}
      ${labels.join('')}
    </svg>`
  };
}

function figureCard() {
  const model = bodyFigureModel(S.bodyWeights, bodyProfile());
  const { svg, used } = figureSvg(model);
  const legend = Object.entries(FIGURE_CLASSES).filter(([id]) => id !== 'none' && used.has(id));
  return html`
    <section class="card" data-key="bw-figure" aria-labelledby="h-bf">
      <h2 class="card-title" id="h-bf">${icon('person')}<span class="grow">Figur</span>${infoBtn('body-figure')}</h2>
      <figure class="bfig">${raw(svg)}</figure>
      ${model.measuredCount ? '' : html`<p class="hint">Noch keine Umfänge – die Form ist eine Referenz. Mit Maßband-Werten im Check-in passt sie sich an.</p>`}
      ${legend.length ? html`<ul class="bfig-legend">${legend.map(([id, c]) => html`<li data-key="lg-${id}"><span class="bleg-sw" style="background:${raw(c.color)}" aria-hidden="true">${c.symbol}</span><span>${c.label}</span></li>`)}</ul>` : ''}
      ${model.changed ? html`<p class="small muted">Gestrichelt: Umriss beim ersten Check-in. Zahlen mit ± zeigen die Veränderung seitdem (cm).</p>` : ''}
    </section>`;
}

function checkinList(list) {
  const rows = list.slice().reverse();
  const shown = S.bwShowAll ? rows : rows.slice(0, 8);
  return html`
    <section class="card" data-key="bw-list" aria-labelledby="h-bl">
      <h2 class="card-title" id="h-bl">${icon('list')}<span class="grow">Check-ins</span><span class="muted small">${fmtInt(list.length)}</span></h2>
      ${rows.length ? html`<div class="value-list">${shown.map((c) => {
        const d = checkinDeltas(list, c);
        const n = Object.keys(c.m || {}).length;
        return html`<button type="button" class="row" data-key="bw-${c.id}" data-act="bw-edit" data-id="${c.id}">
          <span class="row-main"><span class="row-title">${fmtDate(c.date, 'day')}${c.kg !== undefined ? html` · <span class="num">${kgTxt(c.kg)}</span>` : ''}</span>
          <span class="row-sub">${[d.kg !== undefined ? `${sgn(d.kg)} kg zum Vorwert` : '', n ? plural(n, 'Umfang', 'Umfänge') : '', c.source === 'health' ? 'Apple Health' : '', c.note || ''].filter(Boolean).join(' · ') || 'erster Wert'}</span></span>
          ${icon('chev', 'chev')}</button>`;
      })}</div>
      ${rows.length > shown.length ? html`<button type="button" class="link" data-act="bw-all">Alle ${fmtInt(rows.length)} zeigen</button>` : ''}` : html`<p class="muted">Noch keine Check-ins.</p>`}
    </section>`;
}

Actions['bw-all'] = () => { S.bwShowAll = true; render(); };

/* ======================================================================
   Check-in eintragen / bearbeiten
   ====================================================================== */
function measureInput(key, cur) {
  const f = BODY_KEYS.find((x) => x.key === key);
  const v = cur && cur.m && cur.m[key] !== undefined ? numToInput(cur.m[key]) : '';
  return html`<div class="field"><label for="bw-${key}">${f.state ? f.state : f.label}</label><div class="input-unit"><input class="input" id="bw-${key}" name="m-${key}" inputmode="decimal" autocomplete="off" value="${v}"><span class="unit">cm</span></div></div>`;
}
function measureBlock(cur) {
  const sided = cur ? hasSidedMeasures(cur.m) : false;
  Form.values.bwSided = sided ? '1' : '0';
  const pair = (base, label, side = '') => html`<fieldset class="mgroup ${raw(side ? 'only-sided' : '')}"><legend>${label}${side === 'L' ? ' links' : side === 'R' ? ' rechts' : ''}</legend>
    <div class="field-row">${measureInput(`${base}${side}_r`, cur)}${measureInput(`${base}${side}_t`, cur)}</div></fieldset>`;
  return html`
    <details class="measures" ${cur && cur.m ? raw('open') : ''}>
      <summary><span class="grow">Umfänge (optional)</span>${icon('chev', 'chev')}</summary>
      <p class="hint">Mit dem Maßband, morgens vor dem Essen. Entspannt reicht – angespannt nur, wenn du es vergleichen willst.</p>
      ${BODY_SINGLE.map(([k, label]) => html`<fieldset class="mgroup"><legend>${label}</legend>${measureInput(k, cur)}</fieldset>`)}
      ${BODY_PAIRS.filter((p) => !p[2]).map(([b, l]) => pair(b, l))}
      <div class="field"><span class="field-label">Arme und Beine</span>
        <div class="chips" role="group"><button type="button" class="chip" data-act="pick" data-name="bwSided" data-value="0" aria-pressed="${String(!sided)}">beide Seiten zusammen</button><button type="button" class="chip" data-act="pick" data-name="bwSided" data-value="1" aria-pressed="${String(sided)}">links/rechts getrennt</button></div></div>
      <div class="limbs ${raw(sided ? 'sided' : '')}">
        ${BODY_PAIRS.filter((p) => p[2]).map(([b, l]) => html`<div class="only-joint">${pair(b, l)}</div><div class="only-sided">${pair(b, l, 'L')}${pair(b, l, 'R')}</div>`)}
      </div>
    </details>`;
}
Form.hooks.bwSided = (value, el) => {
  const box = el.closest('.sheet') && el.closest('.sheet').querySelector('.limbs');
  if (box) box.classList.toggle('sided', value === '1');
};

function openCheckin(cur = null) {
  closeSheetIf('quick');
  const date = cur ? cur.date : todayIso();
  Form.values = {};
  openSheet({
    id: 'bw',
    title: cur ? 'Check-in bearbeiten' : 'Körper-Check-in',
    body: () => html`
      <div class="field-row">
        <div class="field"><label for="bw-kg">Gewicht</label><div class="input-unit big"><input class="input" id="bw-kg" name="kg" inputmode="decimal" autocomplete="off" value="${cur && cur.kg !== undefined ? numToInput(cur.kg) : ''}" ${cur ? '' : raw('autofocus')}><span class="unit">kg</span></div></div>
        <div class="field"><label for="bw-date">Datum</label><input class="input" id="bw-date" name="date" type="date" value="${date}" max="${todayIso()}"></div>
      </div>
      ${measureBlock(cur)}
      <div class="field"><label for="bw-note">Notiz (optional)</label><input class="input" id="bw-note" name="note" maxlength="80" value="${cur && cur.note ? cur.note : ''}"></div>
      ${cur ? '' : html`<p class="hint">Gibt es am selben Tag schon einen Check-in, ergänzen die neuen Werte ihn.</p>`}
      <p class="error-text" data-error hidden></p>`,
    foot: () => html`${cur ? html`<button type="button" class="btn danger" data-act="bw-delete" data-id="${cur.id}">${icon('trash')}<span>Löschen</span></button>` : html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button>`}<button type="button" class="btn primary" data-act="bw-save" data-id="${cur ? cur.id : ''}"><span>Sichern</span></button>`
  });
}
Actions['bw-new'] = () => openCheckin(null);
Actions['bw-edit'] = (el) => { const c = S.bodyWeights.find((x) => x.id === el.dataset.id); if (c) openCheckin(c); };

Actions['bw-save'] = async (el) => {
  const sheet = topSheet().el;
  const cur = el.dataset.id ? S.bodyWeights.find((x) => x.id === el.dataset.id) : null;
  const date = fieldVal(sheet, 'date');
  if (!isValidIso(date) || date > todayIso()) return showFormError('Bitte ein Datum bis heute wählen.');
  const kgRaw = fieldVal(sheet, 'kg').trim();
  const kg = parseNum(kgRaw);
  if (kgRaw && (kg === null || kg < WEIGHT_MIN || kg > WEIGHT_MAX)) return showFormError(`Gewicht bitte zwischen ${WEIGHT_MIN} und ${WEIGHT_MAX} kg.`);
  // Umfänge: nur die sichtbaren Felder ändern, alles andere (auch unbekannte Felder) bleibt erhalten
  const sided = sheet.querySelector('.limbs') && sheet.querySelector('.limbs').classList.contains('sided');
  const m = { ...(cur && cur.m ? cur.m : {}) };
  for (const input of sheet.querySelectorAll('input[name^="m-"]')) {
    const inSided = Boolean(input.closest('.only-sided'));
    const inJoint = Boolean(input.closest('.only-joint'));
    if ((inSided && !sided) || (inJoint && sided)) continue;
    const key = input.name.slice(2);
    const t = input.value.trim();
    if (!t) { delete m[key]; continue; }
    const v = parseNum(t);
    if (v === null || v < CM_MIN || v > CM_MAX) return showFormError(`${bodyLabel(key)}: bitte zwischen ${CM_MIN} und ${CM_MAX} cm.`);
    m[key] = v;
  }
  const note = fieldVal(sheet, 'note').trim().slice(0, 80);
  const base = cur ? { ...cur } : { id: uid('bw') };
  const rec = normWeight({ ...base, date, createdAt: Date.now(), kg: kgRaw ? kg : undefined, m, note });
  if (!rec) return showFormError('Bitte Gewicht oder mindestens einen Umfang eintragen.');
  let list = S.bodyWeights.filter((x) => !cur || x.id !== cur.id);
  const same = list.find((x) => x.date === date);
  let saved = rec;
  if (same) { saved = mergeCheckins(same, rec); list = list.filter((x) => x.id !== same.id); }
  const prevKg = kgList(S.bodyWeights.filter((x) => x.date < date && (!cur || x.id !== cur.id))).pop();
  await saveWeights(list.concat(saved));
  closeAllSheets();
  render();
  haptic('success');
  const status = weightGoalStatus(effectiveGoals(), S.bodyWeights, todayIso());
  const hit = status.steps.find((s) => s.reachedAt === date && !s.off && prevKg && status.dir * (prevKg.kg - s.kg) < 0);
  toast(hit ? `${hit.kind === 'target' ? 'Ziel' : 'Zwischenziel'} ${kgTxt(hit.kg)} erreicht` : `Check-in gesichert${saved.kg !== undefined ? ` · ${kgTxt(saved.kg)}` : ''}`, { type: 'success' });
};

let bwUndo = null;
Actions['bw-delete'] = async (el) => {
  const c = S.bodyWeights.find((x) => x.id === el.dataset.id);
  if (!c) return;
  if (!(await confirmDialog({ title: 'Check-in löschen?', message: `${fmtDate(c.date, 'numeric')}${c.kg !== undefined ? ` · ${kgTxt(c.kg)}` : ''}`, ok: 'Löschen', danger: true }))) return;
  bwUndo = c;
  await saveWeights(S.bodyWeights.filter((x) => x.id !== c.id));
  closeAllSheets();
  render();
  toast('Check-in gelöscht', { action: { label: 'Rückgängig', act: 'bw-undo' }, duration: 6000 });
};
Actions['bw-undo'] = async () => {
  if (!bwUndo) return;
  const c = bwUndo; bwUndo = null;
  await saveWeights(S.bodyWeights.concat(c));
  render();
  toast('Wiederhergestellt');
};

/* ======================================================================
   Zielgewicht & Zwischenziele
   ====================================================================== */
Actions['wg-edit'] = () => {
  const g = effectiveGoals();
  S.wgEdit = { milestones: g.milestones.map((m) => m.kg) };
  openSheet({
    id: 'wg',
    title: 'Zielgewicht',
    body: () => {
      const ms = S.wgEdit.milestones.slice().sort((a, b) => b - a);
      return html`
        <div class="field"><label for="wg-kg">Zielgewicht</label><div class="input-unit big"><input class="input" id="wg-kg" name="target" inputmode="decimal" autocomplete="off" value="${g.target ? numToInput(g.target.kg) : ''}"><span class="unit">kg</span></div></div>
        <p class="hint">Dein eigenes Ziel. Die App schlägt keins vor; leer lassen entfernt es.</p>
        <div class="field"><span class="field-label">Zwischenziele</span>
          ${ms.length ? html`<div class="chips">${ms.map((kg) => html`<button type="button" class="chip" data-act="wg-ms-del" data-kg="${kg}" aria-label="${`Zwischenziel ${fmtNum(kg, 1)} kg entfernen`}">${fmtNum(kg, 1)} kg ${icon('x')}</button>`)}</div>` : html`<p class="muted small">Keine.</p>`}
          <div class="field-row" style="margin-top:8px"><div class="field"><label for="wg-add" class="sr-only">Zwischenziel in kg</label><div class="input-unit"><input class="input" id="wg-add" name="add" inputmode="decimal" placeholder="z. B. 145"><span class="unit">kg</span></div></div>
            <button type="button" class="btn" data-act="wg-ms-add"><span>Hinzufügen</span></button></div>
          <button type="button" class="btn" data-act="wg-ms-auto" style="margin-top:8px"><span>Alle 5 kg bis zum Ziel</span></button>
        </div>
        <p class="error-text" data-error hidden></p>`;
    },
    foot: () => html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button><button type="button" class="btn primary" data-act="wg-save"><span>Sichern</span></button>`,
    onClose: () => { S.wgEdit = null; }
  });
};
const sheetKg = (name) => { const v = parseNum(fieldVal(topSheet().el, name)); return v !== null && v >= WEIGHT_MIN && v <= WEIGHT_MAX ? Math.round(v * 10) / 10 : null; };
function keepTargetInput(fn) {
  const t = fieldVal(topSheet().el, 'target');
  fn();
  refreshSheet('wg');
  const el = topSheet().el.querySelector('[name="target"]');
  if (el) el.value = t;
}
Actions['wg-ms-del'] = (el) => keepTargetInput(() => { S.wgEdit.milestones = S.wgEdit.milestones.filter((k) => String(k) !== el.dataset.kg); });
Actions['wg-ms-add'] = () => {
  const kg = sheetKg('add');
  if (kg === null) return showFormError(`Zwischenziel bitte zwischen ${WEIGHT_MIN} und ${WEIGHT_MAX} kg.`);
  keepTargetInput(() => { if (!S.wgEdit.milestones.includes(kg)) S.wgEdit.milestones.push(kg); });
};
Actions['wg-ms-auto'] = () => {
  const target = sheetKg('target');
  const kgs = kgList(S.bodyWeights);
  const start = kgs.length ? kgs[kgs.length - 1].kg : S.settings.startWeightKg;
  if (target === null || !start) return showFormError('Bitte zuerst ein Zielgewicht eintragen.');
  keepTargetInput(() => { S.wgEdit.milestones = milestoneSteps(start, target, 5); });
};
Actions['wg-save'] = async () => {
  const raw0 = fieldVal(topSheet().el, 'target').trim();
  const target = raw0 ? sheetKg('target') : null;
  if (raw0 && target === null) return showFormError(`Zielgewicht bitte zwischen ${WEIGHT_MIN} und ${WEIGHT_MAX} kg.`);
  const today = todayIso();
  const g = withWeightTarget(effectiveGoals(), target, S.bodyWeights, today);
  if (target !== null) g.milestones = S.wgEdit.milestones.map((kg) => ({ kg }));
  await saveGoals(g);
  S.settings = { ...S.settings, targetWeightKg: target };
  await Storage.setMeta('settings', S.settings);
  closeAllSheets();
  render();
  toast(target === null ? 'Ziel entfernt' : `Ziel ${kgTxt(target)} gesichert`, { type: 'success' });
};

/* ---------- Für „Heute“ ---------- */
export function bodyTodayKv() {
  const ws = weightStats(S.bodyWeights, todayIso());
  return html`<button type="button" class="kv-item kv-btn" data-act="go-sub" data-sub="body"><div class="kv-label">Gewicht</div><div class="kv-value">${ws ? kgTxt(ws.latest.kg) : '–'}</div><div class="kv-sub">${ws ? fmtDate(ws.latest.date, 'numeric') : 'Check-in eintragen'}</div></button>`;
}

/* ---------- Erklärungen ---------- */
Object.assign(INFO, {
  bmi: { title: 'BMI', text: ['Body-Mass-Index = Gewicht (kg) ÷ Größe (m)².', 'Quelle: Weltgesundheitsorganisation (WHO), Definition des Body-Mass-Index. Der BMI unterscheidet nicht zwischen Muskeln und Fett; GlukoLog zeigt nur die Zahl, ohne Einstufung.'] },
  whtr: { title: 'Taille ÷ Größe', text: ['Taillenumfang (entspannt, cm) ÷ Körpergröße (cm), auf zwei Stellen gerundet.', 'Die Stufen ① unter 0,50 · ② 0,50–0,55 · ③ 0,55–0,60 · ④ ab 0,60 folgen Ashwell & Hsieh, Int J Food Sci Nutr 2005. Sie ordnen nur die Zahl ein – keine Bewertung.'] },
  'navy-bf': { title: 'Körperfett nach US-Navy', text: ['Männer: 495 ÷ (1,0324 − 0,19077 × log10(Taille − Hals) + 0,15456 × log10(Größe)) − 450.', 'Frauen: 495 ÷ (1,29579 − 0,35004 × log10(Taille + Hüfte − Hals) + 0,221 × log10(Größe)) − 450. Alle Werte in cm.', 'Quelle: Hodgdon & Beckett, Naval Health Research Center 1984. Schätzung mit typischer Abweichung von einigen Prozentpunkten.'] },
  lbm: { title: 'Fettfreie Masse', text: ['Gewicht × (1 − Körperfettanteil ÷ 100), mit dem Körperfett nach US-Navy.', 'Enthält Muskeln, Knochen, Organe und Wasser.', 'Quelle: Körperfett nach Hodgdon J. A. & Beckett M. B., Naval Health Research Center, Report 84-29 (1984).'] },
  bmr: { title: 'Grundumsatz', text: ['Mit Körperfett aus den Maßen: Katch-McArdle = 370 + 21,6 × fettfreie Masse (kg).', 'Sonst Mifflin-St Jeor (1990): 10 × kg + 6,25 × cm − 5 × Alter + 5 (Männer) bzw. − 161 (Frauen).', 'Quellen: McArdle, Katch & Katch, Exercise Physiology; Mifflin et al., Am J Clin Nutr 1990.'] },
  'wg-trend': { title: 'Gewichtstrend', text: [`Aus den Gewichts-Check-ins der letzten ${WG.windowDays} Tage: exponentiell geglättet (10 % je Tag, nach John Walker, „The Hacker's Diet“), dann die Steigung der Ausgleichsgeraden in kg je Woche.`, `Ab ${WG.minCheckins} Check-ins über mindestens ${WG.minSpanDays} Tage. Ø 7 Tage ist der einfache Mittelwert der Messungen der letzten 7 Tage.`] },
  'wg-forecast': { title: 'Prognose', text: ['Vereinfachtes Modell nach Hall et al., Lancet 2011 (Grundlage des NIH Body Weight Planner): Bei gleichbleibender Ernährung lässt das Tempo mit der Zeit nach, weil der Verbrauch mit dem Gewicht sinkt (Zeitkonstante etwa ein Jahr).', 'Geeicht am gemessenen Trend; die Spanne ergibt sich aus der Streuung deiner Messwerte. Eine Rechnung, keine Zusage.'] },
  tdee: { title: 'Energiebilanz', text: ['Verbrauch ≈ gegessene kcal − Gewichtsänderung × 7.700 kcal/kg, Tag für Tag über 28 Tage und mit einem Kalman-Filter geglättet. Nur Tage mit über 800 kcal Einträgen zählen.', 'Startwert ohne genug Daten: Grundumsatz × 1,2. Trainingstage: zusätzlich der geschätzte Verbrauch deiner Einheiten (MET-Werte nach dem Compendium of Physical Activities).', 'Rein informativ: GlukoLog setzt und ändert keine Ziele.'] },
  'body-figure': { title: 'Figur', text: ['Die Breiten folgen deinen Umfängen (entspannt), die Höhen üblichen Körperproportionen. Ohne Maß zeichnet GlukoLog einen Referenzwert.', 'Rumpf: Taille ÷ Größe in den Stufen ①–④ (Ashwell & Hsieh 2005). Arme, Beine, Brust: Unterschied angespannt − entspannt (▲ groß, ■ mittel, ▽ klein); Schultern: Schulter- ÷ Taillenumfang.', 'Farben stehen nie allein: jedes Feld trägt sein Zeichen, die Legende nennt die Stufe. Keine Bewertung.'] }
});
