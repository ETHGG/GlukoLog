/* ==========================================================================
   GlukoLog · Sensor-Import aus CSV (rein, ohne DOM)
   Allgemein für LibreView, Dexcom Clarity und andere Exporte:
   Kopfzeile suchen, Spalten über Namen (de/en), Trennzeichen , ; Tab,
   Einheit erkennen, Zeit in Ortszeit (Sommerzeit) oder mit Offset/UTC,
   Dubletten (±1 min, gleicher Wert) überspringen. Nur ergänzen.
   Einen eigenen Leser für deinen Sensor gibt es, sobald eine Beispieldatei da ist.
   ========================================================================== */

import { MG_PER_MMOL } from './constants.js';
import { parseNum } from './utils.js';
import { isGlucoseDuplicate } from './backup.js';

const norm = (s) => String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();

const TIME_COLS = ['gerätezeitstempel', 'device timestamp', 'zeitstempel', 'timestamp', 'datum/uhrzeit', 'date/time', 'datetime', 'datum und uhrzeit', 'date and time', 'messzeit', 'zeitpunkt', 'time', 'zeit', 'datum', 'date'];
const DATE_ONLY_COLS = ['datum', 'date'];
/** Glukose-Spalten in Vorrangfolge: Verlauf (Sensor) vor Scan vor allgemein. */
const GLUCOSE_COLS = [
  { re: /(glukosewert-verlauf|historic glucose|glucose value|glukosewert \(|sensor glucose|sgv|egv)/, kind: 'sensor' },
  { re: /(glukose-scan|scan glucose)/, kind: 'sensor' },
  { re: /(streifen-glukose|strip glucose|blutzucker|blood glucose|bg reading|meter)/, kind: 'import' },
  { re: /(glukose|glucose|glykämie|bg\b)/, kind: 'sensor' }
];
const TYPE_COLS = ['event type', 'ereignistyp', 'datensatztyp', 'record type', 'aufzeichnungstyp'];

/** Zeilen einer CSV mit Anführungszeichen. */
export function splitCsvLine(line, delim) {
  const out = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === delim) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

function detectDelimiter(lines) {
  const cands = [',', ';', '\t'];
  let best = ',';
  let bestScore = -1;
  for (const d of cands) {
    const counts = lines.slice(0, 40).map((l) => splitCsvLine(l, d).length).filter((n) => n > 1);
    if (!counts.length) continue;
    // Häufigste Spaltenzahl × wie oft sie vorkommt
    const freq = new Map();
    for (const n of counts) freq.set(n, (freq.get(n) || 0) + 1);
    const [n, f] = Array.from(freq.entries()).sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
    const score = f * Math.log(n + 1);
    if (score > bestScore) { bestScore = score; best = d; }
  }
  return best;
}

function findCols(cells) {
  const h = cells.map(norm);
  const idx = (names) => { for (const n of names) { const i = h.findIndex((x) => x === n || x.startsWith(n + ' ') || x.startsWith(n + '(')); if (i >= 0) return i; } return -1; };
  let time = -1;
  for (const n of TIME_COLS) { const i = h.findIndex((x) => x.includes(n)); if (i >= 0) { time = i; break; } }
  let dateOnly = -1;
  let clockOnly = -1;
  const di = idx(DATE_ONLY_COLS);
  const ci = idx(['uhrzeit']) >= 0 ? idx(['uhrzeit']) : (h.includes('time') && h.includes('date') ? h.indexOf('time') : -1);
  if (di >= 0 && ci >= 0 && di !== ci) { dateOnly = di; clockOnly = ci; time = -1; }
  const glucose = [];
  for (const g of GLUCOSE_COLS) {
    h.forEach((x, i) => { if (g.re.test(x) && !glucose.some((c) => c.i === i) && i !== time && !/(ziel|target|alert|alarm|insulin|kohlenhydrat|carb)/.test(x)) glucose.push({ i, kind: g.kind, unit: /mmol/.test(x) ? 'mmol' : (/mg/.test(x) ? 'mgdl' : null), name: cells[i] }); });
  }
  const type = h.findIndex((x) => TYPE_COLS.some((t) => x.includes(t)));
  return { time, dateOnly, clockOnly, glucose, type };
}

/** Zeitangabe lesen. order: 'dmy' | 'mdy'. → ms oder null. */
export function parseDateTime(s, order = 'dmy') {
  const t = String(s || '').trim();
  if (!t) return null;
  // ISO mit Offset / Z → exakt
  let m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})$/i.exec(t);
  if (m) {
    const off = m[7].toUpperCase() === 'Z' ? '+00:00' : m[7].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
    const d = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4].padStart(2, '0')}:${m[5]}:${m[6] || '00'}${off}`);
    return Number.isFinite(d) ? d : null;
  }
  // ISO ohne Offset → Ortszeit des Geräts (Sommerzeit über Date)
  m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(t);
  if (m) return local(+m[1], +m[2], +m[3], m[4], m[5], m[6]);
  // 01.12.2026 07:30 · 01-12-2026 07:30 · 12/01/2026 07:30 AM
  m = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?)?/i.exec(t);
  if (m) {
    let [a, b] = [+m[1], +m[2]];
    let day = a; let mon = b;
    if (order === 'mdy') { day = b; mon = a; }
    let y = +m[3]; if (y < 100) y += 2000;
    let hh = m[4] === undefined ? undefined : +m[4];
    if (m[7] && hh !== undefined) { const pm = m[7].toLowerCase() === 'pm'; if (hh === 12) hh = pm ? 12 : 0; else if (pm) hh += 12; }
    return local(y, mon, day, hh, m[5], m[6]);
  }
  return null;
}
function local(y, mo, d, hh, mi, ss) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(y, mo - 1, d, hh === undefined ? 12 : +hh, mi === undefined ? 0 : +mi, ss === undefined ? 0 : +ss, 0);
  if (dt.getMonth() !== mo - 1) return null;
  return dt.getTime();
}

/** Datumsreihenfolge aus den Daten ablesen: 'dmy' | 'mdy' | 'iso', ambiguous wenn nicht entscheidbar. */
function detectOrder(samples) {
  let dmy = 0;
  let mdy = 0;
  let sep = null;
  for (const s of samples) {
    const m = /^(\d{1,2})([./-])(\d{1,2})[./-]\d{2,4}/.exec(String(s).trim());
    if (!m) continue;
    sep = sep || m[2];
    if (+m[1] > 12) dmy++;
    if (+m[3] > 12) mdy++;
  }
  if (dmy && !mdy) return { order: 'dmy', ambiguous: false };
  if (mdy && !dmy) return { order: 'mdy', ambiguous: false };
  if (!sep) return { order: 'dmy', ambiguous: false };          // ISO
  return { order: sep === '/' ? 'mdy' : 'dmy', ambiguous: true };
}

/**
 * CSV lesen. → { ok, error?, rows: [{ts, mgdl, source}], unit, order, ambiguousOrder, delimiter, header, skipped, columns }
 * opts.order erzwingt die Datumsreihenfolge (Auswahl in der Vorschau).
 */
export function parseGlucoseCsv(text, opts = {}) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r\n|\n|\r/).filter((l) => l.trim() !== '');
  if (lines.length < 2) return { ok: false, error: 'Die Datei enthält keine Messwerte.' };
  const delimiter = detectDelimiter(lines);
  let headerIdx = -1;
  let cols = null;
  for (let i = 0; i < Math.min(lines.length, 40); i++) {
    const c = findCols(splitCsvLine(lines[i], delimiter));
    if ((c.time >= 0 || c.dateOnly >= 0) && c.glucose.length) { headerIdx = i; cols = c; break; }
  }
  if (headerIdx < 0) return { ok: false, error: 'Keine Spalten für Zeit und Glukose gefunden. Unterstützt werden u. a. LibreView- und Dexcom-Exporte.' };
  const data = lines.slice(headerIdx + 1).map((l) => splitCsvLine(l, delimiter));
  const timeOf = (cells) => (cols.time >= 0 ? cells[cols.time] : `${cells[cols.dateOnly] || ''} ${cells[cols.clockOnly] || ''}`);
  const det = detectOrder(data.slice(0, 500).map(timeOf));
  const order = opts.order || det.order;
  // Einheit: aus der Spaltenüberschrift, sonst aus den Werten (Median < 35 → mmol/L)
  const vals = [];
  for (const cells of data.slice(0, 500)) for (const g of cols.glucose) { const v = parseNum(cells[g.i]); if (v !== null) vals.push(v); }
  vals.sort((a, b) => a - b);
  const headerUnit = cols.glucose.find((g) => g.unit)?.unit || null;
  const unit = headerUnit || (vals.length && vals[Math.floor(vals.length / 2)] < 35 ? 'mmol' : 'mgdl');
  const rows = [];
  let skipped = 0;
  let outOfRange = 0;
  for (const cells of data) {
    if (cols.type >= 0) {
      const t = norm(cells[cols.type]);
      // Dexcom: nur EGV (Sensorwerte) bzw. Kalibrierung/Messgerät; Alarme, Insulin etc. überspringen
      if (t && /(alert|alarm|insulin|carb|kohlenhydrat|exercise|health|device|gerät|notiz|note)/.test(t)) { skipped++; continue; }
    }
    const ts = parseDateTime(timeOf(cells), order);
    let mgdl = null;
    let source = 'sensor';
    let bound = '';
    for (const g of cols.glucose) {
      const raw = String(cells[g.i] ?? '').trim();
      const v = parseNum(raw);
      if (v === null) {
        // Werte außerhalb des Messbereichs schreiben Sensoren als Text („LO“, „Low“, „HI“, „High“)
        const b = outOfRangeWord(raw);
        if (!b) continue;
        bound = b;
        mgdl = b === 'low' ? OUT_LOW_MGDL : OUT_HIGH_MGDL;
        source = g.kind;
        break;
      }
      mgdl = (g.unit || unit) === 'mmol' ? v * MG_PER_MMOL : v;
      source = g.kind;
      break;
    }
    if (ts === null || mgdl === null || mgdl < 10 || mgdl > 1000) { skipped++; continue; }
    if (bound) outOfRange++;
    rows.push(bound ? { ts, mgdl, source, bound } : { ts, mgdl: Math.round(mgdl), source });
  }
  rows.sort((a, b) => a.ts - b.ts);
  return {
    ok: rows.length > 0,
    error: rows.length ? undefined : 'Keine gültigen Messwerte gefunden.',
    rows, unit, order, ambiguousOrder: det.ambiguous && !opts.order, delimiter, skipped, outOfRange,
    header: splitCsvLine(lines[headerIdx], delimiter), columns: cols.glucose.map((g) => g.name)
  };
}

/** Ersatzwerte für „außerhalb des Messbereichs“: Grenze knapp darunter bzw. darüber, mit Hinweis im Eintrag. */
export const OUT_LOW_MGDL = 39;
export const OUT_HIGH_MGDL = 401;
/** „LO“/„Low“/„niedrig“ → 'low', „HI“/„High“/„hoch“ → 'high', sonst ''. */
export function outOfRangeWord(raw) {
  const t = String(raw || '').trim().toLowerCase();
  if (/^(lo|low|niedrig|zu niedrig)$/.test(t)) return 'low';
  if (/^(hi|high|hoch|zu hoch)$/.test(t)) return 'high';
  return '';
}
export const OUT_NOTE = { low: 'Sensor: unter dem Messbereich (LO)', high: 'Sensor: über dem Messbereich (HI)' };

/**
 * Neue Werte gegen vorhandene (und gegeneinander) prüfen: Dubletten (±1 min, gleicher Wert) fallen weg.
 * existing muss nach ts sortiert sein. → { fresh: [...], duplicates }
 */
export function dedupeAgainst(rows, existing) {
  const sorted = existing.slice().sort((a, b) => a.ts - b.ts);
  const fresh = [];
  let duplicates = 0;
  const near = (list, r) => {
    let lo = 0;
    let hi = list.length - 1;
    while (lo <= hi) { const mid = (lo + hi) >> 1; if (list[mid].ts < r.ts - 60000) lo = mid + 1; else hi = mid - 1; }
    for (let i = lo; i < list.length && list[i].ts <= r.ts + 60000; i++) if (isGlucoseDuplicate(list[i], r)) return true;
    return false;
  };
  for (const r of rows) {
    if (near(sorted, r) || (fresh.length && isGlucoseDuplicate(fresh[fresh.length - 1], r))) { duplicates++; continue; }
    fresh.push(r);
  }
  return { fresh, duplicates };
}
