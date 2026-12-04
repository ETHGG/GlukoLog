/* ==========================================================================
   GlukoLog · Diagramme als eigenes SVG (keine Bibliothek)
   Jede Grafik liefert zusätzlich eine Textzusammenfassung (VoiceOver).
   Alle Texte werden maskiert.

   Gestaltung (nach festen Regeln, nicht nach Gefühl):
   – viewBox-Breite = tatsächliche Breite → Schrift in echten Pixeln (12 px)
   – Linien 2 px, Punkte ≥ 8 px mit 2 px Rand in Kartenfarbe, Raster haarfein und durchgezogen
   – gestrichelt nur, was eine Grenze ist (Zielbereich, Ziel, Unterzucker-Grenze)
   – nie zwei y-Achsen: zwei Reihen mit verschiedener Einheit → zwei gestapelte Felder
   – Farben aus geprüften Tokens (--mk-*, --ser-*), Einordnung immer zusätzlich über die Form
   – Antippen/Zeigen: Fadenkreuz + Wertanzeige (data-tip); dieselben Werte stehen auch im Text
   ========================================================================== */

import { esc, fmtNum, fmtTime, dayStartTs, addDays, pad2 } from './utils.js';
import { toUnit, fmtGlucose, classify } from './glucose.js';

const f1 = (n) => (Math.round(n * 10) / 10).toString();

/** Breite des Diagramms in CSS-Pixeln (Karteninhalt); ohne DOM (Tests) 360. */
export function autoWidth() {
  if (typeof document === 'undefined' || !document.documentElement) return 360;
  const vw = document.documentElement.clientWidth || 360;
  const side = vw < 360 ? 12 : 16;
  return Math.max(240, Math.min(664, Math.round(Math.min(vw, 720) - 2 * side - 32 + 8)));
}

/** Runde Achsenwerte (1, 2, 2,5, 5 × 10^n) zwischen lo und hi. */
export function niceTicks(lo, hi, count = 3, digits = 2) {
  if (!(hi > lo)) return [lo];
  const raw = (hi - lo) / Math.max(1, count);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const minStep = 10 ** -digits;
  // nur Schritte, die mit der angezeigten Stellenzahl exakt darstellbar sind (kein „63“ für 62,5)
  const ok = (st) => st >= minStep - 1e-12 && Math.abs(st / minStep - Math.round(st / minStep)) < 1e-6;
  const step = [1, 2, 2.5, 5, 10, 20].map((m) => m * mag).find((st) => st >= raw && ok(st)) || Math.max(minStep, 10 * mag);
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

const day = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const dfmt = (iso) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;
const tipAttr = (list, top, bottom) => ` data-tip="${esc(JSON.stringify(list.map(([xx, t]) => [Math.round(xx * 10) / 10, t])))}" data-plot="${f1(top)},${f1(bottom)}"`;
const xhair = '<line class="xhair" x1="0" x2="0" y1="0" y2="0"/>';
const diamond = (cx, cy, r) => `M${f1(cx)} ${f1(cy - r)}L${f1(cx + r)} ${f1(cy)}L${f1(cx)} ${f1(cy + r)}L${f1(cx - r)} ${f1(cy)}Z`;

/**
 * Tageskurve 0–24 Uhr mit Zielband, Werten (Form je Einordnung: ▼ unter, ● im, ▲ über) und Markierungen.
 * markers: [{ ts, kind: 'meal'|'training'|'med', label }]
 */
export function dayCurveSvg({ readings, dayIso, settings, markers = [], width = autoWidth(), height = 200 }) {
  const unit = settings.glucoseUnit;
  const padL = 36;
  const padR = 10;
  const padT = 24;
  const padB = 24;
  const w = width - padL - padR;
  const h = height - padT - padB;
  const t0 = dayStartTs(dayIso);
  const t1 = dayStartTs(addDays(dayIso, 1));   // 23 bzw. 25 Stunden an Umstellungstagen; Position nach Uhrzeit
  const hourOf = (ts) => { const d = new Date(ts); return d.getHours() + d.getMinutes() / 60; };
  const vals = readings.map((r) => r.mgdl);
  const yMax = Math.max(250, settings.targetHigh + 40, ...vals.map((v) => v + 20));
  const yMin = 40;
  const x = (ts) => padL + (hourOf(ts) / 24) * w;
  const y = (v) => padT + h - ((Math.min(Math.max(v, yMin), yMax) - yMin) / (yMax - yMin)) * h;
  const sorted = readings.filter((r) => r.ts >= t0 && r.ts < t1).sort((a, b) => a.ts - b.ts);
  const tips = sorted.map((r) => [x(r.ts), `${fmtTime(r.ts)} · ${fmtGlucose(r.mgdl, unit, true)} · ${classify(r.mgdl, settings).label}`]);
  const parts = [];
  parts.push(`<svg class="chart day-curve" viewBox="0 0 ${width} ${height}" role="img" aria-hidden="true"${tips.length ? tipAttr(tips, padT, padT + h) : ''}>`);
  // Zielband
  parts.push(`<rect class="band" x="${padL}" y="${f1(y(settings.targetHigh))}" width="${w}" height="${f1(y(settings.targetLow) - y(settings.targetHigh))}" rx="4"/>`);
  // Raster + Achsen
  for (const hr of [0, 6, 12, 18, 24]) {
    const gx = padL + (hr / 24) * w;
    parts.push(`<line class="grid" x1="${f1(gx)}" x2="${f1(gx)}" y1="${padT}" y2="${padT + h}"/>`);
    parts.push(`<text x="${f1(gx)}" y="${height - 6}" text-anchor="${hr === 0 ? 'start' : hr === 24 ? 'end' : 'middle'}">${pad2(hr % 24 === 0 && hr ? 24 : hr)}</text>`);
  }
  const ticks = [settings.targetLow, settings.targetHigh, ...(yMax >= 300 ? [300] : [])];
  for (const v of ticks) {
    const lim = v === settings.targetLow || v === settings.targetHigh;
    parts.push(`<line class="${lim ? 'limit' : 'grid'}" x1="${padL}" x2="${padL + w}" y1="${f1(y(v))}" y2="${f1(y(v))}"/>`);
    parts.push(`<text x="${padL - 5}" y="${f1(y(v) + 4)}" text-anchor="end">${esc(fmtGlucose(v, unit))}</text>`);
  }
  // Hypo-Grenze, falls unter dem Zielbereich
  if (settings.hypoLimit < settings.targetLow) parts.push(`<line class="hypo-line" x1="${padL}" x2="${padL + w}" y1="${f1(y(settings.hypoLimit))}" y2="${f1(y(settings.hypoLimit))}"/>`);
  // Markierungen (unter den Werten)
  const glyph = { meal: 'food', training: 'dumbbell', med: 'pill' };
  for (const m of markers.filter((mk) => mk.ts >= t0 && mk.ts < t1)) {
    const mx = x(m.ts);
    parts.push(`<g class="marker ${esc(m.kind)}"><line x1="${f1(mx)}" x2="${f1(mx)}" y1="${padT}" y2="${padT + h}"/>`
      + `<svg x="${f1(mx - 8)}" y="2" width="16" height="16" viewBox="0 0 24 24" class="mk-icon"><use href="#i-${glyph[m.kind] || 'info'}"/></svg>`
      + `${m.short ? `<text x="${f1(mx + 10)}" y="15">${esc(m.short)}</text>` : ''}</g>`);
  }
  // Linie: Sensorwerte verbinden (Lücken > 45 min unterbrechen), Handwerte einzeln
  const sensor = sorted.filter((r) => r.source === 'sensor');
  let path = '';
  let prev = null;
  for (const r of sensor) {
    path += `${!prev || r.ts - prev.ts > 45 * 60000 ? 'M' : 'L'}${f1(x(r.ts))},${f1(y(r.mgdl))}`;
    prev = r;
  }
  if (path) parts.push(`<path class="line" d="${path}"/>`);
  const manual = sorted.filter((r) => r.source !== 'sensor');
  if (manual.length > 1 && !sensor.length) {
    parts.push(`<path class="line thin" d="${manual.map((r, i) => `${i ? 'L' : 'M'}${f1(x(r.ts))},${f1(y(r.mgdl))}`).join('')}"/>`);
  }
  for (const r of manual) {
    const c = classify(r.mgdl, settings);
    const cx = x(r.ts);
    const cy = y(r.mgdl);
    if (c.zone === 'low') parts.push(`<path class="pt low" d="M${f1(cx - 7)},${f1(cy - 5)}L${f1(cx + 7)},${f1(cy - 5)}L${f1(cx)},${f1(cy + 7)}Z"/>`);
    else if (c.zone === 'high') parts.push(`<path class="pt high" d="M${f1(cx - 7)},${f1(cy + 5)}L${f1(cx + 7)},${f1(cy + 5)}L${f1(cx)},${f1(cy - 7)}Z"/>`);
    else parts.push(`<circle class="pt in" cx="${f1(cx)}" cy="${f1(cy)}" r="5.5"/>`);
  }
  if (tips.length) parts.push(xhair);
  parts.push('</svg>');
  return parts.join('');
}

/** Textzusammenfassung der Tageskurve. */
export function dayCurveSummary({ readings, settings, markers = [] }) {
  const unit = settings.glucoseUnit;
  if (!readings.length) return 'Keine Blutzuckerwerte an diesem Tag.';
  const s = readings.slice().sort((a, b) => a.ts - b.ts);
  const vals = s.map((r) => r.mgdl);
  const lo = s[vals.indexOf(Math.min(...vals))];
  const hi = s[vals.indexOf(Math.max(...vals))];
  const inN = vals.filter((v) => v >= settings.targetLow && v <= settings.targetHigh).length;
  let t = `${s.length} ${s.length === 1 ? 'Wert' : 'Werte'}, davon ${inN} im Zielbereich. Niedrigster ${fmtGlucose(lo.mgdl, unit, true)} um ${fmtTime(lo.ts)}, höchster ${fmtGlucose(hi.mgdl, unit, true)} um ${fmtTime(hi.ts)}.`;
  if (markers.length) t += ` Markierungen: ${markers.map((m) => `${m.label} ${fmtTime(m.ts)}`).join(', ')}.`;
  return t;
}

/**
 * Waagerechter Balken für Zeit im Zielbereich (unter 54 · unter · im · über · über 250).
 * Ein Ganzes in Teilen: Breiten = Anteile, 2 px Abstand zwischen den Teilen, keine Zahlen im Balken
 * (die stehen mit Zeichen in den Zeilen darunter).
 */
export function tirBarSvg(stats, width = autoWidth(), height = 24) {
  const segs = [
    { k: 'vlow', v: stats.tbr54 },
    { k: 'low', v: stats.tbr - stats.tbr54 },
    { k: 'in', v: stats.tir },
    { k: 'high', v: stats.tar - stats.tar250 },
    { k: 'vhigh', v: stats.tar250 }
  ].filter((s) => s.v > 0);
  const gap = 2;
  const usable = width - gap * Math.max(0, segs.length - 1);
  let xx = 0;
  const out = [`<svg class="chart tir-bar" viewBox="0 0 ${width} ${height}" aria-hidden="true">`];
  for (const s of segs) {
    const ww = Math.max(3, (s.v / 100) * usable);
    out.push(`<rect class="seg-${s.k}" x="${f1(xx)}" y="0" width="${f1(ww)}" height="${height}" rx="4"/>`);
    xx += ww + gap;
  }
  out.push('</svg>');
  return out.join('');
}

/** Tagesprofil (Median, 25–75 %, 5–95 %) als SVG. */
export function profileSvg(profile, settings, width = autoWidth(), height = 200) {
  const padL = 36; const padR = 10; const padT = 12; const padB = 24;
  const w = width - padL - padR; const h = height - padT - padB;
  const allMax = Math.max(250, ...profile.map((p) => p.p95 + 10));
  const yMin = 40;
  const unit = settings.glucoseUnit;
  const x = (min) => padL + (min / 1440) * w;
  const y = (v) => padT + h - ((Math.min(Math.max(v, yMin), allMax) - yMin) / (allMax - yMin)) * h;
  const slotW = profile.length > 1 ? profile[1].fromMin - profile[0].fromMin : 60;
  const mid = (p) => p.fromMin + slotW / 2;
  const area = (a, b) => {
    if (!profile.length) return '';
    const top = profile.map((p) => `${f1(x(mid(p)))},${f1(y(p[b]))}`);
    const bot = profile.slice().reverse().map((p) => `${f1(x(mid(p)))},${f1(y(p[a]))}`);
    return `M${top.join('L')}L${bot.join('L')}Z`;
  };
  const hh = (min) => pad2(Math.floor(min / 60) % 24);
  const tips = profile.map((p) => [x(mid(p)), `${hh(p.fromMin)}–${hh(p.fromMin + slotW)} Uhr · Median ${fmtGlucose(p.p50, unit, true)} · mittlere Hälfte ${fmtGlucose(p.p25, unit)}–${fmtGlucose(p.p75, unit, true)}`]);
  const out = [`<svg class="chart profile" viewBox="0 0 ${width} ${height}" aria-hidden="true"${tips.length ? tipAttr(tips, padT, padT + h) : ''}>`];
  out.push(`<rect class="band" x="${padL}" y="${f1(y(settings.targetHigh))}" width="${w}" height="${f1(y(settings.targetLow) - y(settings.targetHigh))}" rx="4"/>`);
  for (const hr of [0, 6, 12, 18, 24]) {
    const gx = padL + (hr / 24) * w;
    out.push(`<line class="grid" x1="${f1(gx)}" x2="${f1(gx)}" y1="${padT}" y2="${padT + h}"/><text x="${f1(gx)}" y="${height - 6}" text-anchor="${hr === 0 ? 'start' : hr === 24 ? 'end' : 'middle'}">${pad2(hr)}</text>`);
  }
  for (const v of [settings.targetLow, settings.targetHigh]) out.push(`<line class="limit" x1="${padL}" x2="${padL + w}" y1="${f1(y(v))}" y2="${f1(y(v))}"/><text x="${padL - 5}" y="${f1(y(v) + 4)}" text-anchor="end">${esc(fmtGlucose(v, unit))}</text>`);
  if (profile.length > 1) {
    out.push(`<path class="p-outer" d="${area('p5', 'p95')}"/>`);
    out.push(`<path class="p-inner" d="${area('p25', 'p75')}"/>`);
    out.push(`<path class="line" d="M${profile.map((p) => `${f1(x(mid(p)))},${f1(y(p.p50))}`).join('L')}"/>`);
  } else {
    for (const p of profile) out.push(`<circle class="pt ser1" cx="${f1(x(mid(p)))}" cy="${f1(y(p.p50))}" r="5"/>`);
  }
  if (tips.length) out.push(xhair);
  out.push('</svg>');
  return out.join('');
}

export const glucoseAxisValue = (v, unit) => fmtNum(toUnit(v, unit), unit === 'mmol' ? 1 : 0);

/** Zeitachse: erstes und letztes Datum, bei genug Platz die Mitte. */
function dateAxis(fromIso, toIso, x, height, padL, right, width) {
  const out = [`<text x="${padL}" y="${height - 6}">${esc(dfmt(fromIso))}</text><text x="${right}" y="${height - 6}" text-anchor="end">${esc(dfmt(toIso))}</text>`];
  const span = (day(toIso) - day(fromIso)) / 86400000;
  if (width >= 300 && span >= 6) {
    const midIso = addDays(fromIso, Math.round(span / 2));
    out.push(`<text x="${f1(x(midIso))}" y="${height - 6}" text-anchor="middle">${esc(dfmt(midIso))}</text>`);
  }
  return out.join('');
}

/**
 * Linie über die Zeit (z. B. Gewicht, e1RM). points: [{ date: 'JJJJ-MM-TT', value }], älteste zuerst.
 * Die Zusammenfassung für VoiceOver steht im aria-label; der letzte Wert steht direkt an der Linie.
 */
export function lineSvg(points, { width = autoWidth(), height = 180, unit = '', label = 'Verlauf', digits = 1, noun = 'Einheiten', trend = null } = {}) {
  const pts = (points || []).filter((p) => Number.isFinite(p.value));
  const tr = (trend || []).filter((p) => Number.isFinite(p.value));
  if (pts.length < 2) return '';
  const padL = 40; const padT = 14; const padB = 24;
  const vals = pts.map((p) => p.value);
  const lastTxt = fmtNum(vals[vals.length - 1], digits);
  const padR = Math.max(12, 8 + lastTxt.length * 7);
  const all = vals.concat(tr.map((p) => p.value));
  let lo = Math.min(...all); let hi = Math.max(...all);
  if (hi - lo < 1) { lo -= 1; hi += 1; }
  const span = hi - lo; lo -= span * 0.1; hi += span * 0.1;
  const t0 = day(pts[0].date); const t1 = Math.max(day(pts[pts.length - 1].date), t0 + 86400000);
  const right = width - padR;
  const x = (iso) => padL + ((day(iso) - t0) / (t1 - t0)) * (right - padL);
  const y = (v) => padT + (1 - (v - lo) / (hi - lo)) * (height - padT - padB);
  const first = pts[0]; const last = pts[pts.length - 1];
  const summary = `${label}: ${pts.length} ${noun}, von ${fmtNum(first.value, digits)} ${unit} am ${dfmt(first.date)} bis ${fmtNum(last.value, digits)} ${unit} am ${dfmt(last.date)}, höchster Wert ${fmtNum(Math.max(...vals), digits)} ${unit}.`;
  const tips = pts.map((p) => [x(p.date), `${dfmt(p.date)} · ${fmtNum(p.value, digits)}${unit ? `\u00a0${unit}` : ''}`]);
  const out = [`<svg class="chart line-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(summary)}"${tipAttr(tips, padT, height - padB)}>`];
  for (const v of niceTicks(lo, hi, 3, digits)) {
    out.push(`<line class="grid" x1="${padL}" x2="${right}" y1="${f1(y(v))}" y2="${f1(y(v))}"/><text x="${padL - 6}" y="${f1(y(v) + 4)}" text-anchor="end">${esc(fmtNum(v, Number.isInteger(v) ? 0 : digits))}</text>`);
  }
  if (tr.length > 1) out.push(`<polyline class="trend-line" fill="none" points="${tr.map((p) => `${f1(x(p.date))},${f1(y(p.value))}`).join(' ')}"/>`);
  out.push(`<polyline class="line" fill="none" points="${pts.map((p) => `${f1(x(p.date))},${f1(y(p.value))}`).join(' ')}"/>`);
  const dots = pts.length <= 31 ? pts : [last];
  for (const p of dots) out.push(`<circle class="pt ser1" cx="${f1(x(p.date))}" cy="${f1(y(p.value))}" r="4"/>`);
  out.push(`<text class="end-label" x="${f1(x(last.date) + 8)}" y="${f1(y(last.value) + 4)}">${esc(lastTxt)}</text>`);
  out.push(dateAxis(first.date, last.date, x, height, padL, right, width));
  out.push(xhair, '</svg>');
  return out.join('');
}

/**
 * Säulen je Tag (z. B. KH, Schritte). points: [{ date, value }] über alle Tage des Zeitraums (fehlende Tage = Lücke).
 * goal: waagrechte Grenzlinie (gestrichelt, beschriftet). Zusammenfassung im aria-label.
 */
export function barSvg(points, { from, to, width = autoWidth(), height = 170, unit = '', label = 'Verlauf', digits = 0, goal = null, goalLabel = 'Ziel' } = {}) {
  const pts = (points || []).filter((p) => Number.isFinite(p.value));
  if (!pts.length || !from || !to) return '';
  const padL = 40; const padR = 8; const padT = 14; const padB = 24;
  const nDays = Math.round((day(to) - day(from)) / 86400000) + 1;
  const top = Math.max(...pts.map((p) => p.value), goal || 0) * 1.12 || 1;
  const slot = (width - padL - padR) / nDays;
  const bw = Math.max(1, Math.min(24, slot - 2));
  const x = (iso) => padL + ((day(iso) - day(from)) / 86400000) * slot;
  const y = (v) => padT + (1 - v / top) * (height - padT - padB);
  const vals = pts.map((p) => p.value);
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const u = unit ? `\u00a0${unit}` : '';
  const summary = `${label}: ${pts.length} Tage mit Wert von ${dfmt(from)} bis ${dfmt(to)}, Durchschnitt ${fmtNum(mean, digits)} ${unit}, höchster Wert ${fmtNum(Math.max(...vals), digits)} ${unit}${goal ? `, ${goalLabel} ${fmtNum(goal, digits)} ${unit}` : ''}.`;
  const tips = pts.map((p) => [x(p.date) + slot / 2, `${dfmt(p.date)} · ${fmtNum(p.value, digits)}${u}${goal ? (p.value >= goal ? ` · ${goalLabel} erreicht` : '') : ''}`]);
  const out = [`<svg class="chart bar-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(summary)}"${tipAttr(tips, padT, height - padB)}>`];
  for (const v of niceTicks(0, top, 3, digits).filter((t) => t > 0)) out.push(`<line class="grid" x1="${padL}" x2="${width - padR}" y1="${f1(y(v))}" y2="${f1(y(v))}"/><text x="${padL - 6}" y="${f1(y(v) + 4)}" text-anchor="end">${esc(fmtNum(v, Number.isInteger(v) ? 0 : digits))}</text>`);
  const r = bw >= 8 ? 4 : bw >= 4 ? 2 : 0;
  for (const p of pts) {
    const h = Math.max(1, y(0) - y(p.value));
    const bx = x(p.date) + (slot - bw) / 2;
    const by = y(0) - h;
    const rr = Math.min(r, h);
    // oben gerundet, an der Grundlinie eckig
    out.push(`<path class="bar${goal && p.value >= goal ? ' reached' : ''}" d="M${f1(bx)},${f1(y(0))}V${f1(by + rr)}Q${f1(bx)},${f1(by)} ${f1(bx + rr)},${f1(by)}H${f1(bx + bw - rr)}Q${f1(bx + bw)},${f1(by)} ${f1(bx + bw)},${f1(by + rr)}V${f1(y(0))}Z"/>`);
  }
  if (goal) {
    out.push(`<line class="goal-line" x1="${padL}" x2="${width - padR}" y1="${f1(y(goal))}" y2="${f1(y(goal))}"/>`);
    out.push(`<text class="goal-label" x="${width - padR}" y="${f1(y(goal) - 5)}" text-anchor="end">${esc(`${goalLabel} ${fmtNum(goal, digits)}`)}</text>`);
  }
  out.push(`<line class="axis" x1="${padL}" x2="${width - padR}" y1="${f1(y(0))}" y2="${f1(y(0))}"/>`);
  out.push(dateAxis(from, to, (iso) => x(iso) + slot / 2, height, padL, width - padR, width));
  out.push(xhair, '</svg>');
  return out.join('');
}

/**
 * Zwei Reihen derselben Einheit auf EINER Achse (z. B. Blutdruck systolisch/diastolisch).
 * Unterscheidung über Farbe, Punktform (● / ◆) und Beschriftung am Linienende.
 */
export function pairLineSvg(a, b, { from, to, width = autoWidth(), height = 190, labelA = 'A', labelB = 'B', shortA = labelA, shortB = labelB, unit = '', digits = 0 } = {}) {
  const pa = (a || []).filter((p) => Number.isFinite(p.value));
  const pb = (b || []).filter((p) => Number.isFinite(p.value));
  if ((!pa.length && !pb.length) || !from || !to) return '';
  const padL = 40; const padT = 14; const padB = 24;
  const padR = 12 + Math.max(shortA.length, shortB.length) * 7;
  const all = pa.concat(pb).map((p) => p.value);
  let lo = Math.min(...all); let hi = Math.max(...all);
  if (hi - lo < 1) { lo -= 1; hi += 1; }
  const sp = hi - lo; lo -= sp * 0.12; hi += sp * 0.12;
  const t0 = day(from); const t1 = Math.max(day(to), t0 + 86400000);
  const right = width - padR;
  const x = (iso) => padL + ((day(iso) - t0) / (t1 - t0)) * (right - padL);
  const y = (v) => padT + (1 - (v - lo) / (hi - lo)) * (height - padT - padB);
  const u = unit ? `\u00a0${unit}` : '';
  const summary = `${labelA} und ${labelB} von ${dfmt(from)} bis ${dfmt(to)}: ${pa.length} bzw. ${pb.length} Tage mit Wert.`;
  const dates = [...new Set(pa.concat(pb).map((p) => p.date))].sort();
  const va = new Map(pa.map((p) => [p.date, p.value])); const vb = new Map(pb.map((p) => [p.date, p.value]));
  const tips = dates.map((d) => [x(d), `${dfmt(d)} · ${va.has(d) ? fmtNum(va.get(d), digits) : '–'}/${vb.has(d) ? fmtNum(vb.get(d), digits) : '–'}${u}`]);
  const out = [`<svg class="chart pair-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(summary)}"${tipAttr(tips, padT, height - padB)}>`];
  for (const v of niceTicks(lo, hi, 3, digits)) out.push(`<line class="grid" x1="${padL}" x2="${right}" y1="${f1(y(v))}" y2="${f1(y(v))}"/><text x="${padL - 6}" y="${f1(y(v) + 4)}" text-anchor="end">${esc(fmtNum(v, Number.isInteger(v) ? 0 : digits))}</text>`);
  const line = (pts, c) => (pts.length > 1 ? `<polyline class="line ${c}" fill="none" points="${pts.map((p) => `${f1(x(p.date))},${f1(y(p.value))}`).join(' ')}"/>` : '');
  out.push(line(pa, 'ser1'), line(pb, 'ser2'));
  const few = (pts) => (pts.length <= 31 ? pts : pts.slice(-1));
  for (const p of few(pa)) out.push(`<circle class="pt ser1" cx="${f1(x(p.date))}" cy="${f1(y(p.value))}" r="4"/>`);
  for (const p of few(pb)) out.push(`<path class="pt ser2" d="${diamond(x(p.date), y(p.value), 5)}"/>`);
  const end = (pts, txt) => (pts.length ? `<text class="end-label" x="${f1(x(pts[pts.length - 1].date) + 8)}" y="${f1(y(pts[pts.length - 1].value) + 4)}">${esc(txt)}</text>` : '');
  out.push(end(pa, shortA), end(pb, shortB));
  out.push(dateAxis(from, to, x, height, padL, right, width));
  out.push(xhair, '</svg>');
  return out.join('');
}

/**
 * Zwei Reihen mit verschiedener Einheit: zwei gestapelte Felder mit gemeinsamer Zeitachse
 * (keine zweite y-Achse). Oben A (● durchgezogen), unten B (◆).
 */
export function stackSvg(a, b, { from, to, width = autoWidth(), panelH = 104, labelA = 'A', labelB = 'B', unitA = '', unitB = '', digitsA = 0, digitsB = 0 } = {}) {
  const pa = (a || []).filter((p) => Number.isFinite(p.value));
  const pb = (b || []).filter((p) => Number.isFinite(p.value));
  if ((!pa.length && !pb.length) || !from || !to) return '';
  const padL = 40; const padR = 10; const head = 20; const gapP = 14; const padB = 24;
  const height = 2 * (head + panelH) + gapP + padB;
  const t0 = day(from); const t1 = Math.max(day(to), t0 + 86400000);
  const right = width - padR;
  const x = (iso) => padL + ((day(iso) - t0) / (t1 - t0)) * (right - padL);
  const panel = (pts, top) => {
    if (!pts.length) return null;
    let lo = Math.min(...pts.map((p) => p.value)); let hi = Math.max(...pts.map((p) => p.value));
    if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
    const sp = hi - lo; lo -= sp * 0.12; hi += sp * 0.12;
    return { lo, hi, top, y: (v) => top + (1 - (v - lo) / (hi - lo)) * panelH };
  };
  const topA = head; const topB = head + panelH + gapP + head;
  const sa = panel(pa, topA); const sb = panel(pb, topB);
  const summary = `${labelA} (oben) und ${labelB} (unten) von ${dfmt(from)} bis ${dfmt(to)}: ${pa.length} bzw. ${pb.length} Tage mit Wert.`;
  const dates = [...new Set(pa.concat(pb).map((p) => p.date))].sort();
  const va = new Map(pa.map((p) => [p.date, p.value])); const vb = new Map(pb.map((p) => [p.date, p.value]));
  const ua = unitA ? `\u00a0${unitA}` : ''; const ub = unitB ? `\u00a0${unitB}` : '';
  const tips = dates.map((d) => [x(d), `${dfmt(d)} · ${labelA} ${va.has(d) ? `${fmtNum(va.get(d), digitsA)}${ua}` : '–'} · ${labelB} ${vb.has(d) ? `${fmtNum(vb.get(d), digitsB)}${ub}` : '–'}`]);
  const out = [`<svg class="chart stack-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(summary)}"${tipAttr(tips, topA, topB + panelH)}>`];
  const drawPanel = (pts, s, top, cls, label, unit, digits, shape) => {
    out.push(`<line class="key ${cls}" x1="${padL}" x2="${padL + 14}" y1="${top - 11}" y2="${top - 11}"/>${shape(padL + 7, top - 11, cls)}<text class="panel-title" x="${padL + 22}" y="${top - 7}">${esc(label)}${unit ? esc(` (${unit})`) : ''}</text>`);
    if (!s) { out.push(`<text x="${padL}" y="${f1(top + panelH / 2)}">keine Werte</text>`); return; }
    for (const v of niceTicks(s.lo, s.hi, 3, digits)) out.push(`<line class="grid" x1="${padL}" x2="${right}" y1="${f1(s.y(v))}" y2="${f1(s.y(v))}"/><text x="${padL - 6}" y="${f1(s.y(v) + 4)}" text-anchor="end">${esc(fmtNum(v, Number.isInteger(v) ? 0 : digits))}</text>`);
    if (pts.length > 1) out.push(`<polyline class="line ${cls}" fill="none" points="${pts.map((p) => `${f1(x(p.date))},${f1(s.y(p.value))}`).join(' ')}"/>`);
    for (const p of (pts.length <= 31 ? pts : pts.slice(-1))) out.push(shape(x(p.date), s.y(p.value), cls));
  };
  const circ = (cx, cy, cls) => `<circle class="pt ${cls}" cx="${f1(cx)}" cy="${f1(cy)}" r="4"/>`;
  const diam = (cx, cy, cls) => `<path class="pt ${cls}" d="${diamond(cx, cy, 5)}"/>`;
  drawPanel(pa, sa, topA, 'ser1', labelA, unitA, digitsA, circ);
  drawPanel(pb, sb, topB, 'ser2', labelB, unitB, digitsB, diam);
  out.push(dateAxis(from, to, x, height, padL, right, width));
  out.push(xhair, '</svg>');
  return out.join('');
}

/* ---------- Antippen / Zeigen: Fadenkreuz + Wertanzeige ---------- */

let tipEl = null;
let tipSvg = null;
function hideTip() {
  if (tipEl) tipEl.hidden = true;
  if (tipSvg) { const l = tipSvg.querySelector('.xhair'); if (l) l.classList.remove('on'); tipSvg = null; }
}
function showTip(svg, clientX) {
  let list;
  try { list = JSON.parse(svg.getAttribute('data-tip') || '[]'); } catch (_) { return; }
  if (!list.length) return;
  const vb = svg.viewBox.baseVal;
  const rect = svg.getBoundingClientRect();
  if (!rect.width) return;
  const vx = ((clientX - rect.left) / rect.width) * vb.width;
  let best = list[0];
  for (const it of list) if (Math.abs(it[0] - vx) < Math.abs(best[0] - vx)) best = it;
  const [top, bottom] = (svg.getAttribute('data-plot') || '0,0').split(',').map(Number);
  if (tipSvg && tipSvg !== svg) hideTip();
  tipSvg = svg;
  const l = svg.querySelector('.xhair');
  if (l) { l.setAttribute('x1', best[0]); l.setAttribute('x2', best[0]); l.setAttribute('y1', top); l.setAttribute('y2', bottom); l.classList.add('on'); }
  if (!tipEl) {
    tipEl = document.createElement('div');
    tipEl.className = 'chart-tip';
    tipEl.setAttribute('role', 'status');
    document.body.append(tipEl);
  }
  tipEl.textContent = best[1];
  tipEl.hidden = false;
  const px = rect.left + (best[0] / vb.width) * rect.width;
  const tw = tipEl.offsetWidth;
  const vw = document.documentElement.clientWidth;
  tipEl.style.left = `${Math.round(Math.max(8, Math.min(vw - tw - 8, px - tw / 2)))}px`;
  tipEl.style.top = `${Math.round(Math.max(8, rect.top - tipEl.offsetHeight - 6))}px`;
}

/** Einmal beim Start: Zeigen/Antippen auf Diagrammen mit data-tip zeigt den nächsten Wert. */
export function initChartTips() {
  if (typeof document === 'undefined' || initChartTips.done) return;
  initChartTips.done = true;
  const on = (e) => {
    const svg = e.target && e.target.closest ? e.target.closest('svg[data-tip]') : null;
    if (svg) showTip(svg, e.clientX);
    else if (e.type === 'pointerdown') hideTip();
  };
  document.addEventListener('pointerdown', on, { passive: true });
  document.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse' || tipSvg) on(e); }, { passive: true });
  document.addEventListener('pointercancel', hideTip, { passive: true });
  window.addEventListener('scroll', hideTip, { passive: true });
  document.addEventListener('pointerleave', hideTip, { passive: true });
}
