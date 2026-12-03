/* ==========================================================================
   GlukoLog · Steckbrief / Einstellungen (rein, ohne DOM)
   ========================================================================== */

import { DEFAULT_SETTINGS, MODULE_IDS, ACCENTS, APPEARANCES, LIMITS } from './constants.js';
import { parseNum, parseIntDe, isValidIso, todayIso, parseIso } from './utils.js';

const inRange = (v, [lo, hi]) => v !== null && v >= lo && v <= hi;
const SOURCES = ['default', 'self', 'doctor'];

/** Macht aus gespeicherten/importierten Einstellungen ein vollständiges, gültiges Objekt. Unbekannte Felder bleiben erhalten. */
export function normSettings(src) {
  const s = src && typeof src === 'object' && !Array.isArray(src) ? src : {};
  const d = DEFAULT_SETTINGS;
  const num = (v, lim, fb) => { const n = parseNum(v); return inRange(n, lim) ? n : fb; };
  const out = { ...d, ...s };
  out.name = typeof s.name === 'string' ? s.name.slice(0, 40) : d.name;
  out.sex = s.sex === 'm' || s.sex === 'w' ? s.sex : d.sex;
  out.heightCm = num(s.heightCm, LIMITS.heightCm, d.heightCm);
  out.age = 'age' in s && s.age === null ? null : num(s.age, LIMITS.age, d.age);
  out.ageAsOf = isValidIso(s.ageAsOf) ? s.ageAsOf : d.ageAsOf;
  out.startWeightKg = num(s.startWeightKg, LIMITS.weightKg, d.startWeightKg);
  out.targetWeightKg = 'targetWeightKg' in s && s.targetWeightKg === null ? null : num(s.targetWeightKg, LIMITS.weightKg, d.targetWeightKg);
  out.diagnosisDate = isValidIso(s.diagnosisDate) ? s.diagnosisDate : null;
  out.glucoseUnit = s.glucoseUnit === 'mmol' ? 'mmol' : 'mgdl';
  out.targetLow = num(s.targetLow, [40, 200], d.targetLow);
  out.targetHigh = num(s.targetHigh, [80, 400], d.targetHigh);
  if (out.targetHigh <= out.targetLow) { out.targetLow = d.targetLow; out.targetHigh = d.targetHigh; }
  out.targetSource = SOURCES.includes(s.targetSource) ? s.targetSource : d.targetSource;
  out.hypoLimit = num(s.hypoLimit, [40, 120], d.hypoLimit);
  out.hypoSource = SOURCES.includes(s.hypoSource) ? s.hypoSource : d.hypoSource;
  out.hypoPlan = typeof s.hypoPlan === 'string' ? s.hypoPlan.slice(0, 1000) : '';
  out.hba1cTarget = 'hba1cTarget' in s && s.hba1cTarget === null ? null : num(s.hba1cTarget, LIMITS.hba1c, d.hba1cTarget);
  out.hba1cTargetSource = SOURCES.includes(s.hba1cTargetSource) ? s.hba1cTargetSource : d.hba1cTargetSource;
  out.bpTargetSys = num(s.bpTargetSys, LIMITS.sys, null);
  out.bpTargetDia = num(s.bpTargetDia, LIMITS.dia, null);
  if (out.bpTargetSys === null || out.bpTargetDia === null) { out.bpTargetSys = null; out.bpTargetDia = null; }
  out.bpTargetSource = out.bpTargetSys === null ? null : (SOURCES.includes(s.bpTargetSource) ? s.bpTargetSource : 'self');
  out.waterGoalMl = 'waterGoalMl' in s && s.waterGoalMl === null ? null : num(parseIntDe(s.waterGoalMl), LIMITS.waterGoalMl, d.waterGoalMl);
  out.stepsGoal = 'stepsGoal' in s && s.stepsGoal === null ? null : num(parseIntDe(s.stepsGoal), LIMITS.stepsGoal, d.stepsGoal);
  out.reportDays = [14, 30, 90].includes(Number(s.reportDays)) ? Number(s.reportDays) : d.reportDays;
  const mods = s.modules && typeof s.modules === 'object' ? s.modules : {};
  out.modules = Object.fromEntries(MODULE_IDS.map((id) => [id, typeof mods[id] === 'boolean' ? mods[id] : true]));
  out.accent = ACCENTS.some((a) => a.id === s.accent) ? s.accent : d.accent;
  out.appearance = APPEARANCES.some((a) => a.id === s.appearance) ? s.appearance : d.appearance;
  return out;
}

/** Aktuelles Alter: angegebenes Alter plus volle Jahre seit der Angabe. */
export function currentAge(settings, today = todayIso()) {
  if (!settings || settings.age === null || settings.age === undefined) return null;
  const from = parseIso(settings.ageAsOf || today);
  const to = parseIso(today);
  let years = to.getFullYear() - from.getFullYear();
  if (to.getMonth() < from.getMonth() || (to.getMonth() === from.getMonth() && to.getDate() < from.getDate())) years -= 1;
  return settings.age + Math.max(0, years);
}

export const moduleOn = (settings, id) => !settings || !settings.modules || settings.modules[id] !== false;
