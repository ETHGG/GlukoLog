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
      body = Buffer.from(body.toString('utf8').replace(/0\.1\.0/g, serverState.nextBuild));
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
  const { width = 390, scheme = 'light', sw = false, ...rest } = ctxOptions;
  const ctx = await browser.newContext({
    viewport: { width, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true,
    locale: 'de-DE', timezoneId: 'Europe/Berlin', colorScheme: scheme, serviceWorkers: sw ? 'allow' : 'block', acceptDownloads: true, ...rest
  });
  await ctx.route(/openfoodfacts\.org/, (r) => r.fulfill({ status: 404, body: '{}' }));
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
  serverState.nextBuild = '0.1.0-test';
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
  assert.deepEqual(after, { n: 1, snap: true, build: '0.1.0-test' });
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
