/* ==========================================================================
   GlukoLog · Diagramme als eigenes SVG (keine Bibliothek)
   Jede Grafik liefert zusätzlich eine Textzusammenfassung (VoiceOver).
   Alle Texte werden maskiert.
   ========================================================================== */

import { esc, fmtNum, fmtTime, dayStartTs, pad2 } from './utils.js';
import { toUnit, fmtGlucose, classify } from './glucose.js';

const f1 = (n) => (Math.round(n * 10) / 10).toString();

/**
 * Tageskurve 0–24 Uhr mit Zielband, Werten (Form je Einordnung: ▼ unter, ● im, ▲ über) und Markierungen.
 * markers: [{ ts, kind: 'meal'|'training'|'med', label }]
 */
export function dayCurveSvg({ readings, dayIso, settings, markers = [], width = 360, height = 190 }) {
  const unit = settings.glucoseUnit;
  const padL = 34;
  const padR = 8;
  const padT = 22;
  const padB = 22;
  const w = width - padL - padR;
  const h = height - padT - padB;
  const t0 = dayStartTs(dayIso);
  const t1 = t0 + 24 * 3600000;          // Sommerzeit-Tage: Position nach Uhrzeit, nicht nach ms
  const hourOf = (ts) => { const d = new Date(ts); return d.getHours() + d.getMinutes() / 60; };
  const vals = readings.map((r) => r.mgdl);
  const yMax = Math.max(250, settings.targetHigh + 40, ...vals.map((v) => v + 20));
  const yMin = 40;
  const x = (ts) => padL + (hourOf(ts) / 24) * w;
  const y = (v) => padT + h - ((Math.min(Math.max(v, yMin), yMax) - yMin) / (yMax - yMin)) * h;
  const parts = [];
  parts.push(`<svg class="chart day-curve" viewBox="0 0 ${width} ${height}" role="img" aria-hidden="true" preserveAspectRatio="xMidYMid meet">`);
  // Zielband
  parts.push(`<rect class="band" x="${padL}" y="${f1(y(settings.targetHigh))}" width="${w}" height="${f1(y(settings.targetLow) - y(settings.targetHigh))}" rx="4"/>`);
  // Gitter + Achsen
  for (const hr of [0, 6, 12, 18, 24]) {
    const gx = padL + (hr / 24) * w;
    parts.push(`<line class="grid" x1="${f1(gx)}" x2="${f1(gx)}" y1="${padT}" y2="${padT + h}"/>`);
    parts.push(`<text x="${f1(gx)}" y="${height - 6}" text-anchor="${hr === 0 ? 'start' : hr === 24 ? 'end' : 'middle'}">${pad2(hr % 24 === 0 && hr ? 24 : hr)}</text>`);
  }
  const ticks = [settings.targetLow, settings.targetHigh, ...(yMax >= 300 ? [300] : [])];
  for (const v of ticks) {
    parts.push(`<line class="grid" x1="${padL}" x2="${padL + w}" y1="${f1(y(v))}" y2="${f1(y(v))}" stroke-dasharray="3 4"/>`);
    parts.push(`<text x="${padL - 4}" y="${f1(y(v) + 4)}" text-anchor="end">${esc(fmtGlucose(v, unit))}</text>`);
  }
  // Hypo-Grenze, falls unter dem Zielbereich
  if (settings.hypoLimit < settings.targetLow) parts.push(`<line class="hypo-line" x1="${padL}" x2="${padL + w}" y1="${f1(y(settings.hypoLimit))}" y2="${f1(y(settings.hypoLimit))}"/>`);
  // Linie: Sensorwerte verbinden (Lücken > 45 min unterbrechen), Handwerte einzeln
  const sorted = readings.filter((r) => r.ts >= t0 && r.ts < t1).sort((a, b) => a.ts - b.ts);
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
    const cx = f1(x(r.ts));
    const cy = f1(y(r.mgdl));
    if (c.zone === 'low') parts.push(`<path class="pt low" d="M${cx - 6},${cy - 4}L${+cx + 6},${cy - 4}L${cx},${+cy + 6}Z"/>`);
    else if (c.zone === 'high') parts.push(`<path class="pt high" d="M${cx - 6},${+cy + 4}L${+cx + 6},${+cy + 4}L${cx},${cy - 6}Z"/>`);
    else parts.push(`<circle class="pt in" cx="${cx}" cy="${cy}" r="5"/>`);
  }
  // Markierungen oben
  const glyph = { meal: 'food', training: 'dumbbell', med: 'pill' };
  for (const m of markers.filter((mk) => mk.ts >= t0 && mk.ts < t1)) {
    const mx = x(m.ts);
    parts.push(`<g class="marker ${esc(m.kind)}"><line x1="${f1(mx)}" x2="${f1(mx)}" y1="${padT}" y2="${padT + h}"/>`
      + `<svg x="${f1(mx - 7)}" y="2" width="14" height="14" viewBox="0 0 24 24" class="mk-icon"><use href="#i-${glyph[m.kind] || 'info'}"/></svg>`
      + `${m.short ? `<text x="${f1(mx + 9)}" y="13">${esc(m.short)}</text>` : ''}</g>`);
  }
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

/** Waagerechter Balken für Zeit im Zielbereich (unter 54 · unter · im · über · über 250). */
export function tirBarSvg(stats, width = 320, height = 26) {
  const segs = [
    { k: 'vlow', v: stats.tbr54 },
    { k: 'low', v: stats.tbr - stats.tbr54 },
    { k: 'in', v: stats.tir },
    { k: 'high', v: stats.tar - stats.tar250 },
    { k: 'vhigh', v: stats.tar250 }
  ];
  let xx = 0;
  const out = [`<svg class="chart tir-bar" viewBox="0 0 ${width} ${height}" aria-hidden="true" preserveAspectRatio="none">`];
  for (const s of segs) {
    if (!(s.v > 0)) continue;
    const ww = (s.v / 100) * width;
    out.push(`<rect class="seg-${s.k}" x="${f1(xx)}" y="0" width="${f1(ww)}" height="${height}"/>`);
    xx += ww;
  }
  out.push('</svg>');
  return out.join('');
}

/** Tagesprofil (Median, 25–75 %, 5–95 %) als SVG. */
export function profileSvg(profile, settings, width = 360, height = 190) {
  const padL = 34; const padR = 8; const padT = 12; const padB = 22;
  const w = width - padL - padR; const h = height - padT - padB;
  const allMax = Math.max(250, ...profile.map((p) => p.p95 + 10));
  const yMin = 40;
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
  const out = [`<svg class="chart profile" viewBox="0 0 ${width} ${height}" aria-hidden="true">`];
  out.push(`<rect class="band" x="${padL}" y="${f1(y(settings.targetHigh))}" width="${w}" height="${f1(y(settings.targetLow) - y(settings.targetHigh))}" rx="4"/>`);
  for (const hr of [0, 6, 12, 18, 24]) {
    const gx = padL + (hr / 24) * w;
    out.push(`<line class="grid" x1="${f1(gx)}" x2="${f1(gx)}" y1="${padT}" y2="${padT + h}"/><text x="${f1(gx)}" y="${height - 6}" text-anchor="${hr === 0 ? 'start' : hr === 24 ? 'end' : 'middle'}">${pad2(hr)}</text>`);
  }
  for (const v of [settings.targetLow, settings.targetHigh]) out.push(`<text x="${padL - 4}" y="${f1(y(v) + 4)}" text-anchor="end">${esc(fmtGlucose(v, settings.glucoseUnit))}</text>`);
  if (profile.length > 1) {
    out.push(`<path class="p-outer" d="${area('p5', 'p95')}"/>`);
    out.push(`<path class="p-inner" d="${area('p25', 'p75')}"/>`);
    out.push(`<path class="line" d="M${profile.map((p) => `${f1(x(mid(p)))},${f1(y(p.p50))}`).join('L')}"/>`);
  } else {
    for (const p of profile) out.push(`<circle class="pt in" cx="${f1(x(mid(p)))}" cy="${f1(y(p.p50))}" r="5"/>`);
  }
  out.push('</svg>');
  return out.join('');
}

export const glucoseAxisValue = (v, unit) => fmtNum(toUnit(v, unit), unit === 'mmol' ? 1 : 0);
