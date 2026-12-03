/* ==========================================================================
   GlukoLog · Trainingsplan, Übungs-Bibliothek, Geräte, Wochenziele
   (Mehr › Trainingsplan, Mehr › Übungen & Geräte)
   Alle Namen laufen durch html`` und werden maskiert – auch in aria-label.
   ========================================================================== */

import { html, icon, cls, uid, haptic, parseIntDe, plural, mondayOf, todayIso, clamp } from './utils.js';
import { Storage } from './storage.js';
import { S, Actions, render, Form, fieldVal, chipGroup, showFormError, closeSheetIf, pageHead, navRow } from './core.js';
import { openSheet, closeSheet, refreshSheet, topSheet, confirmDialog, toast, choice } from './ui.js';
import {
  CATEGORIES, CATEGORY_IDS, WEEKDAYS_SHORT, WEEKDAYS_LONG, STARTER_EXERCISES, splitWeekdays, weeklySetsByCategory, DEFAULT_VOLUME_TARGETS
} from './training-math.js';
import {
  Idx, putExercise, putMachine, putSplits, renumberSplits, splitById, saveVolumeTargets, exerciseName, machineName, unitOf
} from './training-state.js';

const unitText = (u) => (u === 'pin' ? 'Pin-Stufen' : 'kg');
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');

/* ======================================================================
   Übung auswählen (für Plan und Training)
   ====================================================================== */
const Pick = { onPick: null, q: '', title: 'Übung wählen' };

export function openExercisePicker(onPick, title = 'Übung wählen') {
  Pick.onPick = onPick;
  Pick.q = '';
  Pick.title = title;
  openSheet({
    id: 'ex-pick',
    title,
    body: () => {
      const q = norm(Pick.q);
      const list = S.exercises.filter((e) => !q || norm(e.name).includes(q) || norm(e.category).includes(q));
      const groups = CATEGORIES.map((c) => ({ c, items: list.filter((e) => e.category === c.id).sort((a, b) => a.name.localeCompare(b.name, 'de')) })).filter((g) => g.items.length);
      return html`
        <div class="search-box"><input class="input" type="search" name="exq" placeholder="Übung suchen" aria-label="Übung suchen" autocomplete="off" data-input="ex-q" value="${Pick.q}"></div>
        <button type="button" class="btn block" data-act="ex-new-from-pick">${icon('plus')}<span>${Pick.q ? `„${Pick.q.slice(0, 30)}“ neu anlegen` : 'Neue Übung anlegen'}</span></button>
        ${groups.length ? groups.map((g) => html`<div class="section-label">${g.c.name}</div>
          <div class="list flat" data-key="pick-${g.c.id}">${g.items.map((e) => html`<button type="button" class="row" data-act="ex-picked" data-id="${e.id}"><span class="row-main"><span class="row-title">${e.name}</span><span class="row-sub">${Idx.machinesOf(e.id).map((m) => m.name).join(' · ')}</span></span>${icon('plus', 'chev')}</button>`)}</div>`)
          : html`<p class="muted">${S.exercises.length ? 'Keine Übung gefunden.' : 'Deine Bibliothek ist noch leer. Lege eine Übung an oder füge unter Mehr › Übungen & Geräte die Grundausstattung hinzu.'}</p>`}`;
    }
  });
}
Actions['ex-q'] = (el) => { Pick.q = el.value.slice(0, 60); refreshSheet('ex-pick'); };
Actions['ex-picked'] = (el) => {
  const fn = Pick.onPick;
  closeSheetIf('ex-pick');
  if (fn) fn(el.dataset.id);
};
Actions['ex-new-from-pick'] = () => openExerciseEditor(null, { name: Pick.q, fromPick: true });

/* ======================================================================
   Übung anlegen / bearbeiten
   ====================================================================== */
function openExerciseEditor(ex, { name = '', fromPick = false } = {}) {
  Form.values = { category: ex ? ex.category : 'Sonstiges', unit: 'pin' };
  openSheet({
    id: 'ex-edit',
    title: ex ? 'Übung bearbeiten' : 'Neue Übung',
    body: () => {
      const machines = ex ? Idx.machinesOf(ex.id) : [];
      return html`
        <div class="field"><label for="ex-name">Name</label><input class="input" id="ex-name" name="name" maxlength="80" autocomplete="off" value="${ex ? ex.name : name}"></div>
        <div class="field"><span class="field-label">Muskelgruppe</span>${chipGroup('category', Form.values.category, CATEGORIES.map((c) => ({ value: c.id, label: c.name })))}</div>
        ${ex ? html`
          <div class="section-label">Geräte</div>
          <div class="list flat" data-key="ex-machines">${machines.map((m) => html`<button type="button" class="row" data-act="mach-edit" data-id="${m.id}"><span class="row-main"><span class="row-title">${m.name}</span><span class="row-sub">${unitText(m.unit)}${m.setupNote ? ` · ${m.setupNote}` : ''}</span></span>${icon('chev', 'chev')}</button>`)}</div>
          <button type="button" class="btn block" data-act="mach-new" data-ex="${ex.id}">${icon('plus')}<span>Gerät hinzufügen</span></button>`
        : html`
          <div class="field-row">
            <div class="field"><label for="ex-mach">Gerät</label><input class="input" id="ex-mach" name="machine" maxlength="80" placeholder="Standard-Gerät"></div>
          </div>
          <div class="field"><span class="field-label">Einheit</span>${chipGroup('unit', Form.values.unit, [{ value: 'kg', label: 'kg' }, { value: 'pin', label: 'Pin-Stufen' }])}</div>`}
        <p class="error-text" data-error hidden></p>`;
    },
    foot: () => html`${ex ? html`<button type="button" class="btn" data-act="ex-delete" data-id="${ex.id}">${icon('trash')}<span>Löschen</span></button>` : html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button>`}
      <button type="button" class="btn primary" data-act="ex-save" data-id="${ex ? ex.id : ''}" data-from-pick="${fromPick ? '1' : ''}"><span>Sichern</span></button>`
  });
}

Actions['ex-save'] = async (el) => {
  const sheet = topSheet().el;
  const name = fieldVal(sheet, 'name').trim().slice(0, 80);
  if (!name) return showFormError('Bitte einen Namen eingeben.');
  const id = el.dataset.id;
  const old = id ? Idx.ex(id) : null;
  const dupe = S.exercises.find((e) => e.id !== id && norm(e.name) === norm(name));
  if (dupe) return showFormError(`„${dupe.name}“ gibt es schon.`);
  const category = CATEGORY_IDS.includes(Form.values.category) ? Form.values.category : 'Sonstiges';
  const ex = { ...(old || {}), id: old ? old.id : uid('ex'), name, category };
  await putExercise(ex);
  if (!old) {
    const mName = fieldVal(sheet, 'machine').trim().slice(0, 80) || 'Standard-Gerät';
    await putMachine({ id: uid('m'), exerciseId: ex.id, name: mName, setupNote: '', unit: Form.values.unit === 'kg' ? 'kg' : 'pin' });
  }
  closeSheet();
  if (!old && el.dataset.fromPick && Pick.onPick) {
    const fn = Pick.onPick;
    closeSheetIf('ex-pick');
    fn(ex.id);
  } else {
    refreshSheet('ex-pick');
    render();
  }
  toast(old ? 'Übung gesichert' : `„${name}“ angelegt`, { type: 'success' });
};

/** Vor dem Löschen: Namen und Einheit in alten Einheiten festhalten, damit der Verlauf lesbar bleibt. */
async function snapshotNames(predicate) {
  const changed = [];
  for (const sess of S.sessions) {
    let touched = false;
    for (const e of sess.entries) {
      if (!predicate(e)) continue;
      if (!e.exerciseName) { e.exerciseName = exerciseName(e.exerciseId, e); touched = true; }
      if (!e.machineName) { e.machineName = machineName(e.machineId, e); touched = true; }
      if (!e.unit) { e.unit = unitOf(e.machineId, e); touched = true; }
    }
    if (touched) changed.push(sess);
  }
  if (changed.length) await Storage.putMany('sessions', changed);
}

Actions['ex-delete'] = async (el) => {
  const ex = Idx.ex(el.dataset.id);
  if (!ex) return;
  const inPlan = S.splits.filter((s) => s.items.some((it) => it.exerciseId === ex.id));
  const ok = await confirmDialog({
    title: 'Übung löschen?',
    message: `„${ex.name}“ und ihre Geräte werden aus der Bibliothek entfernt${inPlan.length ? ` und aus ${plural(inPlan.length, 'Trainingstag', 'Trainingstagen')} genommen` : ''}. Gespeicherte Einheiten bleiben mit Namen erhalten.`,
    ok: 'Löschen', danger: true
  });
  if (!ok) return;
  await snapshotNames((e) => e.exerciseId === ex.id);
  const machIds = Idx.machinesOf(ex.id).map((m) => m.id);
  S.exercises = S.exercises.filter((e) => e.id !== ex.id);
  S.machines = S.machines.filter((m) => m.exerciseId !== ex.id);
  Idx.touch();
  await Storage.del('exercises', ex.id);
  await Storage.delMany('machines', machIds);
  for (const s of inPlan) s.items = s.items.filter((it) => it.exerciseId !== ex.id);
  if (inPlan.length) await putSplits(inPlan);
  closeSheet();
  render();
  toast('Übung gelöscht');
};

/* ---------- Geräte ---------- */
function openMachineEditor(m, exerciseId) {
  Form.values = { unit: m ? m.unit : 'pin' };
  const ex = Idx.ex(exerciseId);
  openSheet({
    id: 'mach-edit',
    title: m ? 'Gerät bearbeiten' : 'Neues Gerät',
    body: () => html`
      <p class="muted" style="margin-top:0">${ex ? ex.name : ''}</p>
      <div class="field"><label for="m-name">Name</label><input class="input" id="m-name" name="name" maxlength="80" autocomplete="off" value="${m ? m.name : ''}" placeholder="z. B. Kabelturm A"></div>
      <div class="field"><span class="field-label">Einheit</span>${chipGroup('unit', Form.values.unit, [{ value: 'kg', label: 'kg' }, { value: 'pin', label: 'Pin-Stufen' }])}</div>
      <div class="field"><label for="m-note">Einstell-Notiz (optional)</label><input class="input" id="m-note" name="note" maxlength="200" value="${m ? m.setupNote : ''}" placeholder="z. B. Sitz 4, Polster 2"></div>
      <p class="error-text" data-error hidden></p>`,
    foot: () => html`${m ? html`<button type="button" class="btn" data-act="mach-delete" data-id="${m.id}">${icon('trash')}<span>Löschen</span></button>` : html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button>`}
      <button type="button" class="btn primary" data-act="mach-save" data-id="${m ? m.id : ''}" data-ex="${exerciseId}"><span>Sichern</span></button>`
  });
}
export const openMachineEditorFor = openMachineEditor;
Actions['mach-new'] = (el) => openMachineEditor(null, el.dataset.ex);
Actions['mach-edit'] = (el) => { const m = Idx.mach(el.dataset.id); if (m) openMachineEditor(m, m.exerciseId); };
Actions['mach-save'] = async (el) => {
  const sheet = topSheet().el;
  const name = fieldVal(sheet, 'name').trim().slice(0, 80);
  if (!name) return showFormError('Bitte einen Namen eingeben.');
  const old = el.dataset.id ? Idx.mach(el.dataset.id) : null;
  const m = { ...(old || {}), id: old ? old.id : uid('m'), exerciseId: old ? old.exerciseId : el.dataset.ex, name, unit: Form.values.unit === 'kg' ? 'kg' : 'pin', setupNote: fieldVal(sheet, 'note').trim().slice(0, 200) };
  await putMachine(m);
  closeSheet();
  refreshSheet('ex-edit');
  render();
  toast('Gerät gesichert', { type: 'success' });
};
Actions['mach-delete'] = async (el) => {
  const m = Idx.mach(el.dataset.id);
  if (!m) return;
  if (Idx.machinesOf(m.exerciseId).length <= 1) { toast('Jede Übung braucht mindestens ein Gerät.'); return; }
  const ok = await confirmDialog({ title: 'Gerät löschen?', message: `„${m.name}“ wird entfernt. Gespeicherte Einheiten bleiben mit Namen erhalten.`, ok: 'Löschen', danger: true });
  if (!ok) return;
  await snapshotNames((e) => e.machineId === m.id);
  S.machines = S.machines.filter((x) => x.id !== m.id);
  Idx.touch();
  await Storage.del('machines', m.id);
  const changed = S.splits.filter((s) => s.items.some((it) => it.defaultMachineId === m.id));
  for (const s of changed) for (const it of s.items) if (it.defaultMachineId === m.id) it.defaultMachineId = '';
  if (changed.length) await putSplits(changed);
  closeSheet();
  refreshSheet('ex-edit');
  render();
  toast('Gerät gelöscht');
};

/* ======================================================================
   Bibliothek (Mehr › Übungen & Geräte)
   ====================================================================== */
export function viewLibrary() {
  const groups = CATEGORIES.map((c) => ({ c, items: S.exercises.filter((e) => e.category === c.id).sort((a, b) => a.name.localeCompare(b.name, 'de')) })).filter((g) => g.items.length);
  return html`
    ${pageHead('Übungen & Geräte', `${plural(S.exercises.length, 'Übung', 'Übungen')} · ${plural(S.machines.length, 'Gerät', 'Geräte')}`)}
    <div class="btn-row" data-key="lib-actions">
      <button type="button" class="btn primary" data-act="ex-new">${icon('plus')}<span>Neue Übung</span></button>
      ${S.exercises.length < 40 ? html`<button type="button" class="btn" data-act="lib-starter">${icon('list')}<span>Grundausstattung</span></button>` : ''}
    </div>
    ${groups.length ? groups.map((g) => html`
      <div class="section-label">${g.c.name}</div>
      <div class="list" data-key="lib-${g.c.id}">${g.items.map((e) => {
        const ms = Idx.machinesOf(e.id);
        return html`<button type="button" class="row" data-act="ex-edit" data-id="${e.id}"><span class="row-main"><span class="row-title">${e.name}</span><span class="row-sub">${ms.map((m) => `${m.name} (${m.unit === 'pin' ? 'Pin' : 'kg'})`).join(' · ')}</span></span>${icon('chev', 'chev')}</button>`;
      })}</div>`)
      : html`<div class="card empty" data-key="lib-empty">${icon('dumbbell')}<p>Noch keine Übungen. Lege eigene an, übernimm die Grundausstattung oder lade unter Mehr › Daten & Backup ein IRONLOG-Backup.</p></div>`}`;
}
Actions['ex-new'] = () => { Pick.onPick = null; openExerciseEditor(null); };
Actions['ex-edit'] = (el) => { const ex = Idx.ex(el.dataset.id); if (ex) openExerciseEditor(ex); };
Actions['lib-starter'] = async () => {
  const have = new Set(S.exercises.map((e) => norm(e.name)));
  const add = STARTER_EXERCISES.filter(([name]) => !have.has(norm(name)));
  if (!add.length) { toast('Die Grundausstattung ist schon vollständig da.'); return; }
  const ok = await confirmDialog({ title: 'Grundausstattung hinzufügen?', message: `${plural(add.length, 'Übung', 'Übungen')} mit je einem „Standard-Gerät“: ${add.map((a) => a[0]).join(', ')}. Du kannst alles umbenennen oder löschen.`, ok: 'Hinzufügen' });
  if (!ok) return;
  const exs = []; const ms = [];
  for (const [name, category, unit] of add) {
    const ex = { id: uid('ex'), name, category };
    exs.push(ex);
    ms.push({ id: uid('m'), exerciseId: ex.id, name: 'Standard-Gerät', setupNote: '', unit });
  }
  S.exercises.push(...exs);
  S.machines.push(...ms);
  Idx.touch();
  await Storage.putMany('exercises', exs);
  await Storage.putMany('machines', ms);
  render();
  toast(`${plural(exs.length, 'Übung', 'Übungen')} hinzugefügt`, { type: 'success' });
};

/* ======================================================================
   Trainingsplan (Mehr › Trainingsplan)
   ====================================================================== */
function weekMap() {
  const out = [];
  for (let wd = 1; wd <= 7; wd++) out.push(S.splits.find((s) => splitWeekdays(s).has(wd)) || null);
  return out;
}

function itemSub(it) {
  const m = it.defaultMachineId ? Idx.mach(it.defaultMachineId) : null;
  const parts = [plural(it.targetSets, 'Arbeitssatz', 'Arbeitssätze')];
  if (it.targetRepRange && !/^\d+\s*WS$/i.test(it.targetRepRange)) parts.push(`${it.targetRepRange} Wdh.`);
  if (m) parts.push(m.name);
  return parts.join(' · ');
}

export function viewPlan() {
  const wm = weekMap();
  const monday = mondayOf(todayIso());
  const weekSets = weeklySetsByCategory(S.sessions, S.exercises, monday);
  return html`
    ${pageHead('Trainingsplan', 'Wochentage, Übungen, Ziel-Sätze und Standardgerät')}
    <section class="card" data-key="plan-week" aria-labelledby="h-week">
      <h2 class="card-title" id="h-week">${icon('calendar')}<span class="grow">Deine Woche</span></h2>
      <div class="plan-week">${wm.map((s, i) => html`<div class="plan-week-row"><span class="plan-wd">${WEEKDAYS_SHORT[i]}</span><span class="${cls('plan-wd-name', !s && 'muted')}">${s ? (s.isRest ? `${s.name} (Pause)` : s.name) : 'frei'}</span></div>`)}</div>
    </section>
    ${S.splits.map((s, i) => splitCard(s, i))}
    <div class="btn-row" data-key="plan-add">
      <button type="button" class="btn primary" data-act="split-new">${icon('plus')}<span>Trainingstag</span></button>
      <button type="button" class="btn" data-act="split-new" data-rest="1">${icon('moon')}<span>Pausentag</span></button>
    </div>
    <div class="list" data-key="plan-more">
      ${navRow({ act: 'vol-targets', iconName: 'chart', title: 'Wochenziele', sub: `Arbeitssätze je Muskelgruppe · diese Woche ${Object.values(weekSets).reduce((a, b) => a + b, 0)} Sätze`, color: '#ff9500' })}
      ${navRow({ act: 'go-sub', data: { sub: 'library' }, iconName: 'dumbbell', title: 'Übungen & Geräte', sub: `${plural(S.exercises.length, 'Übung', 'Übungen')} · ${plural(S.machines.length, 'Gerät', 'Geräte')}`, color: '#34c759' })}
    </div>`;
}

function splitCard(s, i) {
  const wds = splitWeekdays(s);
  return html`
    <section class="${cls('card plan-split', s.isRest && 'is-rest')}" data-key="split-${s.id}" aria-label="${s.name}">
      <div class="plan-split-head">
        <button type="button" class="plan-split-name" data-act="split-rename" data-id="${s.id}" aria-label="${s.name} umbenennen">${s.isRest ? icon('moon') : icon('dumbbell')}<span>${s.name}</span></button>
        <button type="button" class="icon-btn" data-act="split-menu" data-id="${s.id}" aria-label="Aktionen für ${s.name}">${icon('more')}</button>
      </div>
      <div class="wd-chips" role="group" aria-label="Wochentage für ${s.name}">
        ${WEEKDAYS_SHORT.map((wd, k) => html`<button type="button" class="wd-chip" data-act="split-wd" data-id="${s.id}" data-wd="${k + 1}" aria-pressed="${String(wds.has(k + 1))}" aria-label="${WEEKDAYS_LONG[k]}">${wd}</button>`)}
      </div>
      ${s.isRest ? html`<p class="small muted">Pausentag – im Training-Tab kannst du ihn abhaken oder trotzdem Übungen eintragen.</p>` : html`
        <ol class="plan-items" data-drag-list="plan-item-move" data-split="${s.id}">
          ${s.items.map((it, k) => html`<li class="plan-item" data-key="${s.id}-${k}-${it.exerciseId}" data-idx="${k}">
            <span class="drag-handle" data-drag-handle aria-hidden="true">${icon('grip')}</span>
            <button type="button" class="plan-item-main" data-act="plan-item" data-split="${s.id}" data-idx="${k}">
              <span class="row-title">${exerciseName(it.exerciseId, it)}</span><span class="row-sub">${itemSub(it)}</span>
            </button>
          </li>`)}
        </ol>
        ${s.items.length ? '' : html`<p class="small muted">Noch keine Übungen.</p>`}
        <button type="button" class="btn block" data-act="plan-add-ex" data-split="${s.id}">${icon('plus')}<span>Übung hinzufügen</span></button>`}
      <span class="sr-only">Position ${i + 1} von ${S.splits.length}</span>
    </section>`;
}

Actions['split-new'] = (el) => openSplitName(null, Boolean(el.dataset.rest));
Actions['split-rename'] = (el) => { const s = splitById(el.dataset.id); if (s) openSplitName(s); };
function openSplitName(s, rest = false) {
  openSheet({
    id: 'split-name',
    title: s ? 'Tag umbenennen' : rest ? 'Neuer Pausentag' : 'Neuer Trainingstag',
    body: () => html`<div class="field"><label for="sp-name">Name</label><input class="input" id="sp-name" name="name" maxlength="60" value="${s ? s.name : rest ? 'Pause' : ''}" placeholder="z. B. Push, Ganzkörper A"></div>
      <p class="hint">Die Wochentage wählst du danach direkt am Tag.</p><p class="error-text" data-error hidden></p>`,
    foot: () => html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button><button type="button" class="btn primary" data-act="split-name-save" data-id="${s ? s.id : ''}" data-rest="${rest ? '1' : ''}"><span>Sichern</span></button>`
  });
}
Actions['split-name-save'] = async (el) => {
  const name = fieldVal(topSheet().el, 'name').trim().slice(0, 60);
  if (!name) return showFormError('Bitte einen Namen eingeben.');
  const old = el.dataset.id ? splitById(el.dataset.id) : null;
  if (old) {
    materializeWeekdays();
    old.name = name;
    await putSplits(S.splits);
  } else {
    materializeWeekdays();
    const s = { id: uid('day'), order: S.splits.length + 1, name, isRest: Boolean(el.dataset.rest), items: [], weekdays: [] };
    S.splits.push(s);
    await putSplits(S.splits);
  }
  closeSheet();
  render();
};

/** Wochentage, die bisher nur aus den Namen kamen, fest übernehmen – damit eine Änderung nichts verschiebt. */
function materializeWeekdays() {
  for (const s of S.splits) if (!Array.isArray(s.weekdays)) s.weekdays = Array.from(splitWeekdays(s)).sort();
}

Actions['split-wd'] = async (el) => {
  const s = splitById(el.dataset.id);
  if (!s) return;
  const wd = Number(el.dataset.wd);
  materializeWeekdays();
  const had = s.weekdays.includes(wd);
  if (had) s.weekdays = s.weekdays.filter((d) => d !== wd);
  else {
    for (const o of S.splits) if (o !== s) o.weekdays = o.weekdays.filter((d) => d !== wd); // ein Wochentag gehört zu genau einem Tag
    s.weekdays = s.weekdays.concat(wd).sort();
  }
  haptic();
  await putSplits(S.splits);
  render();
};

Actions['split-menu'] = async (el) => {
  const s = splitById(el.dataset.id);
  if (!s) return;
  const i = S.splits.indexOf(s);
  const v = await choice({
    title: s.name,
    options: [
      ...(i > 0 ? [{ value: 'up', label: 'Nach oben' }] : []),
      ...(i < S.splits.length - 1 ? [{ value: 'down', label: 'Nach unten' }] : []),
      { value: 'rest', label: s.isRest ? 'Zum Trainingstag machen' : 'Zum Pausentag machen' },
      { value: 'copy', label: 'Kopieren' },
      { value: 'delete', label: 'Löschen', kind: 'danger' }
    ]
  });
  if (!v) return;
  if (v === 'up' || v === 'down') {
    const j = v === 'up' ? i - 1 : i + 1;
    [S.splits[i], S.splits[j]] = [S.splits[j], S.splits[i]];
    await renumberSplits();
  } else if (v === 'rest') {
    if (!s.isRest && s.items.length && !(await confirmDialog({ title: 'Zum Pausentag machen?', message: `Die ${plural(s.items.length, 'Übung', 'Übungen')} dieses Tages werden aus dem Plan genommen.`, ok: 'Ja' }))) return;
    s.isRest = !s.isRest;
    if (s.isRest) s.items = [];
    await putSplits([s]);
  } else if (v === 'copy') {
    materializeWeekdays();
    const c = { ...JSON.parse(JSON.stringify(s)), id: uid('day'), name: `${s.name} (Kopie)`.slice(0, 60), weekdays: [], order: S.splits.length + 1 };
    S.splits.push(c);
    await putSplits([c]);
  } else if (v === 'delete') {
    if (!(await confirmDialog({ title: 'Tag löschen?', message: `„${s.name}“ wird aus dem Plan entfernt. Gespeicherte Einheiten bleiben erhalten.`, ok: 'Löschen', danger: true }))) return;
    S.splits = S.splits.filter((x) => x.id !== s.id);
    await Storage.del('splits', s.id);
    await renumberSplits();
  }
  render();
};

Actions['plan-add-ex'] = (el) => {
  const s = splitById(el.dataset.split);
  if (!s) return;
  openExercisePicker(async (exId) => {
    const m = Idx.machinesOf(exId)[0];
    s.items.push({ exerciseId: exId, labelOverride: '', targetSets: 2, targetRepRange: '8–12', defaultMachineId: m ? m.id : '' });
    await putSplits([s]);
    render();
    toast(`${exerciseName(exId)} hinzugefügt`);
  }, `Übung für ${s.name}`);
};

Actions['plan-item'] = (el) => {
  const s = splitById(el.dataset.split);
  const k = Number(el.dataset.idx);
  const it = s && s.items[k];
  if (!it) return;
  const machines = Idx.machinesOf(it.exerciseId);
  openSheet({
    id: 'plan-item',
    title: exerciseName(it.exerciseId, it),
    body: () => html`
      <div class="field-row">
        <div class="field"><label for="pi-sets">Ziel-Arbeitssätze</label><input class="input" id="pi-sets" name="sets" inputmode="numeric" value="${it.targetSets}"></div>
        <div class="field"><label for="pi-reps">Wiederholungen</label><input class="input" id="pi-reps" name="reps" maxlength="20" value="${/^\d+\s*WS$/i.test(it.targetRepRange) ? '' : it.targetRepRange}" placeholder="z. B. 8–12"></div>
      </div>
      <div class="field"><label for="pi-m">Standardgerät</label>
        <select class="input" id="pi-m" name="machine">${machines.map((m) => html`<option value="${m.id}" ${m.id === it.defaultMachineId ? 'selected' : ''}>${m.name} (${m.unit === 'pin' ? 'Pin' : 'kg'})</option>`)}</select></div>
      <div class="btn-row">
        ${k > 0 ? html`<button type="button" class="btn" data-act="plan-item-shift" data-split="${s.id}" data-idx="${k}" data-dir="-1">${icon('up')}<span>Nach oben</span></button>` : ''}
        ${k < s.items.length - 1 ? html`<button type="button" class="btn" data-act="plan-item-shift" data-split="${s.id}" data-idx="${k}" data-dir="1">${icon('down')}<span>Nach unten</span></button>` : ''}
      </div>
      <p class="error-text" data-error hidden></p>`,
    foot: () => html`<button type="button" class="btn" data-act="plan-item-remove" data-split="${s.id}" data-idx="${k}">${icon('trash')}<span>Entfernen</span></button>
      <button type="button" class="btn primary" data-act="plan-item-save" data-split="${s.id}" data-idx="${k}"><span>Sichern</span></button>`
  });
};
Actions['plan-item-save'] = async (el) => {
  const s = splitById(el.dataset.split);
  const it = s && s.items[Number(el.dataset.idx)];
  if (!it) return;
  const sheet = topSheet().el;
  const sets = parseIntDe(fieldVal(sheet, 'sets'));
  if (sets === null || sets < 1 || sets > 20) return showFormError('Bitte 1 bis 20 Arbeitssätze eingeben.');
  it.targetSets = sets;
  it.targetRepRange = fieldVal(sheet, 'reps').trim().slice(0, 20) || `${sets} WS`;
  it.defaultMachineId = fieldVal(sheet, 'machine') || it.defaultMachineId;
  await putSplits([s]);
  closeSheet();
  render();
};
Actions['plan-item-remove'] = async (el) => {
  const s = splitById(el.dataset.split);
  const k = Number(el.dataset.idx);
  if (!s || !s.items[k]) return;
  const [removed] = s.items.splice(k, 1);
  await putSplits([s]);
  closeSheet();
  render();
  PlanUndo.last = { splitId: s.id, k, item: removed };
  toast(`${exerciseName(removed.exerciseId, removed)} entfernt`, { action: { label: 'Rückgängig', act: 'plan-item-undo' } });
};
const PlanUndo = { last: null };
Actions['plan-item-undo'] = async () => {
  const u = PlanUndo.last;
  PlanUndo.last = null;
  const s = u && splitById(u.splitId);
  if (!s) return;
  s.items.splice(Math.min(u.k, s.items.length), 0, u.item);
  await putSplits([s]);
  render();
};
Actions['plan-item-shift'] = async (el) => {
  const s = splitById(el.dataset.split);
  const k = Number(el.dataset.idx);
  const j = k + Number(el.dataset.dir);
  if (!s || j < 0 || j >= s.items.length) return;
  [s.items[k], s.items[j]] = [s.items[j], s.items[k]];
  await putSplits([s]);
  closeSheet();
  render();
};
/** Ziehen-und-Ablegen: neue Reihenfolge der Positionen (alte Indizes). */
Actions['plan-item-move'] = async (listEl, order) => {
  const s = splitById(listEl.dataset.split);
  if (!s || order.length !== s.items.length) return;
  s.items = order.map((k) => s.items[k]);
  await putSplits([s]);
  render();
};

/* ---------- Wochenziele ---------- */
Actions['vol-targets'] = () => {
  const weekSets = weeklySetsByCategory(S.sessions, S.exercises, mondayOf(todayIso()));
  openSheet({
    id: 'vol-targets',
    title: 'Wochenziele',
    body: () => html`<p class="muted" style="margin-top:0">Arbeitssätze je Muskelgruppe und Woche – dein eigenes Ziel. Die Heatmap in der Statistik vergleicht damit.</p>
      <div class="vol-grid">${CATEGORIES.map((c) => html`<label class="vol-row" for="vt-${c.id}"><span>${c.name}<span class="small muted"> · diese Woche ${weekSets[c.id]}</span></span>
        <input class="input num" id="vt-${c.id}" name="vt-${c.id}" inputmode="numeric" value="${S.volumeTargets[c.id]}" aria-label="Wochenziel ${c.name}"></label>`)}</div>
      <button type="button" class="link" data-act="vol-reset">Vorgaben wiederherstellen</button>
      <p class="error-text" data-error hidden></p>`,
    foot: () => html`<button type="button" class="btn" data-act="sheet-close"><span>Abbrechen</span></button><button type="button" class="btn primary" data-act="vol-save"><span>Sichern</span></button>`
  });
};
Actions['vol-reset'] = () => {
  const sheet = topSheet().el;
  for (const c of CATEGORIES) { const inp = sheet.querySelector(`[name="vt-${c.id}"]`); if (inp) inp.value = String(DEFAULT_VOLUME_TARGETS[c.id]); }
};
Actions['vol-save'] = async () => {
  const sheet = topSheet().el;
  const next = {};
  for (const c of CATEGORIES) {
    const v = parseIntDe(fieldVal(sheet, `vt-${c.id}`));
    if (v === null || v < 0 || v > 60) return showFormError(`${c.name}: bitte 0 bis 60 eingeben.`);
    next[c.id] = clamp(v, 0, 60);
  }
  S.volumeTargets = next;
  await saveVolumeTargets();
  closeSheet();
  render();
  toast('Wochenziele gesichert', { type: 'success' });
};

/* ======================================================================
   Ziehen zum Sortieren (Griff links an der Zeile)
   ====================================================================== */
let drag = null;
function onDragStart(ev) {
  const handle = ev.target.closest('[data-drag-handle]');
  if (!handle) return;
  const item = handle.closest('[data-idx]');
  const list = handle.closest('[data-drag-list]');
  if (!item || !list) return;
  ev.preventDefault();
  drag = { item, list, startY: ev.clientY, pointerId: ev.pointerId };
  item.classList.add('dragging');
  try { handle.setPointerCapture(ev.pointerId); } catch (_) { /* egal */ }
}
function onDragMove(ev) {
  if (!drag || ev.pointerId !== drag.pointerId) return;
  ev.preventDefault();
  const siblings = Array.from(drag.list.children).filter((c) => c !== drag.item && c.matches('[data-idx]'));
  const before = siblings.find((c) => { const r = c.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
  if (before) { if (before !== drag.item.nextSibling) drag.list.insertBefore(drag.item, before); } else if (drag.list.lastElementChild !== drag.item) drag.list.append(drag.item);
}
function onDragEnd(ev) {
  if (!drag || ev.pointerId !== drag.pointerId) return;
  const { item, list } = drag;
  drag = null;
  item.classList.remove('dragging');
  const order = Array.from(list.querySelectorAll('[data-idx]')).map((c) => Number(c.dataset.idx));
  if (order.some((v, i) => v !== i)) {
    haptic();
    const fn = Actions[list.dataset.dragList];
    if (fn) Promise.resolve(fn(list, order)).catch((e) => console.error(e));
  }
}
export function initDragSort() {
  document.addEventListener('pointerdown', onDragStart);
  document.addEventListener('pointermove', onDragMove, { passive: false });
  document.addEventListener('pointerup', onDragEnd);
  document.addEventListener('pointercancel', onDragEnd);
}
