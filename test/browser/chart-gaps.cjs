// Optional browser check of the charts, on the Board's kit and in an answer view (#2560, #2561, #2572, #2573, #2574):
//   NODE_PATH=<directory containing playwright> node test/browser/chart-gaps.cjs [shots dir]
// A value with a missing value on each side is a round dot in its line's colour, with no area under it; a gap breaks the
// line and its area; an area reaches the lowest value, not zero; a stacked bar's value below zero is under its line at
// zero; a chart of missing values has no plot. Light and dark, read from the pixels.
//   BROWSER=webkit|firefox  another engine than Chromium
const assert = require('node:assert/strict');
const path = require('node:path');
const playwright = require('playwright');
const { startServer } = require('../helpers');

const CHARTS = {
  area: { style: 'area', labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], series: [{ label: 'Up', points: [1, 3, 2, 5, 4] }, { label: 'Down', points: [4, 2, 3, 1, 2] }] },
  one: { labels: ['Mon', 'Tue', 'Wed'], series: [{ points: [10, 20, 15] }] },
  several: { labels: ['Mon', 'Tue', 'Wed'], series: [{ label: 'EU', points: [3, 5, 8] }, { label: 'US', points: [4, 4, 6] }] },
  gap: { style: 'area', labels: ['1', '2', '3', '4', '5'], series: [{ points: [1, 2, null, 2, 1] }] },
  alone: { style: 'area', labels: ['1', '2', '3', '4', '5'], series: [{ points: [0, null, 1.4, null, 2] }] },
  aloneInALine: { labels: ['1', '2', '3', '4', '5'], series: [{ label: 'Up', points: [0, null, 1.4, null, 2] }, { label: 'Down', points: [2, 2, 2, 2, 2] }] },
  negative: { labels: ['1', '2'], series: [{ points: [-10, 10] }] },
  stacked: { style: 'stacked', labels: ['Mon', 'Tue'], series: [{ label: 'In', points: [2, 5] }, { label: 'Out', points: [-3, 1] }] },
  stackedMany: { style: 'stacked', unit: 'k', labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], series: [{ label: 'In', points: [2, 5, 3, 0, -2] }, { label: 'Out', points: [-3, 1, -4, null, -1] }, { label: 'Other', points: [1, 0, -1, 2, -3] }] },
  stackedAllBelow: { style: 'stacked', labels: ['Mon', 'Tue'], series: [{ label: 'In', points: [-1, -2] }, { label: 'Out', points: [-3, -4] }] },
  barsBelow: { style: 'bar', labels: ['Mon', 'Tue'], series: [{ points: [-2, -4] }] },
  // Charts without a plot come last: the others are found by their place among the plots.
  missing: { labels: ['Mon', 'Tue'], series: [{ label: 'EU', points: [null, null] }, { label: 'US', points: [null, null] }] },
};
// Each a reply of its own: a reply draws only so many views.
const REPLIES = Object.entries(CHARTS).map(([name, c]) => `\`\`\`ui\n${JSON.stringify({ alt: name, root: { type: 'chart', title: name, ...c, source: 'Log' } })}\n\`\`\``);

(async () => {
  const shots = process.argv[2] || null;
  const name = process.env.BROWSER || 'chromium';
  const srv = await startServer();
  let browser;
  try {
    await srv.api('/setup', { method: 'PUT', body: { done: true } });
    browser = await playwright[name].launch({ headless: true, ...(name === 'chromium' && process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
    for (const scheme of ['light', 'dark']) {
      const page = await (await browser.newContext({ viewport: { width: 1000, height: 900 }, deviceScaleFactor: 2, colorScheme: scheme, reducedMotion: 'reduce' })).newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.goto(srv.base);
      await page.locator('#contacts [data-contact="chief"]').first().waitFor();
      // The kit's charts on the left, the same as an answer's on the right, over the app and drawn by its own code.
      await page.waitForFunction(() => AnswerViews.ready());
      await page.evaluate(({ charts, replies }) => {
        const host = document.createElement('div');
        host.id = 'charts';
        host.style.cssText = 'position:absolute;inset:0 0 auto 0;z-index:9999;background:var(--bg);padding:16px;display:grid;grid-template-columns:1fr 1fr;gap:16px';
        host.innerHTML = `<div class="kit">${Object.entries(charts).map(([k, c]) => `<div class="pb-card">${kitChart({ text: k, ...c }, 'var(--mention)')}</div>`).join('')}</div><div class="md">${replies.map((r) => md(r)).join('')}</div>`;
        document.body.append(host);
      }, { charts: CHARTS, replies: REPLIES });
      if (shots) await page.locator('#charts').screenshot({ path: path.join(shots, `web-charts-${name}-${scheme}.png`) });
      const names = Object.keys(CHARTS).filter((k) => k !== 'missing');
      for (const where of ['kit', 'md']) {
        const plots = page.locator(`#charts > .${where} .kit-plot`);
        assert.equal(await plots.count(), names.length, where);
        for (const [i, chart] of names.entries()) {
          const svg = plots.nth(i).locator('svg');
          const png = (await svg.screenshot()).toString('base64');
          // Per spot (fractions of the plot, off the gridlines at 0, a half and 1): how far the strongest pixel of the
          // 9 by 9 around it is from the plot's background (between two bars), 0 to 255 (a line or a dot is far, the faint area near).
          const at = (x, y) => svg.evaluate(async (_, { data, fx, fy, bx }) => {
            const img = new Image();
            img.src = `data:image/png;base64,${data}`;
            await img.decode();
            const c = document.createElement('canvas');
            c.width = img.width; c.height = img.height;
            const g = c.getContext('2d');
            g.drawImage(img, 0, 0);
            const bg = g.getImageData(Math.round(img.width * bx), Math.round(img.height * 0.03) + 6, 1, 1).data;
            const px = g.getImageData(Math.round(img.width * fx) - 4, Math.round(img.height * fy) - 4, 9, 9).data;
            let far = 0;
            for (let p = 0; p < px.length; p += 4) far = Math.max(far, ...[0, 1, 2].map((k) => Math.abs(px[p + k] - bg[k])));
            return far;
          }, { data: png, fx: x, fy: y, bx: CHARTS[chart].style === 'stacked' || CHARTS[chart].style === 'bar' ? 0.5 : 0.4 });
          const say = `${scheme}, ${where}, ${chart}`;
          const faint = async (x, y, what) => { const d = await at(x, y); assert.ok(d >= 3 && d < 60, `${say}: ${what} is faint (${d})`); };
          const strong = async (x, y, what) => { const d = await at(x, y); assert.ok(d >= 60, `${say}: ${what} is drawn (${d})`); };
          const empty = async (x, y, what) => { const d = await at(x, y); assert.ok(d < 3, `${say}: ${what} is empty (${d})`); };
          if (chart === 'one') { await faint(0.5, 0.75, 'under the line'); await empty(0.1, 0.3, 'over the line'); }
          if (chart === 'several') await empty(0.5, 0.95, 'under the lines');
          if (chart === 'gap') { await faint(0.2, 0.8, 'the first stretch'); await empty(0.4, 0.8, 'the gap'); await faint(0.8, 0.8, 'the second stretch'); }
          if (chart === 'negative') { await faint(0.25, 0.92, 'under a value below zero'); await empty(0.25, 0.6, 'between it and zero'); }
          if (chart === 'alone') { await strong(0.5, 0.3, 'the value between two gaps'); await empty(0.5, 0.75, 'under it'); }
          if (chart === 'stacked') {
            await empty(0.25, 0.25, 'over the first bar'); await strong(0.25, 0.58, 'its value over zero'); await strong(0.25, 0.9, 'its value below zero');
            await strong(0.75, 0.1, 'the second bar'); await empty(0.75, 0.8, 'under the second bar'); await strong(0.5, 2 / 3, 'the line at zero');
          }
          if (chart === 'stackedAllBelow') { await strong(0.25, 0.1, 'the first bar'); await empty(0.25, 0.8, 'under it'); await strong(0.75, 0.9, 'the second bar'); }
          if (chart === 'barsBelow') { await strong(0.25, 0.25, 'the first bar'); await empty(0.25, 0.75, 'under it'); await strong(0.75, 0.9, 'the second bar'); }
          if (chart === 'aloneInALine') await strong(0.5, 0.3, 'the value between two gaps');
        }
      }
      assert.deepEqual(errors, []);
    }
    console.log(`PASS  charts in ${name}`);
  } finally {
    await browser?.close();
    await srv.stop();
  }
})().catch((e) => { console.error(e); process.exit(1); });
