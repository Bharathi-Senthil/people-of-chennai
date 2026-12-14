#!/usr/bin/env node
// Capture a reference site for reverse-engineering.
// Usage: node .claude/skills/reverse-engineer/scripts/capture.mjs <url> [outDir]
// Writes capture.json + screenshots. Output is for study only: do not commit it.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('playwright not found. In cloud sessions it is preinstalled globally; locally run: npm i -D playwright');
  process.exit(1);
}

const url = process.argv[2];
if (!url) {
  console.error('usage: capture.mjs <url> [outDir]');
  process.exit(1);
}
const host = new URL(url).host.replace(/^www\./, '');
const outDir = process.argv[3] ?? join('docs', 'reference', host, 'raw');
mkdirSync(outDir, { recursive: true });

const GATES = /enter anyway|enter|start|explore|continue|let'?s go|begin/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({
  // SwiftShader lets WebGL render without a GPU.
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

const requests = [];
page.on('request', (r) => requests.push({ url: r.url(), type: r.resourceType(), method: r.method() }));
const consoleMsgs = [];
page.on('console', (m) => consoleMsgs.length < 50 && consoleMsgs.push(`${m.type()}: ${m.text()}`));

const timeline = [];
const snap = async (label) => {
  const text = await page.evaluate(() => document.body?.innerText ?? '').catch(() => '');
  timeline.push({ label, t: Date.now(), text: text.slice(0, 3000) });
};

await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
await sleep(3000);
await snap('landing');
await page.screenshot({ path: join(outDir, '00-landing.png') });

// Click through "enable GPU / enter" style gates, if any.
for (const el of await page.locator('button, a, [role=button]').all()) {
  const label = (await el.innerText().catch(() => '')).trim();
  if (label && label.length < 40 && GATES.test(label) && (await el.isVisible().catch(() => false))) {
    await el.click({ timeout: 2000 }).catch(() => {});
    timeline.push({ label: `clicked: ${label}`, t: Date.now() });
    break;
  }
}

await page.waitForLoadState('networkidle', { timeout: 45_000 }).catch(() => {});
await sleep(12_000);
await snap('loaded');
await page.screenshot({ path: join(outDir, '01-loaded.png') });

// Probe common controls: mouse drag, WASD, wheel.
await page.mouse.move(640, 400);
await page.mouse.down();
await page.mouse.move(800, 380, { steps: 10 });
await page.mouse.up();
await page.keyboard.down('KeyW');
await sleep(1500);
await page.keyboard.up('KeyW');
await page.mouse.wheel(0, 600);
await sleep(1500);
await snap('after-interaction');
await page.screenshot({ path: join(outDir, '02-interact.png') });

const dom = await page.evaluate(() => {
  const metas = [...document.querySelectorAll('meta')]
    .map((m) => [m.getAttribute('name') ?? m.getAttribute('property'), m.getAttribute('content')])
    .filter(([k]) => k);
  const jsonLd = [...document.querySelectorAll('script[type="application/ld+json"]')].map((s) => s.textContent);
  const els = [...document.querySelectorAll('body *')].slice(0, 1500);
  const count = (arr) => Object.entries(arr.reduce((a, v) => ((a[v] = (a[v] ?? 0) + 1), a), {})).sort((a, b) => b[1] - a[1]);
  const styles = els.map((e) => getComputedStyle(e));
  const canvases = [...document.querySelectorAll('canvas')].map((c) => ({ w: c.width, h: c.height }));
  let gl = null;
  try {
    const ctx = document.createElement('canvas').getContext('webgl2');
    const ext = ctx?.getExtension('WEBGL_debug_renderer_info');
    gl = ext ? ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) : ctx ? 'webgl2 (masked)' : 'none';
  } catch {}
  return {
    title: document.title,
    metas,
    jsonLd,
    canvases,
    gl,
    fonts: count(styles.map((s) => s.fontFamily)).slice(0, 8),
    colors: count(styles.map((s) => s.color)).slice(0, 12),
    backgrounds: count(styles.map((s) => s.backgroundColor).filter((c) => c !== 'rgba(0, 0, 0, 0)')).slice(0, 12),
    globals: Object.keys(window).filter((k) => /three|THREE|__NEXT|__NUXT|React|Vue|svelte|gsap|lenis/i.test(k)),
  };
});

const byExt = {};
for (const r of requests) {
  let ext = 'other';
  try {
    const p = new URL(r.url).pathname;
    const m = p.match(/\.([a-z0-9]+)$/i);
    ext = r.url.startsWith('blob:') ? 'blob' : m ? m[1].toLowerCase() : r.type;
  } catch {}
  (byExt[ext] ??= []).push(r.url.split('?')[0]);
}
for (const k of Object.keys(byExt)) byExt[k] = [...new Set(byExt[k])];
const apiHosts = [...new Set(requests.filter((r) => r.type === 'fetch' || r.type === 'xhr').map((r) => new URL(r.url).host))];

writeFileSync(
  join(outDir, 'capture.json'),
  JSON.stringify({ url, capturedAt: new Date().toISOString(), dom, apiHosts, network: byExt, timeline, console: consoleMsgs }, null, 2),
);
await browser.close();

console.log(`Captured ${url} -> ${outDir}`);
console.log(`  title: ${dom.title}`);
console.log(`  canvases: ${JSON.stringify(dom.canvases)}  gl: ${dom.gl}`);
console.log(`  fonts: ${dom.fonts.map((f) => f[0]).join(' | ')}`);
console.log(`  assets: ${Object.entries(byExt).map(([k, v]) => `${k}:${v.length}`).join(' ')}`);
console.log(`  api hosts: ${apiHosts.join(', ') || 'none'}`);
