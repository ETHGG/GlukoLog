/* ==========================================================================
   GlukoLog · Backup (rein, ohne DOM)
   Format: { app: "GLUKOLOG", version: 1, exportedAt, data: { <Bereich>: [...], meta: {...} } }
   Neue Felder nur optional; ältere Backups bleiben immer einspielbar.
   Liest auch IRONLOG-Backups (IRONLOG_GYM_TRACKER bis Version 10).
   ========================================================================== */

import { BACKUP_APP_ID, BACKUP_VERSION, IRONLOG_APP_ID, IRONLOG_MAX_VERSION, RECORD_STORES, BACKUP_META_KEYS } from './constants.js';
import { isValidIso } from './utils.js';
import { SCHEMA } from './storage.js';
import { normSettings } from './settings.js';

/** Meta-Schlüssel, die Listen mit id (bzw. from) enthalten – beim Ergänzen wird vereinigt. */
const META_LISTS = { medications: 'id', nutriFoods: 'id', nutriLog: 'id', nutriTemplates: 'id', bodyWeights: 'id', labValues: 'id', nutriGoals: 'from' };

export function buildBackup(dump, now = new Date()) {
  const data = {};
  for (const s of RECORD_STORES) data[s] = Array.isArray(dump[s]) ? dump[s] : [];
  data.meta = {};
  for (const k of BACKUP_META_KEYS) if (dump.meta && dump.meta[k] !== undefined && dump.meta[k] !== null) data.meta[k] = dump.meta[k];
  return { app: BACKUP_APP_ID, version: BACKUP_VERSION, exportedAt: now.toISOString(), data };
}

function parseJsonLenient(text) {
  const t = String(text || '').trim().replace(/^\uFEFF/, '');
  try { return JSON.parse(t); } catch (first) {
    try { return JSON.parse(t.replace(/[\r\n\u2028\u2029]+/g, '')); } catch (_) { throw first; }
  }
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const keyed = (store) => (r) => isObj(r) && r[SCHEMA[store].keyPath] !== undefined && r[SCHEMA[store].keyPath] !== null && r[SCHEMA[store].keyPath] !== '';

function dedupe(list, key) {
  const m = new Map();
  for (const r of list) m.set(String(r[key]), r);
  return Array.from(m.values());
}

/** Minimale Prüfung je Bereich: Schlüssel vorhanden, Pflichtfelder plausibel. Rest bleibt unverändert erhalten. */
function cleanStore(store, list) {
  let out = (Array.isArray(list) ? list : []).filter(keyed(store));
  if (store === 'glucose') out = out.filter((r) => Number.isFinite(Number(r.ts)) && Number.isFinite(Number(r.mgdl))).map((r) => ({ ...r, ts: Number(r.ts), mgdl: Number(r.mgdl) }));
  if (store === 'vitals' || store === 'medlog') out = out.filter((r) => Number.isFinite(Number(r.ts))).map((r) => ({ ...r, ts: Number(r.ts) }));
  if (store === 'daily') out = out.filter((r) => isValidIso(r.date));
  if (store === 'sessions') out = out.filter((r) => isValidIso(r.date));
  return dedupe(out, SCHEMA[store].keyPath);
}

function cleanMeta(meta) {
  const out = {};
  if (!isObj(meta)) return out;
  for (const k of BACKUP_META_KEYS) {
    if (meta[k] === undefined || meta[k] === null) continue;
    if (META_LISTS[k]) { if (Array.isArray(meta[k])) out[k] = dedupe(meta[k].filter((x) => isObj(x) && x[META_LISTS[k]] !== undefined), META_LISTS[k]); }
    else out[k] = meta[k];
  }
  if (out.settings) out.settings = normSettings(out.settings);
  return out;
}

/** IRONLOG-Backup → GlukoLog-Daten. Training 1:1, Ernährung und Körper in die Meta-Schlüssel. */
function fromIronlog(src) {
  const data = { exercises: src.exercises || [], machines: src.machines || [], splits: src.splits || [], sessions: src.sessions || [], meta: {} };
  if (isObj(src.drafts)) data.meta.drafts = src.drafts;
  if (isObj(src.volumeTargets)) data.meta.volumeTargets = src.volumeTargets;
  const n = isObj(src.nutrition) ? src.nutrition : null;
  if (n) {
    // IRONLOG kennt keinen Zucker: Feld bleibt leer (null), nicht 0
    const withSugar = (x) => (isObj(x) && isObj(x.per100) ? { ...x, per100: { sugar: null, ...x.per100 } } : x);
    if (Array.isArray(n.foods)) data.meta.nutriFoods = n.foods.map(withSugar);
    if (Array.isArray(n.entries)) data.meta.nutriLog = n.entries.map(withSugar);
    if (Array.isArray(n.goals)) data.meta.nutriGoals = n.goals;
    if (Array.isArray(n.weights)) data.meta.bodyWeights = n.weights;
    if (isObj(n.profile)) data.meta.bodyProfile = n.profile;
    if (isObj(n.weightGoals)) data.meta.weightGoals = n.weightGoals;
    if (Array.isArray(n.templates)) data.meta.nutriTemplates = n.templates.map(withSugar);
  }
  return data;
}

/**
 * Prüft ein Backup, bevor irgendetwas geschrieben wird.
 * → { ok: true, kind: 'glukolog'|'ironlog', version, exportedAt, data, counts } | { ok: false, error }
 */
export function parseBackup(text) {
  if (!text || !String(text).trim()) return { ok: false, error: 'Bitte eine Backup-Datei wählen oder den Backup-Text einfügen.' };
  let parsed;
  try { parsed = parseJsonLenient(text); } catch (_) {
    return { ok: false, error: 'Das ist kein gültiges Backup (kein lesbares JSON). Bitte den kompletten Text einfügen.' };
  }
  if (!isObj(parsed)) return { ok: false, error: 'Unbekanntes Backup-Format.' };
  let kind;
  let raw;
  const version = Number(parsed.version) || 0;
  if (parsed.app === BACKUP_APP_ID) {
    if (version > BACKUP_VERSION) return { ok: false, error: `Dieses Backup stammt aus einer neueren GlukoLog-Version (${version}). Bitte zuerst die App aktualisieren.` };
    kind = 'glukolog';
    raw = isObj(parsed.data) ? parsed.data : {};
  } else if (parsed.app === IRONLOG_APP_ID || (!parsed.app && isObj(parsed.data) && Array.isArray(parsed.data.sessions))) {
    if (version > IRONLOG_MAX_VERSION) return { ok: false, error: `IRONLOG-Backups bis Version ${IRONLOG_MAX_VERSION} werden gelesen – dieses hat Version ${version}.` };
    kind = 'ironlog';
    raw = fromIronlog(isObj(parsed.data) ? parsed.data : parsed);
  } else {
    return { ok: false, error: 'Das ist kein GlukoLog- oder IRONLOG-Backup.' };
  }
  const data = { meta: cleanMeta(raw.meta) };
  for (const s of RECORD_STORES) data[s] = cleanStore(s, raw[s]);
  return { ok: true, kind, version, exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null, data, counts: countData(data) };
}

/** Anzahl je Bereich (nur Bereiche mit Inhalt). */
export function countData(data) {
  const c = {};
  for (const s of RECORD_STORES) if (data[s] && data[s].length) c[s] = data[s].length;
  for (const k of Object.keys(META_LISTS)) if (data.meta && Array.isArray(data.meta[k]) && data.meta[k].length) c[k] = data.meta[k].length;
  if (data.meta && data.meta.settings) c.settings = 1;
  return c;
}

/** Blutzucker-Dublette: gleicher Wert innerhalb ±1 min. */
export function isGlucoseDuplicate(a, b) {
  return Math.abs(a.ts - b.ts) <= 60000 && Math.round(a.mgdl) === Math.round(b.mgdl);
}

/** Ergänzt `cur` um `inc`: vorhandene Datensätze bleiben unverändert, nur Neues kommt dazu. Gibt nur die Ergänzungen zurück. */
export function mergeData(cur, inc) {
  const add = {};
  const added = {};
  for (const s of RECORD_STORES) {
    const kp = SCHEMA[s].keyPath;
    const have = new Set((cur[s] || []).map((r) => String(r[kp])));
    let list = (inc[s] || []).filter((r) => !have.has(String(r[kp])));
    if (s === 'glucose' && list.length) {
      const sorted = (cur.glucose || []).slice().sort((a, b) => a.ts - b.ts);
      list = list.filter((r) => !hasNear(sorted, r));
    }
    if (list.length) { add[s] = list; added[s] = list.length; }
  }
  const meta = {};
  const cm = cur.meta || {};
  for (const [k, v] of Object.entries(inc.meta || {})) {
    if (META_LISTS[k]) {
      const kp = META_LISTS[k];
      const base = Array.isArray(cm[k]) ? cm[k] : [];
      const have = new Set(base.map((x) => String(x[kp])));
      const extra = v.filter((x) => !have.has(String(x[kp])));
      if (extra.length) { meta[k] = [...base, ...extra]; added[k] = extra.length; }
    } else if (cm[k] === undefined || cm[k] === null) {
      meta[k] = v;
    }
  }
  return { add, meta, added };
}

function hasNear(sorted, r) {
  let lo = 0;
  let hi = sorted.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid].ts < r.ts - 60000) lo = mid + 1; else hi = mid - 1;
  }
  for (let i = lo; i < sorted.length && sorted[i].ts <= r.ts + 60000; i++) if (isGlucoseDuplicate(sorted[i], r)) return true;
  return false;
}
