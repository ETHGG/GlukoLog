/* ==========================================================================
   GlukoLog · Oberflächen-Bausteine: Bottom-Sheets, Meldungen, Rückfragen,
   Teilen/Download. Alles über html`` (maskiert) und patch() (Fokus bleibt).
   ========================================================================== */

import { html, raw, icon, patch, esc, prefersReducedMotion, haptic } from './utils.js';

/* ---------- Bottom-Sheets ---------- */
const sheets = [];   // Stapel: { id, el, scrim, opts, resolve }

/** Öffnet ein Sheet. opts: { id, title (Text oder () => Text), body: () => html, foot: () => html, onClose, label } */
export function openSheet(opts) {
  const host = document.getElementById('sheets');
  const scrim = document.createElement('div');
  scrim.className = 'sheet-scrim';
  scrim.dataset.act = 'sheet-close';
  const el = document.createElement('section');
  el.className = 'sheet';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', (typeof opts.title === 'function' ? opts.title() : opts.title) || 'Dialog');
  el.dataset.sheet = opts.id || 'sheet';
  el.innerHTML = '<div class="sheet-grip" data-drag></div><div class="sheet-head" data-drag></div><div class="sheet-body"></div><div class="sheet-foot" hidden></div>';
  host.append(scrim, el);
  const entry = { id: opts.id, el, scrim, opts, prevFocus: document.activeElement };
  sheets.push(entry);
  renderSheet(entry);
  attachDrag(entry);
  requestAnimationFrame(() => {
    if (!sheets.includes(entry)) return;   // schon wieder geschlossen (z. B. sehr schnelle Antwort): kein Geister-Blatt
    scrim.classList.add('open');
    el.classList.add('open');
    const first = el.querySelector('[autofocus]');
    if (first) setTimeout(() => first.focus({ preventScroll: true }), prefersReducedMotion() ? 0 : 320);
    else el.querySelector('.sheet-close')?.focus({ preventScroll: true });
  });
  document.documentElement.style.overflow = 'hidden';
  return entry;
}

function renderSheet(entry) {
  const { el, opts } = entry;
  patch(el.querySelector('.sheet-head'), html`
    <h2 class="sheet-title">${(typeof opts.title === 'function' ? opts.title() : opts.title) || ''}</h2>
    <button type="button" class="icon-btn sheet-close" data-act="sheet-close" aria-label="Schließen">${icon('close')}</button>`);
  patch(el.querySelector('.sheet-body'), opts.body ? opts.body() : '');
  const foot = el.querySelector('.sheet-foot');
  const f = opts.foot ? opts.foot() : null;
  foot.hidden = !f;
  patch(foot, f || '');
}

/** Oberstes (oder benanntes) Sheet neu zeichnen – Eingabefelder und Fokus bleiben erhalten. */
export function refreshSheet(id = null) {
  const entry = id ? sheets.find((s) => s.id === id) : sheets[sheets.length - 1];
  if (entry) renderSheet(entry);
}

export const topSheet = () => sheets[sheets.length - 1] || null;
export const sheetOpen = (id) => sheets.some((s) => s.id === id);

export function closeSheet(entry = topSheet(), reason = 'close') {
  if (!entry) return;
  const i = sheets.indexOf(entry);
  if (i < 0) return;
  sheets.splice(i, 1);
  entry.el.classList.remove('open');
  entry.scrim.classList.remove('open');
  const done = () => { entry.el.remove(); entry.scrim.remove(); };
  if (prefersReducedMotion()) done(); else setTimeout(done, 360);
  if (!sheets.length) document.documentElement.style.overflow = '';
  try { if (typeof entry.opts.onClose === 'function') entry.opts.onClose(reason); } catch (e) { console.error(e); }
  if (entry.prevFocus && entry.prevFocus.isConnected) entry.prevFocus.focus?.({ preventScroll: true });
}

export function closeAllSheets() { while (sheets.length) closeSheet(topSheet(), 'all'); }

/** Wisch-zum-Schließen über Griff und Kopfzeile. */
function attachDrag(entry) {
  const { el } = entry;
  let startY = null;
  let dy = 0;
  const onDown = (e) => {
    if (!e.target.closest('[data-drag]') || e.target.closest('button')) return;
    startY = e.clientY; dy = 0;
    el.style.transition = 'none';
    el.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e) => {
    if (startY === null) return;
    dy = Math.max(0, e.clientY - startY);
    el.style.transform = `translateY(${dy}px)`;
  };
  const onUp = () => {
    if (startY === null) return;
    startY = null;
    el.style.transition = '';
    el.style.transform = '';
    if (dy > 90) closeSheet(entry, 'swipe');
  };
  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onUp);
}

/* ---------- Rückfragen ---------- */
/**
 * Auswahl-Dialog. options: [{ value, label, kind: 'primary'|'danger'|'soft' }]. Liefert value oder null (abgebrochen).
 */
export function choice({ title, message = '', body = null, options }) {
  return new Promise((resolve) => {
    let picked = null;
    const entry = openSheet({
      id: 'choice',
      title,
      body: () => html`${message ? html`<p class="muted" style="margin-top:0">${message}</p>` : ''}${body || ''}`,
      foot: () => html`${options.map((o) => html`<button type="button" class="btn ${o.kind === 'primary' ? 'primary' : o.kind === 'danger' ? 'danger' : ''}" data-choice="${o.value}"><span>${o.label}</span></button>`)}`,
      onClose: () => resolve(picked)
    });
    entry.el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-choice]');
      if (!b) return;
      picked = b.dataset.choice;
      closeSheet(entry, 'choice');
    });
  });
}

export async function confirmDialog({ title, message, ok = 'OK', cancel = 'Abbrechen', danger = false }) {
  const v = await choice({ title, message, options: [{ value: 'cancel', label: cancel }, { value: 'ok', label: ok, kind: danger ? 'danger' : 'primary' }] });
  return v === 'ok';
}

/* ---------- Meldungen ---------- */
/** Kurze Meldung oben. opts: { action: { label, act }, duration } – Text wird maskiert. */
export function toast(msg, opts = {}) {
  const wrap = document.getElementById('toasts');
  if (!wrap) return;
  const el = document.createElement('div');
  el.className = 'toast glass';
  el.innerHTML = String(html`<span class="toast-msg">${msg}</span>${opts.action ? html`<button type="button" class="btn primary" data-act="${opts.action.act}">${opts.action.label}</button>` : ''}`);
  wrap.append(el);
  if (opts.type === 'success') haptic('success');
  requestAnimationFrame(() => el.classList.add('show'));
  const ms = opts.duration || (opts.action ? 12000 : 3200);
  const hide = () => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); };
  if (ms !== Infinity) setTimeout(hide, ms);
  el.addEventListener('click', (e) => { if (e.target.closest('button')) hide(); });
  return hide;
}

/* ---------- Dateien teilen / herunterladen ----------
   iPhone: navigator.share DIREKT im Tipp (Datei vorher erzeugt). Abbrechen ist kein Fehler. */
export function makeFile(content, filename, type) {
  try { return new File([content], filename, { type }); } catch (_) { return null; }
}
export const canShareFile = (file) => {
  try { return Boolean(file && navigator.canShare && navigator.share && navigator.canShare({ files: [file] })); } catch (_) { return false; }
};

/** → 'shared' | 'cancelled' | 'failed' */
export async function shareFile(file, title = '') {
  try {
    await navigator.share({ files: [file], title });
    return 'shared';
  } catch (e) {
    if (e && e.name === 'AbortError') return 'cancelled';
    console.warn('[GlukoLog] Teilen fehlgeschlagen:', e);
    return 'failed';
  }
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export function readFileText(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(r.error || new Error('Datei nicht lesbar'));
    r.readAsText(file);
  });
}

/* ---------- Kleine Darstellungshilfen ---------- */
export const infoButton = (key, label = 'Erklärung') => html`<button type="button" class="info-btn" data-act="info" data-key-info="${key}" aria-label="${label}">${icon('info')}</button>`;

export function switchHtml({ act, checked, label, data = {} }) {
  const attrs = Object.entries(data).map(([k, v]) => ` data-${esc(k)}="${esc(v)}"`).join('');
  return raw(`<span class="switch"><input type="checkbox" role="switch" data-act="${esc(act)}"${attrs}${checked ? ' checked' : ''} aria-label="${esc(label)}"><span class="track"></span><span class="thumb"></span></span>`);
}
