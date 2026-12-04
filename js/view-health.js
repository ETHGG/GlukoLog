/* ==========================================================================
   GlukoLog · Gesundheit (Mehr › Gesundheit)
   Medikamente & Supplements (Plan + Abhaken), Schlaf, Ruhepuls, Schritte, aktive kcal, Blutdruck-Schnitte,
   Apple-Health-Import (Kurzbefehl-Text oder export.zip/export.xml, schrittweise gelesen).
   Keine Dosisberechnung, keine Empfehlung: Mengen sind dein eigener Text.
   ========================================================================== */

import { NOT_MEDICAL, WEEKDAYS_SHORT } from './constants.js';
import { html, raw, icon, cls, todayIso, addDays, fmtDate, fmtInt, parseIntDe, plural, uid, haptic, isoTimeToTs, tsToIso, fmtTime, isValidIso, TIME_RE, numToInput } from './utils.js';
import { Storage } from './storage.js';
import { moduleOn } from './settings.js';
import { normWeightList } from './body-math.js';
import {
  normMedicationList, withPlanChange, dueOn, logFor, dayAdherence, medStreak, bpAverages, classifyBp, parseSleepMinutes, fmtSleep,
  HEALTH_KINDS, parseShortcutText, planHealthImport, healthSummary, readHealthFile
} from './health-math.js';
import { S, Actions, render, Form, fieldVal, chipGroup, showFormError, closeSheetIf, pageHead, updateDaily, nowTime, dayLabel, INFO } from './core.js';
import { openSheet, closeAllSheets, refreshSheet, topSheet, toast, confirmDialog, infoButton } from './ui.js';

// Geschütztes Leerzeichen davor: der Info-Knopf bricht nie allein in eine neue Zeile.
const infoBtn = (k) => html`\u00a0${infoButton(k, `Erklärung: ${INFO[k].title}`)}`;
const DAY_MS = 86400000;

export function loadHealth(meta) {
  S.medications = normMedicationList(meta.medications);
}
async function saveMeds(list) {
  S.medications = normMedicationList(list);
  await Storage.setMeta('medications', S.medications);
  S.counts.medications = S.medications.length;
}
const medsFrom = () => {
  const ts = S.medications.map((m) => Number(m.createdAt)).filter(Number.isFinite);
  return ts.length ? tsToIso(Math.min(...ts)) : null;
};

/* ======================================================================
   Seite
   ====================================================================== */
export function viewHealth() {
  const st = S.settings;
  return html`
    ${pageHead('Gesundheit', 'Medikamente, Schlaf, Puls, Blutdruck')}
    ${moduleOn(st, 'meds') ? medsCard() : ''}
    ${moduleOn(st, 'sleep') || moduleOn(st, 'activity') ? dailyCard() : ''}
    ${moduleOn(st, 'bp') ? bpCard() : ''}
    ${healthImportCard()}
    <p class="disclaimer">${NOT_MEDICAL}</p>`;
}

/* ---------- Medikamente & Supplements ---------- */
function medsCard() {
  const today = todayIso();
  const day = S.medDay || today;
  const due = dueOn(S.medications, day);
  const a = dayAdherence(S.medications, S.medlog, day);
  const streak = medStreak(S.medications, S.medlog, today, medsFrom());
  const extra = S.medlog.filter((l) => l.date === day && !l.slot && !due.some((d) => d.med.id === l.medId && !d.slot));
  return html`
    <section class="card" data-key="meds" aria-labelledby="h-meds">
      <h2 class="card-title" id="h-meds">${icon('pill')}<span class="grow">Medikamente & Supplements</span><button type="button" class="link" data-act="meds-plan">Plan</button></h2>
      <div class="day-switch">
        <button type="button" class="icon-btn" data-act="med-day" data-d="-1" aria-label="Vortag">${icon('back')}</button>
        <span class="grow center"><strong>${dayLabel(day)}</strong>${a.due ? html` · <span class="num">${a.taken} von ${a.due}</span> abgehakt` : ''}</span>
        <button type="button" class="icon-btn" data-act="med-day" data-d="1" aria-label="Nächster Tag" ${day >= today ? raw('disabled') : ''}>${icon('chev')}</button>
      </div>
      ${!S.medications.length ? html`<div class="empty" style="padding:8px"><p>Noch nichts im Plan. Trag ein, was du nimmst – Name und Menge so, wie es auf deinem Rezept oder der Packung steht.</p><button type="button" class="btn primary" data-act="med-new">${icon('plus')}<span>Medikament oder Supplement</span></button></div>`
        : due.length ? html`<div class="value-list">${due.map((d) => medRow(d, day))}</div>` : html`<p class="muted">An diesem Tag ist nichts geplant.</p>`}
      ${extra.length ? html`<p class="section-label">Zusätzlich genommen</p><div class="value-list">${extra.map((l) => html`<div class="row" data-key="mx-${l.id}"><span class="row-main"><span class="row-title">${l.name}</span><span class="row-sub">${fmtTime(l.ts)} Uhr</span></span><button type="button" class="icon-btn" data-act="med-log-del" data-id="${l.id}" aria-label="${`Eintrag ${l.name} ${fmtTime(l.ts)} Uhr löschen`}">${icon('trash')}</button></div>`)}</div>` : ''}
      ${S.medications.length ? html`<div class="btn-row" style="margin-top:10px"><button type="button" class="btn" data-act="med-extra" data-date="${day}"><span>Außer Plan genommen</span></button></div>
        <p class="hint">${streak ? `Serie: ${plural(streak, 'Tag', 'Tage')} in Folge alles abgehakt.` : 'Serie: noch kein vollständiger Tag.'}${infoBtn('med-streak')}</p>` : ''}
    </section>`;
}

function medRow({ med, slot }, day) {
  const log = logFor(S.medlog, med.id, day, slot);
  const taken = log && log.status !== 'skipped';
  const skipped = log && log.status === 'skipped';
  const when = slot ? `${slot} Uhr` : 'ohne Uhrzeit';
  return html`<div class="${cls('row med-row', taken && 'done', skipped && 'skipped')}" data-key="md-${med.id}-${slot}">
    <button type="button" class="check-btn" data-act="med-toggle" data-id="${med.id}" data-slot="${slot}" data-date="${day}" aria-pressed="${String(Boolean(taken))}" aria-label="${`${med.name} ${when}: ${taken ? 'genommen – Haken entfernen' : 'als genommen abhaken'}`}">${taken ? icon('check') : ''}</button>
    <span class="row-main"><span class="row-title">${med.name}${med.amount ? html` <span class="muted">· ${med.amount}</span>` : ''}</span>
      <span class="row-sub">${when} · ${med.kind === 'supp' ? 'Supplement' : 'Medikament'}${taken ? ` · ✓ genommen ${fmtTime(log.ts)} Uhr` : skipped ? ' · ausgelassen' : ''}</span></span>
    ${taken ? '' : html`<button type="button" class="chip small" data-act="med-skip" data-id="${med.id}" data-slot="${slot}" data-date="${day}" aria-pressed="${String(Boolean(skipped))}">${skipped ? 'ausgelassen' : 'auslassen'}</button>`}
  </div>`;
}

Actions['med-day'] = (el) => {
  const next = addDays(S.medDay || todayIso(), Number(el.dataset.d));
  if (next > todayIso()) return;
  S.medDay = next === todayIso() ? null : next;
  render();
};

async function setMedLog(medId, date, slot, status) {
  const cur = logFor(S.medlog, medId, date, slot);
  if (cur) {
    await Storage.del('medlog', cur.id);
    S.medlog = S.medlog.filter((l) => l.id !== cur.id);
    if (cur.status === status || status === null) return null;
  }
  const med = S.medications.find((m) => m.id === medId);
  const ts = date === todayIso() ? Date.now() : isoTimeToTs(date, slot || '12:00');
  const rec = { id: uid('ml'), ts, date, medId, slot: slot || '', name: med ? med.name : '', status };
  await Storage.put('medlog', rec);
  S.medlog = S.medlog.concat(rec).sort((a, b) => a.ts - b.ts);
  return rec;
}
Actions['med-toggle'] = async (el) => {
  const rec = await setMedLog(el.dataset.id, el.dataset.date, el.dataset.slot, 'taken');
  S.counts.medlog = S.medlog.length;
  haptic(rec ? 'success' : 'tap');
  render();
  const a = dayAdherence(S.medications, S.medlog, el.dataset.date);
  if (rec && a.due && a.taken === a.due) toast('Alles für heute abgehakt', { type: 'success' });
};
Actions['med-skip'] = async (el) => {
  await setMedLog(el.dataset.id, el.dataset.date, el.dataset.slot, 'skipped');
  S.counts.medlog = S.medlog.length;
  render();
};
Actions['med-log-del'] = async (el) => {
  await Storage.del('medlog', el.dataset.id);
  S.medlog = S.medlog.filter((l) => l.id !== el.dataset.id);
  S.counts.medlog = S.medlog.length;
  render();
};

/** „Außer Plan genommen“: Medikament wählen, Uhrzeit, fertig. Auch aus der Schnellerfassung. */
function openExtra(date = todayIso()) {
  closeSheetIf('quick');
  Form.values = { med: S.medications[0] ? S.medications[0].id : '' };
  openSheet({
    id: 'med-extra',
    title: 'Einnahme eintragen',
    body: () => (S.medications.length ? html`
      <div class="field"><span class="field-label">Was</span>${chipGroup('med', Form.values.med, S.medications.map((m) => ({ value: m.id, label: m.name })))}</div>
      <div class="field-row">
        <div class="field"><label for="mx-date">Datum</label><input class="input" id="mx-date" name="date" type="date" value="${date}" max="${todayIso()}"></div>
        <div class="field"><label for="mx-time">Uhrzeit</label><input class="input" id="mx-time" name="time" type="time" value="${date === todayIso() ? nowTime() : '12:00'}"></div>
      </div><p class="error-text" data-error hidden></p>` : html`<p>Noch nichts im Plan.</p><button type="button" class="btn primary" data-act="med-new">${icon('plus')}<span>Medikament oder Supplement anlegen</span></button>`),
    foot: () => (S.medications.length ? html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button><button type="button" class="btn primary" data-act="med-extra-save"><span>Sichern</span></button>` : null)
  });
}
Actions['med-extra'] = (el) => openExtra(el.dataset.date || todayIso());
Actions['med-quick'] = () => {
  // Schnellerfassung: offene Einnahme von heute direkt abhaken, sonst „Einnahme eintragen“
  if (!S.medications.length) { openExtra(); return; }
  closeSheetIf('quick');
  S.medDay = null;
  S.tab = 'more'; S.sub = 'health';
  render();
  window.scrollTo(0, 0);
};
Actions['med-extra-save'] = async () => {
  const el = topSheet().el;
  const med = S.medications.find((m) => m.id === Form.values.med);
  const date = fieldVal(el, 'date');
  const time = fieldVal(el, 'time');
  if (!med) return showFormError('Bitte auswählen, was du genommen hast.');
  if (!isValidIso(date) || date > todayIso() || !TIME_RE.test(time)) return showFormError('Bitte Datum und Uhrzeit prüfen.');
  const rec = { id: uid('ml'), ts: isoTimeToTs(date, time), date, medId: med.id, slot: '', name: med.name, status: 'taken', extra: true };
  await Storage.put('medlog', rec);
  S.medlog = S.medlog.concat(rec).sort((a, b) => a.ts - b.ts);
  S.counts.medlog = S.medlog.length;
  closeAllSheets();
  render();
  toast(`${med.name} · ${time} Uhr eingetragen`, { type: 'success' });
};

/* ---------- Plan bearbeiten ---------- */
Actions['meds-plan'] = () => {
  openSheet({
    id: 'meds-plan',
    title: 'Plan: Medikamente & Supplements',
    body: () => html`
      ${S.medications.length ? html`<div class="list">${S.medications.map((m) => html`<button type="button" class="row" data-key="mp-${m.id}" data-act="med-edit" data-id="${m.id}">
        <span class="row-main"><span class="row-title">${m.name}${m.active ? '' : html` <span class="muted">· pausiert</span>`}</span>
        <span class="row-sub">${[m.amount, m.times.length ? `${m.times.join(', ')} Uhr` : 'ohne Uhrzeit', m.weekdays.length === 7 ? 'täglich' : m.weekdays.map((d) => WEEKDAYS_SHORT[d - 1]).join(' ')].filter(Boolean).join(' · ')}</span></span>${icon('chev', 'chev')}</button>`)}</div>` : html`<p class="muted">Noch leer.</p>`}
      <button type="button" class="btn primary" data-act="med-new" style="margin-top:12px">${icon('plus')}<span>Hinzufügen</span></button>
      <p class="hint">GlukoLog rechnet keine Mengen aus und schlägt nichts vor. Änderungen am Plan besprichst du mit deiner Ärztin oder deinem Arzt.</p>`
  });
};

function openMedEdit(cur = null) {
  Form.values = { kind: cur ? cur.kind : 'med', wd: (cur ? cur.weekdays : [1, 2, 3, 4, 5, 6, 7]).join(','), active: cur && !cur.active ? '0' : '1' };
  const times = cur ? cur.times.slice() : ['08:00'];
  S.medEditTimes = times;
  openSheet({
    id: 'med-edit',
    title: cur ? 'Bearbeiten' : 'Medikament oder Supplement',
    body: () => {
      const wds = Form.values.wd.split(',').filter(Boolean).map(Number);
      return html`
        <div class="field"><label for="me-name">Name</label><input class="input" id="me-name" name="name" maxlength="60" autocomplete="off" value="${cur ? cur.name : ''}" ${cur ? '' : raw('autofocus')}></div>
        <div class="field"><label for="me-amount">Menge (dein Text, optional)</label><input class="input" id="me-amount" name="amount" maxlength="40" autocomplete="off" placeholder="wie auf Rezept oder Packung" value="${cur ? cur.amount : ''}"></div>
        <div class="field"><span class="field-label">Art</span>${chipGroup('kind', Form.values.kind, [{ value: 'med', label: 'Medikament' }, { value: 'supp', label: 'Supplement' }])}</div>
        <div class="field"><span class="field-label">Uhrzeiten</span>
          <div class="times">${S.medEditTimes.map((t, i) => html`<div class="time-row" data-key="t-${i}"><label class="sr-only" for="me-t${i}">${`Uhrzeit ${i + 1}`}</label><input class="input" id="me-t${i}" name="t${i}" type="time" value="${t}"><button type="button" class="icon-btn" data-act="med-time-del" data-i="${i}" aria-label="${`Uhrzeit ${i + 1} entfernen`}">${icon('x')}</button></div>`)}</div>
          <button type="button" class="btn" data-act="med-time-add" style="margin-top:6px">${icon('plus')}<span>Uhrzeit</span></button>
          ${S.medEditTimes.length ? '' : html`<p class="hint">Ohne Uhrzeit: einmal am Tag abhaken.</p>`}</div>
        <div class="field"><span class="field-label">Wochentage</span><div class="chips wd-chips" role="group">${WEEKDAYS_SHORT.map((n, i) => html`<button type="button" class="chip" data-act="med-wd" data-d="${i + 1}" aria-pressed="${String(wds.includes(i + 1))}">${n}</button>`)}</div></div>
        <div class="field"><label for="me-note">Notiz (optional)</label><input class="input" id="me-note" name="note" maxlength="200" value="${cur ? cur.note : ''}"></div>
        ${cur ? html`<div class="field"><span class="field-label">Status</span>${chipGroup('active', Form.values.active, [{ value: '1', label: 'aktiv' }, { value: '0', label: 'pausiert' }])}</div>` : ''}
        <p class="error-text" data-error hidden></p>`;
    },
    foot: () => html`${cur ? html`<button type="button" class="btn danger" data-act="med-delete" data-id="${cur.id}">${icon('trash')}<span>Löschen</span></button>` : html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button>`}<button type="button" class="btn primary" data-act="med-save" data-id="${cur ? cur.id : ''}"><span>Sichern</span></button>`,
    onClose: () => { S.medEditTimes = null; }
  });
}
Actions['med-new'] = () => { closeSheetIf('med-extra'); openMedEdit(null); };
Actions['med-edit'] = (el) => { const m = S.medications.find((x) => x.id === el.dataset.id); if (m) openMedEdit(m); };
/** Uhrzeiten und Texte aus dem offenen Formular lesen, bevor das Sheet neu gezeichnet wird. */
function readTimes(el) { S.medEditTimes = S.medEditTimes.map((t, i) => fieldVal(el, `t${i}`) || t); }
function refreshKeepingText(fn) {
  const el = topSheet().el;
  const keep = ['name', 'amount', 'note'].map((n) => [n, fieldVal(el, n)]);
  readTimes(el);
  fn();
  refreshSheet('med-edit');
  for (const [n, v] of keep) { const i = topSheet().el.querySelector(`[name="${n}"]`); if (i) i.value = v; }
}
Actions['med-time-add'] = () => refreshKeepingText(() => { S.medEditTimes.push(S.medEditTimes.length ? '20:00' : '08:00'); });
Actions['med-time-del'] = (el) => refreshKeepingText(() => { S.medEditTimes.splice(Number(el.dataset.i), 1); });
Actions['med-wd'] = (el) => {
  const set = new Set(Form.values.wd.split(',').filter(Boolean).map(Number));
  const d = Number(el.dataset.d);
  if (set.has(d)) set.delete(d); else set.add(d);
  Form.values.wd = [...set].sort().join(',');
  el.setAttribute('aria-pressed', String(set.has(d)));
  haptic();
};
Actions['med-save'] = async (el) => {
  const sheet = topSheet().el;
  readTimes(sheet);
  const name = fieldVal(sheet, 'name').trim();
  if (!name) return showFormError('Bitte einen Namen eintragen.');
  const times = S.medEditTimes.filter(Boolean);
  if (times.some((t) => !TIME_RE.test(t))) return showFormError('Bitte die Uhrzeiten prüfen.');
  const wds = Form.values.wd.split(',').filter(Boolean).map(Number);
  if (!wds.length) return showFormError('Bitte mindestens einen Wochentag wählen.');
  const cur = el.dataset.id ? S.medications.find((m) => m.id === el.dataset.id) : null;
  const rec = withPlanChange(cur, { ...(cur || { id: uid('med'), createdAt: Date.now() }), name, amount: fieldVal(sheet, 'amount'), note: fieldVal(sheet, 'note'), kind: Form.values.kind, times, weekdays: wds, active: Form.values.active !== '0' }, todayIso());
  await saveMeds(cur ? S.medications.map((m) => (m.id === cur.id ? rec : m)) : S.medications.concat(rec));
  closeSheetIf('med-edit');
  refreshSheet('meds-plan');
  render();
  toast(`${rec.name} gesichert`, { type: 'success' });
};
Actions['med-delete'] = async (el) => {
  const m = S.medications.find((x) => x.id === el.dataset.id);
  if (!m) return;
  if (!(await confirmDialog({ title: `${m.name} löschen?`, message: 'Der Eintrag verschwindet aus dem Plan. Bisher abgehakte Einnahmen bleiben im Tagebuch.', ok: 'Löschen', danger: true }))) return;
  await saveMeds(S.medications.filter((x) => x.id !== m.id));
  closeSheetIf('med-edit');
  refreshSheet('meds-plan');
  render();
  toast(`${m.name} gelöscht`);
};

/* ---------- Für „Heute“ ---------- */
export function medsTodayKv() {
  const a = dayAdherence(S.medications, S.medlog, S.day);
  return html`<button type="button" class="kv-item kv-btn" data-act="go-sub" data-sub="health"><div class="kv-label">Medikamente</div><div class="kv-value">${a.due ? `${a.taken}/${a.due}` : '–'}</div><div class="kv-sub">${!S.medications.length ? 'Plan anlegen' : a.due ? (a.open ? `${a.open} offen` : '✓ alles abgehakt') : 'nichts geplant'}</div></button>`;
}
export function sleepTodayKv() {
  const d = S.daily.get(S.day) || {};
  return html`<button type="button" class="kv-item kv-btn" data-act="daily-edit" data-date="${S.day}"><div class="kv-label">Schlaf · Ruhepuls</div><div class="kv-value">${d.sleepMin !== undefined && d.sleepMin !== null ? fmtSleep(d.sleepMin) : '–'} · ${d.restingHr ? fmtInt(d.restingHr) : '–'}</div><div class="kv-sub">${d.sleepQuality ? `Qualität ${d.sleepQuality}/5 · ` : ''}Puls in Schlägen/min</div></button>`;
}

/* ---------- Schlaf, Ruhepuls, Schritte, aktive kcal ---------- */
function dailyCard() {
  const st = S.settings;
  const today = todayIso();
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, -i));
  const vals = (k) => days.map((d) => (S.daily.get(d) || {})[k]).filter((v) => v !== undefined && v !== null && v !== '');
  const avg = (k) => { const v = vals(k); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const d = S.daily.get(today) || {};
  const sleep = moduleOn(st, 'sleep');
  const act = moduleOn(st, 'activity');
  return html`
    <section class="card" data-key="daily-vals" aria-labelledby="h-dv">
      <h2 class="card-title" id="h-dv">${icon('moon')}<span class="grow">${sleep && act ? 'Schlaf & Aktivität' : sleep ? 'Schlaf & Ruhepuls' : 'Aktivität'}</span><button type="button" class="link" data-act="daily-edit" data-date="${today}">Eintragen</button></h2>
      <div class="kv">
        ${sleep ? html`
          <div class="kv-item"><div class="kv-label">Schlaf letzte Nacht</div><div class="kv-value">${fmtSleep(d.sleepMin ?? null)}</div><div class="kv-sub">Ø 7 Tage ${fmtSleep(avg('sleepMin') === null ? null : Math.round(avg('sleepMin')))}</div></div>
          <div class="kv-item"><div class="kv-label">Ruhepuls</div><div class="kv-value">${d.restingHr ? fmtInt(d.restingHr) : '–'}</div><div class="kv-sub">Ø 7 Tage ${avg('restingHr') === null ? '–' : fmtInt(avg('restingHr'))} · Schläge/min</div></div>` : ''}
        ${act ? html`
          <div class="kv-item"><div class="kv-label">Schritte</div><div class="kv-value">${d.steps ? fmtInt(d.steps) : '–'}</div><div class="kv-sub">Ø 7 Tage ${avg('steps') === null ? '–' : fmtInt(avg('steps'))}${st.stepsGoal ? ` · Ziel ${fmtInt(st.stepsGoal)}` : ''}</div></div>
          <div class="kv-item"><div class="kv-label">Aktive Kalorien</div><div class="kv-value">${d.activeKcal ? fmtInt(d.activeKcal) : '–'}</div><div class="kv-sub">Ø 7 Tage ${avg('activeKcal') === null ? '–' : fmtInt(avg('activeKcal'))} kcal</div></div>` : ''}
      </div>
      <div class="value-list" style="margin-top:10px">${days.slice(1).map((day) => {
        const x = S.daily.get(day) || {};
        const parts = [
          sleep && x.sleepMin !== undefined && x.sleepMin !== null ? `Schlaf ${fmtSleep(x.sleepMin)}` : '',
          sleep && x.restingHr ? `Puls ${fmtInt(x.restingHr)}` : '',
          act && x.steps ? `${fmtInt(x.steps)} Schritte` : ''
        ].filter(Boolean);
        return html`<button type="button" class="row" data-key="dv-${day}" data-act="daily-edit" data-date="${day}"><span class="row-main"><span class="row-title">${dayLabel(day)}</span><span class="row-sub">${parts.join(' · ') || 'nichts eingetragen'}</span></span>${icon('chev', 'chev')}</button>`;
      })}</div>
    </section>`;
}

Actions['daily-edit'] = (el) => {
  const date = isValidIso(el.dataset.date) ? el.dataset.date : todayIso();
  const d = S.daily.get(date) || {};
  const st = S.settings;
  Form.values = { sleepQuality: d.sleepQuality || '' };
  openSheet({
    id: 'daily',
    title: `Tageswerte · ${dayLabel(date)}`,
    body: () => html`
      ${moduleOn(st, 'sleep') ? html`
        <div class="field-row">
          <div class="field"><label for="dv-sleep">Schlaf (Nacht davor)</label><div class="input-unit"><input class="input" id="dv-sleep" name="sleep" inputmode="decimal" placeholder="7:30" autocomplete="off" value="${d.sleepMin !== undefined && d.sleepMin !== null ? `${Math.floor(d.sleepMin / 60)}:${String(d.sleepMin % 60).padStart(2, '0')}` : ''}"><span class="unit">h</span></div></div>
          <div class="field"><label for="dv-hr">Ruhepuls</label><div class="input-unit"><input class="input" id="dv-hr" name="hr" inputmode="numeric" autocomplete="off" value="${d.restingHr ? String(d.restingHr) : ''}"><span class="unit">/min</span></div></div>
        </div>
        <div class="field"><span class="field-label">Schlafqualität (1 = sehr schlecht, 5 = sehr gut)</span>${chipGroup('sleepQuality', Form.values.sleepQuality, [1, 2, 3, 4, 5].map((n) => ({ value: n, label: String(n) })))}</div>` : ''}
      ${moduleOn(st, 'activity') ? html`
        <div class="field-row">
          <div class="field"><label for="dv-steps">Schritte</label><input class="input" id="dv-steps" name="steps" inputmode="numeric" autocomplete="off" value="${d.steps ? String(d.steps) : ''}"></div>
          <div class="field"><label for="dv-kcal">Aktive kcal</label><input class="input" id="dv-kcal" name="kcal" inputmode="numeric" autocomplete="off" value="${d.activeKcal ? numToInput(d.activeKcal) : ''}"></div>
        </div>` : ''}
      <p class="hint">Schlaf als 7:30 (auch 7.30) oder 7,5 Stunden. Leere Felder werden entfernt.</p>
      <p class="error-text" data-error hidden></p>`,
    foot: () => html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button><button type="button" class="btn primary" data-act="daily-save" data-date="${date}"><span>Sichern</span></button>`
  });
};
Actions['daily-save'] = async (el) => {
  const sheet = topSheet().el;
  const patch = {};
  const has = (n) => Boolean(sheet.querySelector(`[name="${n}"]`));
  const intIn = (name, lo, hi, label) => {
    const t = fieldVal(sheet, name).trim();
    if (!t) return null;
    const v = parseIntDe(t);
    if (v === null || v < lo || v > hi) throw new Error(`${label} bitte zwischen ${fmtInt(lo)} und ${fmtInt(hi)}.`);
    return Math.round(v);
  };
  try {
    if (has('sleep')) {
      const t = fieldVal(sheet, 'sleep').trim();
      const min = t ? parseSleepMinutes(t) : null;
      if (t && min === null) throw new Error('Schlaf bitte als 7:30 oder 7,5 eintragen.');
      patch.sleepMin = min;
      patch.restingHr = intIn('hr', 25, 220, 'Ruhepuls');
      const q = Number(Form.values.sleepQuality);
      patch.sleepQuality = q >= 1 && q <= 5 ? q : null;
    }
    if (has('steps')) {
      patch.steps = intIn('steps', 0, 200000, 'Schritte');
      patch.activeKcal = intIn('kcal', 0, 10000, 'Aktive kcal');
    }
  } catch (e) { return showFormError(e.message); }
  await updateDaily(el.dataset.date, patch);
  closeAllSheets();
  render();
  toast('Gesichert', { type: 'success' });
};

/* ---------- Blutdruck ---------- */
function bpCard() {
  const now = Date.now();
  const a7 = bpAverages(S.vitals, now - 7 * DAY_MS, now);
  const a30 = bpAverages(S.vitals, now - 30 * DAY_MS, now);
  const st = S.settings;
  const mark = (x) => { const c = x && classifyBp(x.sys, x.dia, st); return c ? html`<span class="bp-mark bp-${c.zone}" aria-hidden="true">${c.symbol}</span><span class="sr-only">${c.label}: </span>` : ''; };
  const fmt = (x) => (x ? html`${mark(x)}${x.sys}/${x.dia}` : '–');
  const recent = S.vitals.slice().reverse().slice(0, S.bpShowAll ? 200 : 6);
  return html`
    <section class="card" data-key="bp" aria-labelledby="h-bp">
      <h2 class="card-title" id="h-bp">${icon('heart')}<span class="grow">Blutdruck</span><button type="button" class="link" data-act="bp-new">Eintragen</button></h2>
      ${!S.vitals.length ? html`<p class="muted">Noch keine Messung.</p>` : html`
        <table class="kpi-table bp-table">
          <tr><th scope="col"><span class="sr-only">Zeitraum</span></th><th scope="col">morgens</th><th scope="col">abends</th><th scope="col">alle</th></tr>
          <tr><th scope="row">Ø 7 Tage</th><td>${fmt(a7.morning)}</td><td>${fmt(a7.evening)}</td><td>${fmt(a7.all)}</td></tr>
          <tr><th scope="row">Ø 30 Tage</th><td>${fmt(a30.morning)}</td><td>${fmt(a30.evening)}</td><td>${fmt(a30.all)}</td></tr>
        </table>
        <p class="hint">mmHg · morgens 4–12 Uhr, abends ab 17 Uhr · ${plural(a30.n, 'Messung', 'Messungen')} in 30 Tagen${infoBtn('bp-avg')}</p>
        ${st.bpTargetSys !== null ? html`<p class="hint">Dein Ziel: unter ${st.bpTargetSys}/${st.bpTargetDia} mmHg · <span aria-hidden="true">●</span> unter deinem Ziel · <span aria-hidden="true">▲</span> nicht unter deinem Ziel</p>` : ''}
        <div class="value-list">${recent.map((v) => html`<div class="row" data-key="bp-${v.id}"><span class="row-main"><span class="row-title"><span class="num">${v.sys}/${v.dia}</span> mmHg${v.pulse ? html` · Puls <span class="num">${v.pulse}</span>` : ''}</span><span class="row-sub">${fmtDate(tsToIso(v.ts), 'day')} · ${fmtTime(v.ts)} Uhr${v.source === 'health' ? ' · Apple Health' : ''}</span>${(() => { const c = classifyBp(v.sys, v.dia, st); return c ? html`<span class="row-sub"><span class="bp-mark bp-${c.zone}" aria-hidden="true">${c.symbol}</span> ${c.label}</span>` : ''; })()}</span>
          <button type="button" class="icon-btn" data-act="bp-delete" data-id="${v.id}" aria-label="${`Messung ${v.sys}/${v.dia} vom ${fmtDate(tsToIso(v.ts), 'numeric')} löschen`}">${icon('trash')}</button></div>`)}</div>
        ${S.vitals.length > recent.length ? html`<button type="button" class="link" data-act="bp-all">Alle ${fmtInt(S.vitals.length)} zeigen</button>` : ''}`}
    </section>`;
}
Actions['bp-all'] = () => { S.bpShowAll = true; render(); };
let bpUndo = null;
Actions['bp-delete'] = async (el) => {
  const v = S.vitals.find((x) => x.id === el.dataset.id);
  if (!v) return;
  bpUndo = v;
  await Storage.del('vitals', v.id);
  S.vitals = S.vitals.filter((x) => x.id !== v.id);
  render();
  toast(`${v.sys}/${v.dia} gelöscht`, { action: { label: 'Rückgängig', act: 'bp-undo' }, duration: 6000 });
};
Actions['bp-undo'] = async () => {
  if (!bpUndo) return;
  const v = bpUndo; bpUndo = null;
  await Storage.put('vitals', v);
  S.vitals = S.vitals.concat(v).sort((a, b) => a.ts - b.ts);
  render();
};

/* ======================================================================
   Apple Health
   ====================================================================== */
function healthImportCard() {
  return html`
    <section class="card" data-key="health-import" aria-labelledby="h-hi">
      <h2 class="card-title" id="h-hi">${icon('upload')}<span class="grow">Apple Health</span></h2>
      <p class="small">Schritte, aktive Kalorien, Ruhepuls, Gewicht, Blutdruck, Blutzucker und Schlaf übernehmen. Alles bleibt auf diesem Gerät; Vorhandenes wird nicht überschrieben.</p>
      <button type="button" class="btn primary block" data-act="hi-clip">${icon('copy')}<span>Aus Zwischenablage holen</span></button>
      <div class="btn-row" style="margin-top:8px"><button type="button" class="btn" data-act="hi-howto"><span>Kurzbefehl einrichten</span></button><button type="button" class="btn" data-act="hi-open"><span>Export-Datei</span></button></div>
    </section>`;
}

const SC_EXAMPLE = 'Schritte; 02.12.2026; 7450\nRuhepuls; 03.12.2026, 00:00; 64\nGewicht; 3. Dez. 2026 um 07:10; 154,2 kg\nBlutdruck; 03.12.2026 07:15; 134/86\nBlutzucker; 03.12.2026 07:30; 6,9 mmol/L';
/** Typ in Health → Zeilenanfang im Kurzbefehl, nach Tag gruppieren? */
const SC_TYPES = [
  ['Schritte', 'Schritte;', true], ['Aktive Energie', 'Aktive kcal;', true], ['Ruhe\u00adherz\u00adfrequenz', 'Ruhepuls;', true],
  ['Gewicht', 'Gewicht;', false], ['Blutzucker', 'Blutzucker;', false],
  ['Blutdruck (systolisch)', 'Blutdruck systolisch;', false], ['Blutdruck (diastolisch)', 'Blutdruck diastolisch;', false]
];

Actions['hi-howto'] = () => {
  openSheet({
    id: 'hi-howto',
    title: 'Kurzbefehl für Apple Health',
    body: () => html`
      <p style="margin-top:0">Ein Kurzbefehl liest die Werte der letzten Tage aus Health und kopiert sie als Text. GlukoLog holt den Text aus der Zwischenablage. Einmal einrichten dauert etwa 5 Minuten.</p>
      <p class="section-label">Einrichten</p>
      <ol class="howto-ol">
        <li>App <strong>„Kurzbefehle“</strong> öffnen › oben rechts <strong>+</strong>. Oben den Namen antippen, z. B. „GlukoLog Health“.</li>
        <li>Aktion <strong>„Health-Samples suchen“</strong> hinzufügen (Suchfeld: „Health“). <em>Typ</em> antippen › z. B. <strong>Schritte</strong>. „Filter hinzufügen“ › <em>Startdatum</em> › <em>ist in den letzten</em> › <strong>7 Tage</strong>. <em>Gruppieren nach</em> › <strong>Tag</strong> (siehe Tabelle).</li>
        <li>Aktion <strong>„Wiederholen mit jedem Objekt“</strong> darunter setzen – sie nimmt die Health-Samples.</li>
        <li>In die Schleife die Aktion <strong>„Text“</strong>. Hineinschreiben: den Zeilenanfang aus der Tabelle, dann über der Tastatur <strong>„Wiederholungsobjekt“</strong> › <em>Startdatum</em>, dann <span class="sc-chip">;</span> und ein Leerzeichen, dann wieder „Wiederholungsobjekt“ › <em>Wert</em>.</li>
        <li>Noch in der Schleife: <strong>„Zu Variable hinzufügen“</strong> › Name <strong>Health</strong>.</li>
        <li>Für jede weitere Art Schritt 2–5 wiederholen.</li>
        <li>Ganz unten, nach allen Schleifen: <strong>„In Zwischenablage kopieren“</strong> › Eingabe: Variable <strong>Health</strong>.</li>
      </ol>
      <table class="sc-table">
        <tr><th scope="col">Typ in Health</th><th scope="col">Zeilenanfang</th><th scope="col">nach Tag</th></tr>
        ${SC_TYPES.map(([t, start, day]) => html`<tr><td>${t}</td><td><span class="sc-chip">${start}</span></td><td>${day ? 'ja' : 'nein'}</td></tr>`)}
      </table>
      <p class="hint">Schlaf liefert Health als einzelne Schlafphasen – dafür lieber den Gesamt-Export nehmen (Health-App › Profilbild › „Alle Gesundheitsdaten exportieren“ › export.zip unter „Export-Datei“). Die Bezeichnungen der Aktionen können je nach iOS-Version leicht abweichen.</p>
      <p class="section-label">Benutzen</p>
      <ol class="howto-ol">
        <li>Kurzbefehl starten (z. B. als Symbol auf dem Home-Bildschirm oder täglich per „Automation“).</li>
        <li>GlukoLog öffnen › Gesundheit oder <strong>+</strong> › <strong>„Aus Zwischenablage holen“</strong> › bei der Rückfrage „Einsetzen“ erlauben.</li>
        <li>Vorschau prüfen › übernehmen. Schon vorhandene Werte werden übersprungen – du kannst jeden Tag die letzten 7 Tage holen.</li>
      </ol>
      <p class="field-label">So sehen die Zeilen aus – GlukoLog liest auch das iPhone-Datumsformat und Einheiten</p>
      <pre class="code-box">${SC_EXAMPLE}</pre>
      <div class="btn-row"><button type="button" class="btn primary" data-act="hi-clip">${icon('copy')}<span>Jetzt holen</span></button></div>`
  });
};

/** Kurzbefehl-Text prüfen und in die Vorschau. */
function analyseShortcut(text) {
  if (!S.hi) return;
  if (!String(text || '').trim()) { Object.assign(S.hi, { stage: 'pick', error: 'Die Zwischenablage ist leer. Starte zuerst den Kurzbefehl.', badText: null }); refreshSheet('hi'); return; }
  const r = parseShortcutText(text);
  if (r.bad.length === r.lines) { Object.assign(S.hi, { stage: 'pick', error: 'Keine Zeile erkannt. Erwartet: Art; Datum; Wert – siehe „Kurzbefehl einrichten“. Die ersten Zeilen:', badText: r.badText }); refreshSheet('hi'); return; }
  Object.assign(S.hi, { stage: 'preview', data: r.data, bad: r.bad, badText: r.badText, error: null });
  refreshSheet('hi');
}
Actions['hi-clip'] = async () => {
  // readText muss direkt im Tipp starten (iOS fragt dann „Einsetzen“)
  const reading = navigator.clipboard && navigator.clipboard.readText ? navigator.clipboard.readText() : Promise.reject(new Error('kein Zugriff'));
  closeSheetIf('quick');
  if (!S.hi) Actions['hi-open']();
  let text = null;
  try { text = await reading; } catch (_) { text = null; }
  if (!S.hi) return;
  if (text === null) { Object.assign(S.hi, { stage: 'pick', error: 'Die Zwischenablage ließ sich nicht lesen. Füge den Text unten ein: ins Feld tippen › „Einsetzen“.', badText: null }); refreshSheet('hi'); return; }
  analyseShortcut(text);
};

const HI_PERIODS = [{ value: '30', label: '30 Tage' }, { value: '90', label: '90 Tage' }, { value: '365', label: '1 Jahr' }, { value: 'all', label: 'alles' }];

Actions['hi-open'] = () => {
  S.hi = { stage: 'pick', period: '90', kinds: HEALTH_KINDS.map((k) => k.id) };
  openSheet({
    id: 'hi',
    title: 'Apple Health importieren',
    body: hiBody,
    foot: hiFoot,
    onClose: () => { if (S.hi && S.hi.abort) S.hi.abort.abort(); S.hi = null; }
  });
};

function hiBody() {
  const h = S.hi;
  if (!h) return '';
  if (h.stage === 'pick') {
    return html`
      <p class="error-text" data-error ${h.error ? '' : raw('hidden')}>${h.error || ''}</p>
      ${h.badText && h.badText.length ? html`<pre class="bad-lines">${h.badText.join('\n')}</pre>` : ''}
      <div class="clip-box"><p><strong>Nach dem Kurzbefehl:</strong> Werte direkt aus der Zwischenablage holen.</p>
        <button type="button" class="btn primary" data-act="hi-clip">${icon('copy')}<span>Aus Zwischenablage holen</span></button>
        <button type="button" class="link" data-act="hi-howto">Kurzbefehl einrichten</button></div>
      <div class="field"><label for="hi-text">Oder Text selbst einfügen</label><textarea class="input" id="hi-text" name="text" rows="4" placeholder="Schritte; 02.12.2026; 7450"></textarea></div>
      <button type="button" class="btn" data-act="hi-text"><span>Text prüfen</span></button>
      <div class="field" style="margin-top:18px"><label for="hi-file">Gesamt-Export: export.zip oder export.xml</label><input class="input" id="hi-file" type="file" accept=".zip,.xml,application/zip,text/xml,application/xml" data-act="hi-file"></div>
      <p class="hint">Health-App › Profilbild › „Alle Gesundheitsdaten exportieren“. Auch große Exporte werden Stück für Stück gelesen – das enthält auch den Schlaf.</p>`;
  }
  if (h.stage === 'reading') {
    return html`<p style="margin-top:0">Lese ${h.name} …</p>
      <div class="goal-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(h.progress * 100)}" aria-label="Fortschritt"><span style="width:${raw(String(Math.round(h.progress * 100)))}%"></span></div>
      <p class="small muted"><span class="num">${Math.round(h.progress * 100)} %</span> · ${fmtInt(h.records)} passende Datensätze</p>`;
  }
  const sum = healthSummary(h.data);
  const plan = hiPlan();
  const label = (id) => HEALTH_KINDS.find((k) => k.id === id).label;
  return html`
    ${h.bad && h.bad.length ? html`<p class="hint">Nicht gelesen: ${plural(h.bad.length, 'Zeile', 'Zeilen')} (${h.bad.slice(0, 8).join(', ')}${h.bad.length > 8 ? ' …' : ''}).</p>${h.badText && h.badText.length ? html`<pre class="bad-lines">${h.badText.join('\n')}</pre>` : ''}` : ''}
    ${!Object.keys(sum).length ? html`<p>Keine passenden Werte gefunden.</p>` : html`
      <div class="field"><span class="field-label">Zeitraum</span>${chipGroup('hiPeriod', h.period, HI_PERIODS)}</div>
      <div class="field"><span class="field-label">Was übernehmen</span><div class="chips" role="group">${HEALTH_KINDS.filter((k) => sum[k.id]).map((k) => html`<button type="button" class="chip" data-act="hi-kind" data-kind="${k.id}" aria-pressed="${String(h.kinds.includes(k.id))}">${k.label}</button>`)}</div></div>
      <table class="preview-table">
        <tr><th scope="col">Art</th><th scope="col">neu</th><th scope="col">übersprungen</th></tr>
        ${HEALTH_KINDS.filter((k) => sum[k.id]).map((k) => html`<tr data-key="hp-${k.id}"><td>${label(k.id)}<span class="small muted kpi-sub">${fmtDate(sum[k.id].from, 'numeric')} – ${fmtDate(sum[k.id].to, 'numeric')}</span></td><td class="num">${h.kinds.includes(k.id) ? fmtInt(plan.counts[k.id] || 0) : '–'}</td><td class="num">${h.kinds.includes(k.id) ? fmtInt(plan.skipped[k.id] || 0) : '–'}</td></tr>`)}
      </table>
      <p class="hint">Übersprungen: schon vorhanden (Tageswert, Gewicht am selben Tag, Messung zur selben Minute), außerhalb des Zeitraums oder unplausibel. Mehrere Quellen (iPhone und Watch) werden je Tag nicht addiert – die größere zählt.</p>`}`;
}
function hiFoot() {
  const h = S.hi;
  if (!h) return null;
  if (h.stage === 'reading') return html`<button type="button" class="btn" data-act="hi-cancel"><span>Abbrechen</span></button>`;
  if (h.stage !== 'preview') return null;
  const plan = hiPlan();
  return html`<button type="button" class="btn" data-act="hi-back"><span>Zurück</span></button><button type="button" class="btn primary" data-act="hi-apply" ${plan.total ? '' : raw('disabled')}><span>${fmtInt(plan.total)} übernehmen</span></button>`;
}
function hiPlan() {
  const h = S.hi;
  const from = h.period === 'all' ? null : addDays(todayIso(), -(Number(h.period) - 1));
  return planHealthImport(h.data, { from, to: todayIso(), kinds: h.kinds }, { glucose: S.glucose, vitals: S.vitals, weights: S.bodyWeights, daily: S.daily });
}
Form.hooks.hiPeriod = (v) => { if (S.hi) { S.hi.period = v; refreshSheet('hi'); } };
Actions['hi-kind'] = (el) => {
  const h = S.hi;
  const k = el.dataset.kind;
  h.kinds = h.kinds.includes(k) ? h.kinds.filter((x) => x !== k) : h.kinds.concat(k);
  refreshSheet('hi');
};
Actions['hi-back'] = () => { S.hi = { stage: 'pick', period: S.hi.period, kinds: S.hi.kinds }; refreshSheet('hi'); };
Actions['hi-cancel'] = () => { if (S.hi && S.hi.abort) S.hi.abort.abort(); };
Actions['hi-text'] = () => {
  const text = fieldVal(topSheet().el, 'text');
  if (!text.trim()) { S.hi.error = 'Bitte zuerst den Text einfügen.'; refreshSheet('hi'); return; }
  analyseShortcut(text);
};
Actions['hi-file'] = async (el, ev) => {
  if (ev.type !== 'change' || !el.files || !el.files[0]) return;
  const file = el.files[0];
  const abort = new AbortController();
  Object.assign(S.hi, { stage: 'reading', name: file.name, progress: 0, records: 0, abort, error: null });
  refreshSheet('hi');
  try {
    const res = await readHealthFile(file, {
      signal: abort.signal,
      onProgress: (p, n) => { if (S.hi && S.hi.stage === 'reading') { S.hi.progress = p; S.hi.records = n; refreshSheet('hi'); } }
    });
    if (!S.hi) return;
    Object.assign(S.hi, { stage: 'preview', data: res.data, bad: [], abort: null });
  } catch (e) {
    if (!S.hi) return;
    Object.assign(S.hi, { stage: 'pick', abort: null, error: e && e.name === 'AbortError' ? 'Abgebrochen.' : `Die Datei konnte nicht gelesen werden${e && e.message ? `: ${e.message}` : '.'}` });
  }
  refreshSheet('hi');
};
Actions['hi-apply'] = async () => {
  const plan = hiPlan();
  if (!plan.total) return;
  const dailyRecs = [];
  for (const [date, p] of plan.daily) {
    const next = { ...(S.daily.get(date) || { date }), ...p };
    dailyRecs.push(next);
  }
  if (dailyRecs.length) { await Storage.putMany('daily', dailyRecs); for (const d of dailyRecs) S.daily.set(d.date, d); }
  if (plan.glucose.length) { await Storage.putMany('glucose', plan.glucose); S.glucose = S.glucose.concat(plan.glucose).sort((a, b) => a.ts - b.ts); }
  if (plan.vitals.length) { await Storage.putMany('vitals', plan.vitals); S.vitals = S.vitals.concat(plan.vitals).sort((a, b) => a.ts - b.ts); }
  if (plan.weights.length) { S.bodyWeights = normWeightList(S.bodyWeights.concat(plan.weights)); await Storage.setMeta('bodyWeights', S.bodyWeights); }
  S.counts.glucose = S.glucose.length; S.counts.vitals = S.vitals.length; S.counts.daily = S.daily.size; S.counts.bodyWeights = S.bodyWeights.length;
  S.hi = null;
  closeAllSheets();
  render();
  toast(`${plural(plan.total, 'Wert', 'Werte')} aus Apple Health übernommen`, { type: 'success' });
};

/* ---------- Erklärungen ---------- */
Object.assign(INFO, {
  'med-streak': { title: 'Serie', text: ['Zählt die Tage in Folge, an denen alle geplanten Einnahmen abgehakt sind – rückwärts ab heute. Ein heute noch offener Tag unterbricht die Serie nicht; Tage ohne Plan werden übersprungen.', 'Nur eine Zählung deiner Haken – keine Bewertung.', 'Quelle: eigene Zählung von GlukoLog aus deinem Einnahme-Tagebuch; geplante Zeitpunkte nach dem Plan, der am jeweiligen Tag galt.'] },
  'bp-avg': { title: 'Blutdruck-Schnitte', text: ['Arithmetisches Mittel der systolischen und diastolischen Werte im Zeitraum, getrennt nach Uhrzeit der Messung: morgens 4–12 Uhr, abends ab 17 Uhr.', 'Messungen zwischen 12 und 17 Uhr zählen nur in „alle“.', 'Getrennte Morgen- und Abendwerte wie bei der Blutdruck-Selbstmessung üblich (Mancia G. et al., „2023 ESH Guidelines for the management of arterial hypertension“, J Hypertens 2023, Abschnitt Selbstmessung). Eingeordnet wird nur gegen ein Ziel, das du selbst eingetragen hast.'] }
});

