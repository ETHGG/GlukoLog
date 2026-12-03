/* ==========================================================================
   GlukoLog · Barcode-Scanner (ZXing lokal) und Open Food Facts
   · Die Kamera startet erst auf Tipp und geht IMMER aus: nach dem ersten Treffer, beim
     Schließen (Knopf, Wischen, Hintergrund) und wenn die App in den Hintergrund geht.
   · Erkennung: BarcodeDetector, wo vorhanden, sonst ZXing aus vendor/ (Offline-Cache, kein CDN).
   · iPhone Pro: Wenn Safari die „Dual-Weitwinkel“/„Triple“-Kamera anbietet, wird sie genommen –
     sie wechselt nah dran selbst auf Makro. Dauer-Autofokus und leichter Zoom, wo möglich.
   · Open Food Facts nur auf Tipp (Barcode oder „Online suchen“); gesendet wird nur die Nummer
     bzw. der Suchtext. Antworten werden wie jeder fremde Text maskiert angezeigt.
   ========================================================================== */

import { html, icon, haptic } from './utils.js';
import { openSheet, closeSheet, topSheet } from './ui.js';
import { offToPrefill } from './nutrition.js';

const ZXING_SRC = 'vendor/zxing-browser.min.js';
export const OFF_HOST = 'https://world.openfoodfacts.org';
const OFF_FIELDS = 'code,product_name,product_name_de,generic_name,brands,nutriments,serving_quantity,serving_size,product_quantity';
const OFF_TIMEOUT_MS = 9000;
export const OFF_NOTICE = 'Dabei wird nur der Suchtext bzw. die Barcode-Nummer an Open Food Facts gesendet – sonst nichts.';

let zxingPromise = null;
function loadZxing() {
  if (window.ZXingBrowser) return Promise.resolve(window.ZXingBrowser);
  if (!zxingPromise) {
    zxingPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = ZXING_SRC;
      s.async = true;
      s.onload = () => (window.ZXingBrowser ? resolve(window.ZXingBrowser) : reject(new Error('ZXing nicht geladen')));
      s.onerror = () => reject(new Error('ZXing nicht erreichbar'));
      document.head.appendChild(s);
    }).catch((e) => { zxingPromise = null; throw e; });
  }
  return zxingPromise;
}

/* ---------- Open Food Facts ---------- */
async function fetchJson(url, outerSignal, ms = OFF_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  const onOuter = () => ctrl.abort();
  if (outerSignal) { if (outerSignal.aborted) ctrl.abort(); else outerSignal.addEventListener('abort', onOuter, { once: true }); }
  try {
    const res = await fetch(url, { signal: ctrl.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
    return { status: res.status, ok: res.ok, data: res.ok ? await res.json() : null };
  } finally {
    clearTimeout(timer);
    if (outerSignal) outerSignal.removeEventListener('abort', onOuter);
  }
}

/** Produkt per Barcode. → { ok, prefill } | { ok: false, reason } */
export async function fetchProduct(code, signal) {
  if (!navigator.onLine) return { ok: false, reason: 'Keine Internetverbindung – bitte die Werte von der Verpackung eintragen.' };
  try {
    const r = await fetchJson(`${OFF_HOST}/api/v2/product/${encodeURIComponent(code)}.json?fields=${OFF_FIELDS}&lc=de`, signal);
    if (r.status === 404 || (r.ok && (!r.data || r.data.status === 0 || !r.data.product))) return { ok: false, reason: 'Open Food Facts kennt diesen Barcode nicht – bitte die Werte von der Verpackung eintragen.' };
    if (!r.ok) return { ok: false, reason: 'Open Food Facts ist gerade nicht erreichbar – bitte die Werte von der Verpackung eintragen.' };
    return { ok: true, prefill: offToPrefill(r.data.product, code) };
  } catch (e) {
    if (signal && signal.aborted) return { ok: false, reason: 'abgebrochen', aborted: true };
    return { ok: false, reason: e && e.name === 'AbortError' ? 'Open Food Facts antwortet nicht – bitte die Werte von der Verpackung eintragen.' : 'Open Food Facts ist gerade nicht erreichbar – bitte die Werte von der Verpackung eintragen.' };
  }
}

/** Textsuche. Treffer ohne Namen oder ohne kcal fallen weg. Wirft bei Fehlern. */
export async function searchProducts(query, signal) {
  if (!navigator.onLine) throw new Error('offline');
  const url = `${OFF_HOST}/cgi/search.pl?search_terms=${encodeURIComponent(query)}&search_simple=1&action=process&json=1&page_size=15&lc=de&fields=${OFF_FIELDS}`;
  const r = await fetchJson(url, signal, 12000);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const list = Array.isArray(r.data && r.data.products) ? r.data.products : [];
  const seen = new Set();
  const out = [];
  for (const p of list) {
    const pre = offToPrefill(p, p.code);
    if (!pre.name || !(pre.per100.kcal > 0)) continue;
    const key = pre.barcode || `${pre.name}|${pre.brand}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(pre);
  }
  return out;
}

/* ---------- Kamera ---------- */
const stopStream = (s) => { if (s) for (const t of s.getTracks()) { try { t.stop(); } catch (_) { /* egal */ } } };
const isIos = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** Aktiver Scanner (höchstens einer); für Tests und den Lebenszyklus sichtbar. */
export const ScanState = { active: false, stop: null };

/**
 * Öffnet den Scanner. onCode(code) erhält die erste erkannte bzw. eingetippte Nummer
 * (Kamera ist dann schon aus, Sheet geschlossen).
 */
export function openScanner(onCode) {
  let stream = null;
  let stopped = false;
  const timers = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; };
  const stop = () => {
    stopped = true;
    for (const t of timers) clearTimeout(t);
    timers.clear();
    stopStream(stream);
    stream = null;
    const v = entry.el.querySelector('video');
    if (v) { try { v.pause(); } catch (_) { /* egal */ } v.srcObject = null; }
    ScanState.active = false;
    ScanState.stop = null;
    document.removeEventListener('visibilitychange', onHide);
  };
  const onHide = () => { if (document.hidden) closeSheet(entry, 'hidden'); };

  const entry = openSheet({
    id: 'scanner',
    title: 'Barcode scannen',
    body: () => html`
      <div class="scan">
        <div class="scan-view">
          <video class="scan-video" playsinline muted autoplay aria-hidden="true"></video>
          <span class="scan-frame" aria-hidden="true"></span>
          <button type="button" class="scan-torch icon-btn" aria-pressed="false" aria-label="Licht einschalten" hidden>${icon('sparkle')}</button>
          <p class="scan-status" role="status">Kamera wird gestartet …</p>
        </div>
        <p class="hint">Strichcode in den Rahmen halten, etwa 15–25 cm Abstand. Bilder werden nicht gespeichert.</p>
        <div class="field"><label for="scan-manual">Oder Nummer eintippen</label>
          <div class="input-row"><input class="input" id="scan-manual" name="code" inputmode="numeric" autocomplete="off" maxlength="20" enterkeyhint="search">
          <button type="button" class="btn" data-act="scan-manual"><span>Suchen</span></button></div></div>
        <p class="hint">${OFF_NOTICE}</p>
      </div>`,
    onClose: () => stop()
  });
  ScanState.active = true;
  ScanState.stop = stop;
  document.addEventListener('visibilitychange', onHide);

  const el = entry.el;
  const video = el.querySelector('video');
  const status = el.querySelector('.scan-status');
  const setStatus = (t) => { status.textContent = t; status.hidden = !t; };
  const found = (code) => {
    if (stopped) return;
    stop();
    haptic('success');
    closeSheet(entry, 'found');
    onCode(String(code));
  };
  entry.found = found;

  (async () => {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      setStatus('Kamera wird hier nicht unterstützt – bitte die Nummer eintippen.');
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      if (stopped) { stopStream(stream); stream = null; return; }
      if (isIos() && navigator.mediaDevices.enumerateDevices) {
        try {
          const cams = (await navigator.mediaDevices.enumerateDevices()).filter((x) => x.kind === 'videoinput');
          const cur = stream.getVideoTracks()[0];
          const curId = cur && cur.getSettings ? cur.getSettings().deviceId : '';
          const macro = cams.find((x) => /dual[\s-]*wi?de|dual[\s-]*weit|triple|dreifach/i.test(x.label || ''));
          if (macro && macro.deviceId && macro.deviceId !== curId && !stopped) {
            const next = await navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: macro.deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
            stopStream(stream);
            if (stopped) { stopStream(next); stream = null; return; }
            stream = next;
          }
        } catch (_) { /* bei der ersten Kamera bleiben */ }
      }
    } catch (err) {
      const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      setStatus(denied
        ? (isIos() ? 'Kamera nicht erlaubt. In den iPhone-Einstellungen unter „Safari › Kamera“ erlauben – oder die Nummer eintippen.' : 'Kein Kamerazugriff erlaubt – bitte die Nummer eintippen.')
        : 'Kamera nicht verfügbar – bitte die Nummer eintippen.');
      return;
    }
    if (stopped) { stopStream(stream); stream = null; return; }
    video.srcObject = stream;
    const track = stream.getVideoTracks()[0];
    try {
      const caps = track && typeof track.getCapabilities === 'function' ? track.getCapabilities() : null;
      const tune = {};
      if (caps && Array.isArray(caps.focusMode) && caps.focusMode.includes('continuous')) tune.focusMode = 'continuous';
      if (caps && caps.zoom && Number(caps.zoom.max) >= 1.5 && Number(caps.zoom.min) <= 1) tune.zoom = Math.min(2, Number(caps.zoom.max));
      if (Object.keys(tune).length) track.applyConstraints({ advanced: [tune] }).catch(() => {});
      const torch = el.querySelector('.scan-torch');
      if (caps && caps.torch && torch) {
        torch.hidden = false;
        let on = false;
        torch.addEventListener('click', async () => {
          try {
            await track.applyConstraints({ advanced: [{ torch: !on }] });
            on = !on;
            torch.setAttribute('aria-pressed', String(on));
            torch.setAttribute('aria-label', on ? 'Licht ausschalten' : 'Licht einschalten');
          } catch (_) { torch.hidden = true; }
        });
      }
    } catch (_) { /* ohne Feineinstellung weiter */ }
    try { await video.play(); } catch (_) { /* autoplay greift trotzdem */ }
    if (stopped) return;
    setStatus('');
    later(() => { if (!stopped && !status.textContent) setStatus('Unscharf? Etwas weiter weg halten (15–25 cm) – oder die Nummer eintippen.'); }, 6000);

    let detector = null;
    if ('BarcodeDetector' in window) {
      try {
        const all = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
        const sup = typeof window.BarcodeDetector.getSupportedFormats === 'function' ? await window.BarcodeDetector.getSupportedFormats() : all;
        const want = all.filter((f) => sup.includes(f));
        if (want.length) detector = new window.BarcodeDetector({ formats: want });
      } catch (_) { detector = null; }
    }
    let zxStarted = false;
    const startZxing = async () => {
      if (zxStarted || stopped) return;
      zxStarted = true;
      try {
        const mod = await loadZxing();
        if (stopped) return;
        const F = mod.BarcodeFormat;
        // Nur EAN/UPC, „gründlich“ (liest auch leicht Unscharfes), mittlerer Streifen des Bilds, ~8×/s
        const hints = new Map([[2, [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E]], [3, true]]);
        const reader = new (mod.BrowserMultiFormatOneDReader || mod.BrowserMultiFormatReader)(hints);
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        let round = 0;
        const scan = () => {
          if (stopped) return;
          const vw = video.videoWidth;
          const vh = video.videoHeight;
          if (vw && vh && video.readyState >= 2) {
            const wide = round++ % 2 === 0;
            const sw = Math.round(vw * (wide ? 0.9 : 0.6));
            const sh = Math.round(vh * (wide ? 0.5 : 0.32));
            const scale = Math.min(1, 1280 / sw);
            canvas.width = Math.round(sw * scale);
            canvas.height = Math.round(sh * scale);
            ctx.drawImage(video, Math.round((vw - sw) / 2), Math.round((vh - sh) / 2), sw, sh, 0, 0, canvas.width, canvas.height);
            try {
              const res = reader.decodeFromCanvas(canvas);
              const text = String((res && (res.getText ? res.getText() : res.text)) || '');
              if (/^\d{6,14}$/.test(text)) { found(text); return; }
            } catch (_) { /* kein Code in diesem Bild */ }
          }
          later(scan, 120);
        };
        scan();
      } catch (_) {
        if (!detector) setStatus('Automatisches Erkennen nicht verfügbar – bitte die Nummer eintippen.');
      }
    };
    if (detector) {
      let fails = 0;
      const started = Date.now();
      const tick = async () => {
        if (stopped) return;
        try {
          if (video.readyState >= 2) {
            const codes = await detector.detect(video);
            fails = 0;
            const hit = codes && codes.find((c) => /^\d{6,14}$/.test(String(c.rawValue || '')));
            if (hit) { found(hit.rawValue); return; }
          }
        } catch (_) {
          if (++fails >= 5) { detector = null; startZxing(); return; }
        }
        if (!zxStarted && Date.now() - started > 7000) startZxing();
        later(tick, 180);
      };
      tick();
    } else {
      startZxing();
    }
  })().catch(() => setStatus('Kamera nicht verfügbar – bitte die Nummer eintippen.'));
  return entry;
}

/** Eingetippte Nummer im offenen Scanner übernehmen. → Fehlermeldung oder '' */
export function submitManualCode() {
  const t = topSheet();
  if (!t || t.id !== 'scanner') return '';
  const v = String(t.el.querySelector('[name="code"]').value || '').replace(/\D/g, '');
  if (v.length < 6) return 'Bitte die komplette Nummer unter dem Strichcode eintippen.';
  t.found(v);
  return '';
}
