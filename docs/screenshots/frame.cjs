// Frame the unmodified web captures from scene.cjs for GitHub at twice the README width.
// node docs/screenshots/frame.cjs <raw dir> docs/screenshots
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(require.resolve('playwright', { paths: [process.cwd(), __dirname] }));
const [raw, out] = process.argv.slice(2).map((p) => path.resolve(p));

(async () => {
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 }, deviceScaleFactor: 2 });
    const frame = async (name, ...screens) => {
      const images = screens.map((screen) => {
        const png = fs.readFileSync(path.join(raw, screen + '.png'));
        return `<img src="data:image/png;base64,${png.toString('base64')}">`;
      });
      await page.setContent(`<style>
        body { margin: 0 }
        main { display: flex; gap: 12px }
        img { display: block; min-width: 0; flex: 1; border-radius: 12px }
      </style><main>${images.join('')}</main>`);
      await page.locator('main').screenshot({ path: path.join(out, name + '.png'), omitBackground: true });
      console.log('wrote', name + '.png');
    };
    await frame('hero', 'web-home');
    await frame('phones', 'phone-list', 'phone-board', 'phone-project', 'phone-chat');
    for (const screen of ['web-project', 'web-board', 'web-chief', 'web-needs-you', 'web-page', 'web-icon']) {
      await frame(screen, screen);
    }
  } finally {
    await browser.close();
  }
})();
