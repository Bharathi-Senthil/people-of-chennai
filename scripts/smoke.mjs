#!/usr/bin/env node
// End-to-end smoke test: build is served with `vite preview`, then a headless
// Chromium (SwiftShader WebGL) loads the city, enters, walks and meets someone.
// Usage: npm run build && npm run smoke [-- outDir]
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const out = process.argv[2] ?? '.smoke';
mkdirSync(out, { recursive: true });
const PORT = 4179;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn('npx', ['vite', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
const stop = () => server.kill('SIGTERM');
process.on('exit', stop);

const errors = [];
let failed = false;
const check = (ok, msg) => {
  console.log(`${ok ? '✓' : '✗'} ${msg}`);
  if (!ok) failed = true;
};

try {
  for (let i = 0; i < 40; i++) {
    try {
      if ((await fetch(`http://localhost:${PORT}/`)).ok) break;
    } catch {}
    await sleep(250);
  }
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()}`));

  await page.goto(`http://localhost:${PORT}/`);
  const anyway = page.locator('#enter-anyway');
  if (await anyway.isVisible({ timeout: 3000 }).catch(() => false)) {
    console.log('  (software renderer detected: clicking "Enter anyway")');
    await anyway.click();
  }
  await page.locator('#enter').waitFor({ state: 'visible', timeout: 90_000 });
  check(true, 'city loaded, Enter button shown');
  await sleep(1500);
  await page.screenshot({ path: join(out, '01-intro.png') });

  await page.locator('#enter').click();
  await page.waitForFunction(() => document.body.dataset.state === 'play', null, { timeout: 90_000 });
  check(true, 'entered play mode');
  await sleep(800);
  await page.screenshot({ path: join(out, '02-play.png') });

  const district = await page.locator('#district').textContent();
  check(district === 'Mylapore', `spawned in Mylapore (got "${district}")`);

  await page.keyboard.down('KeyW');
  await sleep(1800);
  await page.keyboard.up('KeyW');
  await page.screenshot({ path: join(out, '03-walked.png') });

  await page.locator('#met').click();
  await page.locator('#directory li .go').first().click();
  await page.locator('#card').waitFor({ state: 'visible', timeout: 5000 });
  const name = await page.locator('.card-name').textContent();
  check(!!name, `directory "Go" opens a profile card (${name})`);
  await page.locator('#say-hi').click();
  const met = await page.locator('#met b').textContent();
  check(Number(met) >= 1, `saying vanakkam counts as met (${met})`);
  await sleep(600);
  await page.screenshot({ path: join(out, '04-card.png') });

  await page.keyboard.press('Escape');
  check(await page.locator('#card').isHidden(), 'Escape closes the card');

  await page.close();

  // ---- Phone: thumb-stick walk and run, drag to look, pinch to zoom, tap the prompt.
  const { devices } = require('playwright');
  const phone = await browser.newContext({ ...devices['Pixel 7'] });
  const mob = await phone.newPage();
  mob.on('pageerror', (e) => errors.push(`mobile pageerror: ${e.message}`));
  mob.on('console', (m) => m.type() === 'error' && errors.push(`mobile console: ${m.text()}`));
  await mob.goto(`http://localhost:${PORT}/`);
  const anyway2 = mob.locator('#enter-anyway');
  if (await anyway2.isVisible({ timeout: 3000 }).catch(() => false)) await anyway2.tap();
  await mob.locator('#enter').waitFor({ state: 'visible', timeout: 90_000 });
  await mob.locator('#enter').tap();
  await mob.waitForFunction(() => document.body.dataset.state === 'play', null, { timeout: 90_000 });
  await sleep(600);
  check(await mob.locator('#stick-zone').isVisible(), 'phone: thumb-stick shown');
  const cdp = await phone.newCDPSession(mob);
  const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  const state = () => mob.evaluate(() => window.__poc());
  const vp = mob.viewportSize();
  const sx = 90;
  const sy = vp.height - 90;

  // Gentle push: walk.
  let s0 = await state();
  await touch('touchStart', [[sx, sy]]);
  for (let i = 1; i <= 5; i++) await touch('touchMove', [[sx, sy - i * 6]]);
  await sleep(1200);
  let s1 = await state();
  check(s1.speed > 0.5 && s1.speed < 3, `phone: half-pushed stick walks (${s1.speed.toFixed(2)} m/s)`);
  // To the rim: run.
  for (let i = 1; i <= 6; i++) await touch('touchMove', [[sx, sy - 30 - i * 12]]);
  await sleep(1200);
  s1 = await state();
  check(s1.speed > 4, `phone: stick at the rim runs (${s1.speed.toFixed(2)} m/s)`);
  await mob.screenshot({ path: join(out, '05-phone-run.png') });
  await touch('touchEnd', []);
  // Software rendering runs at a few fps (dt is capped), so give the slow-down real time.
  await mob.waitForFunction(() => window.__poc().speed < 0.6, null, { timeout: 8000 }).catch(() => {});
  let s2 = await state();
  check(s2.speed < 0.6 && Math.hypot(s2.x - s0.x, s2.z - s0.z) > 3, `phone: released stick stops (${s2.speed.toFixed(2)} m/s), moved ${Math.hypot(s2.x - s0.x, s2.z - s0.z).toFixed(1)} m`);

  // One-finger drag on the right half: look around.
  s0 = await state();
  const lx = vp.width * 0.7;
  const ly = vp.height * 0.4;
  await touch('touchStart', [[lx, ly]]);
  for (let i = 1; i <= 6; i++) await touch('touchMove', [[lx - i * 15, ly]]);
  await touch('touchEnd', []);
  await sleep(200);
  s1 = await state();
  check(Math.abs(s1.yaw - s0.yaw) > 0.2, `phone: drag turns the camera (${(s1.yaw - s0.yaw).toFixed(2)} rad)`);

  // Pinch out: zoom in.
  await touch('touchStart', [[lx - 30, ly], [lx + 30, ly]]);
  for (let i = 1; i <= 6; i++) await touch('touchMove', [[lx - 30 - i * 12, ly], [lx + 30 + i * 12, ly]]);
  await touch('touchEnd', []);
  await sleep(200);
  s2 = await state();
  check(s2.distance < s1.distance * 0.8, `phone: pinch zooms (${s1.distance.toFixed(1)} → ${s2.distance.toFixed(1)} m)`);

  // Walk up to someone via the directory, close the card, then tap the prompt to meet again.
  await mob.locator('#met').tap();
  await mob.locator('#directory li .go').nth(1).tap();
  await mob.locator('#card').waitFor({ state: 'visible', timeout: 5000 });
  await mob.locator('#card .close').tap();
  await mob.locator('#prompt').waitFor({ state: 'visible', timeout: 3000 });
  await mob.locator('#prompt').tap();
  check(await mob.locator('#card').isVisible(), 'phone: tapping the prompt opens the card');
  await sleep(400);
  await mob.screenshot({ path: join(out, '06-phone-card.png') });
  await phone.close();

  check(errors.length === 0, `no page errors${errors.length ? `:\n    ${errors.join('\n    ')}` : ''}`);
  await browser.close();
} catch (e) {
  check(false, `smoke run threw: ${e.message}`);
} finally {
  stop();
}
console.log(failed ? '\nSMOKE FAILED' : `\nSMOKE PASSED (screenshots in ${out}/)`);
process.exit(failed ? 1 : 0);
