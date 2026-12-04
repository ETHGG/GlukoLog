/* ==========================================================================
   GlukoLog · Einführung (erster Start, jederzeit unter Mehr) und Hilfe & Anleitungen
   Nur Bedienung und Hintergrund – keine Empfehlung, keine Wertung.
   ========================================================================== */

import { html, icon } from './utils.js';
import { NOT_MEDICAL, SOURCE_SHORT } from './constants.js';
import { fmtGlucose, demoReadings, classify } from './glucose.js';
import { moduleOn } from './settings.js';
import { Storage } from './storage.js';
import { S, Actions, render, pageHead } from './core.js';
import { openSheet, refreshSheet, closeSheet, topSheet, toast } from './ui.js';

export const isStandalone = () => (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;

/* ---------- Einführung: fünf kurze Seiten ---------- */
const STEPS = [
  { key: 'welcome', title: 'Willkommen bei GlukoLog', icon: 'drop' },
  { key: 'install', title: 'Wie eine App starten', icon: 'phone' },
  { key: 'targets', title: 'Deine Zielwerte', icon: 'target' },
  { key: 'entry', title: 'So trägst du ein', icon: 'plus' },
  { key: 'data', title: 'Sichern, mitnehmen, zeigen', icon: 'database' }
];

/** Drei Beispielwerte, eingeordnet gegen die eigenen Zielwerte (nur Anschauung, nicht gespeichert). */
function classExamples(st) {
  const vals = [Math.max(40, st.targetLow - 12), Math.round((st.targetLow + st.targetHigh) / 2 / 5) * 5, st.targetHigh + 40];
  return html`<ul class="intro-examples" aria-label="Beispiele">${vals.map((v) => {
    const c = classify(v, st);
    return html`<li><span class="lg lg-${c.zone}" aria-hidden="true">${c.symbol}</span><span class="intro-ex-val">${fmtGlucose(v, st.glucoseUnit, true)}</span><span class="intro-ex-label">${c.label}</span></li>`;
  })}</ul>`;
}

function stepBody(i) {
  const st = S.settings;
  const unit = st.glucoseUnit;
  switch (STEPS[i].key) {
    case 'welcome': return html`
      <p class="intro-lead">Dein persönliches Tagebuch für Blutzucker, Essen, Training, Körper und Gesundheitswerte.</p>
      <ul class="intro-points">
        <li>${icon('check')}<span>Du trägst ein, GlukoLog zeigt Verläufe und ordnet Werte gegen <strong>deine eigenen</strong> Zielwerte ein.</span></li>
        <li>${icon('database')}<span>Alles bleibt auf diesem iPhone. Kein Konto, kein Server.</span></li>
        <li>${icon('info')}<span><strong>${NOT_MEDICAL}</strong> GlukoLog berechnet, empfiehlt oder ändert keine Dosen und stellt keine Diagnosen.</span></li>
      </ul>`;
    case 'install': return isStandalone()
      ? html`<p class="intro-done">${icon('check')}<span>Erledigt – du nutzt GlukoLog schon vom Home-Bildschirm.</span></p>
        <p>So startet die App offline und Safari löscht deine Daten nicht nach 7 Tagen ohne Besuch.</p>`
      : html`<p>Damit GlukoLog offline startet und Safari deine Daten nicht nach 7 Tagen ohne Besuch löscht:</p>
        <ol class="intro-ol">
          <li>In <strong>Safari</strong> unten auf <strong>Teilen</strong> tippen (Quadrat mit Pfeil nach oben).</li>
          <li><strong>„Zum Home-Bildschirm“</strong> wählen, dann <strong>Hinzufügen</strong>.</li>
          <li>Ab jetzt immer über das neue Symbol starten.</li>
        </ol>
        <p class="hint">Safari und das Home-Bildschirm-Symbol haben getrennte Daten. Hast du schon in Safari eingetragen: dort unter Mehr › Daten & Backup sichern und in der App laden.</p>`;
    case 'targets': return html`
      <p>GlukoLog ordnet jeden Wert gegen diese Grenzen ein – immer mit Zeichen und Text, nie nur mit Farbe. So sieht das aus:</p>
      ${classExamples(st)}
      <div class="list intro-list">
        <div class="row"><span class="row-main"><span class="row-title">Zielbereich</span><span class="row-sub">${SOURCE_SHORT[st.targetSource]}</span></span><span class="row-value">${fmtGlucose(st.targetLow, unit)}–${fmtGlucose(st.targetHigh, unit, true)}</span></div>
        <div class="row"><span class="row-main"><span class="row-title">Unterzucker-Grenze</span><span class="row-sub">${SOURCE_SHORT[st.hypoSource]}</span></span><span class="row-value">unter ${fmtGlucose(st.hypoLimit, unit, true)}</span></div>
      </div>
      <p class="hint">Stimme die Werte mit deinem Arzt ab. Unter der Grenze zeigt GlukoLog nur einen ruhigen Hinweis mit <strong>deinem eigenen</strong> Vorgehen, das du hier einträgst.</p>
      <div class="btn-row"><button type="button" class="btn" data-act="open-targets"><span>Zielwerte ansehen</span></button><button type="button" class="btn" data-act="open-hypo-plan"><span>Mein Vorgehen</span></button></div>`;
    case 'entry': return html`
      <p>Der runde <strong>+</strong>-Knopf unten rechts öffnet „Schnell eintragen“: Blutzucker, Essen, Medikament, Gewicht, Blutdruck, Stimmung – meist mit zwei, drei Tipps.</p>
      <ul class="intro-points">
        <li>${icon('today')}<span><strong>Heute</strong> – Tageskurve, Kennzahlen, Medikamente, Wasser.</span></li>
        ${moduleOn(st, 'nutrition') ? html`<li>${icon('food')}<span><strong>Ernährung</strong> – Lebensmittel suchen oder Barcode scannen, Kohlenhydrate in Gramm.</span></li>` : ''}
        ${moduleOn(st, 'training') ? html`<li>${icon('dumbbell')}<span><strong>Training</strong> – Plan, Sätze, Bestwerte; Blutzucker vor und nach der Einheit.</span></li>` : ''}
        <li>${icon('chart')}<span><strong>Statistik</strong> – Verläufe, Zeit im Zielbereich, Zusammenhänge.</span></li>
        <li>${icon('more')}<span><strong>Mehr</strong> – Körper, Gesundheit, Arztbericht, Einstellungen, Hilfe.</span></li>
      </ul>
      <p class="hint">Jede berechnete Zahl hat ein ⓘ daneben: Formel und Quelle zum Nachlesen.</p>`;
    case 'data': return html`
      <ul class="intro-points">
        <li>${icon('download')}<span><strong>Backup</strong> einmal pro Woche unter Mehr › Daten & Backup – als Datei in „Dateien“ oder per Teilen. GlukoLog erinnert dich.</span></li>
        <li>${icon('upload')}<span><strong>Mitnehmen:</strong> Sensorwerte als CSV (LibreView, Dexcom) und Werte aus <strong>Apple Health</strong> per Kurzbefehl – Anleitung unter Mehr › Gesundheit.</span></li>
        <li>${icon('chart')}<span><strong>Arztbericht:</strong> eine druckbare Seite für 14, 30 oder 90 Tage, auch als PDF.</span></li>
      </ul>
      ${S.glucose.length ? '' : html`<div class="field" style="margin-top:12px"><p class="hint" style="margin-top:0">Erst einmal umsehen? 14 Tage Beispiel-Blutzucker lassen sich in den Einstellungen wieder entfernen.</p>
        <button type="button" class="btn" data-act="intro-demo">${icon('sparkle')}<span>Beispieldaten ansehen</span></button></div>`}
      <p class="hint">Fragen später? Mehr › Hilfe & Anleitungen.</p>`;
    default: return '';
  }
}

/* Wischen nach links/rechts blättert – wie bei Seiten auf dem iPhone. */
let swipe = null;
function initIntroSwipe() {
  if (initIntroSwipe.done || typeof document === 'undefined') return;
  initIntroSwipe.done = true;
  document.addEventListener('touchstart', (e) => {
    const body = e.target.closest && e.target.closest('.sheet[data-sheet="intro"] .sheet-body');
    swipe = body && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null;
  }, { passive: true });
  document.addEventListener('touchend', (e) => {
    if (!swipe || !e.changedTouches.length) return;
    const dx = e.changedTouches[0].clientX - swipe.x;
    const dy = e.changedTouches[0].clientY - swipe.y;
    swipe = null;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx < 0 && S.introStep < STEPS.length - 1) Actions['intro-next']();
    else if (dx > 0 && S.introStep > 0) Actions['intro-prev']();
  }, { passive: true });
}

export function openIntro(step = 0) {
  initIntroSwipe();
  S.introStep = step;
  openSheet({
    id: 'intro',
    title: () => STEPS[S.introStep].title,
    body: () => html`
      <div class="intro-dots" role="img" aria-label="${`Seite ${S.introStep + 1} von ${STEPS.length}`}">${STEPS.map((s, i) => html`<span class="${i === S.introStep ? 'is-on' : ''}"></span>`)}</div>
      <div class="intro-step" data-key="intro-${STEPS[S.introStep].key}">
        <div class="intro-hero" aria-hidden="true">${icon(STEPS[S.introStep].icon)}</div>
        ${stepBody(S.introStep)}</div>`,
    foot: () => html`${S.introStep === 0
      ? html`<button type="button" class="btn" data-act="intro-done" data-skip="1"><span>Überspringen</span></button>`
      : html`<button type="button" class="btn" data-act="intro-prev"><span>Zurück</span></button>`}
      ${S.introStep < STEPS.length - 1
        ? html`<button type="button" class="btn primary" data-act="intro-next"><span>Weiter</span></button>`
        : html`<button type="button" class="btn primary" data-act="intro-done"><span>Los geht’s</span></button>`}`,
    onClose: () => { markIntroDone(); }
  });
}
async function markIntroDone() {
  if (S.introDone) return;
  S.introDone = Date.now();
  await Storage.setMeta('introDone', S.introDone);
  render();
}
Actions['intro-open'] = () => openIntro(0);
function goStep(i) {
  S.introStep = Math.max(0, Math.min(STEPS.length - 1, i));
  refreshSheet('intro');
  const body = document.querySelector('.sheet[data-sheet="intro"] .sheet-body');
  if (body) body.scrollTop = 0;
}
Actions['intro-next'] = () => goStep(S.introStep + 1);
Actions['intro-prev'] = () => goStep(S.introStep - 1);
Actions['intro-done'] = async () => {
  await markIntroDone();
  if (topSheet() && topSheet().id === 'intro') closeSheet();
};
Actions['intro-hint-hide'] = () => markIntroDone();
Actions['intro-demo'] = async () => {
  const recs = demoReadings(Date.now());
  await Storage.putMany('glucose', recs);
  S.glucose = S.glucose.concat(recs).sort((a, b) => a.ts - b.ts);
  S.hasDemo = true;
  if (S.counts) S.counts.glucose = S.glucose.length;
  toast('Beispieldaten eingefügt (14 Tage)');
  await Actions['intro-done']();
};

/** Hinweis für alle, die GlukoLog schon vor der Einführung genutzt haben (einmal, ausblendbar). */
export function introHint() {
  if (S.introDone) return '';
  return html`<div class="banner info" data-key="intro-hint">${icon('sparkle')}<div class="banner-body"><p class="banner-title">Neu: Einführung und Hilfe</p>
    <p>Kurzer Rundgang durch GlukoLog und eine Anleitung für den Apple-Health-Kurzbefehl.</p>
    <div class="btn-row" style="margin-top:10px"><button type="button" class="btn primary" data-act="intro-open"><span>Ansehen</span></button><button type="button" class="btn" data-act="intro-hint-hide"><span>Ausblenden</span></button></div></div></div>`;
}

/* ---------- Hilfe & Anleitungen ---------- */
const HELP = [
  {
    key: 'install', q: 'GlukoLog wie eine App nutzen',
    a: () => html`<p>In Safari auf <strong>Teilen</strong> › <strong>„Zum Home-Bildschirm“</strong> › <strong>Hinzufügen</strong>. Danach immer über das Symbol starten: offline, ohne Adressleiste, und Safari löscht die Daten nicht nach 7 Tagen ohne Besuch.</p>
      <p class="hint">${isStandalone() ? '✓ Läuft bereits vom Home-Bildschirm.' : 'Gerade läuft GlukoLog im Browser.'}</p>`
  },
  {
    key: 'backup', q: 'Daten sichern und auf ein neues iPhone bringen',
    a: () => html`<p>Mehr › Daten & Backup › <strong>Backup sichern</strong>. Auf dem iPhone öffnet sich das Teilen-Menü: „In Dateien sichern“ (z. B. iCloud Drive) oder per AirDrop/Mail an dich selbst.</p>
      <p>Auf dem neuen Gerät: GlukoLog öffnen › Daten & Backup › <strong>Backup laden</strong> › Datei wählen. Du siehst vorher, was enthalten ist. Auch Backups aus IRONLOG lassen sich laden.</p>
      <div class="btn-row"><button type="button" class="btn" data-act="go-sub" data-sub="data"><span>Zu Daten & Backup</span></button></div>`
  },
  {
    key: 'csv', q: 'Sensorwerte (FreeStyle Libre, Dexcom) übernehmen',
    a: () => html`<p>Exportiere die Werte als CSV – bei LibreView unter „Glukosedaten herunterladen“, bei Dexcom Clarity unter „Export“. Dann in GlukoLog: Statistik › Blutzucker › <strong>Sensor-CSV</strong> oder Mehr › Daten & Backup › <strong>CSV importieren</strong>.</p>
      <p class="hint">Doppelte Werte werden übersprungen. „LO“/„HI“ (außerhalb des Messbereichs) werden mit Hinweis übernommen.</p>`
  },
  {
    key: 'health', q: 'Werte aus Apple Health holen',
    a: () => html`<p>Zwei Wege:</p>
      <ol class="intro-ol">
        <li><strong>Kurzbefehl</strong> (für die letzten Tage, schnell): einmal einrichten, dann Kurzbefehl starten und in GlukoLog „Aus Zwischenablage holen“ tippen.</li>
        <li><strong>Gesamt-Export</strong> (alles auf einmal): Health-App › Profilbild › „Alle Gesundheitsdaten exportieren“ › die export.zip in GlukoLog wählen.</li>
      </ol>
      <div class="btn-row"><button type="button" class="btn primary" data-act="hi-howto"><span>Kurzbefehl einrichten</span></button><button type="button" class="btn" data-act="hi-open"><span>Importieren</span></button></div>`
  },
  {
    key: 'report', q: 'Arztbericht als PDF',
    a: () => html`<p>Mehr › <strong>Arztbericht</strong> › Zeitraum wählen › <strong>Drucken / PDF</strong>. Im Druckdialog mit zwei Fingern auf die Vorschau aufziehen oder „Teilen“ › „In Dateien sichern“ – so entsteht ein PDF. Funktioniert offline.</p>
      <div class="btn-row"><button type="button" class="btn" data-act="go-sub" data-sub="report"><span>Zum Arztbericht</span></button></div>`
  },
  {
    key: 'not', q: 'Was GlukoLog bewusst nicht tut',
    a: () => html`<p><strong>${NOT_MEDICAL}</strong> Keine Dosisberechnung, keine Empfehlung, keine Diagnose, keine Bewertung wie „gut“ oder „schlecht“. Eingeordnet wird nur gegen Zielwerte, die du (mit deinem Arzt) festlegst – immer mit Zeichen und Text, nie nur mit Farbe.</p>`
  },
  {
    key: 'privacy', q: 'Datenschutz',
    a: () => html`<p>Alle Einträge liegen nur in diesem Browser auf deinem iPhone (IndexedDB). Es gibt kein Konto und keine Analyse. Einzige Verbindung nach außen: Wenn du bei Lebensmitteln „Online suchen“ tippst oder einen Barcode scannst, gehen Suchbegriff bzw. Barcode an Open Food Facts.</p>`
  },
  {
    key: 'oops', q: 'Etwas fehlt oder sieht falsch aus',
    a: () => html`<p>Vor jedem Update und vor jedem Laden eines Backups legt GlukoLog einen <strong>Schnappschuss</strong> an (Mehr › Daten & Backup). Damit kommst du zum Stand davor zurück.</p>
      <p>Einträge lassen sich überall durch Antippen bearbeiten oder löschen; nach dem Löschen erscheint kurz „Rückgängig“.</p>`
  }
];

export function viewHelp() {
  return html`
    ${pageHead('Hilfe & Anleitungen')}
    <div class="list" data-key="help-intro">
      <button type="button" class="row" data-act="intro-open"><span class="row-icon" style="background:#ff9500">${icon('sparkle')}</span><span class="row-main"><span class="row-title">Einführung ansehen</span><span class="row-sub">Fünf kurze Seiten zum Start</span></span>${icon('chev', 'chev')}</button>
    </div>
    <div class="help-list" data-key="help-list">
      ${HELP.map((h) => html`<details class="card help-item" data-key="help-${h.key}" ${S.helpOpen === h.key ? 'open' : ''}><summary data-act="help-toggle" data-k="${h.key}"><span>${h.q}</span>${icon('chev', 'chev')}</summary><div class="help-body">${h.a()}</div></details>`)}
    </div>
    <p class="disclaimer">${NOT_MEDICAL}</p>`;
}
Actions['help-toggle'] = (el, ev) => {
  // <details> öffnet sich selbst; nur merken, damit ein Neuzeichnen den Zustand behält
  if (ev && ev.type !== 'click') return;
  const k = el.dataset.k;
  S.helpOpen = S.helpOpen === k ? null : k;
  if (ev) ev.preventDefault();
  render();
};

