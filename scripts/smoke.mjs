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

const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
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
  const launch = () => chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });

  // Desktop, phone and the tour of places don't depend on each other: run them side by side.
  const tour = async () => {
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1100, height: 700 } });
  page.on('pageerror', (e) => errors.push(`tour pageerror: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && errors.push(`tour console: ${m.text()}`));
  await page.goto(`http://localhost:${PORT}/`);
  const anyway = page.locator('#enter-anyway');
  if (await anyway.isVisible({ timeout: 3000 }).catch(() => false)) await anyway.click();
  await page.locator('#enter').waitFor({ state: 'visible', timeout: 120_000 });
  await page.locator('#enter').click();
  await page.waitForFunction(() => document.body.dataset.state === 'play', null, { timeout: 90_000 });
  await page.locator('#help-ok').click().catch(() => {});
  const poc = () => page.evaluate(() => window.__poc());

  // Ekkatuthangal: real shops with their shutters up by day and down at night, temples and churches on their plots.
  await page.keyboard.press('KeyM');
  await page.locator('#map-tabs [data-tab=it]').click();
  await page.locator('#map-places button', { hasText: 'Ekkatuthangal' }).click();
  await page.locator('#map-pop [data-do=go]').click();
  await page.waitForFunction(() => !window.__poc().travelling && window.__poc().area === 'Ekkatuthangal', null, { timeout: 60_000 }).catch(() => {});
  await page.waitForFunction(() => window.__poc().open > 1 && window.__poc().worship > 1, null, { timeout: 30_000 }).catch(() => {});
  check((await poc()).open > 1, `Ekkatuthangal: shops are open (${(await poc()).open})`);
  check((await poc()).worship > 1, `and places of worship stand near by (${(await poc()).worship})`);
  await page.screenshot({ path: join(out, '03-ekkatuthangal.png') });

  const go = async (tab, name, area) => {
    await page.keyboard.press('KeyM');
    await page.locator(`#map-tabs [data-tab=${tab}]`).click();
    await page.locator('#map-places button', { hasText: name }).first().click();
    await page.locator('#map-pop [data-do=go]').click();
    await page.waitForFunction((a) => !window.__poc().travelling && window.__poc().area === a, area, { timeout: 60_000 }).catch(() => {});
  };

  // The airport: a hall with people and loudspeakers, aeroplanes, a flight round the city.
  await go('it', 'Chennai Airport', 'Meenambakkam');
  await page.waitForFunction(() => window.__poc().said.length > 5, null, { timeout: 40_000 }).catch(() => {});
  check((await poc()).said.length > 5, `airport: an announcement is made ("${(await poc()).said.slice(0, 60)}")`);
  check((await page.locator('#caption p').innerText()).length > 5, 'and its words are shown');
  await page.screenshot({ path: join(out, '08-airport.png') });
  await page.evaluate(() => window.__poc('gate'));
  await page.locator('#ride', { hasText: 'Fly over Chennai' }).waitFor({ state: 'visible', timeout: 20_000 });
  await page.keyboard.press('KeyF');
  check((await poc()).aboard === 'plane', 'F boards a flight');
  // Software rendering makes minutes of a second: skip the run along the runway.
  await page.evaluate(() => window.__poc('climb'));
  await page.waitForFunction(() => window.__poc().y > 25, null, { timeout: 90_000 }).catch(() => {});
  check((await poc()).y > 25, `it takes off (${(await poc()).y.toFixed(0)} m up)`);
  await page.screenshot({ path: join(out, '08-flight.png') });
  await page.evaluate(() => window.__poc('land'));
  await page.waitForFunction(() => !window.__poc().aboard, null, { timeout: 60_000 }).catch(() => {});
  check(!(await poc()).aboard, 'and one is back in the terminal afterwards');

  // Suburban railway.
  await go('rail', 'Guindy', 'Guindy Estate');
  await page.evaluate(() => window.__poc('halt'));
  await page.locator('#ride', { hasText: 'Board the train' }).waitFor({ state: 'visible', timeout: 20_000 });
  await page.screenshot({ path: join(out, '08-suburban.png') });
  await page.keyboard.press('KeyF');
  check((await poc()).aboard === 'train', 'a suburban train can be boarded from its platform');
  await page.keyboard.press('KeyF');
  await page.waitForFunction(() => !window.__poc().aboard, null, { timeout: 90_000 }).catch(() => {});

  // Greeting: whoever is near answers.
  await page.evaluate(() => window.__poc('person'));
  await sleep(600);
  await page.keyboard.press('KeyG');
  await page.waitForFunction(() => window.__poc().greeted > 0, null, { timeout: 20_000 }).catch(() => {});
  check((await poc()).greeted > 0, `people answer a greeting (${(await poc()).greeted})`);
  await page.screenshot({ path: join(out, '08-greeting.png') });

  // A bus with its number on it.
  const { buses } = await poc();
  check(buses.some((b) => /\d/.test(b)), `buses carry real numbers (${buses.join(', ')})`);
  await browser.close();
  };

  // Desktop and phone.
  const desktop = async () => {
  const browser = await launch();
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

  // First visit shows the controls once.
  check(await page.locator('#help').isVisible(), 'controls shown on the first visit');
  await page.locator('#help-ok').click();

  const district = await page.locator('#district').textContent();
  check(district === 'Mylapore', `spawned in Mylapore (got "${district}")`);

  // Change clothes and back again.
  await page.locator('#style-btn').click();
  await page.locator('#style button[data-id=sunset]').click();
  await page.waitForFunction(() => window.__poc().outfit === 'sunset', null, { timeout: 30_000 });
  check(true, 'the style panel changes the outfit');
  await page.locator('#style .close').click();

  // Ride the scooty that waits next to you: go, lean into a turn, look over the bars, get off.
  const poc = () => page.evaluate(() => window.__poc());
  await page.keyboard.press('KeyF');
  check((await poc()).driving === 'scooty', `F gets on the scooty (${(await poc()).driving})`);
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => window.__poc().speed > 2.5, null, { timeout: 60_000 });
  await page.keyboard.down('KeyD');
  await page.waitForFunction(() => Math.abs(window.__poc().lean) > 0.03, null, { timeout: 30_000 });
  await page.keyboard.up('KeyD');
  await page.keyboard.up('KeyW');
  check(true, 'scooty picks up speed and leans into a turn');
  await page.screenshot({ path: join(out, '03-ride.png') });
  await page.keyboard.press('KeyV');
  check((await poc()).firstPerson, 'V switches to the view over the bars');
  await sleep(600);
  await page.screenshot({ path: join(out, '03-ride-bars.png') });
  await page.keyboard.press('KeyF');
  check(!(await poc()).driving, 'F gets off again');

  // The keyboard panel shows what the keys do.
  check(/Walk/.test(await page.locator('#keys').innerText()), 'keyboard panel shown on a computer');

  // Up for a look at the city, and back.
  await page.keyboard.press('KeyC');
  await page.waitForFunction(() => window.__poc().sky, null, { timeout: 5000 });
  await sleep(2500);
  await page.screenshot({ path: join(out, '03-sky.png') });
  await page.keyboard.press('KeyC');
  check(!(await poc()).sky, 'C goes up to the sky view and back');

  // Night, rain and back, from the time and weather panel.
  await page.keyboard.press('KeyT');
  check(await page.locator('#day').isVisible(), 'T opens time and weather');
  const noon = (await poc()).lamps;
  await page.click('#day [data-hour="20.5"]');
  await page.click('#day [data-sky="rain"]');
  await page.waitForFunction(() => window.__poc().lamps > 0.9 && window.__poc().weather === 'rain', null, { timeout: 15_000 });
  await sleep(4000);
  await page.screenshot({ path: join(out, '03-night-rain.png') });
  check(noon < 0.1, 'lamps are off by day and on at night');
  await page.click('#day [data-hour="12"]');
  await page.click('#day [data-sky="clear"]');
  await page.waitForFunction(() => window.__poc().lamps < 0.1 && window.__poc().weather === 'clear', null, { timeout: 40_000 });
  await page.keyboard.press('KeyT');
  check(await page.locator('#day').isHidden(), 'and T closes it');

  // People stand about; the garage brings another vehicle round.
  check((await poc()).hanging > 0, `people are hanging out nearby (${(await poc()).hanging})`);
  await page.click('#style-btn');
  await page.click('#garage [data-kind="bike"]');
  check((await poc()).mine === 'bike', 'the garage swaps the scooty for a motorbike');
  await page.click('#garage [data-kind="scooty"]');
  await page.click('#style .close');

  // Stand beside whatever is nearest on the road, take it, drive it, and get out.
  await page.evaluate(() => window.__poc('beside'));
  await page.keyboard.press('KeyF');
  const kind = (await poc()).driving;
  check(!!kind, `F takes a vehicle from the traffic (${kind})`);
  await page.keyboard.down('KeyW');
  await page.waitForFunction(() => window.__poc().speed > 3, null, { timeout: 60_000 }).catch(() => {});
  await page.keyboard.up('KeyW');
  check((await poc()).speed > 1.5, `it drives (${(await poc()).speed.toFixed(1)} m/s)`);
  await page.screenshot({ path: join(out, '03-drive.png') });
  await page.keyboard.press('KeyF');
  check(!(await poc()).driving, 'F gets out');

  // Map: opens, a tap sets a route, closes.
  await page.keyboard.press('KeyM');
  await page.locator('#map').waitFor({ state: 'visible', timeout: 5000 });
  await page.mouse.click(760, 560);
  await page.locator('#map-route').waitFor({ state: 'visible', timeout: 10_000 });
  await page.screenshot({ path: join(out, '03-map.png') });
  await page.keyboard.press('KeyM');
  await page.locator('#guide').waitFor({ state: 'visible', timeout: 10_000 });
  check(true, 'map opens, sets a route and shows the distance');

  // Fast travel: Marina Beach is a real 2.8 km away.
  await page.keyboard.press('KeyM');
  await page.locator('#map-places button', { hasText: 'Marina Beach' }).click();
  await page.locator('#map-pop [data-do=go]').click();
  await page.waitForFunction(() => !window.__poc().travelling && window.__poc().area === 'Marina Beach', null, { timeout: 60_000 }).catch(() => {});
  check((await poc()).area === 'Marina Beach', `fast travel reaches Marina Beach (${(await poc()).area})`);
  await sleep(500);
  await page.screenshot({ path: join(out, '03-marina.png') });

  // And to the IT corridor, 15 km down the road.
  await page.keyboard.press('KeyM');
  await page.locator('#map-tabs [data-tab=it]').click();
  await page.locator('#map-places button', { hasText: 'Sholinganallur' }).click();
  await page.locator('#map-pop [data-do=go]').click();
  await page.waitForFunction(() => !window.__poc().travelling && window.__poc().area === 'Sholinganallur', null, { timeout: 60_000 }).catch(() => {});
  check((await poc()).area === 'Sholinganallur', `fast travel reaches Sholinganallur (${(await poc()).area})`);
  await sleep(500);
  await page.screenshot({ path: join(out, '03-sholinganallur.png') });

  // Board a train that stands at a platform, look round, get off.
  await page.keyboard.press('KeyM');
  await page.locator('#map-tabs [data-tab=metro]').click();
  await page.locator('#map-places button', { hasText: 'Ashok Nagar' }).click();
  await page.locator('#map-pop [data-do=go]').click();
  await page.waitForFunction(() => !window.__poc().travelling && window.__poc().area === 'Ashok Nagar', null, { timeout: 60_000 });
  await page.screenshot({ path: join(out, '03-metro.png') });
  await page.evaluate(() => window.__poc('platform'));
  await page.locator('#ride', { hasText: 'Board the train' }).waitFor({ state: 'visible', timeout: 20_000 });
  check((await poc()).y > 8, `standing on a metro platform (${(await poc()).y.toFixed(1)} m up)`);
  await page.keyboard.press('KeyF');
  check((await poc()).aboard === 'train', 'F boards the train');
  await sleep(800);
  await page.screenshot({ path: join(out, '03-train.png') });
  await page.keyboard.press('KeyF');
  await page.waitForFunction(() => !window.__poc().aboard, null, { timeout: 60_000 });
  check((await poc()).y > 8, 'and gets off onto the platform');
  await page.evaluate(() => window.__poc('stop'));
  await page.waitForFunction(() => window.__poc().y < 1, null, { timeout: 20_000 });

  const w0 = await poc();
  await page.keyboard.down('KeyW');
  await page.waitForFunction(([x, z]) => Math.hypot(window.__poc().x - x, window.__poc().z - z) > 0.8, [w0.x, w0.z], { timeout: 60_000 });
  await page.keyboard.up('KeyW');
  check(true, 'W walks');
  await page.screenshot({ path: join(out, '03-walked.png') });

  await page.locator('#met').click();
  await page.locator('#directory li .go').first().click();
  await page.locator('#card').waitFor({ state: 'visible', timeout: 60_000 });
  const name = await page.locator('.card-name').textContent();
  check(!!name, `directory "Go" opens a profile card (${name})`);
  await page.locator('#say-hi').click();
  const met = await page.locator('#met b').textContent();
  check(Number(met) >= 1, `saying vanakkam counts as met (${met})`);
  await sleep(600);
  await page.screenshot({ path: join(out, '04-card.png') });

  await page.keyboard.press('Escape');
  check(await page.locator('#card').isHidden(), 'Escape closes the card');

  await browser.close();
  };

  // ---- Phone: thumb-stick walk and run, drag to look, pinch to zoom, tap the prompt.
  const mobile = async () => {
  const browser = await launch();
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
  await mob.locator('#help-ok').tap();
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
  await mob.waitForFunction(() => window.__poc().speed > 0.7, null, { timeout: 30_000 }).catch(() => {});
  let s1 = await state();
  check(s1.speed > 0.5 && s1.speed < 1.7, `phone: half-pushed stick walks (${s1.speed.toFixed(2)} m/s)`);
  // To the rim: run.
  for (let i = 1; i <= 6; i++) await touch('touchMove', [[sx, sy - 30 - i * 12]]);
  await mob.waitForFunction(() => window.__poc().speed > 3.2, null, { timeout: 30_000 }).catch(() => {});
  s1 = await state();
  check(s1.speed > 3.2, `phone: stick at the rim runs (${s1.speed.toFixed(2)} m/s)`);
  await mob.screenshot({ path: join(out, '05-phone-run.png') });
  await touch('touchEnd', []);
  // Nothing at the top may cover anything else, on any phone, with the longest names.
  const clashes = [];
  for (const [width, height] of [[320, 640], [360, 740], [390, 844], [430, 932], [740, 360], [932, 430]]) {
    await mob.setViewportSize({ width, height });
    clashes.push(...(await mob.evaluate((w) => {
      const $ = (q) => document.querySelector(q);
      const kept = [$('#met b').textContent, $('#district').textContent, $('#street').textContent, $('#guide').hidden, $('#guide span').textContent, $('#next').hidden, $('#next').textContent];
      $('#met b').textContent = '12';
      $('#district').textContent = 'Ekkatuthangal';
      $('#street').textContent = 'Netaji Subhash Chandra Bose Road';
      $('#guide').hidden = false;
      $('#guide span').textContent = 'Chennai Central, 5.4 km';
      const found = [];
      for (const next of [false, true]) {
        $('#next').hidden = !next;
        $('#next').textContent = 'Next: Ekkattuthangal';
        const boxes = [...document.querySelectorAll('#top .icon, #where, #met, #minimap, #guide, #next')].filter((e) => e.checkVisibility()).map((e) => [e.id, e.getBoundingClientRect()]);
        boxes.forEach(([a, r], i) => {
          if (r.left < 0 || r.right > innerWidth) found.push(`${w}: ${a} off screen`);
          for (const [b, q] of boxes.slice(i + 1)) if (Math.min(r.right, q.right) - Math.max(r.left, q.left) > 1 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 1) found.push(`${w}: ${a} and ${b}`);
        });
      }
      [$('#met b').textContent, $('#district').textContent, $('#street').textContent, $('#guide').hidden, $('#guide span').textContent, $('#next').hidden, $('#next').textContent] = kept;
      return found;
    }, width)));
  }
  await mob.setViewportSize(vp);
  check(!clashes.length, `phone: nothing overlaps at the top${clashes.length ? ` (${[...new Set(clashes)].join('; ')})` : ''}`);
  // Software rendering runs at a few fps (dt is capped), so give the slow-down real time.
  await mob.waitForFunction(() => window.__poc().speed < 0.6, null, { timeout: 30_000 }).catch(() => {});
  let s2 = await state();
  check(s2.speed < 0.6 && Math.hypot(s2.x - s0.x, s2.z - s0.z) > 1.5, `phone: released stick stops (${s2.speed.toFixed(2)} m/s), moved ${Math.hypot(s2.x - s0.x, s2.z - s0.z).toFixed(1)} m`);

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

  await mob.locator('#style-btn').tap();
  check(await mob.locator('#style').isVisible(), 'phone: style panel opens');
  await sleep(1500);
  await mob.screenshot({ path: join(out, '05-phone-style.png') });
  await mob.locator('#style .close').tap();

  await mob.locator('#day-btn').tap();
  await mob.locator('#day [data-hour="17.6"]').tap();
  check(/5:36 pm/.test(await mob.locator('#day output').innerText()), 'phone: time and weather panel sets the hour');
  await sleep(1500);
  await mob.screenshot({ path: join(out, '05-phone-sunset.png') });
  await mob.locator('#day .close').tap();

  // Walk up to someone via the directory, close the card, then tap the prompt to meet again.
  await mob.locator('#met').tap();
  await mob.locator('#directory li .go').nth(1).tap();
  await mob.locator('#card').waitFor({ state: 'visible', timeout: 60_000 });
  await mob.locator('#card .close').tap();
  await mob.locator('#prompt').waitFor({ state: 'visible', timeout: 3000 });
  await mob.locator('#prompt').tap();
  check(await mob.locator('#card').isVisible(), 'phone: tapping the prompt opens the card');
  await sleep(400);
  await mob.screenshot({ path: join(out, '06-phone-card.png') });
  await browser.close();
  };

  await Promise.all([desktop(), mobile(), tour()]);

  check(errors.length === 0, `no page errors${errors.length ? `:\n    ${errors.join('\n    ')}` : ''}`);
} catch (e) {
  check(false, `smoke run threw: ${e.message}`);
} finally {
  stop();
}
console.log(failed ? '\nSMOKE FAILED' : `\nSMOKE PASSED (screenshots in ${out}/)`);
process.exit(failed ? 1 : 0);
