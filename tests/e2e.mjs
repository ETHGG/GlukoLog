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

const browser = await chromium.launch({ ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}), args: ['--no-sandbox'] });
const results = [];

async function check(name, fn, ctxOptions = {}) {
  if (process.env.E2E_ONLY && !name.includes(process.env.E2E_ONLY)) return;
  const { width = 390, scheme = 'light', sw = false, clock = null, ...rest } = ctxOptions;
  const ctx = await browser.newContext({
    viewport: { width, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
    locale: 'de-DE', timezoneId: 'Europe/Berlin', colorScheme: scheme, serviceWorkers: sw ? 'allow' : 'block', acceptDownloads: true, ...rest
  });
  await ctx.route(/openfoodfacts\.org/, (r) => r.fulfill({ status: 404, body: '{}' }));
  if (clock) await ctx.clock.install({ time: new Date(clock) });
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

const open = async (page) => {
  await page.goto(BASE);
  await page.waitForSelector('.page-title');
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
    return { overflow, small, clipped, vw };
  });
  assert.equal(r.overflow, false, `${label}: seitlicher Überlauf bei ${r.vw} pt`);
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
      for (const s of ['settings', 'data']) { await sub(page, s); await layoutChecks(page, s); }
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
  assert.ok(t.includes('3.000 ml · 8.000'), 'Tausenderpunkt richtig gelesen');
  assert.ok(t.includes('70–160'));
  assert.ok(t.includes('selbst genannt, mit deinem Arzt abstimmen'), 'geänderte Vorgabe gilt als selbst festgelegt');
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


/* ---------- Etappe 2: Heute & Blutzucker (feste Uhrzeit 03.12.2026 14:00) ---------- */
const NOON = '2026-12-03T14:00:00+01:00';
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
  await page.reload();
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
      // Ausschalten entfernt nur Beispielwerte
      await page.evaluate(() => window.__GLUKOLOG__.Storage.put('glucose', { id: 'mine', ts: Date.now() - 3600000, mgdl: 123, source: 'manual' }));
      await sub(page, 'settings');
      await page.click('[data-act="toggle-demo"]');
      await page.waitForTimeout(600);
      assert.deepEqual(await page.evaluate(async () => (await window.__GLUKOLOG__.Storage.getAll('glucose')).map((r) => r.id)), ['mine']);
    }, { width, scheme, clock: NOON });
  }
}

/* ---------- Offline & Update ---------- */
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
