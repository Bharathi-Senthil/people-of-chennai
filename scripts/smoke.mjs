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
  await page.waitForFunction(() => document.body.dataset.state === 'play', null, { timeout: 15_000 });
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

  check(errors.length === 0, `no page errors${errors.length ? `:\n    ${errors.join('\n    ')}` : ''}`);
  await browser.close();
} catch (e) {
  check(false, `smoke run threw: ${e.message}`);
} finally {
  stop();
}
console.log(failed ? '\nSMOKE FAILED' : `\nSMOKE PASSED (screenshots in ${out}/)`);
process.exit(failed ? 1 : 0);
