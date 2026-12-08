#!/usr/bin/env node
// The owner's view, seen in a real browser (#2115, trial only): botdot's own viewer on a screen of the owner's machine,
// through ssh, driven as test/browser/ drives the page: Playwright's Chromium.
//
//   NODE_PATH=<folder holding playwright> [CHROME_PATH=<a chromium>] node viewer-browser.cjs <user@host> <out folder> [bot, trial-a]
//
// It starts viewer.cjs's server in this process, opens the page watching, clicks (nothing may reach the screen), opens it with
// control, moves and clicks (the pointer, read on the machine with xdotool, must be where the click was), clicks the address bar
// of the screen's Camoufox and types (what the screen then shows is read from the machine's own screenshot), and keeps a
// screenshot of each. trial.sh must have run: its screens and its Camoufox are what is looked at.
'use strict';
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { create } = require('./viewer.cjs');

const [target, out, bot = 'trial-a'] = process.argv.slice(2);
if (!target || !out) { console.error('usage: node viewer-browser.cjs <user@host> <out folder> [trial-a|trial-b]'); process.exit(2); }
const seat = { 'trial-a': 1, 'trial-b': 2 }[bot];
const display = 10 + seat;
const ssh = (cmd) => execFileSync('ssh', ['-o', 'ControlMaster=auto', '-o', 'ControlPath=/tmp/botdot-trial-%C', '-o', 'ControlPersist=900', '-o', 'LogLevel=ERROR', target, cmd]);
const pointer = () => ssh(`sudo -n -u box env DISPLAY=:${display} xdotool getmouselocation`).toString().trim().split(' ').slice(0, 2).join(' ');
const state = (page) => page.evaluate(() => document.getElementById('status').dataset.state);
const ok = (name, good, said) => { console.log(`${good ? 'PASS' : 'FAIL'}  ${name}${said ? `: ${said}` : ''}`); if (!good) process.exitCode = 1; };

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const v = create({ target, bot, seat });
  const port = await v.listen(0);
  const base = `http://127.0.0.1:${port}/computer/${bot}/`;
  const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
  const errors = [];
  const open = async (url, wanted) => {
    const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url);
    await page.waitForFunction((w) => document.getElementById('status')?.dataset.state === w, wanted, { timeout: 30000 });
    await page.waitForTimeout(2500); // the first frames
    const canvas = page.locator('canvas');
    return { page, box: await canvas.boundingBox(), size: await canvas.evaluate((c) => [c.width, c.height]) };
  };
  // 1. watching: the picture is there, and a click does not reach the screen
  let { page, box, size } = await open(base, 'watching');
  ok('the page says Viewing and draws the screen', await page.locator('#status').textContent() === 'Viewing' && size[0] === 1280 && size[1] === 800, `${size.join('x')}`);
  const before = pointer();
  await page.mouse.click(box.x + box.width * 0.2, box.y + box.height * 0.2);
  await page.waitForTimeout(800);
  ok('a click while only viewing does not reach the screen', pointer() === before, `pointer ${before}`);
  await page.screenshot({ path: path.join(out, `viewer-${bot}-watching.png`) });
  await page.close();
  // 2. control: the click lands where it was aimed
  ({ page, box } = await open(`${base}?view_only=0`, 'control'));
  const k = box.width / 1280;
  await page.mouse.move(box.x + 560 * k, box.y + 360 * k);
  await page.mouse.move(box.x + 640 * k, box.y + 400 * k, { steps: 5 });
  await page.mouse.click(box.x + 640 * k, box.y + 400 * k);
  await page.waitForTimeout(1200);
  const at = pointer();
  ok('with control, a click lands on the screen where it was aimed (640,400)', /^x:(639|640) y:(399|400)$/.test(at), `the machine says ${at}`);
  await page.screenshot({ path: path.join(out, `viewer-${bot}-control.png`) });
  // 3. keys: the screen's Camoufox is sent to the page's second page, then the owner types the first page's address into its
  // address bar and presses Enter in the viewer; the bridge (browser_snapshot) must then read the first page.
  const site = `http://127.0.0.1:${18000 + display}`;
  const snapshot = () => ssh(`python3 /opt/botdot/probe.py snapshot ${display}`).toString();
  ssh(`python3 /opt/botdot/probe.py bridge ${display} '${JSON.stringify({ op: 'goto', url: `${site}/next.html` })}'`);
  ok('before the keys, Camoufox shows the second page', snapshot().includes(`second page of ${bot}`));
  await page.mouse.click(box.x + 600 * k, box.y + 88 * k);
  await page.waitForTimeout(500);
  await page.keyboard.type(`${site.replace('http://', '')}/`, { delay: 40 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(out, `viewer-${bot}-typed.png`) });
  fs.writeFileSync(path.join(out, `machine-${bot}-after-keys.png`), ssh(`python3 /opt/botdot/probe.py shot ${display}`));
  await page.keyboard.press('Enter');
  await page.waitForTimeout(3000);
  ok('keys typed in the page reach the screen: Camoufox followed the address typed', snapshot().includes(`botdot trial ${bot}`), 'browser_snapshot reads the first page');
  await page.screenshot({ path: path.join(out, `viewer-${bot}-after-enter.png`) });
  ok('the page raised no error', errors.length === 0, errors.join('; '));
  await browser.close();
  v.server.close();
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e.stack); process.exit(1); });
