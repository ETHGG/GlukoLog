/**
 * GlukoLog – Browser-Tests (Chromium über Playwright).
 * Bei 320, 390 und 440 pt in hell und dunkel: keine Skriptfehler, kein seitlicher Überlauf, Tippziele ≥ 44 pt.
 * Dazu jeder Ablauf einmal: Einstellungen, Zielwerte, Module, Backup hin/zurück, Zurücksetzen, Offline-Start,
 * Update von der Vorversion mit Daten.
 *
 * Start: npm run test:e2e   (Voraussetzung: Playwright mit Chromium)
 * Einzeln: E2E_ONLY="Backup" npm run test:e2e
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = await import('playwright')); } catch (_) { ({ chromium } = require('playwright')); }

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const CUR_BUILD = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')).version;
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.json': 'application/json', '.txt': 'text/plain' };

/** Für den Update-Test: liefert auf Wunsch eine „neue Version“ (andere Build-Kennung) aus. */
const serverState = { nextBuild: null };
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  const file = join(root, path === '/' ? 'index.html' : path);
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  try {
    let body = await readFile(file);
    if (serverState.nextBuild && /(index\.html|sw\.js)$/.test(file)) {
      body = Buffer.from(body.toString('utf8').split(CUR_BUILD).join(serverState.nextBuild));
    }
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }).end(body);
  } catch (_) { res.writeHead(404).end('nicht gefunden'); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const results = [];

/** Feste Testuhr: Donnerstag, 03.12.2026, 14:00 Berliner Zeit. */
const NOON = '2026-12-03T14:00:00+01:00';
/** Jeder Test läuft mit fester Uhr (Stolperfalle 13); andere Zeitpunkte per { clock: '…' }. */
async function check(name, fn, ctxOptions = {}) {
  if (process.env.E2E_ONLY && !name.includes(process.env.E2E_ONLY)) return;
  const { width = 390, scheme = 'light', sw = false, clock = NOON, ...rest } = ctxOptions;
  const ctx = await browser.newContext({
    viewport: { width, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
    locale: 'de-DE', timezoneId: 'Europe/Berlin', colorScheme: scheme, serviceWorkers: sw ? 'allow' : 'block', acceptDownloads: true, ...rest
  });
  await ctx.route(/openfoodfacts\.org/, (r) => r.fulfill({ status: 404, body: '{}' }));
  if (clock) await ctx.clock.install({ time: new Date(clock) });
  // Breite Schrift wie auf dem CI-Runner (Ubuntu) – lokal und in CI gleich streng.
  await ctx.addInitScript(() => {
    const add = () => { const st = document.createElement('style'); st.textContent = ':root { --font: "DejaVu Sans", sans-serif !important; }'; document.head.append(st); };
    if (document.head) add(); else document.addEventListener('DOMContentLoaded', add, { once: true });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  try {
    await fn(page, ctx);
    assert.deepEqual(errors, [], 'keine Skriptfehler');
    results.push([true, name]);
  } catch (e) {
    results.push([false, name, e]);
  } finally {
    await ctx.close();
  }
}

/** App öffnen; die Einführung beim allerersten Start wird übersprungen (eigener Test unten). */
const open = async (page, { intro = false } = {}) => {
  await page.goto(BASE);
  await page.waitForSelector('.page-title');
  if (intro) return;
  // window.__GLUKOLOG__ wird erst nach dem Öffnen der Einführung gesetzt – danach ist der Stand eindeutig
  await page.waitForFunction(() => window.__GLUKOLOG__);
  if (await page.locator('.sheet[data-sheet="intro"]').count()) {
    await page.locator('.sheet.open[data-sheet="intro"] button', { hasText: 'Überspringen' }).click();
    await page.waitForFunction(() => window.__GLUKOLOG__ && window.__GLUKOLOG__.S.introDone && !document.querySelector('.sheet[data-sheet="intro"]'));
  }
};
const tab = async (page, name) => { await page.click(`#tabbar [data-tab="${name}"]`); await page.waitForTimeout(80); };
const sub = async (page, name) => { await tab(page, 'more'); await page.click(`[data-act="go-sub"][data-sub="${name}"]`); await page.waitForTimeout(80); };
const sheetBtn = (page, text) => page.locator('.sheet.open').last().locator('button', { hasText: text }).first();
const closeSheets = async (page) => { while (await page.locator('.sheet.open').count()) { await page.keyboard.press('Escape'); await page.waitForTimeout(400); } };

/** Prüft Überlauf und Tippziele auf der aktuellen Ansicht. */
async function layoutChecks(page, label) {
  const r = await page.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    const overflow = document.documentElement.scrollWidth > vw + 1;
    const wide = overflow ? [...document.querySelectorAll('#view *, .sheet *')].filter((e) => e.getBoundingClientRect().right > vw + 1).slice(-3).map((e) => `${e.tagName}.${e.className}„${(e.textContent || '').trim().slice(0, 40)}“`) : [];
    const small = [];
    for (const el of document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea')) {
      const target = el.matches('input[type=checkbox]') ? el : el;
      const b = target.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (!b.width || !b.height || cs.visibility === 'hidden' || el.closest('[hidden]')) continue;
      if (b.width < 43.5 || b.height < 43.5) small.push(`${el.tagName}.${el.className || ''}[${el.dataset.act || el.name || ''}] ${Math.round(b.width)}×${Math.round(b.height)} „${(el.textContent || el.getAttribute('aria-label') || '').trim().slice(0, 30)}“`);
    }
    const clipped = [];
    for (const el of document.querySelectorAll('.btn, .tab, .seg > button, .chip')) {
      if (el.scrollWidth > el.clientWidth + 1 && !el.querySelector('.tab-label, span')) clipped.push(el.textContent.trim());
    }
    return { overflow, small, clipped, vw, wide };
  });
  assert.equal(r.overflow, false, `${label}: seitlicher Überlauf bei ${r.vw} pt ${r.wide.join(' ')}`);
  assert.deepEqual(r.small, [], `${label}: Tippziele unter 44 pt`);
  assert.deepEqual(r.clipped, [], `${label}: abgeschnittene Knöpfe`);
}

/* ---------- Ansichten bei 320 / 390 / 440 pt, hell und dunkel ---------- */
for (const width of [320, 390, 440]) {
  for (const scheme of ['light', 'dark']) {
    await check(`Ansichten ${width} pt ${scheme}`, async (page) => {
      await open(page);
      const isDark = await page.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);
      assert.equal(isDark, scheme === 'dark');
      for (const t of ['today', 'food', 'training', 'stats', 'more']) { await tab(page, t); await layoutChecks(page, t); }
      for (const s of ['settings', 'data', 'body', 'health', 'report']) { await sub(page, s); await layoutChecks(page, s); }
      // Sheets
      await sub(page, 'settings');
      await page.click('[data-act="open-targets"] >> nth=0');
      await page.waitForTimeout(400);
      await layoutChecks(page, 'Zielwerte-Sheet');
      await closeSheets(page);
      await page.click('[data-act="open-profile"]');
      await page.waitForTimeout(400);
      await layoutChecks(page, 'Steckbrief-Sheet');
    }, { width, scheme });
  }
}

/* ---------- Start & Steckbrief ---------- */
await check('Start zeigt Heute mit Steckbrief und Hinweis', async (page) => {
  await open(page);
  assert.equal(await page.textContent('.page-title'), 'Heute');
  const t = await page.textContent('#view');
  assert.ok(t.includes('186 cm'));
  assert.ok(t.includes('156 kg'));
  assert.ok(t.includes('120 kg'));
  assert.ok(t.includes('7 %'));
  assert.ok(t.includes('allgemeine Vorgabe (Time-in-Range-Konsens 2019), mit deinem Arzt abstimmen'));
  assert.ok(t.includes('Persönliches Tagebuch, kein Medizinprodukt.'));
  assert.equal(await page.getAttribute('#tabbar [data-tab="today"]', 'aria-current'), 'page');
});

await check('Steckbrief ändern (Kommazahl) bleibt nach Neustart', async (page) => {
  await open(page);
  await page.click('[data-act="open-profile"]');
  await page.fill('.sheet [name="targetWeightKg"]', '119,5');
  await page.fill('.sheet [name="startWeightKg"]', '156,4');
  await sheetBtn(page, 'Sichern').click();
  await page.waitForTimeout(300);
  await page.reload();
  await page.waitForSelector('.page-title');
  const t = await page.textContent('#view');
  assert.ok(t.includes('119,5 kg'), t);
  assert.ok(t.includes('156,4 kg'));
});

await check('Steckbrief: unplausible Werte werden abgelehnt', async (page) => {
  await open(page);
  await page.click('[data-act="open-profile"]');
  await page.fill('.sheet [name="startWeightKg"]', '400');
  await sheetBtn(page, 'Sichern').click();
  await page.waitForTimeout(150);
  assert.ok((await page.textContent('.sheet [data-error]')).includes('30 und 350'));
  await page.fill('.sheet [name="startWeightKg"]', '350');
  await sheetBtn(page, 'Sichern').click();
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.sheet.open').count(), 0);
});

/* ---------- Zielwerte ---------- */
await check('Zielwerte: Tausenderpunkt, Herkunft, Blutdruck, mmol/L', async (page) => {
  await open(page);
  await sub(page, 'settings');
  // Auswahl ist sichtbar markiert (aria-pressed="true", nicht leer)
  assert.equal(await page.getAttribute('[data-act="set-unit"][data-unit="mgdl"]', 'aria-pressed'), 'true');
  assert.equal(await page.getAttribute('[data-act="set-appearance"][data-value="auto"]', 'aria-pressed'), 'true');
  await page.click('[data-act="open-targets"] >> nth=0');
  assert.equal(await page.getAttribute('.sheet [data-name="targetSource"][data-value="default"]', 'aria-pressed'), 'true');
  assert.equal(await page.getAttribute('.sheet [data-name="hba1cTargetSource"][data-value="self"]', 'aria-pressed'), 'true');
  await page.fill('.sheet [name="waterGoalMl"]', '3.000');
  await page.fill('.sheet [name="stepsGoal"]', '8.000');
  await page.fill('.sheet [name="targetHigh"]', '160');
  await page.fill('.sheet [name="bpTargetSys"]', '130');
  await page.fill('.sheet [name="bpTargetDia"]', '80');
  await sheetBtn(page, 'Sichern').click();
  await page.waitForTimeout(400);
  const t = await page.textContent('#view');
  assert.ok(t.includes('Wasser 3.000 ml · Schritte 8.000'), 'Tausenderpunkt richtig gelesen');
  assert.ok(t.includes('70–160'));
  assert.ok(t.includes('selbst genannt · mit deinem Arzt abstimmen'), 'geänderte Vorgabe gilt als selbst festgelegt');
  assert.ok(t.includes('130/80'));
  await page.click('[data-act="set-unit"][data-unit="mmol"]');
  await page.waitForTimeout(150);
  assert.ok((await page.textContent('#view')).includes('3,9–8,9'));
});

await check('Vorgehen bei Unterzucker: eigener Text wird maskiert angezeigt', async (page) => {
  await open(page);
  await sub(page, 'settings');
  assert.ok((await page.textContent('#view')).includes('Bitte mit deinem Arzt ein Vorgehen festlegen und hier eintragen.'));
  await page.click('[data-act="open-hypo-plan"]');
  await page.fill('.sheet [name="hypoPlan"]', '<img src=x onerror=alert(1)> 15 g schnelle KH');
  await sheetBtn(page, 'Sichern').click();
  await page.waitForTimeout(400);
  assert.equal(await page.locator('#view img').count(), 0);
  assert.ok((await page.textContent('#view')).includes('<img src=x onerror=alert(1)> 15 g schnelle KH'));
});

await check('Module abschalten blendet Blutzucker aus, bleibt nach Neustart', async (page) => {
  await open(page);
  assert.equal(await page.locator('[data-key="today-glucose"]').count(), 1);
  await sub(page, 'settings');
  await page.click('[data-act="toggle-module"][data-module="glucose"]');
  await page.waitForTimeout(200);
  await page.reload();
  await page.waitForSelector('.page-title');
  assert.equal(await page.locator('[data-key="today-glucose"]').count(), 0);
});

await check('Erscheinungsbild: Dunkel und Akzent ohne Aufblitzen nach Neustart', async (page) => {
  await open(page);
  await sub(page, 'settings');
  await page.click('[data-act="set-appearance"][data-value="dark"]');
  await page.click('[data-act="set-accent"][data-value="orange"]');
  await page.waitForTimeout(200);
  await page.reload();
  // Start-Skript setzt das Schema vor dem ersten Zeichnen
  const attrs = await page.evaluate(() => [document.documentElement.dataset.theme, document.documentElement.dataset.accent]);
  assert.deepEqual(attrs, ['dark', 'orange']);
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(bg, 'rgb(0, 0, 0)');
});

/* ---------- Backup ---------- */
await check('Backup: sichern, Inhalt prüfen, Ergänzen und Ersetzen mit Vorschau', async (page) => {
  await open(page);
  // Daten anlegen (Blutzucker-Eingabe kommt in Etappe 2 – hier direkt über den Speicher)
  await page.evaluate(async () => {
    const { Storage } = window.__GLUKOLOG__;
    await Storage.putMany('glucose', [{ id: 'g1', ts: Date.UTC(2026, 11, 1, 6, 30), mgdl: 128, source: 'manual', context: 'fasting' }]);
  });
  await sub(page, 'data');
  await page.click('[data-act="backup-export"]');
  await page.waitForTimeout(300);
  const [dl] = await Promise.all([page.waitForEvent('download'), sheetBtn(page, 'Herunterladen').click()]);
  const json = await (await dl.createReadStream()).toArray().then((c) => Buffer.concat(c).toString('utf8'));
  const backup = JSON.parse(json);
  assert.equal(backup.app, 'GLUKOLOG');
  assert.equal(backup.data.glucose.length, 1);
  assert.equal(backup.data.meta.settings.heightCm, 186);
  await sheetBtn(page, 'Ja, gesichert').click();
  await page.waitForTimeout(400);
  await closeSheets(page);
  assert.ok((await page.textContent('#view')).includes('Letztes Backup:'));

  // Ergänzen: ein neuer Wert + eine Dublette
  const extra = structuredClone(backup);
  extra.data.glucose.push({ id: 'g2', ts: Date.UTC(2026, 11, 1, 10, 0), mgdl: 170 }, { id: 'dup', ts: Date.UTC(2026, 11, 1, 6, 30, 30), mgdl: 128 });
  await page.click('[data-act="backup-import"]');
  await page.fill('.sheet [name="importText"]', JSON.stringify(extra));
  await sheetBtn(page, 'Prüfen').click();
  await page.waitForTimeout(200);
  assert.ok((await page.textContent('.sheet.open')).includes('Blutzuckerwerte'));
  await sheetBtn(page, 'Einspielen').click();
  await page.waitForTimeout(600);
  let n = await page.evaluate(() => window.__GLUKOLOG__.Storage.count('glucose'));
  assert.equal(n, 2);

  // Ersetzen mit Rückfrage
  await page.click('[data-act="backup-import"]');
  await page.fill('.sheet [name="importText"]', json);
  await sheetBtn(page, 'Prüfen').click();
  await page.waitForTimeout(200);
  await page.click('.sheet.open [data-act="pick"][data-value="replace"]');
  await sheetBtn(page, 'Einspielen').click();
  await page.waitForTimeout(450);
  await sheetBtn(page, 'Ersetzen').click();
  await page.waitForTimeout(700);
  n = await page.evaluate(() => window.__GLUKOLOG__.Storage.count('glucose'));
  assert.equal(n, 1);
  // Vorher wurde ein Schnappschuss gesichert
  assert.ok((await page.textContent('#view')).includes('Schnappschuss'));
});

await check('Backup: ungültiger Text zeigt Meldung, nichts ändert sich', async (page) => {
  await open(page);
  await sub(page, 'data');
  await page.click('[data-act="backup-import"]');
  await page.fill('.sheet [name="importText"]', '{kaputt');
  await sheetBtn(page, 'Prüfen').click();
  await page.waitForTimeout(150);
  assert.ok((await page.textContent('.sheet [data-error]')).includes('kein gültiges Backup'));
});

/* ---------- Zurücksetzen ---------- */
await check('Alles zurücksetzen (doppelt bestätigt) leert wirklich alles', async (page) => {
  await open(page);
  await page.evaluate(async () => { await window.__GLUKOLOG__.Storage.putMany('glucose', [{ id: 'x', ts: 1, mgdl: 100 }]); });
  await sub(page, 'settings');
  await page.click('[data-act="set-accent"][data-value="pink"]');
  await page.click('[data-act="reset-all"]');
  await page.waitForTimeout(400);
  await sheetBtn(page, 'Weiter').click();
  await page.waitForTimeout(450);
  await sheetBtn(page, 'Endgültig löschen').click();
  await page.waitForTimeout(500);
  const st = await page.evaluate(async () => ({ n: await window.__GLUKOLOG__.Storage.count('glucose'), accent: window.__GLUKOLOG__.S.settings.accent, tab: window.__GLUKOLOG__.S.tab }));
  assert.deepEqual(st, { n: 0, accent: 'blau', tab: 'today' });
  await page.reload();
  await page.waitForSelector('.page-title');
  assert.equal(await page.evaluate(() => document.documentElement.dataset.accent), 'blau');
});


/* ---------- Etappe 2: Heute & Blutzucker (feste Uhrzeit 03.12.2026 14:00, siehe NOON oben) ---------- */
const quick = async (page) => { await page.click('#fab'); await page.waitForTimeout(350); };
const saveGlucose = async (page, value) => {
  await page.fill('.sheet.open [name="value"]', value);
  await sheetBtn(page, 'Sichern').click();
  await page.waitForTimeout(350);
};

await check('Blutzucker: über „+“ eintragen, Einordnung mit Text, bleibt nach Neustart', async (page) => {
  await open(page);
  assert.equal(await page.isVisible('#fab'), true);
  await quick(page);
  await layoutChecks(page, 'Schnell-Sheet');
  await page.click('.sheet.open .quick-tile[data-act="glucose-new"]');
  await page.waitForTimeout(350);
  await layoutChecks(page, 'Blutzucker-Sheet');
  await page.fill('.sheet.open [name="time"]', '13:30');
  await page.click('.sheet.open [data-name="context"][data-value="after_meal"]');
  await saveGlucose(page, '142');
  const hero = await page.textContent('.hero');
  assert.ok(hero.includes('142'));
  assert.ok(hero.includes('im Zielbereich'));
  assert.ok(hero.includes('nach dem Essen') || hero.includes('Nach dem Essen'));
  await page.reload();
  await page.waitForSelector('.hero');
  assert.ok((await page.textContent('.hero')).includes('142'));
  assert.equal(await page.evaluate(() => window.__GLUKOLOG__.S.glucose[0].ts), new Date('2026-12-03T13:30:00+01:00').getTime());
  // Nicht in die Zukunft
  await page.click('[data-act="glucose-new"] >> nth=0');
  await page.waitForTimeout(350);
  await page.fill('.sheet.open [name="time"]', '18:00');
  await saveGlucose(page, '120');
  assert.ok((await page.textContent('.sheet.open [data-error]')).includes('Zukunft'));
}, { clock: NOON });

await check('Blutzucker: unplausible Werte nachfragen oder ablehnen, mmol/L mit Komma', async (page) => {
  await open(page);
  await page.click('[data-act="glucose-new"] >> nth=0');
  await page.waitForTimeout(350);
  await saveGlucose(page, 'abc');
  assert.equal(await page.isVisible('.sheet.open [data-error]'), true);
  await saveGlucose(page, '700');
  await sheetBtn(page, 'Korrigieren').click();
  await page.waitForTimeout(350);
  assert.equal(await page.evaluate(() => window.__GLUKOLOG__.S.glucose.length), 0);
  await saveGlucose(page, '1.200');
  assert.ok((await page.textContent('.sheet.open [data-error]')).length > 0);
  await saveGlucose(page, '15');
  await sheetBtn(page, 'Ja, sichern').click();
  await page.waitForTimeout(350);
  assert.equal(await page.evaluate(() => window.__GLUKOLOG__.S.glucose[0].mgdl), 15);
  // mmol/L
  await page.evaluate(() => window.__GLUKOLOG__.Storage.clearAll());
  await open(page);   // leere Datenbank = erster Start: Einführung überspringen
  await sub(page, 'settings');
  await page.click('[data-act="set-unit"][data-unit="mmol"]');
  await tab(page, 'today');
  await page.click('[data-act="glucose-new"] >> nth=0');
  await page.waitForTimeout(350);
  await saveGlucose(page, '6,4');
  assert.equal(await page.evaluate(() => window.__GLUKOLOG__.S.glucose[0].mgdl), Math.round(6.4 * 18.016));
  assert.ok((await page.textContent('.hero')).includes('6,4'));
}, { clock: NOON });

await check('Unterzucker: ruhiger Hinweis zeigt nur den eigenen Text (maskiert), Bearbeiten und Löschen', async (page) => {
  await open(page);
  await page.click('[data-act="glucose-new"] >> nth=0');
  await page.waitForTimeout(350);
  await saveGlucose(page, '62');
  let banner = await page.textContent('[data-key="hypo-banner"]');
  assert.ok(banner.includes('Bitte mit deinem Arzt ein Vorgehen festlegen und hier eintragen.'));
  assert.ok((await page.textContent('.hero')).includes('unter Zielbereich'));
  await page.click('[data-key="hypo-banner"] [data-act="open-hypo-plan"]');
  await page.waitForTimeout(350);
  await page.fill('.sheet.open textarea', '<b>15 g Traubenzucker</b>, nach 15 min messen');
  await sheetBtn(page, 'Sichern').click();
  await page.waitForTimeout(350);
  banner = await page.textContent('[data-key="hypo-banner"]');
  assert.ok(banner.includes('<b>15 g Traubenzucker</b>'));
  assert.equal(await page.locator('[data-key="hypo-banner"] b').count(), 0);
  assert.ok(!/gefährlich|sofort|Notarzt|iss |trink/i.test(banner.replace('<b>15 g Traubenzucker</b>, nach 15 min messen', '')));
  // Bearbeiten → im Ziel → Hinweis weg
  await page.click('.hero');
  await page.waitForTimeout(350);
  await saveGlucose(page, '95');
  assert.equal(await page.locator('[data-key="hypo-banner"]').count(), 0);
  await page.click('.hero');
  await page.waitForTimeout(350);
  await sheetBtn(page, 'Löschen').click();
  await page.waitForTimeout(200);
  await page.locator('.sheet.open').last().locator('[data-choice]', { hasText: 'Löschen' }).click();
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => window.__GLUKOLOG__.Storage.count('glucose')), 0);
}, { clock: NOON });

await check('CSV-Import LibreView: Vorschau, nur neue Werte, zweiter Import ohne Dubletten', async (page) => {
  await open(page);
  await sub(page, 'data');
  await page.click('[data-act="csv-import"]');
  await page.waitForTimeout(350);
  await page.setInputFiles('.sheet.open input[type=file]', join(root, 'tests/fixtures/libreview-de.csv'));
  await page.waitForSelector('.sheet.open .preview-table');
  await layoutChecks(page, 'CSV-Vorschau');
  const prev = await page.textContent('.sheet.open .preview-table');
  assert.ok(prev.includes('29.03.2026'));
  const n = await page.evaluate(() => window.__GLUKOLOG__.S.csv.fresh.length);
  assert.ok(n > 0);
  await sheetBtn(page, 'übernehmen').click();
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(() => window.__GLUKOLOG__.Storage.count('glucose')), n);
  await page.click('[data-act="csv-import"]');
  await page.waitForTimeout(350);
  await page.setInputFiles('.sheet.open input[type=file]', join(root, 'tests/fixtures/libreview-de.csv'));
  await page.waitForSelector('.sheet.open .preview-table');
  assert.equal(await page.evaluate(() => window.__GLUKOLOG__.S.csv.fresh.length), 0);
  assert.equal(await page.locator('.sheet.open [data-act="csv-apply"][disabled]').count(), 1);
  // Unsinn-Datei
  await sheetBtn(page, 'Andere Datei').click();
  await page.setInputFiles('.sheet.open input[type=file]', { name: 'x.csv', mimeType: 'text/csv', buffer: Buffer.from('a,b\n1,2\n') });
  await page.waitForTimeout(300);
  assert.equal(await page.isVisible('.sheet.open [data-error]'), true);
}, { clock: NOON });

await check('Schnellerfassung: Blutdruck, Stimmung, Wasser mit Rückgängig; Module werden beachtet', async (page) => {
  await open(page);
  await quick(page);
  await page.click('.sheet.open .quick-tile[data-act="bp-new"]');
  await page.waitForTimeout(350);
  await page.fill('.sheet.open [name="sys"]', '80');
  await page.fill('.sheet.open [name="dia"]', '120');
  await sheetBtn(page, 'Sichern').click();
  assert.equal(await page.isVisible('.sheet.open [data-error]'), true);
  await page.fill('.sheet.open [name="sys"]', '138');
  await page.fill('.sheet.open [name="dia"]', '88');
  await page.fill('.sheet.open [name="pulse"]', '72');
  await sheetBtn(page, 'Sichern').click();
  await page.waitForTimeout(350);
  assert.ok((await page.textContent('[data-key="today-card"]')).includes('138/88'));
  await quick(page);
  await page.click('.sheet.open .quick-tile[data-act="mood-new"]');
  await page.waitForTimeout(350);
  await page.click('.sheet.open [data-name="mood"][data-value="4"]');
  await page.click('.sheet.open [data-name="energy"][data-value="2"]');
  await sheetBtn(page, 'Sichern').click();
  await page.waitForTimeout(350);
  assert.ok((await page.textContent('[data-key="today-card"]')).includes('4/5 · 2/5'));
  await quick(page);
  await page.click('.sheet.open [data-act="water-add"][data-ml="500"]');
  await page.waitForTimeout(350);
  await page.click('[data-key="today-card"] [data-act="water-add"][data-ml="250"]');
  await page.waitForTimeout(200);
  assert.ok((await page.textContent('[data-key="today-card"]')).includes('750 ml'));
  await page.click('.toast button');
  await page.waitForTimeout(300);
  assert.ok((await page.textContent('[data-key="today-card"]')).includes('500 ml'));
  await page.reload();
  await page.waitForSelector('[data-key="today-card"]');
  const t = await page.textContent('[data-key="today-card"]');
  assert.ok(t.includes('500 ml') && t.includes('138/88') && t.includes('4/5'));
  // Module aus → Kacheln weg
  await sub(page, 'settings');
  await page.click('[data-act="toggle-module"][data-module="bp"]');
  await page.waitForTimeout(150);
  await tab(page, 'today');
  await quick(page);
  assert.equal(await page.locator('.sheet.open .quick-tile[data-act="bp-new"]').count(), 0);
  assert.equal(await page.locator('.sheet.open .quick-tile[data-act="glucose-new"]').count(), 1);
}, { clock: NOON });

for (const width of [320, 440]) {
  for (const scheme of ['light', 'dark']) {
    await check(`Beispieldaten: Heute und Statistik mit Kurve, Kennzahlen, Infos (${width} pt ${scheme})`, async (page) => {
      await open(page);
      await sub(page, 'settings');
      await page.click('[data-act="toggle-demo"]');
      await page.waitForTimeout(600);
      await tab(page, 'today');
      assert.equal(await page.locator('[data-key="demo-banner"]').count(), 1);
      assert.equal(await page.locator('.day-curve path.line').count(), 1);
      assert.ok((await page.textContent('figcaption')).includes('im Zielbereich'));
      await layoutChecks(page, 'Heute mit Daten');
      await page.click('[data-act="show-all-values"]');
      await page.click('[data-act="day-prev"]');
      assert.notEqual(await page.textContent('.page-title'), 'Heute');
      await layoutChecks(page, 'Vortag');
      await page.click('[data-act="day-today"]');
      await tab(page, 'stats');
      await page.click('[data-act="kpi-days"][data-days="14"]');
      await page.waitForTimeout(100);
      const kpi = await page.textContent('[data-key="kpi-stats"]');
      assert.ok(/\d+ %/.test(kpi));
      assert.ok(kpi.includes('GMI'));
      await layoutChecks(page, 'Statistik mit Daten');
      for (const k of ['tir', 'gmi', 'cv', 'profile']) {
        await page.click(`[data-key-info="${k}"] >> nth=0`);
        await page.waitForTimeout(350);
        const info = await page.textContent('.sheet.open');
        assert.ok(info.includes('ersetzt keinen Laborwert'), `Info ${k}`);
        assert.ok(/Diabetes Care|AGP|Mittel/.test(info), `Quelle ${k}`);
        await closeSheets(page);
      }
      await page.click('[data-act="lab-new"]');
      await page.waitForTimeout(350);
      await page.fill('.sheet.open [name="value"]', '7,2');
      await sheetBtn(page, 'Sichern').click();
      await page.waitForTimeout(350);
      assert.ok((await page.textContent('[data-key="kpi-stats"]')).includes('7,2 %'));
      await layoutChecks(page, 'Statistik mit Labor-HbA1c');
      // Ausschalten entfernt nur Beispielwerte
      await page.evaluate(() => window.__GLUKOLOG__.Storage.put('glucose', { id: 'mine', ts: Date.now() - 3600000, mgdl: 123, source: 'manual' }));
      await sub(page, 'settings');
      await page.click('[data-act="toggle-demo"]');
      await page.waitForTimeout(600);
      assert.deepEqual(await page.evaluate(async () => (await window.__GLUKOLOG__.Storage.getAll('glucose')).map((r) => r.id)), ['mine']);
    }, { width, scheme, clock: NOON });
  }
}


/* ---------- Etappe 3: Ernährung ---------- */
const OFF_PRODUCT = { status: 1, product: { code: '4000000000017', product_name_de: 'Knuspermüsli <b>fett</b>', brands: 'Hofgut, Andere', serving_quantity: 50, product_quantity: 750,
  nutriments: { 'energy-kcal_100g': 420, carbohydrates_100g: 62.5, sugars_100g: 18, proteins_100g: 9, fat_100g: 14 } } };
const OFF_SEARCH = { products: [OFF_PRODUCT.product, { code: '4000000000024', product_name: 'Haferflocken zart', brands: 'Mühle', nutriments: { 'energy-kcal_100g': 372, carbohydrates_100g: 58.7, sugars_100g: 0.7, proteins_100g: 13.5, fat_100g: 7, fiber_100g: 10 } }, { code: '1', product_name: '', nutriments: {} }] };
async function offMock(page, log = []) {
  await page.route(/openfoodfacts\.org/, (r) => {
    const url = r.request().url();
    log.push(url);
    if (url.includes('/api/v2/product/4000000000017')) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(OFF_PRODUCT) });
    if (url.includes('/api/v2/product/')) return r.fulfill({ status: 404, contentType: 'application/json', body: '{"status":0}' });
    if (url.includes('search.pl')) return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(OFF_SEARCH) });
    return r.fulfill({ status: 404, body: '' });
  });
  return log;
}
const seedFoods = async (page) => {
  await page.evaluate(async () => {
    const { Storage } = window.__GLUKOLOG__;
    await Storage.setMeta('nutriFoods', [
      { id: 'reis', name: 'Reis gekocht', per100: { kcal: 130, carbs: 28, sugar: 0.1, protein: 2.7, fat: 0.3, fiber: 0.4 }, portions: [] },
      { id: 'linsen', name: 'Linsen roh', per100: { kcal: 340, carbs: 48, sugar: null, protein: 24, fat: 1.5, fiber: 11 }, portions: [] },
      { id: 'quark', name: 'Magerquark', per100: { kcal: 67, carbs: 4, sugar: 4, protein: 12, fat: 0.2, fiber: 0 }, portions: [{ id: 'p1', label: 'Becher', grams: 250 }] }
    ]);
  });
  await page.reload();
  await page.waitForSelector('.page-title');
};
const live = (page) => page.textContent('.sheet.open .live-box');

await check('Ernährung: Lebensmittel anlegen (maskiert), in Portionen und Gramm eintragen, bearbeiten, löschen mit Rückgängig', async (page) => {
  await open(page);
  await tab(page, 'food');
  await layoutChecks(page, 'Ernährung leer');
  await page.click('.food-act[data-act="food-search"]');
  await page.waitForTimeout(350);
  await page.fill('.sheet.open [name="q"]', 'Hafer<i>x</i>');
  await page.waitForTimeout(200);
  await page.click('.sheet.open [data-act="food-new"]');
  await page.waitForTimeout(350);
  await layoutChecks(page, 'Lebensmittel-Editor');
  assert.equal(await page.inputValue('.sheet.open [name="name"]'), 'Hafer<i>x</i>');
  await page.fill('.sheet.open [name="n-kcal"]', '370');
  await page.fill('.sheet.open [name="n-carbs"]', '58,7');
  await page.fill('.sheet.open [name="n-protein"]', '13,5');
  await page.click('.sheet.open [data-act="portion-add"]');
  await page.fill('.sheet.open .portion-row input >> nth=0', 'Portion');
  await page.fill('.sheet.open .portion-row input >> nth=1', '40');
  await sheetBtn(page, 'Sichern & eintragen').click();
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.sheet.open [data-name="amtUnit"][aria-pressed="true"]').textContent(), 'Portion (40 g)');
  assert.ok((await live(page)).includes('23,5 g KH'), 'eine Portion = 40 g');
  await page.click('.sheet.open [data-name="amtUnit"][data-value="g"]');
  await page.fill('.sheet.open [name="amount"]', '60');
  await page.waitForTimeout(150);
  assert.ok((await live(page)).includes('35,2 g KH'));
  assert.ok((await live(page)).includes('Danach heute: 35,2 g KH'));
  await page.fill('.sheet.open [name="time"]', '08:15');
  await sheetBtn(page, 'Eintragen').click();
  await page.waitForTimeout(400);
  const card = await page.textContent('[data-key="meal-breakfast"]');
  assert.ok(card.includes('Hafer<i>x</i>') && card.includes('35,2 g'));
  assert.equal(await page.locator('[data-key="meal-breakfast"] i').count(), 0);
  assert.ok((await page.textContent('[data-key="food-sum"]')).includes('Zucker: bei 1 Eintrag unbekannt'));
  await layoutChecks(page, 'Ernährung mit Eintrag');
  // Heute zeigt KH
  await tab(page, 'today');
  assert.ok((await page.textContent('[data-key="today-card"]')).includes('35 g'));
  assert.equal(await page.locator('.day-curve .marker.meal').count(), 1);
  // Bearbeiten: Lebensmittel später ändern ändert alten Eintrag nicht
  await tab(page, 'food');
  await page.click('.food-act[data-act="food-library"]');
  await page.waitForTimeout(350);
  await page.click('.sheet.open [data-act="food-open"]');
  await page.waitForTimeout(350);
  await page.fill('.sheet.open [name="n-carbs"]', '10');
  await sheetBtn(page, 'Sichern').click();
  await page.waitForTimeout(300);
  await closeSheets(page);
  assert.ok((await page.textContent('[data-key="meal-breakfast"]')).includes('35,2 g'));
  await page.click('[data-act="food-entry-edit"]');
  await page.waitForTimeout(350);
  assert.equal(await page.inputValue('.sheet.open [name="amount"]'), '60');
  await page.fill('.sheet.open [name="amount"]', '100');
  await page.waitForTimeout(150);
  assert.ok((await live(page)).includes('Danach heute: 58,7 g KH'), 'Bearbeiten zählt den alten Wert nicht doppelt');
  await sheetBtn(page, 'Sichern').click();
  await page.waitForTimeout(350);
  await page.reload();
  await page.waitForSelector('.page-title');
  await tab(page, 'food');
  assert.ok((await page.textContent('[data-key="food-sum"]')).includes('58,7'));
  await page.click('[data-act="food-entry-edit"]');
  await page.waitForTimeout(350);
  await sheetBtn(page, 'Löschen').click();
  await page.waitForTimeout(200);
  await page.locator('.sheet.open').last().locator('[data-choice]', { hasText: 'Löschen' }).click();
  await page.waitForTimeout(400);
  assert.equal(await page.locator('[data-act="food-entry-edit"]').count(), 0);
  await page.click('.toast button');
  await page.waitForTimeout(300);
  assert.equal(await page.locator('[data-act="food-entry-edit"]').count(), 1);
}, { clock: NOON });

await check('Ernährung: Ziele (Tausenderpunkt), Restbudget, Schnell-Eintrag, Vortag, Vorlage', async (page) => {
  await open(page);
  await seedFoods(page);
  await tab(page, 'food');
  await page.click('[data-act="food-goals"]');
  await page.waitForTimeout(350);
  await layoutChecks(page, 'Ziele-Sheet');
  await page.fill('.sheet.open [name="r-kcal"]', '2.400');
  await page.fill('.sheet.open [name="r-carbs"]', '180');
  await page.fill('.sheet.open [name="r-protein"]', '120');
  await sheetBtn(page, 'Sichern').click();
  await page.waitForTimeout(350);
  const sum = await page.textContent('[data-key="food-sum"]');
  assert.ok(sum.includes('/ 2.400') && sum.includes('/ 180'));
  // Schnell-Eintrag gestern
  await page.click('[data-act="food-day"][data-step="-1"]');
  await page.click('.food-act[data-act="food-quick-entry"]');
  await page.waitForTimeout(350);
  await page.fill('.sheet.open [name="n-carbs"]', '45');
  await page.fill('.sheet.open [name="n-kcal"]', '1.200');
  await page.fill('.sheet.open [name="time"]', '12:30');
  await sheetBtn(page, 'Eintragen').click();
  await page.waitForTimeout(350);
  assert.equal(await page.evaluate(() => window.__GLUKOLOG__.S.nutriLog[0].date), '2026-12-02');
  assert.ok((await page.textContent('[data-key="meal-lunch"]')).includes('Schnell-Eintrag'));
  await page.click('[data-act="food-day"][data-step="0"]');
  await page.click('.food-act[data-act="food-copy-day"]');
  await page.waitForTimeout(250);
  await page.locator('.sheet.open').last().locator('[data-choice]', { hasText: 'Übernehmen' }).click();
  await page.waitForTimeout(400);
  assert.ok((await page.textContent('[data-key="food-sum"]')).includes('45'));
  assert.equal(await page.evaluate(() => window.__GLUKOLOG__.S.nutriLog.filter((e) => e.date === '2026-12-03').length), 1);
  // Vorlage aus Mahlzeit, dann anwenden
  await page.click('[data-key="meal-lunch"] [data-act="tpl-from-meal"]');
  await page.waitForTimeout(350);
  await page.fill('.sheet.open [name="name"]', 'Mittag <script>');
  await sheetBtn(page, 'Sichern').click();
  await page.waitForTimeout(350);
  await page.click('.food-act[data-act="food-templates"]');
  await page.waitForTimeout(350);
  assert.ok((await page.textContent('.sheet.open')).includes('Mittag <script>'));
  await page.fill('.sheet.open [name="time"]', '13:00');
  await sheetBtn(page, 'Eintragen').click();
  await page.waitForTimeout(400);
  assert.ok((await page.textContent('[data-key="food-sum"]')).includes('90'));
  // Restbudget: kcal 2400 − 2400 = 0 → nichts; KH 180 − 90 → Mengen begrenzt
  await page.click('[data-act="food-goals"]');
  await page.waitForTimeout(350);
  await page.fill('.sheet.open [name="r-kcal"]', '3000');
  await sheetBtn(page, 'Sichern').click();
  await page.waitForTimeout(350);
  await page.click('.food-act[data-act="food-match"]');
  await page.waitForTimeout(350);
  await layoutChecks(page, 'Restbudget');
  const items = await page.evaluate(() => [...document.querySelectorAll('.sheet.open [data-act="match-take"]')].map((b) => ({ id: b.dataset.id, g: Number(b.dataset.grams) })));
  assert.ok(items.length >= 2);
  const foods = { reis: 28, linsen: 48, quark: 4 };
  for (const it of items) assert.ok(it.g / 100 * foods[it.id] <= 90 + 1e-6, `${it.id} überschreitet KH nicht`);
  assert.ok(!/gesund|empfehl|Vorschlag/i.test((await page.textContent('.sheet.open')).replace('Keine Empfehlung', '')));
  await page.click('.sheet.open [data-act="match-take"] >> nth=0');
  await page.waitForTimeout(400);
  assert.ok((await live(page)).includes('Danach heute'));
}, { clock: NOON });

await check('Netto-Analyse: Zutaten roh, Endgewicht, Entwurf bleibt, Gericht eintragen', async (page) => {
  await open(page);
  await seedFoods(page);
  await tab(page, 'food');
  await page.click('.food-act[data-act="net-open"]');
  await page.waitForTimeout(350);
  await page.fill('.sheet.open [name="name"]', 'Linsencurry');
  await page.click('.sheet.open [data-act="net-add"]');
  await page.waitForTimeout(350);
  await page.click('.sheet.open [data-act="food-pick"][data-id="linsen"]');
  await page.waitForTimeout(450);
  await page.fill('.sheet.open [data-input="net-grams"]', '200');
  await page.waitForTimeout(500);
  // Schließen und wieder öffnen → Entwurf
  await closeSheets(page);
  await page.reload();
  await page.waitForSelector('.page-title');
  await tab(page, 'food');
  await page.click('.food-act[data-act="net-open"]');
  await page.waitForTimeout(350);
  assert.ok((await page.textContent('.sheet.open')).includes('fortgesetzt'));
  assert.equal(await page.inputValue('.sheet.open [name="name"]'), 'Linsencurry');
  await page.click('.sheet.open [data-act="net-add"]');
  await page.waitForTimeout(350);
  await page.click('.sheet.open [data-act="food-pick"][data-id="reis"]');
  await page.waitForTimeout(450);
  await page.fill('.sheet.open [data-input="net-grams"] >> nth=1', '300');
  await page.fill('.sheet.open [name="net"]', '800');
  await page.waitForTimeout(150);
  await layoutChecks(page, 'Netto-Analyse');
  // (200×48 + 300×28) / 800 = 22,5 g KH je 100 g; Zucker unbekannt (Linsen)
  const res = await page.textContent('.sheet.open [data-key="net-result"]');
  assert.ok(res.includes('KH 22,5 g'), res);
  assert.ok(res.includes('Zucker –'));
  await sheetBtn(page, 'Sichern & eintragen').click();
  await page.waitForTimeout(450);
  assert.equal(await page.locator('.sheet.open [data-name="amtUnit"][aria-pressed="true"]').textContent(), 'Ganzes Gericht (800 g)');
  await page.click('.sheet.open [data-name="amtUnit"][data-value="g"]');
  await page.fill('.sheet.open [name="amount"]', '400');
  await page.waitForTimeout(150);
  assert.ok((await live(page)).includes('90 g KH'));
  await sheetBtn(page, 'Eintragen').click();
  await page.waitForTimeout(400);
  const meta = await page.evaluate(async () => (await window.__GLUKOLOG__.Storage.getMeta('drafts')) || {});
  assert.equal(meta.netAnalysis, undefined, 'Entwurf nach dem Sichern gelöscht');
}, { clock: NOON });

await check('Scanner: Kamera geht beim Schließen aus; Nummer eintippen → Open Food Facts → prüfen → eintragen', async (page, ctx) => {
  await ctx.grantPermissions(['camera']);
  const log = await offMock(page);
  await open(page);
  await tab(page, 'food');
  await page.click('.food-act[data-act="food-scan"]');
  await page.waitForFunction(() => { const v = document.querySelector('.scan-video'); return v && v.srcObject && v.srcObject.getTracks().length > 0; }, null, { timeout: 8000 });
  await page.evaluate(() => { window.__tracks = document.querySelector('.scan-video').srcObject.getTracks(); });
  await layoutChecks(page, 'Scanner');
  await closeSheets(page);
  assert.deepEqual(await page.evaluate(() => window.__tracks.map((t) => t.readyState)), ['ended']);
  // erneut öffnen, Nummer eintippen
  await page.click('.food-act[data-act="food-scan"]');
  await page.waitForFunction(() => { const v = document.querySelector('.scan-video'); return v && v.srcObject; }, null, { timeout: 8000 });
  await page.evaluate(() => { window.__tracks = document.querySelector('.scan-video').srcObject.getTracks(); });
  await page.fill('.sheet.open [name="code"]', '123');
  await sheetBtn(page, 'Suchen').click();
  assert.equal(await page.locator('.sheet.open[data-sheet="scanner"]').count(), 1, 'zu kurze Nummer bleibt im Scanner');
  await page.fill('.sheet.open [name="code"]', '4000000000017');
  await sheetBtn(page, 'Suchen').click();
  await page.waitForSelector('.sheet.open[data-sheet="food-edit"]');
  assert.deepEqual(await page.evaluate(() => window.__tracks.map((t) => t.readyState)), ['ended']);
  assert.ok(log.some((u) => u.includes('/api/v2/product/4000000000017.json')));
  assert.ok(log.every((u) => !/erik|glukolog|mgdl|kg/i.test(u.split('?')[0])));
  const t = await page.textContent('.sheet.open');
  assert.ok(t.includes('Werte von Open Food Facts'));
  assert.equal(await page.inputValue('.sheet.open [name="name"]'), 'Knuspermüsli <b>fett</b>');
  assert.equal(await page.inputValue('.sheet.open [name="brand"]'), 'Hofgut');
  assert.equal(await page.inputValue('.sheet.open [name="n-sugar"]'), '18');
  assert.equal(await page.inputValue('.sheet.open [name="n-fiber"]'), '', 'fehlender Wert bleibt leer');
  await sheetBtn(page, 'Sichern & eintragen').click();
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.sheet.open [data-name="amtUnit"][aria-pressed="true"]').textContent(), 'Portion (50 g)');
  assert.ok((await live(page)).includes('31,3 g KH'));
  await sheetBtn(page, 'Eintragen').click();
  await page.waitForTimeout(400);
  // zweites Mal: Barcode ist lokal bekannt → keine Abfrage
  const before = log.length;
  await page.click('.food-act[data-act="food-scan"]');
  await page.waitForTimeout(400);
  await page.fill('.sheet.open [name="code"]', '4000000000017');
  await sheetBtn(page, 'Suchen').click();
  await page.waitForSelector('.sheet.open[data-sheet="amount"]');
  assert.equal(log.length, before);
  await closeSheets(page);
  // unbekannter Barcode → leerer Editor mit Hinweis
  await page.click('.food-act[data-act="food-scan"]');
  await page.waitForTimeout(400);
  await page.fill('.sheet.open [name="code"]', '99999999');
  await sheetBtn(page, 'Suchen').click();
  await page.waitForSelector('.sheet.open[data-sheet="food-edit"]');
  assert.ok((await page.textContent('.sheet.open[data-sheet="food-edit"]')).includes('kennt diesen Barcode nicht'));
  assert.equal(await page.inputValue('.sheet.open [name="barcode"]'), '99999999');
}, { clock: NOON });

await check('Online-Suche nur auf Tipp, Hinweis sichtbar, Treffer prüfen; ohne Netz eine Meldung', async (page) => {
  const log = await offMock(page);
  await open(page);
  await tab(page, 'food');
  await page.click('.food-act[data-act="food-search"]');
  await page.waitForTimeout(350);
  await page.fill('.sheet.open [name="q"]', 'Müsli');
  await page.waitForTimeout(400);
  assert.equal(log.length, 0, 'Tippen allein sendet nichts');
  assert.ok((await page.textContent('.sheet.open')).includes('nur der Suchtext'));
  await page.click('.sheet.open [data-act="off-search"]');
  await page.waitForSelector('.sheet.open [data-act="off-pick"]');
  assert.equal(log.length, 1);
  assert.ok(log[0].includes('search_terms=M%C3%BCsli'));
  assert.equal(await page.locator('.sheet.open [data-act="off-pick"]').count(), 2, 'Treffer ohne Namen fallen weg');
  await layoutChecks(page, 'Online-Treffer');
  await page.click('.sheet.open [data-act="off-pick"] >> nth=1');
  await page.waitForSelector('.sheet.open[data-sheet="food-edit"]');
  assert.equal(await page.inputValue('.sheet.open [name="n-carbs"]'), '58,7');
  await closeSheets(page);
  await page.context().setOffline(true);
  await page.click('.food-act[data-act="food-search"]');
  await page.waitForTimeout(350);
  await page.fill('.sheet.open [name="q"]', 'Brot');
  await page.waitForTimeout(300);
  await page.click('.sheet.open [data-act="off-search"]');
  await page.waitForTimeout(400);
  assert.ok((await page.textContent('.sheet.open')).includes('Keine Internetverbindung'));
  await page.context().setOffline(false);
}, { clock: NOON });

for (const width of [320, 440]) {
  await check(`Ernährung mit Daten bei ${width} pt dunkel: keine Überläufe, Statistik „Rund um Mahlzeiten“`, async (page) => {
    await open(page);
    await seedFoods(page);
    await page.evaluate(async () => {
      const { Storage } = window.__GLUKOLOG__;
      await Storage.setMeta('nutriLog', [
        { id: 'a', date: '2026-12-03', time: '07:30', name: 'Magerquark mit einem sehr langen Namen, der umbrechen muss', grams: 250, per100: { kcal: 67, carbs: 4, sugar: 4, protein: 12, fat: 0.2, fiber: 0 }, portion: { label: 'Becher', count: 1 }, foodId: 'quark' },
        { id: 'b', date: '2026-12-03', time: '12:00', name: 'Reis gekocht', grams: 200, per100: { kcal: 130, carbs: 28, sugar: 0.1, protein: 2.7, fat: 0.3, fiber: 0.4 }, foodId: 'reis' }
      ]);
      await Storage.putMany('glucose', [
        { id: 'g1', ts: new Date('2026-12-03T11:40:00+01:00').getTime(), mgdl: 105, source: 'manual' },
        { id: 'g2', ts: new Date('2026-12-03T13:10:00+01:00').getTime(), mgdl: 172, source: 'manual' }
      ]);
      await Storage.setMeta('nutriGoals', [{ from: '2026-12-01', kcal: 2400, carbs: 180, protein: 120, fat: 70, fiber: 30 }]);
    });
    await page.reload();
    await page.waitForSelector('.page-title');
    await tab(page, 'food');
    await layoutChecks(page, 'Ernährung mit Daten');
    const lunch = await page.textContent('[data-key="meal-lunch"]');
    assert.ok(lunch.replace(/\u00a0/g, ' ').includes('105 mg/dL') && lunch.replace(/\u00a0/g, ' ').includes('172 mg/dL') && lunch.includes('+67'), lunch);
    await page.click('[data-key="meal-lunch"] [data-key-info="meal"]');
    await page.waitForTimeout(350);
    assert.ok((await page.textContent('.sheet.open')).includes('ersetzt keinen Laborwert'));
    await closeSheets(page);
    for (const act of ['food-search', 'food-quick-entry', 'food-templates', 'food-goals', 'net-open']) {
      await page.click(`[data-act="${act}"] >> nth=0`);
      await page.waitForTimeout(380);
      await layoutChecks(page, `Sheet ${act}`);
      await closeSheets(page);
    }
    await page.click('[data-act="food-entry-edit"] >> nth=0');
    await page.waitForTimeout(380);
    await layoutChecks(page, 'Mengen-Sheet');
    await closeSheets(page);
    await tab(page, 'stats');
    assert.ok((await page.textContent('[data-key="meal-react"]')).includes('+67'));
    await layoutChecks(page, 'Statistik mit Mahlzeiten');
  }, { width, scheme: 'dark', clock: NOON });
}

/* ---------- Offline & Update ---------- */
/* ---------- Training (Etappe 4) ---------- */
const setRow = (page, ex, j) => page.locator('.ex-card', { hasText: ex }).locator(`[data-set="${j}"]`);

await check('Training: Plan anlegen, Vorwert per Tipp übernehmen, Bestwert, Entwurf übersteht Neuladen, Recap, Statistik (320 pt dunkel)', async (page) => {
  await open(page);
  await sub(page, 'library');
  await page.click('[data-act="lib-starter"]');
  await page.waitForTimeout(350);
  await sheetBtn(page, 'Hinzufügen').click();
  await page.waitForTimeout(400);
  assert.ok((await page.textContent('#view')).includes('Bankdrücken'));
  await layoutChecks(page, 'Übungen & Geräte');
  await sub(page, 'plan');
  await page.click('[data-act="split-new"]:not([data-rest])');
  await page.waitForTimeout(350);
  await page.fill('.sheet.open [name="name"]', 'Push <i>A</i>');
  await sheetBtn(page, 'Sichern').click();
  await page.waitForTimeout(400);
  await page.click('[data-act="split-wd"][data-wd="4"]');
  await page.waitForTimeout(150);
  for (const ex of ['Bankdrücken', 'Seitheben']) {
    await page.click('[data-act="plan-add-ex"]');
    await page.waitForTimeout(350);
    await page.locator('.sheet.open [data-act="ex-picked"]', { hasText: ex }).first().click();
    await page.waitForTimeout(300);
  }
  assert.ok((await page.textContent('.plan-week')).includes('Push <i>A</i>'), 'Name maskiert, Donnerstag belegt');
  await layoutChecks(page, 'Trainingsplan');
  // Vorwert von letzter Woche
  await page.evaluate(async () => {
    const { S, Storage } = window.__GLUKOLOG__;
    const ex = S.exercises.find((e) => e.name === 'Bankdrücken');
    const m = S.machines.find((x) => x.exerciseId === ex.id);
    await Storage.put('sessions', { id: 'old', date: '2026-11-26', timestamp: new Date('2026-11-26T18:00:00+01:00').getTime(), splitId: S.splits[0].id, splitName: 'Push', isRestDay: false, duration: 3000, entries: [{ exerciseId: ex.id, machineId: m.id, sets: [{ weight: 60, reps: 8, type: 'normal', partials: 0, drops: [] }, { weight: 60, reps: 7, type: 'normal', partials: 0, drops: [] }] }] });
  });
  await page.reload();
  await page.waitForSelector('.page-title');
  await tab(page, 'training');
  assert.ok((await page.textContent('.tr-title')).includes('Push <i>A</i>'));
  assert.equal(await setRow(page, 'Bankdrücken', 0).locator('[data-field="weight"]').getAttribute('placeholder'), '60');
  assert.ok((await page.textContent('.ex-card >> nth=0')).includes('Zuletzt (26.11.)'));
  // Satz 1: leer abhaken → Vorwert übernommen, Timer läuft
  await setRow(page, 'Bankdrücken', 0).locator('[data-act="set-toggle"]').click();
  await page.waitForTimeout(200);
  assert.equal(await setRow(page, 'Bankdrücken', 0).locator('[data-field="weight"]').inputValue(), '60');
  assert.equal(await setRow(page, 'Bankdrücken', 0).locator('[data-field="reps"]').inputValue(), '8');
  assert.equal(await page.locator('.tr-timer.is-running').count(), 1);
  // Satz 2: 65 × 8 → Gewichts-Bestwert
  await setRow(page, 'Bankdrücken', 1).locator('[data-field="weight"]').fill('65');
  await setRow(page, 'Bankdrücken', 1).locator('[data-field="reps"]').fill('8');
  await setRow(page, 'Bankdrücken', 1).locator('[data-act="set-toggle"]').click();
  await page.waitForTimeout(250);
  assert.ok((await page.textContent('#toasts')).includes('Bankdrücken: Gewichts-PR · 65 kg (bisher 60 kg)'));
  assert.ok((await page.textContent('.ex-card >> nth=0')).includes('✓ 2/2'), 'fertige Übung klappt zu');
  await page.locator('.ex-card >> nth=0').locator('[data-act="ex-toggle"]').click();
  assert.ok((await page.textContent('.ex-card >> nth=0')).includes('Gewichts-PR · 65 kg'));
  await layoutChecks(page, 'Training mit Sätzen');
  // Entwurf übersteht Neuladen
  await page.waitForTimeout(400);
  await page.reload();
  await page.waitForSelector('.page-title');
  await tab(page, 'training');
  const card = page.locator('.ex-card', { hasText: 'Bankdrücken' });
  if (await card.locator('[data-act="ex-toggle"][aria-expanded="false"]').count()) await card.locator('[data-act="ex-toggle"]').click();
  assert.equal(await setRow(page, 'Bankdrücken', 1).locator('[data-field="weight"]').inputValue(), '65');
  assert.equal(await page.locator('.wk-day.is-sel .wk-mark').textContent(), '•');
  // Abschließen
  await page.click('[data-act="tr-finish"]');
  await page.waitForSelector('.sheet.open[data-sheet="tr-after"]');
  const after = await page.textContent('.sheet.open');
  assert.ok(after.includes('Neue Bestwerte') && after.includes('Bankdrücken'));
  assert.ok(/≈ \d/.test(after), 'Verbrauch geschätzt');
  assert.ok(!/gefährlich|gesund|empfehl|Dosis/i.test(after));
  await sheetBtn(page, 'Recap').click();
  await page.waitForSelector('.sheet.open[data-sheet="recap"] [data-act="recap-share"]:not([disabled])', { timeout: 8000 });
  await layoutChecks(page, 'Recap');
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }), sheetBtn(page, 'Teilen').click()]);
  assert.match(dl.suggestedFilename(), /^glukolog-training-2026-12-03\.png$/);
  await closeSheets(page);
  assert.equal(await page.locator('.wk-day.is-sel .wk-mark').textContent(), '✓');
  const stored = await page.evaluate(async () => (await window.__GLUKOLOG__.Storage.getAll('sessions')).filter((s) => s.date === '2026-12-03'));
  assert.equal(stored.length, 1);
  assert.deepEqual(stored[0].entries.map((e) => e.sets.length), [2]);
  const meta = await page.evaluate(async () => (await window.__GLUKOLOG__.Storage.getMeta('drafts')) || {});
  assert.equal(Object.keys(meta).filter((k) => k.startsWith('2026-12-03')).length, 0, 'Entwurf nach dem Speichern weg');
  // Statistik: Training
  await tab(page, 'stats');
  await page.click('[data-act="stats-area"][data-v="training"]');
  await page.waitForTimeout(150);
  const st = await page.textContent('#view');
  assert.ok(st.includes('Konsistenz') && st.includes('Muskel-Heatmap') && st.includes('Verlauf je Übung'));
  assert.equal(await page.locator('.line-chart').count(), 1);
  await layoutChecks(page, 'Statistik Training');
  await page.click('[data-act="info"][data-key-info="train-heatmap"]');
  await page.waitForTimeout(350);
  assert.ok((await page.textContent('.sheet.open')).includes('Quelle') || (await page.textContent('.sheet.open')).includes('Schoenfeld'));
  assert.ok((await page.textContent('.sheet.open')).includes('ersetzt keinen Laborwert'));
}, { clock: NOON, width: 320, scheme: 'dark' });

await check('Training: alte Einheit bearbeiten ohne spätere Daten; krank eintragen; löschen mit Rückgängig', async (page) => {
  await open(page);
  await page.evaluate(async () => {
    const { Storage } = window.__GLUKOLOG__;
    const ts = (d) => new Date(`${d}T18:00:00+01:00`).getTime();
    const mk = (id, date, w) => ({ id, date, timestamp: ts(date), splitId: '', splitName: 'Ganzkörper', isRestDay: false, entries: [{ exerciseId: 'bench', machineId: 'm1', sets: [{ weight: w, reps: 5, type: 'normal', partials: 0, drops: [] }] }] });
    await Storage.putMany('exercises', [{ id: 'bench', name: 'Bankdrücken', category: 'Brust' }]);
    await Storage.putMany('machines', [{ id: 'm1', exerciseId: 'bench', name: 'Langhantel', setupNote: '', unit: 'kg' }]);
    await Storage.putMany('sessions', [mk('early', '2026-11-19', 80), mk('mid', '2026-11-26', 85), mk('late', '2026-12-01', 100)]);
  });
  await page.reload();
  await page.waitForSelector('.page-title');
  await tab(page, 'training');
  await page.click('[data-act="tr-week"][data-dir="-1"]');
  await page.waitForTimeout(150);
  await page.click('[data-act="tr-day"][data-date="2026-11-26"]');
  await page.waitForTimeout(150);
  const t = await page.textContent('#view');
  assert.ok(t.includes('Gespeichert'));
  assert.ok(t.includes('Zuletzt (19.11.)'), 'Vorwert nur von früher');
  assert.ok(!t.includes('100'), 'nichts von später');
  assert.ok(t.includes('Gewichts-PR · 85 kg'), 'Bestwert gegen frühere Einheiten');
  await setRow(page, 'Bankdrücken', 0).locator('[data-field="reps"]').fill('6');
  await page.waitForTimeout(350);
  assert.ok((await page.textContent('#view')).includes('Ungespeicherte Änderungen'));
  await page.click('[data-act="tr-finish"]');
  await page.waitForTimeout(300);
  const mid = await page.evaluate(async () => (await window.__GLUKOLOG__.Storage.getAll('sessions')).find((s) => s.id === 'mid'));
  assert.equal(mid.entries[0].sets[0].reps, 6);
  assert.equal(mid.date, '2026-11-26');
  // heute krank
  await page.click('[data-act="tr-today"]');
  await page.waitForTimeout(150);
  await page.click('[data-act="tr-more"]');
  await page.waitForTimeout(350);
  await sheetBtn(page, 'Als krank eintragen').click();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.wk-day.is-sel .wk-mark').textContent(), 'K');
  assert.ok(await page.evaluate(async () => (await window.__GLUKOLOG__.Storage.getAll('sessions')).some((s) => s.date === '2026-12-03' && s.skipKind === 'sick')));
  // Einheit löschen und zurückholen
  await page.click('[data-act="tr-day"][data-date="2026-12-01"]');
  await page.waitForTimeout(150);
  await page.click('[data-act="tr-more"]');
  await page.waitForTimeout(350);
  await sheetBtn(page, 'Einheit löschen').click();
  await page.waitForTimeout(350);
  await sheetBtn(page, 'Löschen').click();
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(async () => (await window.__GLUKOLOG__.Storage.getAll('sessions')).some((s) => s.id === 'late')), false);
  await page.click('.toast [data-act="tr-undelete"]');
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(async () => (await window.__GLUKOLOG__.Storage.getAll('sessions')).some((s) => s.id === 'late')), true);
  assert.equal(await page.locator('.wk-day.is-sel .wk-mark').textContent(), '✓');
}, { clock: NOON });

/* ---------- Körper & Gesundheit ---------- */
await check('Körper: Check-ins mit Umfängen (Komma), Ziel mit Zwischenzielen, Prognose, Figur, Bearbeiten erhält Felder, Löschen mit Rückgängig (320 pt)', async (page) => {
  await open(page);
  // Vorhandene Check-ins (wie aus IRONLOG) mit einem Feld, das GlukoLog nicht kennt
  await page.evaluate(async () => {
    const { Storage } = window.__GLUKOLOG__;
    const list = [];
    for (let i = 0; i < 6; i++) {
      const d = new Date(Date.UTC(2026, 10, 13 + i * 3, 12));
      list.push({ id: `w${i}`, date: d.toISOString().slice(0, 10), createdAt: d.getTime(), kg: 156 - i * 0.6, ...(i === 0 ? { fremd: 'bleibt' } : {}) });
    }
    await Storage.setMeta('bodyWeights', list);
  });
  await page.reload();
  await page.waitForSelector('.page-title');
  await sub(page, 'body');
  let t = await page.textContent('#view');
  assert.ok(t.includes('Ziel 120 kg'), 'Ziel aus dem Steckbrief');
  assert.ok(t.includes('155 kg') && t.includes('125 kg'), 'Zwischenziele alle 5 kg');
  assert.ok(/Prognose/.test(t));
  await layoutChecks(page, 'Körper mit Daten');
  // neuer Check-in mit Umfängen
  await page.click('[data-key="body-actions"] [data-act="bw-new"]');
  await page.waitForTimeout(400);
  await page.fill('#bw-kg', '152,4');
  await page.click('details.measures summary');
  await page.fill('[name="m-neck"]', '46');
  await page.fill('[name="m-waist_r"]', '142,5');
  await page.fill('[name="m-arm_r"]', '42');
  await page.fill('[name="m-arm_t"]', '44,5');
  await layoutChecks(page, 'Check-in-Sheet');
  await page.click('[data-act="bw-save"]');
  await page.waitForTimeout(400);
  t = await page.textContent('#view');
  assert.ok(t.includes('152,4 kg'));
  assert.ok(t.includes('Körperfett (Navy)') && /\d+,\d %/.test(t));
  assert.ok(t.includes('Taille ÷ Größe ab 0,60'), 'Stufe mit Text');
  assert.ok(await page.locator('.bfig-legend li').count() >= 2, 'Legende zur Figur');
  // Werte außerhalb der Grenzen
  await page.click('[data-key="body-actions"] [data-act="bw-new"]');
  await page.waitForTimeout(400);
  await page.fill('#bw-kg', '29');
  await page.click('[data-act="bw-save"]');
  assert.ok((await page.textContent('.sheet.open [data-error]')).includes('30'));
  await page.fill('#bw-kg', '150');
  await page.click('details.measures summary');
  await page.fill('[name="m-waist_r"]', '260');
  await page.click('[data-act="bw-save"]');
  assert.ok((await page.textContent('.sheet.open [data-error]')).includes('250'));
  await closeSheets(page);
  // alten Check-in bearbeiten: unbekanntes Feld bleibt
  await page.click('[data-act="bw-edit"][data-id="w0"]');
  await page.waitForTimeout(400);
  await page.fill('#bw-kg', '156,2');
  await page.click('[data-act="bw-save"]');
  await page.waitForTimeout(300);
  const w0 = await page.evaluate(async () => (await window.__GLUKOLOG__.Storage.getMeta('bodyWeights')).find((w) => w.id === 'w0'));
  assert.equal(w0.kg, 156.2);
  assert.equal(w0.fremd, 'bleibt');
  // Ziel ändern
  await page.click('[data-key="body-actions"] [data-act="wg-edit"]');
  await page.waitForTimeout(400);
  await page.fill('#wg-kg', '130');
  await page.click('[data-act="wg-ms-auto"]');
  await page.waitForTimeout(150);
  assert.equal(await page.inputValue('#wg-kg'), '130', 'Eingabe bleibt beim Neuzeichnen');
  await layoutChecks(page, 'Ziel-Sheet');
  await page.click('[data-act="wg-save"]');
  await page.waitForTimeout(300);
  assert.ok((await page.textContent('#view')).includes('Ziel 130 kg'));
  assert.equal(await page.evaluate(async () => (await window.__GLUKOLOG__.Storage.getMeta('settings')).targetWeightKg), 130);
  // löschen mit Rückgängig
  await page.click('[data-act="bw-edit"][data-id="w5"]');
  await page.waitForTimeout(400);
  await page.click('.sheet.open [data-act="bw-delete"]');
  await page.waitForTimeout(400);
  await sheetBtn(page, 'Löschen').click();
  await page.waitForTimeout(400);
  assert.equal(await page.evaluate(async () => (await window.__GLUKOLOG__.Storage.getMeta('bodyWeights')).some((w) => w.id === 'w5')), false);
  await page.click('#toasts [data-act="bw-undo"]');
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(async () => (await window.__GLUKOLOG__.Storage.getMeta('bodyWeights')).some((w) => w.id === 'w5')), true);
  // Heute zeigt das Gewicht
  await tab(page, 'today');
  assert.ok((await page.textContent('[data-key="today-card"]')).includes('Gewicht'));
}, { width: 320, clock: NOON });

await check('Gesundheit: Medikamente planen und abhaken, Tageswerte, Blutdruck-Schnitte, Apple Health per Text und ZIP (320 pt dunkel)', async (page) => {
  await open(page);
  await sub(page, 'health');
  await layoutChecks(page, 'Gesundheit leer');
  await page.click('[data-key="meds"] [data-act="med-new"]');
  await page.waitForTimeout(400);
  await page.fill('#me-name', 'Metformin <b>');
  await page.fill('#me-amount', 'wie verordnet');
  await page.click('[data-act="med-time-add"]');
  await page.waitForTimeout(150);
  assert.equal(await page.inputValue('#me-name'), 'Metformin <b>', 'Text bleibt beim Neuzeichnen');
  await layoutChecks(page, 'Medikament-Sheet');
  await page.click('[data-act="med-save"]');
  await page.waitForTimeout(300);
  let t = await page.textContent('[data-key="meds"]');
  assert.ok(t.includes('Metformin <b>'), 'maskiert als Text');
  assert.ok(t.includes('0 von 2'));
  assert.ok(!/Dosis|empfohlen|Rechner/i.test(t));
  await page.locator('[data-act="med-toggle"]').first().click();
  await page.waitForTimeout(250);
  await page.locator('[data-act="med-skip"]').first().click();
  await page.waitForTimeout(250);
  t = await page.textContent('[data-key="meds"]');
  assert.ok(t.includes('1 von 2') && t.includes('ausgelassen'));
  const logs = await page.evaluate(async () => window.__GLUKOLOG__.Storage.getAll('medlog'));
  assert.deepEqual(logs.map((l) => l.status).sort(), ['skipped', 'taken']);
  // Tageswerte
  await page.click('[data-key="daily-vals"] .card-title [data-act="daily-edit"]');
  await page.waitForTimeout(400);
  await page.fill('#dv-sleep', '7,5');
  await page.fill('#dv-hr', '64');
  await page.fill('#dv-steps', '6.200');
  await page.click('[data-act="daily-save"]');
  await page.waitForTimeout(300);
  t = await page.textContent('[data-key="daily-vals"]');
  assert.ok(t.includes('7:30 h') && t.includes('6.200'));
  // Apple Health: Kurzbefehl-Text
  await page.click('[data-act="hi-open"]');
  await page.waitForTimeout(400);
  await page.fill('#hi-text', 'Schritte; 03.12.2026; 9000\nSchritte; 02.12.2026; 7.450\nBlutdruck; 03.12.2026 07:15; 134/86\nBlutdruck; 02.12.2026 20:30; 128/82\nGewicht; 03.12.2026 07:10; 151,8\nunsinn');
  await page.click('[data-act="hi-text"]');
  await page.waitForTimeout(300);
  t = await page.textContent('.sheet.open');
  assert.ok(t.includes('Nicht gelesen: 1 Zeile'));
  await layoutChecks(page, 'Health-Vorschau');
  await page.click('.sheet.open [data-act="hi-apply"]');
  await page.waitForTimeout(400);
  const day = await page.evaluate(async () => (await window.__GLUKOLOG__.Storage.getAll('daily')));
  assert.equal(day.find((d) => d.date === '2026-12-03').steps, 6200, 'eigener Wert wird nicht überschrieben');
  assert.equal(day.find((d) => d.date === '2026-12-02').steps, 7450);
  t = await page.textContent('[data-key="bp"]');
  assert.ok(t.includes('134/86') && t.includes('128/82'), 'morgens und abends getrennt');
  // zweites Mal: alles schon da
  await page.click('[data-act="hi-open"]');
  await page.waitForTimeout(400);
  await page.fill('#hi-text', 'Blutdruck; 03.12.2026 07:15; 134/86');
  await page.click('[data-act="hi-text"]');
  await page.waitForTimeout(300);
  assert.ok(await page.locator('.sheet.open [data-act="hi-apply"]').isDisabled());
  await page.click('.sheet.open [data-act="hi-back"]');
  await page.waitForTimeout(200);
  // export.zip
  const zipB64 = await readFile(join(root, 'tests/fixtures/health-export.zip'), 'base64');
  await page.setInputFiles('.sheet.open input[type=file]', { name: 'export.zip', mimeType: 'application/zip', buffer: Buffer.from(zipB64, 'base64') });
  await page.waitForSelector('.sheet.open [data-act="hi-apply"]');
  t = await page.textContent('.sheet.open');
  assert.ok(t.includes('Schlaf') && t.includes('Ruhepuls'));
  await page.click('.sheet.open [data-act="hi-apply"]');
  await page.waitForTimeout(400);
  const glucose = await page.evaluate(async () => window.__GLUKOLOG__.Storage.getAll('glucose'));
  assert.equal(glucose.filter((g) => g.source === 'health').length, 1);
  await layoutChecks(page, 'Gesundheit mit Daten');
  // Heute: Medikamente-Kachel
  await tab(page, 'today');
  assert.ok((await page.textContent('[data-key="today-card"]')).includes('1/2'));
}, { width: 320, scheme: 'dark', clock: NOON });

/* ---------- Statistik-Bereiche, Zusammenhänge, Arztbericht ---------- */
async function seedMonth(page) {
  await page.evaluate(async () => {
    const { Storage } = window.__GLUKOLOG__;
    const iso = (i) => { const d = new Date(2026, 11, 3 - i, 12); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const ts = (i, h) => new Date(2026, 11, 3 - i, h, 0, 0).getTime();
    const g = []; const daily = []; const vit = []; const bw = []; const log = [];
    for (let i = 1; i < 30; i++) {
      for (const h of [7, 12, 18]) g.push({ id: `g${i}-${h}`, ts: ts(i, h), mgdl: i === 5 && h === 7 ? 62 : 90 + ((i * 37 + h * 11) % 120), source: 'manual', context: '' });
      daily.push({ date: iso(i), steps: 4000 + (i * 733) % 5000, sleepMin: 380 + (i * 17) % 90, restingHr: 60 + (i % 7), mood: 1 + (i % 5), energy: 1 + ((i + 2) % 5) });
      vit.push({ id: `v${i}`, ts: ts(i, i % 2 ? 7 : 20), sys: 128 + (i % 10), dia: 80 + (i % 6), pulse: null });
      if (i % 3 === 0) bw.push({ id: `b${i}`, date: iso(i), createdAt: ts(i, 7), kg: 150 + i * 0.2, ...(i % 6 === 0 ? { m: { waist_r: 140 + i * 0.1, neck: 46 } } : {}) });
      log.push({ id: `n${i}`, date: iso(i), time: '12:30', name: i % 2 ? 'Vollkornbrot' : 'Nudeln', grams: 150, per100: { kcal: 250, carbs: 40 + (i % 9), sugar: 2, protein: 8, fat: 3, fiber: 5 } });
    }
    await Storage.putMany('glucose', g); await Storage.putMany('daily', daily); await Storage.putMany('vitals', vit);
    await Storage.setMeta('bodyWeights', bw); await Storage.setMeta('nutriLog', log);
    await Storage.setMeta('labValues', [{ id: 'l1', type: 'hba1c', date: '2026-11-20', value: 7.4 }]);
    await Storage.setMeta('medications', [{ id: 'm1', name: 'Metformin', amount: 'laut Rezept', times: ['08:00', '20:00'], weekdays: [1, 2, 3, 4, 5, 6, 7], active: true, createdAt: ts(10, 8) }]);
    await Storage.putMany('medlog', [{ id: 'ml1', ts: ts(1, 8), date: iso(1), medId: 'm1', slot: '08:00', name: 'Metformin', status: 'taken' }]);
    await Storage.putMany('sessions', [{ id: 's1', date: iso(2), timestamp: ts(2, 18), duration: 3000, splitId: '', splitName: 'Ganzkörper', isRestDay: false, entries: [] }]);
  });
  await page.reload();
  await page.waitForSelector('.page-title');
}

await check('Statistik: fünf Bereiche, Zusammenhänge mit zwei Reihen und Hinweis, Zeitraum (320 pt)', async (page) => {
  await open(page);
  await seedMonth(page);
  await tab(page, 'stats');
  const areas = await page.locator('[data-act="stats-area"]').allTextContents();
  assert.deepEqual(areas.map((x) => x.trim()), ['Blutzucker', 'Training', 'Ernährung', 'Körper', 'Gesundheit']);
  for (const a of ['glucose', 'training', 'nutrition', 'body', 'health']) {
    await page.click(`[data-act="stats-area"][data-v="${a}"]`);
    await page.waitForTimeout(150);
    await layoutChecks(page, `Statistik ${a}`);
    assert.ok((await page.textContent('[data-key="corr"]')).includes('Gemeinsamer Verlauf beweist keine Ursache.'));
  }
  let t = await page.textContent('#view');
  assert.ok(t.includes('Ø Schlaf') && t.includes('Ø morgens') && t.includes('Einnahmen'));
  assert.ok(t.includes('1 von 22'), 'Einnahmen erst ab dem Anlegen des Plans (23.11. bis heute, je 2)');
  await page.click('[data-act="stats-area"][data-v="nutrition"]');
  await page.waitForTimeout(150);
  assert.ok((await page.textContent('#view')).includes('Größte KH-Quellen'));
  await page.click('[data-act="stats-days"][data-days="14"]');
  await page.waitForTimeout(150);
  assert.ok((await page.textContent('[data-key="ns-carbs"]')).includes('13 Tage'));
  // Zusammenhänge: Reihen wählen, Vortag
  await page.selectOption('#corr-a', 'sleep');
  await page.selectOption('#corr-b', 'glucoseMean');
  await page.waitForTimeout(150);
  await page.click('[data-act="corr-lag"][data-lag="1"]');
  await page.waitForTimeout(150);
  t = await page.textContent('[data-key="corr"]');
  assert.ok(/r = [−-]?\d,\d\d/.test(t), `Kennzahl r: ${t}`);
  assert.ok(t.includes('vom Vortag'));
  assert.equal(await page.inputValue('#corr-a'), 'sleep');
  assert.ok(await page.locator('[data-key="corr"] svg[role="img"]').count());
  await layoutChecks(page, 'Zusammenhänge');
}, { width: 320, clock: NOON });

await check('Diagramme: Schrift in echter Größe, Antippen zeigt den Wert, keine zweite y-Achse (320 pt, dunkel)', async (page) => {
  await open(page);
  await seedMonth(page);
  await tab(page, 'stats');
  await page.click('[data-act="stats-area"][data-v="health"]');
  await page.waitForTimeout(200);
  // Beschriftung: gerendert mindestens 11 px (viewBox = Kartenbreite)
  const sizes = await page.evaluate(() => [...document.querySelectorAll('svg.chart text')].map((t) => t.getBoundingClientRect().height).filter((h) => h > 0));
  assert.ok(sizes.length > 5);
  assert.ok(Math.min(...sizes) >= 11, `kleinste Beschriftung ${Math.min(...sizes)} px`);
  // Blutdruck: eine Achse, beide Reihen beschriftet
  const bp = page.locator('[data-key="hs-bp"] svg.pair-chart');
  assert.equal(await bp.count(), 1);
  const bpText = await bp.textContent();
  assert.ok(bpText.includes('sys') && bpText.includes('dia'));
  // Antippen: Wertanzeige mit Datum und Wert, Fadenkreuz sichtbar
  await bp.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300); // Scroll-Ereignis abwarten, es blendet die Anzeige aus
  const box = await bp.boundingBox();
  await page.mouse.click(box.x + box.width - 30, box.y + box.height / 2);
  await page.waitForTimeout(100);
  const tip = await page.textContent('.chart-tip');
  assert.match(tip, /^\d\d\.\d\d\. · \d+\/\d+\smmHg$/);
  assert.equal(await page.evaluate(() => document.querySelectorAll('[data-key="hs-bp"] .xhair.on').length), 1, 'Fadenkreuz');
  // Antippen woanders blendet aus
  await page.mouse.click(5, box.y - 20);
  assert.equal(await page.isVisible('.chart-tip'), false);
  // Zusammenhänge: zwei gestapelte Felder statt zweier Achsen
  const corr = page.locator('[data-key="corr"] svg.stack-chart');
  assert.equal(await corr.count(), 1);
  assert.equal(await page.locator('[data-key="corr"] .ax-a, [data-key="corr"] .ax-b').count(), 0);
  await layoutChecks(page, 'Statistik Gesundheit mit Diagrammen');
}, { width: 320, scheme: 'dark', clock: NOON });

await check('Arztbericht: alle Abschnitte, 14/30/90 Tage, Fußzeile, Druckansicht nur der Bericht (dunkel → hell)', async (page) => {
  await open(page);
  await seedMonth(page);
  await page.evaluate(() => { window.__printed = 0; window.print = () => { window.__printed++; }; });
  await sub(page, 'report');
  let t = (await page.textContent('.report')).replace(/\u00a0/g, ' ');
  for (const h of ['Blutzucker', 'Tagesprofil', 'Unterzuckerungen', 'Labor-HbA1c', 'Gewicht und Taille', 'Blutdruck', 'Medikamente und Supplements', 'Schritte', 'Training je Woche', 'Kohlenhydrate je Tag']) assert.ok(t.includes(h), `Abschnitt ${h}`);
  assert.ok(t.includes('04.11.2026 – 03.12.2026'), 'Vorgabe 30 Tage');
  assert.ok(t.includes('Persönliches Tagebuch, kein Medizinprodukt.'));
  assert.ok(t.includes('7,4 %'));
  assert.ok(/erstellt am 03\.12\.2026/.test(t));
  assert.ok(!/Dosis|empfehl|gefährlich|gesund/i.test(t));
  await layoutChecks(page, 'Arztbericht');
  await page.click('[data-act="report-days"][data-days="14"]');
  await page.waitForTimeout(150);
  assert.ok((await page.textContent('.report')).includes('20.11.2026 – 03.12.2026'));
  await page.click('[data-act="report-days"][data-days="90"]');
  await page.waitForTimeout(150);
  assert.ok((await page.textContent('.report')).includes('05.09.2026 – 03.12.2026'));
  await page.click('[data-act="report-print"]');
  assert.equal(await page.evaluate(() => window.__printed), 1);
  await page.emulateMedia({ media: 'print' });
  const vis = await page.evaluate(() => ({
    tabbar: getComputedStyle(document.querySelector('.tabbar')).display,
    controls: getComputedStyle(document.querySelector('.no-print')).display,
    bg: getComputedStyle(document.querySelector('.report')).backgroundColor,
    text: getComputedStyle(document.querySelector('.report h1')).color
  }));
  assert.equal(vis.tabbar, 'none');
  assert.equal(vis.controls, 'none');
  assert.equal(vis.bg, 'rgb(255, 255, 255)');
  assert.equal(vis.text, 'rgb(28, 28, 30)', 'Druck immer hell');
  // auch aus der Statistik erreichbar
  await page.emulateMedia({ media: 'screen' });
  await tab(page, 'stats');
  await page.click('[data-key="stats-report"] [data-act="go-sub"]');
  await page.waitForTimeout(150);
  assert.ok(await page.locator('.report').count());
}, { width: 320, scheme: 'dark', clock: NOON });

await check('Einführung beim ersten Start, Beispieldaten, Hilfe & Anleitungen, Kurzbefehl-Anleitung (320 pt)', async (page) => {
  await open(page, { intro: true });
  await page.waitForSelector('.sheet.open[data-sheet="intro"]');
  const sheet = page.locator('.sheet.open[data-sheet="intro"]');
  assert.equal((await sheet.locator('.sheet-title').textContent()).trim(), 'Willkommen bei GlukoLog');
  assert.ok((await sheet.textContent()).includes('Persönliches Tagebuch, kein Medizinprodukt.'));
  await layoutChecks(page, 'Einführung Seite 1');
  const titles = [];
  const heights = [Math.round((await sheet.boundingBox()).height)];
  for (let i = 0; i < 4; i++) {
    await sheetBtn(page, 'Weiter').click();
    await page.waitForTimeout(120);
    titles.push((await sheet.locator('.sheet-title').textContent()).trim());
    heights.push(Math.round((await sheet.boundingBox()).height));
    await layoutChecks(page, `Einführung Seite ${i + 2}`);
    if (i === 1) {
      // Einordnung an drei Beispielwerten: Zeichen und Text, gegen die eigenen Zielwerte
      const ex = (await sheet.locator('.intro-examples').textContent()).replace(/\u00a0/g, ' ');
      for (const w of ['▼', 'unter Zielbereich', '●', 'im Zielbereich', '▲', 'über Zielbereich']) assert.ok(ex.includes(w), w);
    }
  }
  assert.deepEqual(titles, ['Wie eine App starten', 'Deine Zielwerte', 'So trägst du ein', 'Sichern, mitnehmen, zeigen']);
  assert.equal(new Set(heights).size, 1, `Blatt springt beim Blättern: ${heights}`);
  // Wischen nach rechts blättert zurück, nach links wieder vor
  const swipe = (dx) => page.evaluate((dx) => {
    const t = document.querySelector('.sheet[data-sheet="intro"] .sheet-body .intro-step');
    const mk = (x) => [new Touch({ identifier: 1, target: t, clientX: x, clientY: 300 })];
    t.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: mk(160), changedTouches: mk(160) }));
    t.dispatchEvent(new TouchEvent('touchend', { bubbles: true, touches: [], changedTouches: mk(160 + dx) }));
  }, dx);
  await swipe(120);
  assert.equal((await sheet.locator('.sheet-title').textContent()).trim(), 'So trägst du ein');
  await swipe(-120);
  assert.equal((await sheet.locator('.sheet-title').textContent()).trim(), 'Sichern, mitnehmen, zeigen');
  const t = (await sheet.textContent()).replace(/\u00a0/g, ' ');
  for (const w of ['Rechner', 'Vorschlag', 'gefährlich', 'gesund']) assert.ok(!t.includes(w), w);
  // Zurück und wieder vor
  await sheetBtn(page, 'Zurück').click();
  assert.equal((await sheet.locator('.sheet-title').textContent()).trim(), 'So trägst du ein');
  await sheetBtn(page, 'Weiter').click();
  // Beispieldaten aus der Einführung
  await sheetBtn(page, 'Beispieldaten ansehen').click();
  await page.waitForFunction(() => !document.querySelector('.sheet[data-sheet="intro"]'));
  assert.ok(await page.locator('[data-key="demo-banner"]').count(), 'Beispieldaten an');
  await page.reload();
  await page.waitForSelector('.page-title');
  await page.waitForTimeout(500);
  assert.equal(await page.locator('.sheet[data-sheet="intro"]').count(), 0, 'nur beim ersten Start');
  assert.equal(await page.locator('[data-key="intro-hint"]').count(), 0, 'kein Hinweis nach der Einführung');
  // Hilfe & Anleitungen
  await sub(page, 'help');
  assert.equal((await page.textContent('.page-title')).trim(), 'Hilfe & Anleitungen');
  await layoutChecks(page, 'Hilfe');
  await page.click('[data-key="help-health"] summary');
  await page.waitForTimeout(150);
  assert.ok(await page.locator('[data-key="help-health"][open]').count(), 'Antwort klappt auf');
  await page.locator('[data-key="help-health"] button', { hasText: 'Kurzbefehl einrichten' }).click();
  await page.waitForSelector('.sheet.open[data-sheet="hi-howto"]');
  const how = (await page.textContent('.sheet.open[data-sheet="hi-howto"]')).replace(/\u00ad/g, '');
  for (const w of ['Health-Samples suchen', 'Wiederholen mit jedem Objekt', 'Zu Variable hinzufügen', 'In Zwischenablage kopieren', 'Ruheherzfrequenz']) assert.ok(how.includes(w), w);
  await layoutChecks(page, 'Kurzbefehl-Anleitung');
  await closeSheets(page);
  // Einführung jederzeit über Mehr
  await tab(page, 'more');
  await page.click('[data-act="intro-open"]');
  await page.waitForSelector('.sheet.open[data-sheet="intro"]');
  await closeSheets(page);
}, { width: 320 });

await check('Bestehende Nutzer: einmaliger Hinweis auf die Einführung, ausblendbar', async (page) => {
  await page.goto(BASE);
  await page.waitForSelector('.page-title');
  // Stand wie vor 0.8.0: Einstellungen und Daten vorhanden, Einführung nie gesehen
  await page.evaluate(async () => {
    const { Storage } = window.__GLUKOLOG__;
    await Storage.put('glucose', { id: 'g1', ts: new Date(2026, 11, 3, 8, 0).getTime(), mgdl: 120, source: 'manual', context: '', note: '' });
    await Storage.setMeta('introDone', null);
  });
  await page.reload();
  await page.waitForSelector('.page-title');
  await page.waitForTimeout(400);
  assert.equal(await page.locator('.sheet[data-sheet="intro"]').count(), 0, 'kein Zwangsdialog');
  assert.ok(await page.locator('[data-key="intro-hint"]').count(), 'Hinweis auf Heute');
  await page.locator('[data-key="intro-hint"] button', { hasText: 'Ausblenden' }).click();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('[data-key="intro-hint"]').count(), 0);
  await page.reload();
  await page.waitForSelector('.page-title');
  assert.equal(await page.locator('[data-key="intro-hint"]').count(), 0, 'bleibt weg');
});

await check('Apple Health: Kurzbefehl-Text aus der Zwischenablage über „+“ holen, Vorschau, übernehmen (320 pt dunkel)', async (page) => {
  await open(page);
  await page.evaluate(() => navigator.clipboard.writeText([
    'Schritte; 3. Dez. 2026 um 00:00; 7.450 Schritte',
    'Ruheherzfrequenz; 02.12.2026, 00:00; 61 Schläge/min',
    'Blutdruck systolisch; 03.12.2026 07:15; 134',
    'Blutdruck diastolisch; 03.12.2026 07:15; 86',
    'quatsch ohne Format'
  ].join('\n')));
  await page.click('#fab');
  await page.waitForTimeout(350);
  await page.locator('.sheet.open .quick-tile', { hasText: 'Health holen' }).click();
  await page.waitForSelector('.sheet.open[data-sheet="hi"] .preview-table');
  const t = await page.textContent('.sheet.open[data-sheet="hi"]');
  assert.ok(t.includes('Nicht gelesen: 1 Zeile'), t);
  assert.ok(t.includes('quatsch ohne Format'), 'Zeile wird gezeigt');
  await layoutChecks(page, 'Health-Vorschau');
  await sheetBtn(page, 'übernehmen').click();
  await page.waitForTimeout(400);
  const got = await page.evaluate(() => {
    const { S } = window.__GLUKOLOG__;
    return { steps: (S.daily.get('2026-12-03') || {}).steps, hr: (S.daily.get('2026-12-02') || {}).restingHr, bp: S.vitals.map((v) => `${v.sys}/${v.dia}`) };
  });
  assert.deepEqual(got, { steps: 7450, hr: 61, bp: ['134/86'] });
  // Leere Zwischenablage: verständlicher Hinweis statt Fehler
  await page.evaluate(() => navigator.clipboard.writeText(''));
  await sub(page, 'health');
  await page.click('[data-key="health-import"] [data-act="hi-clip"]');
  await page.waitForSelector('.sheet.open[data-sheet="hi"] [data-error]:not([hidden])');
  assert.ok((await page.textContent('.sheet.open[data-sheet="hi"] [data-error]')).includes('Zwischenablage ist leer'));
}, { width: 320, scheme: 'dark', permissions: ['clipboard-read', 'clipboard-write'] });

/** Zahlen, Daten und Werte mit Einheit dürfen nie über zwei Zeilen zerfallen (Wörter dürfen an Silben getrennt werden). */
async function brokenNumbers(page, root = '#view') {
  return page.evaluate((root) => {
    const out = [];
    const walker = document.createTreeWalker(document.querySelector(root), NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (n.parentElement.closest('svg, .sr-only, [hidden]')) continue;
      const re = /\d[\d.,:/]*(?:\u00a0(?:%|mg\/dL|mmol\/L|Uhr|kg|mmHg|ml|g))?/g;
      let m;
      while ((m = re.exec(n.nodeValue))) {
        if (m[0].length < 2) continue;
        const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
        const tops = new Set([...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top)));
        if (tops.size > 1) out.push(m[0]);
      }
    }
    return out;
  }, root);
}

await check('Feinschliff: Zahlen bleiben ganz, Blutdruck gegen eigenes Ziel, ruhiger Unterzucker-Hinweis (320 pt)', async (page) => {
  await open(page);
  await seedMonth(page);
  await page.evaluate(async () => {
    const { Storage } = window.__GLUKOLOG__;
    await Storage.put('glucose', { id: 'gt', ts: new Date(2026, 11, 3, 8, 0).getTime(), mgdl: 60, source: 'manual', context: '', note: '' });
  });
  await page.reload();
  await page.waitForSelector('.page-title');
  // Ruhiger Hinweis: Status statt Alarm
  assert.equal(await page.getAttribute('[data-key="hypo-banner"]', 'role'), 'status');
  assert.ok((await page.textContent('#view')).includes('▼'), 'Zeichen ▼ statt Pfeil');
  // Blutdruck-Ziel setzen
  await sub(page, 'settings');
  assert.deepEqual(await brokenNumbers(page), [], 'Einstellungen');
  await page.click('[data-act="open-targets"]');
  await page.fill('#t-sys', '135');
  await page.fill('#t-dia', '85');
  await sheetBtn(page, 'Sichern').click();
  await page.waitForTimeout(400);
  assert.ok((await page.textContent('#view')).includes('Messungen werden dagegen eingeordnet'));
  await sub(page, 'health');
  let t = (await page.textContent('#view')).replace(/\u00a0/g, ' ');
  assert.ok(t.includes('Dein Ziel: unter 135/85 mmHg'), 'Ziel genannt');
  assert.ok(/(nicht )?unter deinem Ziel/.test(t), 'Einordnung mit Text');
  await layoutChecks(page, 'Gesundheit mit Blutdruck-Ziel');
  // Bericht: Ziel, Berechnungen, keine zerrissenen Zahlen
  await sub(page, 'report');
  t = (await page.textContent('.report')).replace(/\u00a0/g, ' ');
  assert.ok(t.includes('Blutdruck-Ziel: unter 135/85 mmHg'));
  assert.ok(t.includes('Berechnungen') && t.includes('3,31 + 0,02392'), 'Formeln im Bericht');
  assert.ok(t.includes('Balken von links'), 'Legende zum Zielbereich-Balken');
  assert.deepEqual(await brokenNumbers(page), [], 'Arztbericht 320 pt');
  await layoutChecks(page, 'Arztbericht 320 pt');
  // Info zu Unterzuckerungen
  await tab(page, 'stats');
  await page.click('[data-key-info="hypo-events"]');
  await page.waitForTimeout(300);
  assert.ok((await page.textContent('.sheet.open')).includes('höchstens 30 Minuten'));
}, { width: 320, clock: NOON });

await check('Offline-Start über den Service Worker', async (page, ctx) => {
  await open(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 10000 }).catch(() => {});
  if (!(await page.evaluate(() => navigator.serviceWorker.controller !== null))) { await page.reload(); await page.waitForSelector('.page-title'); }
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForSelector('.page-title');
  assert.equal(await page.textContent('.page-title'), 'Heute');
  await tab(page, 'more');
  assert.ok((await page.textContent('#view')).includes('Version'));
  await ctx.setOffline(false);
}, { sw: true });

await check('Update von der Vorversion mit Daten: Hinweis, Schnappschuss, Daten bleiben', async (page) => {
  serverState.nextBuild = null;
  await open(page);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 10000 });
  await page.evaluate(async () => {
    await window.__GLUKOLOG__.Storage.putMany('glucose', [{ id: 'keep', ts: 1700000000000, mgdl: 111 }]);
  });
  serverState.nextBuild = `${CUR_BUILD}-test`;
  await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); });
  await page.waitForSelector('[data-act="apply-update"]', { timeout: 15000 });
  await Promise.all([page.waitForEvent('load', { timeout: 15000 }), page.locator('.toast [data-act="apply-update"], [data-act="apply-update"]').first().click()]);
  await page.waitForSelector('.page-title');
  const after = await page.evaluate(async () => {
    const { Storage } = window.__GLUKOLOG__;
    const snap = await Storage.getMeta('preUpdateSnapshot');
    return { n: await Storage.count('glucose'), snap: Boolean(snap && snap.payload && snap.payload.data.glucose.length === 1), build: document.querySelector('meta[name="glukolog-build"]').content };
  });
  serverState.nextBuild = null;
  assert.deepEqual(after, { n: 1, snap: true, build: `${CUR_BUILD}-test` });
}, { sw: true });

await browser.close();
server.close();

let failed = 0;
for (const [ok, name, err] of results) {
  console.log(`${ok ? '✓' : '✗'} ${name}`);
  if (!ok) { failed++; console.log('   ', err && err.message ? err.message.split('\n').slice(0, 12).join('\n    ') : err); }
}
console.log(`\n${results.length - failed}/${results.length} Browser-Tests bestanden`);
process.exit(failed ? 1 : 0);
