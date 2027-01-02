// The browser checks and the screenshot scenes open the page as a browser whose owner accepted the AI notice
// (public/ai-notice.js), so that it is not over what they look at; test/browser/ai-notice.cjs looks at the notice itself
// (NOTICE=ask). startServer (test/helpers.js) calls this: every script starts there, with Playwright already loaded.
const path = require('path');
const { KEY, VERSION } = require('../../public/ai-notice.js');

function acceptNotice() {
  if (process.env.NOTICE === 'ask') return;
  const loaded = Object.keys(require.cache).find((f) => /[\\/]playwright(-core)?[\\/]index\.js$/.test(path.normalize(f)));
  const playwright = loaded && require.cache[loaded].exports;
  for (const name of ['chromium', 'webkit', 'firefox']) {
    const engine = playwright?.[name];
    if (!engine || engine.noticed) continue;
    engine.noticed = true;
    const ready = (context) => context.addInitScript(([k, v]) => { try { localStorage.setItem(k, v); } catch { /* a page without storage */ } }, [KEY, String(VERSION)]).then(() => context);
    const launch = engine.launch.bind(engine);
    engine.launch = async (...args) => {
      const browser = await launch(...args);
      const newContext = browser.newContext.bind(browser);
      browser.newContext = async (...a) => ready(await newContext(...a));
      return browser;
    };
  }
}

module.exports = { acceptNotice };
