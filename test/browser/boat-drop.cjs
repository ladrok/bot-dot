// Optional browser check of a file dropped onto a Boat PC's screen (#1747), and of Files on one:
//   NODE_PATH=<directory containing playwright> node test/browser/boat-drop.cjs
// The web page against botdot's real server and a stand-in boat.dev (test/fixtures/fake-boat-http.js), whose stream is a page
// of another site that keeps what is dropped on it, as the real one is. Chromium drags a real file in from outside the
// window: with control it lands in the bot's folder on the machine and a note names it, while only watching nothing is
// sent, and the stream gets neither. Then Files uploads into the same folder, and says when the machine is off.
//   DROP_SHOTS=<folder>  save screenshots of the drag, the note and Files
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');
const { startServer, writeData, waitFor } = require('../helpers');
const { fakeBoatHttp } = require('../fixtures/fake-boat-http');

const SHOTS = process.env.DROP_SHOTS;
const STREAM = 'https://stream.example/desk';

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'botdot-boat-drop-'));
  const boat = await fakeBoatHttp();
  const put = []; // what the machine was given: { name, folder, data }
  // Files' two ways of running a script there: a file put, and a listing of what was put.
  boat.state.desktopUrl = STREAM;
  boat.state.run = (command, { files }) => {
    const tmp = command.match(/\/tmp\/botdot-upload-[0-9a-f]{16}/)?.[0];
    if (tmp && !command.startsWith('rm ')) {
      const script = command.replaceAll("'\\''", "'");
      const name = script.match(/^n='(.*)'$/m)[1];
      put.push({ name, folder: script.match(/realpath -e -- '([^']+)'/)[1], data: String(files.get(tmp)) });
      return { stdout: `ok ${name}\n` };
    }
    if (!command.includes('/tmp/botdot-files-') || command.startsWith('rm ')) return null;
    const list = Buffer.from(`ok ${put.length}\n${put.map((f) => `f/${f.data.length}/1760000000.0/${f.name}\0`).join('')}`);
    return { stdout: `${list.length}\n${list.toString('base64')}` };
  };
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  writeData(path.join(dir, 'data', 'bots.json'), [{ id: 'ann', name: 'Ann', prompt: 'Build things.', allowedTools: ['Read'], computer: 'boat', computerPlace: 'boat', jobs: [] }]);
  const report = path.join(dir, 'Q3 report.txt');
  fs.writeFileSync(report, 'hello');
  let srv; let browser;
  try {
    srv = await startServer({ dir, env: { BOT_DOT_BOAT_URL: boat.url } });
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    assert.equal((await srv.api('/settings/boat-key', { method: 'PUT', body: { key: 'boat_ownkey1234567890' } })).status, 200);
    browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    const errors = [];
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.route('https://stream.example/**', (r) => r.fulfill({ contentType: 'text/html', body: '<body style="margin:0;height:100vh;background:#357">the desktop<script>window.got=[];for(const t of ["dragenter","drop","mousedown"])addEventListener(t,(e)=>{e.preventDefault();got.push(t)});addEventListener("dragover",(e)=>e.preventDefault())</script>' }));
    const page = await context.newPage();
    page.setDefaultTimeout(10_000);
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.text().includes("isn't taken")) errors.push(m.text()); });
    const shot = async (name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); } };
    const cdp = await context.newCDPSession(page);
    // The browser's own drag of a file from outside the window, as it delivers one: from the edge to the middle of the screen.
    const drag = (type, x, y) => cdp.send('Input.dispatchDragEvent', { type, x, y, data: { items: [], files: [report], dragOperationsMask: 1 } });
    const middle = async () => { const b = await page.locator('#screen-frame').boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
    const dragIn = async () => { const [x, y] = await middle(); await drag('dragEnter', 5, y); await drag('dragOver', 5, y); await drag('dragOver', x, y); await drag('dragOver', x + 5, y); };
    const drop = async () => { const [x, y] = await middle(); await drag('drop', x + 5, y); };
    const hint = page.locator('#screen-drop'); const note = page.locator('#screen-drop-note');
    const stream = () => page.frames().find((f) => f.url() === STREAM);

    await page.goto(`${srv.base}/#bot/ann`);
    await page.waitForFunction(() => typeof state === 'object' && state.bots?.length); // eslint-disable-line no-undef
    await page.evaluate(() => openScreen('ann')); // eslint-disable-line no-undef
    await waitFor(() => stream(), { what: "boat.dev's stream", timeout: 20_000 });
    await waitFor(() => page.evaluate(() => performance.getEntriesByType('resource').some((r) => r.name.endsWith('/viewer/drop.js'))), { what: 'the drop module' });
    await page.waitForTimeout(200);

    // Only watching.
    await dragIn();
    await hint.waitFor();
    assert.equal(await hint.innerText(), 'Take control to drop a file onto the screen.');
    await drop();
    await hint.waitFor({ state: 'hidden' }); // the browser refuses the drop itself: the page said it takes none
    assert.ok(!(await stream().evaluate(() => window.got)).includes('drop'), 'nor did the stream get it');
    assert.equal(put.length, 0, 'nothing was sent while only watching');

    // With control.
    await page.locator('#screen-control').click();
    await dragIn();
    assert.equal(await hint.innerText(), "Drop the file to put it in the bot's folder");
    await shot('boat-drag');
    await drop();
    await waitFor(async () => (await note.innerText()) === "Q3 report.txt is in the bot's folder.", { what: 'the note' });
    await shot('boat-done');
    assert.deepEqual(put, [{ name: 'Q3 report.txt', folder: '/home/user/workspace/ann', data: 'hello' }]);
    assert.ok(!(await stream().evaluate(() => window.got)).includes('drop'), 'the stream got no file');
    // The note and the hint leave the mouse to the screen.
    await page.mouse.click(...(await middle()));
    await waitFor(async () => (await stream().evaluate(() => window.got)).includes('mousedown'), { what: 'a click to reach the screen' });
    // A file window right over the stream: this one isn't active, and the drag's first place in it is the stream's.
    await page.evaluate(() => { document.hasFocus = () => false; });
    await page.locator('#screen-shield').waitFor();
    const [x, y] = await middle();
    await drag('dragEnter', x, y);
    await hint.waitFor();
    await drag('dragOver', x, y);
    await drop();
    await waitFor(() => put.length === 2, { what: 'the file dragged from a window over the stream' });
    assert.ok(!(await stream().evaluate(() => window.got)).includes('drop'));
    await page.evaluate(() => { document.hasFocus = () => true; });
    await page.locator('#screen-shield').waitFor({ state: 'hidden' });
    put.pop();
    // The stream goes away while a file is on its way: the note still comes.
    await page.route('**/workspace/upload**', async (r) => { await new Promise((ok) => setTimeout(ok, 1000)); await r.continue(); }, { times: 1 });
    await dragIn();
    await drop();
    await page.locator('#screen-view').evaluate((f) => { f.dataset.was = f.innerHTML; f.innerHTML = ''; });
    await waitFor(async () => (await note.innerText()) === "Q3 report.txt is in the bot's folder.", { what: 'the note after the stream went away' });
    await page.locator('#screen-view').evaluate((f) => { f.innerHTML = f.dataset.was; });
    put.pop();
    // The machine goes off: said, with nothing lost in silence.
    for (const id of boat.machines.keys()) boat.state.halt.add(id);
    await dragIn();
    await drop();
    await waitFor(async () => (await note.innerText()).startsWith("Q3 report.txt didn't go to the bot's folder. The computer is off."), { what: 'the refusal' });
    assert.equal(put.length, 1);
    await page.locator('#modal [data-dismiss]').first().click();

    // Files: the same folder, off until Start, then an upload into it.
    await page.locator('#bot-files').click();
    const fx = page.locator('#files');
    await fx.locator('[data-fx="place"][data-root="computer"]').click();
    await fx.locator('[data-fx="start"]').waitFor();
    await shot('boat-files-off');
    await fx.locator('[data-fx="start"]').click();
    await fx.locator('.fx-row[data-path="Q3 report.txt"]').waitFor();
    assert.equal(await fx.locator('[data-fx="new-project"]').count(), 0, 'no project folder there');
    const more = path.join(dir, 'more.txt');
    fs.writeFileSync(more, 'more');
    await fx.locator('input[type="file"]').first().setInputFiles(more);
    await fx.locator('.fx-row[data-path="more.txt"]').waitFor();
    await shot('boat-files');
    assert.equal(put[1].folder, '/home/user/workspace/ann');

    assert.deepEqual(errors, []);
    console.log("PASS: a real file dragged onto a Boat PC's stream reaches the bot's folder with control and nothing while watching; the stream never gets it and keeps its mouse; a machine that is off is said; Files starts it, lists it and uploads into it; no browser errors.");
  } finally {
    await browser?.close();
    await srv?.stop();
    boat.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
