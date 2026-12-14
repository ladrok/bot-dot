// Resize each real capture separately. The README serves one view at a time, including on phones.
// SCHEME=both node docs/screenshots/scene.cjs /tmp/botdot-raw
// node docs/screenshots/frame.cjs /tmp/botdot-raw docs/screenshots
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(require.resolve('playwright', { paths: [__dirname, process.cwd()] }));
const [raw, out] = process.argv.slice(2).map((p) => path.resolve(p));

// A single-theme capture is flat. With both, choose a theme per example.
const both = fs.existsSync(path.join(raw, 'dark'));
const gallery = {
  dark: ['web-board', 'phone-board', 'web-project', 'phone-team', 'phone-project', 'web-page', 'phone-page'],
  light: ['web-chief', 'phone-chief', 'web-home', 'phone-list'],
};

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 2 });
    for (const [scheme, shots] of Object.entries(gallery)) {
      for (const name of shots) {
        const file = name + '.png';
        const png = fs.readFileSync(path.join(raw, both ? scheme : '', file));
        const width = name.startsWith('phone-') ? 390 : 900;
        await page.setContent(`<style>body { margin: 0 } img { display: block; border-radius: 12px }</style>
          <img width="${width}" src="data:image/png;base64,${png.toString('base64')}">`);
        await page.locator('img').screenshot({ path: path.join(out, file), omitBackground: true });
        console.log('wrote', file);
      }
    }
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e); process.exitCode = 1; });
