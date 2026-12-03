/* ==========================================================================
   GlukoLog · Blutzucker (rein, ohne DOM)
   Intern immer mg/dL. Einordnung NUR gegen die eigenen Zielwerte –
   unter / im / über Zielbereich, immer mit Text bzw. Symbol.
   ========================================================================== */

import { MG_PER_MMOL } from './constants.js';
import { fmtNum } from './utils.js';

export const toUnit = (mgdl, unit) => (unit === 'mmol' ? mgdl / MG_PER_MMOL : mgdl);
export const fromUnit = (v, unit) => (unit === 'mmol' ? v * MG_PER_MMOL : v);
export const unitLabel = (unit) => (unit === 'mmol' ? 'mmol/L' : 'mg/dL');

/** Anzeige eines Wertes in der gewählten Einheit (mg/dL ganzzahlig, mmol/L mit einer Nachkommastelle). */
export function fmtGlucose(mgdl, unit = 'mgdl', withUnit = false) {
  if (mgdl === null || mgdl === undefined || !Number.isFinite(Number(mgdl))) return '–';
  const s = unit === 'mmol' ? fmtNum(Math.round(toUnit(mgdl, unit) * 10) / 10, 1) : fmtNum(Math.round(mgdl), 0);
  return withUnit ? `${s} ${unitLabel(unit)}` : s;
}

/** Wert für ein Eingabefeld in der gewählten Einheit (Komma als Dezimaltrenner). */
export function glucoseToInput(mgdl, unit = 'mgdl') {
  if (mgdl === null || mgdl === undefined) return '';
  const v = unit === 'mmol' ? Math.round(toUnit(mgdl, unit) * 10) / 10 : Math.round(mgdl);
  return String(v).replace('.', ',');
}

/**
 * Einordnung gegen die eigenen Zielwerte.
 * → { zone: 'low'|'in'|'high', hypo: boolean, label, symbol }
 */
export function classify(mgdl, settings) {
  const lo = settings.targetLow;
  const hi = settings.targetHigh;
  const hypo = mgdl < settings.hypoLimit;
  if (mgdl < lo) return { zone: 'low', hypo, label: 'unter Zielbereich', symbol: '↓' };
  if (mgdl > hi) return { zone: 'high', hypo, label: 'über Zielbereich', symbol: '↑' };
  return { zone: 'in', hypo, label: 'im Zielbereich', symbol: '✓' };
}
