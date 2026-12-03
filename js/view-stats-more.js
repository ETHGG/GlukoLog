/* ==========================================================================
   GlukoLog · Statistik › Ernährung, Körper, Gesundheit und Zusammenhänge
   Nur beschreibend: Durchschnitte, Verläufe, Zählungen. Gemeinsamer Verlauf beweist keine Ursache.
   ========================================================================== */

import { html, raw, icon, todayIso, addDays, fmtDate, fmtNum, fmtInt, plural } from './utils.js';
import { moduleOn } from './settings.js';
import { valuesFor, NUTRI_KEYS } from './nutrition.js';
import { lineSvg, barSvg, dualSvg } from './charts.js';
import { fmtGlucose, toUnit, unitLabel } from './glucose.js';
import { BODY_KEYS, bodyMetrics, weightTrend } from './body-math.js';
import { dueOn, bpAverages, classifyBp, fmtSleep } from './health-math.js';
import { SERIES, seriesById, seriesPoints, correlate, corrWords, summarize, adherenceRange, measureRange, daysBetweenIso } from './stats-math.js';
import { mealReactionCard } from './view-food.js';
import { bodyProfile } from './view-body.js';
import { S, Actions, render, INFO } from './core.js';
import { infoButton } from './ui.js';

const infoBtn = (k) => infoButton(k, `Erklärung: ${INFO[k].title}`);
export const STATS_DAYS = [14, 30, 90];

export function statsRange() {
  const to = todayIso();
  return { from: addDays(to, -(S.statsDays - 1)), to, days: S.statsDays };
}
export const statsData = () => ({ glucose: S.glucose, nutriLog: S.nutriLog, daily: S.daily, bodyWeights: S.bodyWeights, vitals: S.vitals, sessions: S.sessions });

export function daysSeg() {
  return html`<div class="seg seg-tight" role="group" aria-label="Zeitraum" data-key="stats-days">${STATS_DAYS.map((d) => html`<button type="button" data-act="stats-days" data-days="${d}" aria-pressed="${String(S.statsDays === d)}">${d} Tage</button>`)}</div>`;
}
Actions['stats-days'] = (el) => { S.statsDays = Number(el.dataset.days); render(); };

const avgTxt = (s, digits, unit) => (s.n ? `${fmtNum(s.mean, digits)}${unit ? ` ${unit}` : ''}` : '–');

/* ---------- Ernährung ---------- */
export function viewNutritionStats() {
  const { from, to } = statsRange();
  const data = statsData();
  const carbs = seriesPoints('carbs', data, S.settings, from, to);
  const kcal = seriesPoints('kcal', data, S.settings, from, to);
  const entries = S.nutriLog.filter((e) => e.date >= from && e.date <= to);
  const totals = {};
  for (const k of NUTRI_KEYS) totals[k] = 0;
  const foods = new Map();
  for (const e of entries) {
    const v = valuesFor(e.per100, e.grams);
    for (const k of NUTRI_KEYS) totals[k] += v[k] || 0;
    const name = e.name || 'ohne Namen';
    foods.set(name, (foods.get(name) || 0) + (v.carbs || 0));
  }
  const tracked = carbs.length;
  const goal = S.nutriGoals.length ? S.nutriGoals.slice().sort((a, b) => b.from.localeCompare(a.from))[0] : null;
  const top = [...foods.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  const totalCarbs = totals.carbs || 0;
  const [fromTs, toTs] = [new Date(`${from}T00:00:00`).getTime(), Date.now()];
  return html`
    <section class="card" data-key="ns-carbs" aria-labelledby="h-nsc">
      <h2 class="card-title" id="h-nsc">${icon('food')}<span class="grow">Kohlenhydrate je Tag</span></h2>
      ${tracked ? html`<figure class="chart-wrap">${raw(barSvg(carbs, { from, to, unit: 'g', label: 'Kohlenhydrate je Tag', goal: goal && goal.carbs ? goal.carbs : null, goalLabel: 'dein Ziel' }))}</figure>
        ${goal && goal.carbs ? html`<p class="legend small muted"><span><span aria-hidden="true">┄</span> dein Ziel ${fmtInt(goal.carbs)} g</span></p>` : ''}
        <div class="kv">
          <div class="kv-item"><div class="kv-label">Ø KH je erfasstem Tag ${infoBtn('day-avg')}</div><div class="kv-value">${avgTxt(summarize(carbs), 0, 'g')}</div><div class="kv-sub">${plural(tracked, 'Tag', 'Tage')} mit Einträgen</div></div>
          <div class="kv-item"><div class="kv-label">Ø kcal ${infoBtn('day-avg')}</div><div class="kv-value">${avgTxt(summarize(kcal), 0, '')}</div><div class="kv-sub">je erfasstem Tag</div></div>
          <div class="kv-item"><div class="kv-label">Ø Eiweiß · Fett ${infoBtn('day-avg')}</div><div class="kv-value">${fmtInt(totals.protein / tracked)} · ${fmtInt(totals.fat / tracked)} g</div><div class="kv-sub">je erfasstem Tag</div></div>
          <div class="kv-item"><div class="kv-label">Ø Ballaststoffe ${infoBtn('day-avg')}</div><div class="kv-value">${fmtInt((totals.fiber || 0) / tracked)} g</div><div class="kv-sub">je erfasstem Tag</div></div>
        </div>` : html`<p class="muted">Keine Einträge im Zeitraum.</p>`}
    </section>
    ${top.length && totalCarbs > 0 ? html`<section class="card" data-key="ns-top" aria-labelledby="h-nst">
      <h2 class="card-title" id="h-nst">${icon('list')}<span class="grow">Größte KH-Quellen</span></h2>
      <div class="value-list">${top.map(([name, g]) => html`<div class="row" data-key="nt-${name}"><span class="row-main"><span class="row-title">${name}</span><span class="row-sub">${fmtInt(g)} g KH im Zeitraum</span></span><span class="row-value num">${fmtInt((g / totalCarbs) * 100)} %</span></div>`)}</div>
      <p class="hint">Anteil an allen eingetragenen Kohlenhydraten im Zeitraum.</p>
    </section>` : ''}
    ${moduleOn(S.settings, 'glucose') ? mealReactionCard(fromTs, toTs) : ''}`;
}

/* ---------- Körper ---------- */
export function viewBodyStats() {
  const { from, to } = statsRange();
  const list = S.bodyWeights;
  const kg = measureRange(list, 'kg', from, to);
  const trend = weightTrend(list, to);
  const m = bodyMetrics(list, bodyProfile(), to);
  const keys = BODY_KEYS.filter((f) => f.key === 'neck' || f.state === 'entspannt');
  const rows = keys.map((f) => ({ f, r: measureRange(list, f.key, from, to) })).filter((x) => x.r);
  const sgn = (v) => `${v > 0.04 ? '+' : v < -0.04 ? '−' : '±'}${fmtNum(Math.abs(v), 1)}`;
  return html`
    <section class="card" data-key="bs-weight" aria-labelledby="h-bsw">
      <h2 class="card-title" id="h-bsw">${icon('scale')}<span class="grow">Gewicht</span></h2>
      ${kg ? html`${kg.points.length > 1 ? html`<figure class="chart-wrap">${raw(lineSvg(kg.points, { unit: 'kg', label: 'Gewicht', noun: 'Messungen', trend: trend.ok ? trend.smoothed.filter((s) => s.date >= from).map((s) => ({ date: s.date, value: s.kg })) : null }))}</figure>` : ''}
        <div class="kv">
          <div class="kv-item"><div class="kv-label">Zeitraum</div><div class="kv-value">${kg.delta === null ? '–' : `${sgn(kg.delta)} kg`}</div><div class="kv-sub">${fmtDate(kg.first.date, 'numeric')} bis ${fmtDate(kg.last.date, 'numeric')}</div></div>
          <div class="kv-item"><div class="kv-label">Check-ins</div><div class="kv-value">${fmtInt(kg.n)}</div><div class="kv-sub">mit Gewicht</div></div>
          <div class="kv-item"><div class="kv-label">BMI · Taille ÷ Größe</div><div class="kv-value">${m.bmi === null ? '–' : fmtNum(m.bmi, 1)} · ${m.whtr === null ? '–' : fmtNum(m.whtr, 2)}</div><div class="kv-sub">jüngster Stand</div></div>
        </div>` : html`<p class="muted">Kein Gewicht im Zeitraum.</p>`}
    </section>
    <section class="card" data-key="bs-measures" aria-labelledby="h-bsm">
      <h2 class="card-title" id="h-bsm">${icon('ruler')}<span class="grow">Umfänge</span></h2>
      ${rows.length ? html`<table class="kpi-table">${rows.map(({ f, r }) => html`<tr><th scope="row">${f.short}</th><td>${fmtNum(r.last.value, 1)} cm${r.delta !== null ? html`<span class="muted small kpi-sub">${sgn(r.delta)} cm seit ${fmtDate(r.first.date, 'numeric')}</span>` : ''}</td></tr>`)}</table>`
        : html`<p class="muted">Keine Umfänge im Zeitraum.</p>`}
    </section>`;
}

/* ---------- Gesundheit ---------- */
export function viewHealthStats() {
  const st = S.settings;
  const { from, to } = statsRange();
  const data = statsData();
  const out = [];
  if (moduleOn(st, 'sleep')) {
    const sl = seriesPoints('sleep', data, st, from, to);
    const hr = seriesPoints('restingHr', data, st, from, to);
    const q = summarize(daysBetweenIso(from, to).map((d) => ({ date: d, value: (S.daily.get(d) || {}).sleepQuality })).filter((p) => p.value));
    out.push(html`<section class="card" data-key="hs-sleep" aria-labelledby="h-hss">
      <h2 class="card-title" id="h-hss">${icon('moon')}<span class="grow">Schlaf & Ruhepuls</span></h2>
      ${sl.length ? html`<figure class="chart-wrap">${raw(barSvg(sl, { from, to, unit: 'h', label: 'Schlaf je Nacht', digits: 1 }))}</figure>` : ''}
      ${hr.length > 1 ? html`<figure class="chart-wrap">${raw(lineSvg(hr, { unit: '/min', label: 'Ruhepuls', noun: 'Tage', digits: 0 }))}</figure>` : ''}
      <div class="kv">
        <div class="kv-item"><div class="kv-label">Ø Schlaf ${infoBtn('day-avg')}</div><div class="kv-value">${sl.length ? fmtSleep(Math.round(summarize(sl).mean * 60)) : '–'}</div><div class="kv-sub">${plural(sl.length, 'Nacht', 'Nächte')}</div></div>
        <div class="kv-item"><div class="kv-label">Ø Qualität ${infoBtn('day-avg')}</div><div class="kv-value">${q.n ? `${fmtNum(q.mean, 1)}/5` : '–'}</div><div class="kv-sub">1 = sehr schlecht, 5 = sehr gut</div></div>
        <div class="kv-item"><div class="kv-label">Ø Ruhepuls ${infoBtn('day-avg')}</div><div class="kv-value">${avgTxt(summarize(hr), 0, '')}</div><div class="kv-sub">${hr.length ? `${fmtInt(summarize(hr).min)}–${fmtInt(summarize(hr).max)} Schläge/min` : 'Schläge/min'}</div></div>
      </div>
    </section>`);
  }
  if (moduleOn(st, 'activity')) {
    const steps = seriesPoints('steps', data, st, from, to);
    const reached = st.stepsGoal ? steps.filter((p) => p.value >= st.stepsGoal).length : null;
    out.push(html`<section class="card" data-key="hs-steps" aria-labelledby="h-hst">
      <h2 class="card-title" id="h-hst">${icon('steps')}<span class="grow">Schritte</span></h2>
      ${steps.length ? html`<figure class="chart-wrap">${raw(barSvg(steps, { from, to, label: 'Schritte je Tag', goal: st.stepsGoal || null, goalLabel: 'dein Tagesziel' }))}</figure>
        <div class="kv"><div class="kv-item"><div class="kv-label">Ø Schritte ${infoBtn('day-avg')}</div><div class="kv-value">${avgTxt(summarize(steps), 0, '')}</div><div class="kv-sub">${plural(steps.length, 'Tag', 'Tage')} mit Wert</div></div>
        ${reached !== null ? html`<div class="kv-item"><div class="kv-label">Tagesziel ${fmtInt(st.stepsGoal)}</div><div class="kv-value">${fmtInt(reached)} ${reached === 1 ? 'Tag' : 'Tage'}</div><div class="kv-sub">erreicht (dunkle Säulen)</div></div>` : ''}</div>` : html`<p class="muted">Keine Schritte im Zeitraum.</p>`}
    </section>`);
  }
  if (moduleOn(st, 'bp')) {
    const fromTs = new Date(`${from}T00:00:00`).getTime();
    const a = bpAverages(S.vitals, fromTs, Date.now());
    const sys = seriesPoints('sys', data, st, from, to);
    const diaMap = new Map();
    for (const v of S.vitals) { const d = new Date(v.ts); const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; if (!diaMap.has(iso)) diaMap.set(iso, []); diaMap.get(iso).push(v.dia); }
    const dia = sys.map((p) => ({ date: p.date, value: (diaMap.get(p.date) || []).reduce((x, y) => x + y, 0) / (diaMap.get(p.date) || [1]).length }));
    const f = (x) => (x ? `${x.sys}/${x.dia}` : '–');
    const z = (x) => { const c = x && classifyBp(x.sys, x.dia, st); return c ? html` · <span aria-hidden="true">${c.symbol}</span> ${c.label}` : ''; };
    out.push(html`<section class="card" data-key="hs-bp" aria-labelledby="h-hsb">
      <h2 class="card-title" id="h-hsb">${icon('heart')}<span class="grow">Blutdruck</span>${infoBtn('bp-avg')}</h2>
      ${a.n ? html`${sys.length > 1 ? html`<figure class="chart-wrap">${raw(dualSvg(sys, dia, { from, to, labelA: 'systolisch', labelB: 'diastolisch', unitA: 'sys', unitB: 'dia' }))}</figure>
        <p class="legend small muted"><span><span aria-hidden="true">─●</span> systolisch (links)</span> <span><span aria-hidden="true">┄◆</span> diastolisch (rechts)</span></p>` : ''}
        <div class="kv"><div class="kv-item"><div class="kv-label">Ø morgens</div><div class="kv-value">${f(a.morning)}</div><div class="kv-sub">4–12 Uhr · ${a.morning ? plural(a.morning.n, 'Messung', 'Messungen') : '–'}${z(a.morning)}</div></div>
        <div class="kv-item"><div class="kv-label">Ø abends</div><div class="kv-value">${f(a.evening)}</div><div class="kv-sub">ab 17 Uhr · ${a.evening ? plural(a.evening.n, 'Messung', 'Messungen') : '–'}${z(a.evening)}</div></div>
        <div class="kv-item"><div class="kv-label">Ø alle</div><div class="kv-value">${f(a.all)}</div><div class="kv-sub">${plural(a.n, 'Messung', 'Messungen')} · mmHg${z(a.all)}</div></div></div>
        ${st.bpTargetSys !== null ? html`<p class="hint">Eingeordnet gegen dein Ziel unter ${st.bpTargetSys}/${st.bpTargetDia} mmHg.</p>` : ''}` : html`<p class="muted">Keine Messung im Zeitraum.</p>`}
    </section>`);
  }
  if (moduleOn(st, 'meds') && S.medications.length) {
    const ad = adherenceRange(S.medications, S.medlog, from, to, dueOn);
    out.push(html`<section class="card" data-key="hs-meds" aria-labelledby="h-hsm">
      <h2 class="card-title" id="h-hsm">${icon('pill')}<span class="grow">Einnahmen</span></h2>
      ${ad.due ? html`<p><strong class="num">${fmtInt(ad.taken)} von ${fmtInt(ad.due)}</strong> geplanten Einnahmen abgehakt${ad.skipped ? `, ${fmtInt(ad.skipped)} ausgelassen` : ''}.</p>
        <table class="kpi-table">${ad.per.map((p) => html`<tr><th scope="row">${p.med.name}</th><td>${fmtInt(p.taken)}/${fmtInt(p.due)}${p.skipped ? html`<span class="muted small kpi-sub">${fmtInt(p.skipped)} ausgelassen</span>` : ''}</td></tr>`)}</table>` : html`<p class="muted">Im Zeitraum war nichts geplant.</p>`}
      <p class="hint">Zählt nur deine Haken – ohne Bewertung.</p>
    </section>`);
  }
  if (moduleOn(st, 'mood') || moduleOn(st, 'water')) {
    const mood = seriesPoints('mood', data, st, from, to);
    const energy = seriesPoints('energy', data, st, from, to);
    const water = seriesPoints('water', data, st, from, to);
    out.push(html`<section class="card" data-key="hs-mood" aria-labelledby="h-hsd">
      <h2 class="card-title" id="h-hsd">${icon('smile')}<span class="grow">Stimmung, Energie, Wasser</span></h2>
      <div class="kv">
        ${moduleOn(st, 'mood') ? html`<div class="kv-item"><div class="kv-label">Ø Stimmung ${infoBtn('day-avg')}</div><div class="kv-value">${mood.length ? `${fmtNum(summarize(mood).mean, 1)}/5` : '–'}</div><div class="kv-sub">${plural(mood.length, 'Tag', 'Tage')}</div></div>
          <div class="kv-item"><div class="kv-label">Ø Energie ${infoBtn('day-avg')}</div><div class="kv-value">${energy.length ? `${fmtNum(summarize(energy).mean, 1)}/5` : '–'}</div><div class="kv-sub">${plural(energy.length, 'Tag', 'Tage')}</div></div>` : ''}
        ${moduleOn(st, 'water') ? html`<div class="kv-item"><div class="kv-label">Ø Wasser ${infoBtn('day-avg')}</div><div class="kv-value">${avgTxt(summarize(water), 0, 'ml')}</div><div class="kv-sub">${st.waterGoalMl ? `Ziel ${fmtInt(st.waterGoalMl)} ml an ${fmtInt(water.filter((p) => p.value >= st.waterGoalMl).length)} Tagen` : ''}</div></div>` : ''}
      </div>
    </section>`);
  }
  return out.length ? html`${out}` : html`<section class="card"><p class="muted">Alle Gesundheits-Module sind ausgeschaltet.</p></section>`;
}

/* ---------- Zusammenhänge ---------- */
export function availableSeries() {
  return SERIES.filter((s) => moduleOn(S.settings, s.mod));
}
export function correlationCard() {
  const avail = availableSeries();
  if (avail.length < 2) return '';
  const { from, to } = statsRange();
  if (!avail.some((s) => s.id === S.corrA)) S.corrA = avail[0].id;
  if (!avail.some((s) => s.id === S.corrB) || S.corrB === S.corrA) S.corrB = (avail.find((s) => s.id !== S.corrA) || avail[1]).id;
  const A = seriesById(S.corrA);
  const B = seriesById(S.corrB);
  const data = statsData();
  const unit = S.settings.glucoseUnit;
  const conv = (s, pts) => (s.glucose ? pts.map((p) => ({ date: p.date, value: toUnit(p.value, unit) })) : pts);
  const pa = conv(A, seriesPoints(A.id, data, S.settings, from, to));
  const pbAll = conv(B, seriesPoints(B.id, data, S.settings, addDays(from, -1), to));
  const lag = S.corrLag ? 1 : 0;
  const pb = lag ? pbAll.map((p) => ({ date: addDays(p.date, 1), value: p.value })).filter((p) => p.date >= from && p.date <= to) : pbAll.filter((p) => p.date >= from);
  const c = correlate(pa, pb, 0);
  const unitOf = (s) => (s.glucose ? unitLabel(unit) : s.unit);
  const digitsOf = (s) => (s.glucose && unit === 'mmol' ? 1 : s.digits);
  const sel = (name, cur) => html`<select class="input" id="corr-${name}" data-act="corr-pick" data-which="${name}">${avail.map((s) => html`<option value="${s.id}" ${s.id === cur ? raw('selected') : ''}>${s.label}</option>`)}</select>`;
  return html`
    <section class="card" data-key="corr" aria-labelledby="h-corr">
      <h2 class="card-title" id="h-corr">${icon('chart')}<span class="grow">Zusammenhänge</span>${infoBtn('corr')}</h2>
      <div class="field-row">
        <div class="field"><label for="corr-a">Reihe A (─●)</label>${sel('a', S.corrA)}</div>
        <div class="field"><label for="corr-b">Reihe B (┄◆)</label>${sel('b', S.corrB)}</div>
      </div>
      <div class="chips" role="group" aria-label="Zeitversatz" style="margin-bottom:8px"><button type="button" class="chip" data-act="corr-lag" aria-pressed="${String(!lag)}">B am selben Tag</button><button type="button" class="chip" data-act="corr-lag" data-lag="1" aria-pressed="${String(Boolean(lag))}">B vom Vortag</button></div>
      ${pa.length || pb.length ? html`<figure class="chart-wrap">${raw(dualSvg(pa, pb, { from, to, labelA: A.label, labelB: `${B.label}${lag ? ' (Vortag)' : ''}`, unitA: unitOf(A), unitB: unitOf(B), digitsA: digitsOf(A), digitsB: digitsOf(B) }))}</figure>
        <p class="legend small muted"><span><span aria-hidden="true">─●</span> ${A.label} (links)</span> <span><span aria-hidden="true">┄◆</span> ${B.label}${lag ? ' vom Vortag' : ''} (rechts)</span></p>` : html`<p class="muted">Für diese Reihen gibt es im Zeitraum noch keine Werte.</p>`}
      <p class="corr-r">${c.r === null ? html`Kennzahl r ab 7 gemeinsamen Tagen (bisher ${fmtInt(c.n)}).` : html`<strong>r = ${c.r < 0 ? '−' : ''}${fmtNum(Math.abs(c.r), 2)}</strong> · ${corrWords(c.r)} · ${plural(c.n, 'gemeinsamer Tag', 'gemeinsame Tage')}`}</p>
      <p class="banner-inline">Gemeinsamer Verlauf beweist keine Ursache.</p>
    </section>`;
}
Actions['corr-pick'] = (el, ev) => {
  if (ev && ev.type !== 'change') return;
  if (el.dataset.which === 'a') S.corrA = el.value; else S.corrB = el.value;
  render();
};
Actions['corr-lag'] = (el) => { S.corrLag = el.dataset.lag === '1'; render(); };

/* Für den Arztbericht und Statistik › Blutzucker: Messwerte in der Einheit der Einstellungen. */
export const glucoseTxt = (mgdl) => fmtGlucose(mgdl, S.settings.glucoseUnit, true);

Object.assign(INFO, {
  'day-avg': { title: 'Durchschnitte (Ø)', text: ['Arithmetisches Mittel der Tageswerte im gewählten Zeitraum: Summe ÷ Anzahl der Tage mit Wert. Tage ohne Eintrag zählen nicht mit (nicht als 0) – daneben steht, wie viele Tage es waren.', 'Ernährung: nur Tage mit mindestens einem Eintrag. Schlaf: Nacht vor dem jeweiligen Tag. Stimmung, Energie und Schlafqualität sind deine eigene Einschätzung von 1 bis 5.', 'Quelle: einfache beschreibende Statistik, keine Bewertung.'] },
  corr: { title: 'Zusammenhänge', text: ['Zwei Tagesreihen im selben Zeitraum, jede mit eigener Skala (A links, B rechts). „B vom Vortag“ verschiebt B um einen Tag, z. B. Schlaf der Nacht davor neben dem Blutzucker des Tages.', 'r ist der Korrelationskoeffizient nach Pearson über alle Tage, an denen beide Reihen einen Wert haben (ab 7 Tagen): von −1 (gegenläufig) über 0 (kein gemeinsamer Verlauf) bis +1 (gleichläufig). Worte: unter 0,1 kein erkennbarer, unter 0,3 schwach, unter 0,5 mäßig, darüber deutlich.', 'Gemeinsamer Verlauf beweist keine Ursache: Beide Reihen können von etwas Drittem abhängen oder zufällig zusammenfallen.'] }
});
