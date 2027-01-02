// The Play listing and its App content answers (docs/google-play, ADR 173): within Play's limits, and in step with
// what the Play build asks for.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '../docs/google-play');
const png = require('../docs/google-play/png.cjs');
const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');
/** The text of the code block under a heading. */
const block = (md, heading) => {
  const m = md.match(new RegExp(`^## ${heading}[^\\n]*\\n+\`\`\`\\n([\\s\\S]*?)\\n\`\`\``, 'm'));
  assert.ok(m, `no block under "${heading}"`);
  return m[1];
};

// Each language's listing is listing-<code>.md and its captions captions/<code>.json (ADR 280): a language brings its own.
const REGISTRY = require('../lib/i18n/languages.json').languages.map((l) => l.code);
const LISTINGS = fs.readdirSync(DIR).filter((f) => /^listing-.+\.md$/.test(f)).sort();
const captions = require('../docs/google-play/captions.cjs');

test('every listing and every captions file is of a language botdot has, English and Polish among them, and each language with one has the other', () => {
  const listed = LISTINGS.map((f) => f.slice('listing-'.length, -3));
  const captioned = captions.all().map((c) => c.lang);
  for (const l of [...listed, ...captioned]) assert.ok(REGISTRY.includes(l), `${l}: no language of lib/i18n/languages.json`);
  for (const l of ['en', 'pl']) assert.ok(listed.includes(l) && captioned.includes(l), l);
  assert.deepEqual([...captioned].sort(), [...listed].sort(), 'a language with a listing has its captions, and one with captions its listing');
});

test('every language\'s captions name each raw screenshot once, in a line that fits, and the feature graphic\'s line', () => {
  const raw = fs.readdirSync(path.join(DIR, 'screenshots', 'raw')).filter((f) => f.endsWith('.png')).sort();
  for (const { lang, feature, screenshots } of captions.all()) {
    assert.ok(typeof feature === 'string' && feature.trim() && [...feature].length <= 60, `${lang}: feature, 1 to 60 characters`);
    assert.deepEqual(Object.keys(screenshots).sort(), raw, `${lang}: a caption for each picture of screenshots/raw/`);
    for (const [f, text] of Object.entries(screenshots)) assert.ok(typeof text === 'string' && text.trim() && [...text].length <= 48, `${lang} ${f}: a caption of 1 to 48 characters`);
  }
});

for (const file of LISTINGS) {
  test(`${file} keeps to Play's lengths`, () => {
    const md = read(file);
    for (const [heading, max] of [['App name', 30], ['Short description', 80], ['Full description', 4000]]) {
      const text = block(md, heading);
      // What the phone reaches besides the owner's server: voice, a Boat PC's screen and a bot's interactive page (ADR 328, 363).
      if (heading === 'Full description') assert.match(text.split('\n').at(-1), /ElevenLabs.*Boat PC/s, `${file} says what else connects directly`);
      assert.ok(text.trim().length > 0, `${file} ${heading} is empty`);
      assert.ok([...text].length <= max, `${file} ${heading}: ${[...text].length} > ${max}`);
      // The heading says the block's length, so whoever pastes it sees the count without counting.
      const said = md.match(new RegExp(`^## ${heading} \\(${max}\\): (\\d+)$`, 'm'));
      assert.ok(said, `${file} ${heading}: the heading should read "## ${heading} (${max}): <length>"`);
      assert.equal(Number(said[1]), [...text].length, `${file} ${heading}: the heading's count is out of date`);
    }
  });
}

test('the icon and the feature graphics are the sizes and kinds Play takes', () => {
  const icon = png.info(fs.readFileSync(path.join(DIR, 'graphics', 'icon-512.png')));
  assert.deepEqual([icon.width, icon.height, icon.bitDepth, icon.colorType], [512, 512, 8, 6], 'the icon: 512 x 512, 32-bit PNG');
  // English's and Polish's are kept here; another language's come from the Play screenshots workflow when it has none.
  const kept = captions.all().map((c) => captions.featureFile(c.lang)).filter((f) => ['en', 'pl'].some((l) => f === captions.featureFile(l)) || fs.existsSync(path.join(DIR, 'graphics', f)));
  assert.ok(kept.length >= 2);
  for (const f of kept) {
    const i = png.info(fs.readFileSync(path.join(DIR, 'graphics', f)));
    assert.deepEqual([i.width, i.height, i.alpha], [1024, 500, false], `${f}: 1024 x 500, no alpha`);
  }
});

test('the phone screenshots are what Play takes: 2 to 8 a language, 9:16, 320 to 3840 pixels a side, no alpha', () => {
  // English's and Polish's captioned pictures are kept here; another language's folder, when it has one, is whole.
  const langs = captions.all().map((c) => c.lang).filter((l) => ['en', 'pl'].includes(l) || fs.existsSync(path.join(DIR, 'screenshots', l)));
  const dirs = ['raw', ...langs];
  const sets = dirs.map((d) => fs.readdirSync(path.join(DIR, 'screenshots', d)).filter((f) => f.endsWith('.png')).sort());
  assert.ok(sets[0].length >= 4 && sets[0].length <= 8, `${sets[0].length} screenshots`);
  dirs.slice(1).forEach((d, i) => assert.deepEqual(sets[i + 1], sets[0], `${d}/ has one captioned picture for each in raw/`));
  for (const f of fs.readdirSync(path.join(DIR, 'screenshots'), { withFileTypes: true })) {
    if (f.isDirectory()) assert.ok(dirs.includes(f.name), `screenshots/${f.name}/ is no language with captions`);
  }
  for (const d of dirs) {
    for (const f of sets[0]) {
      const i = png.info(fs.readFileSync(path.join(DIR, 'screenshots', d, f)));
      assert.equal(i.width * 16, i.height * 9, `${d}/${f}: ${i.width} x ${i.height} is not 9:16`);
      assert.ok(Math.min(i.width, i.height) >= 320 && Math.max(i.width, i.height) <= 3840, `${d}/${f}: a side out of 320 to 3840`);
      assert.equal(i.alpha, false, `${d}/${f} has an alpha channel`);
    }
  }
});

test('every answer view of the screenshots\' scene is read by the app\'s validator whole: nothing cut, nothing unknown, every figure with its source', () => {
  const { VIEWS } = require('../docs/google-play/screenshots/views.cjs');
  const view = require('../public/answer-view').of(require('../lib/ui-catalog.json'));
  assert.ok(Object.keys(VIEWS).length >= 5);
  for (const [name, v] of Object.entries(VIEWS)) {
    const r = view.validate(JSON.stringify(v));
    assert.equal(r.ok, true, name);
    assert.deepEqual(r.problems, [], `${name}: what the validator cut or left out`);
    const drawn = JSON.stringify(r.root);
    assert.ok(!/"unknown"/.test(drawn), `${name}: an unknown component`);
    assert.ok(!/noSource/.test(drawn), `${name}: a figure with no source`);
  }
});

test('the privacy policy names every permission the Play build asks for', () => {
  const manifest = fs.readFileSync(path.join(__dirname, '../android/app/src/main/AndroidManifest.xml'), 'utf8');
  const removed = fs.readFileSync(path.join(__dirname, '../android/app/src/play/AndroidManifest.xml'), 'utf8');
  const gone = [...removed.matchAll(/android:name="android\.permission\.(\w+)" tools:node="remove"/g)].map((m) => m[1]);
  assert.deepEqual(gone.sort(), ['REQUEST_IGNORE_BATTERY_OPTIMIZATIONS', 'REQUEST_INSTALL_PACKAGES']);
  const asked = [...manifest.matchAll(/<uses-permission android:name="android\.permission\.(\w+)"/g)].map((m) => m[1]).filter((p) => !gone.includes(p));
  const words = { INTERNET: /Internet/, ACCESS_NETWORK_STATE: /network state/, POST_NOTIFICATIONS: /Notifications/, FOREGROUND_SERVICE: /Foreground service/, FOREGROUND_SERVICE_SPECIAL_USE: /Foreground service/, RECEIVE_BOOT_COMPLETED: /start at boot/, RECORD_AUDIO: /Microphone/ };
  const policy = read('privacy.md');
  for (const p of asked) {
    assert.ok(words[p], `${p} is new: say why in privacy.md and console-answers.md, then add it here`);
    assert.match(policy, words[p], p);
  }
});

test('the policy, the deletion page and the answers name what connects elsewhere and what a deletion leaves', () => {
  const policy = read('privacy.md'), deletion = read('delete-account.md'), answers = read('console-answers.md');
  const apple = fs.readFileSync(path.join(__dirname, '../docs/app-store/connect-answers.md'), 'utf8');
  for (const text of [policy, answers, apple]) for (const words of [/ElevenLabs/, /Boat PC/, /interactive page/i, /Feedback to the developers/]) assert.match(text, words);
  // Both forms declare boat.dev, interactive pages and Feedback to the developers (the owner, 2 January 2027).
  assert.match(answers, /\| App activity → Other user-generated content [^\n]*Feedback[^\n]*\| Yes \| Yes \(boat\.dev; the websites an interactive page sends to\) \| No \| App functionality, Analytics \|/);
  assert.match(answers, /\| Personal info → User IDs [^\n]*\| Yes \| No \| No \| App functionality, Account management \|/);
  assert.match(policy, /logins you save in Passwords \(a username or email address/);
  // Of the audio types only what is said in a voice conversation goes to ElevenLabs.
  assert.match(answers, /\| Audio files → Voice or sound recordings [^\n]*\| Yes \| Yes \(ElevenLabs[^\n]*\| Yes \| App functionality \|/);
  assert.match(answers, /\| Audio files → Other audio files [^\n]*\| Yes \| No \| Yes \| App functionality \|/);
  assert.match(answers, /\| App activity → Other actions [^\n]*\| Yes \| Yes \(boat\.dev; the websites an interactive page sends to\) \| Yes \| App functionality \|/);
  assert.match(answers, /\| Photos and videos → Photos [^\n]*Feedback[^\n]*\| Yes \| No \| Yes \| App functionality, Analytics \|/);
  // The iPhone app and the App Store link to this policy too; its notifications go through the project's relay (ADR 150).
  assert.match(policy, /Notifications on an iPhone\.[^\n]*relay/);
  for (const text of [policy, deletion]) for (const words of [/[Oo]ff-site backup/, /14 days/, /Boat PCs/, /within 7 days/]) assert.match(text, words);
  // iOS keeps an app's Keychain when the app is removed (ios/BotDot/KeychainSessions.swift).
  for (const text of [policy, deletion]) assert.match(text, /Before you remove the app from an iPhone, sign out of each server/);
  for (const dir of ['google-play', 'app-store']) assert.match(fs.readFileSync(path.join(__dirname, '../docs', dir, 'listing-en.md'), 'utf8'), /interactive pages your bots make connect straight to other services/);
});

test('the policy says that each server has its own sign-out, what an iPhone backup holds, and that the relays see the server\'s IP address', () => {
  const policy = read('privacy.md');
  const apple = fs.readFileSync(path.join(__dirname, '../docs/app-store/connect-answers.md'), 'utf8');
  const lineOf = (text, start) => text.split('\n').find((l) => l.startsWith(start)) || '';
  // One session per address (Session.kt, KeychainSessions.swift): a sign-out ends only the one of the server shown.
  assert.match(policy, /The session of each server you signed in to[^\n]*Signing out removes the session of the server you are on, not those of other servers/);
  // Settings, the widget's state and the Keychain's ThisDeviceOnly items (AppModel.swift, WidgetShelf.swift, KeychainSessions.swift, PushKey.swift).
  const backup = lineOf(policy, 'A backup of your iPhone');
  for (const words of [/iCloud[^\n]*can include the app's settings, such as the server's address/, /If you use the Home-screen widget, it can also include what the widget shows[^\n]*sent on its own/, /The session and the notification key can be in the backup only in a form that no other iPhone can use/, /on a new iPhone you sign in again/, /cached pictures and files are left out/]) assert.match(backup, words);
  assert.match(policy, /^Android's backup of the app is off\.$/m);
  assert.match(policy, /Before you uninstall a server, sign out of it in the iPhone app too/);
  assert.match(read('delete-account.md'), /Before you uninstall it, sign out of it in the iPhone app[^\n]*install\.sh --uninstall/);
  const RELAY = /relay[^\n]* can also see the IP address/;
  // A server calls both relays itself (lib/apns.js, lib/front-door/feedback-relay.js).
  for (const start of ['- **Notifications on an iPhone.**', '- **Feedback, only if you send it.**']) assert.match(lineOf(policy, start), RELAY, start);
  assert.equal(lineOf(apple, 'Not collected:').match(/elay can also see the IP address/g)?.length, 2, 'the push relay and the Feedback relay');
  assert.match(lineOf(read('console-answers.md'), '**Feedback to the developers**'), RELAY);
});

test('the policy and the Play answers name the provider of every engine, who gets what Jev is asked, and Composio', () => {
  // Who each engine of lib/engines.js sends to on its own account. A new engine needs its company in both texts.
  const PROVIDERS = { claude: 'Anthropic', codex: 'OpenAI', vibe: 'Mistral', agy: 'Google' };
  const { ENGINES } = require('../lib/engines');
  assert.deepEqual(Object.keys(ENGINES).sort(), Object.keys(PROVIDERS).sort());
  const line = (file, start) => read(file).split('\n').find((l) => l.includes(start)) || '';
  const models = line('privacy.md', "**The providers of your bots' AI models.**");
  const answers = line('console-answers.md', "the providers of the account's AI models (");
  const listed = answers.match(/the account's AI models \(([^)]*)\)/)?.[1] || ''; // Google is also named as the store
  for (const company of Object.values(PROVIDERS)) for (const text of [models, listed]) assert.ok(text.includes(company), company);
  // Jev, the admin's choice for short decisions (ADR 082): TypeSafe's model on OpenRouter.
  const policy = read('privacy.md');
  // Who sees a saved login's username: lib/vault.js (forBot), and the Chief's list_vault (lib/mcp-server.js).
  assert.match(models, /username or email address of a login you save in Passwords: a bot sees it for the logins it may use, and the Chief of Staff for every saved login/);
  assert.match(models, /Background work, such as who answers in a group, a group's notes and the weekly review of a bot's or the Chief of Staff's memory, can go to the provider of another model/);
  // All that lib/group-router.js, follow-up.js, attention.js and wake-gate.js ask Jev about, and when.
  const jev = policy.match(/^- \*\*For short decisions, OpenRouter and TypeSafe, only if Jev is on for your server\.\*\* Jev is [^\n]*The server's admin or operator turns it on\. Your server then sends them short texts, never the files themselves:\n((?:  - [^\n]*\n)+)/m)?.[1].trim().split('\n') || [];
  assert.equal(jev.length, 3);
  assert.match(jev[0], /a group that names no bot, or to a bot or the Chief of Staff already at work/);
  for (const noticed of [/new mail/, /meeting/, /overdue/, /Slack or Teams/, /GitHub or GitLab/, /card that waits/, /job that failed or runs late/]) assert.match(jev[1], noticed);
  assert.match(jev[2], /where the admin also turned on "Wake bots only when needed", a note one bot leaves another, or a call/);
  assert.match(answers, /Jev on, short texts to OpenRouter and TypeSafe/);
  assert.match(policy, /\*\*Composio, only if you connect an app through it\.\*\*[^\n]*what that action needs[^\n]*by itself[^\n]*random id[^\n]*server's address[^\n]*every other account/);
  assert.match(answers, /connects an app through Composio/);
  // The owner's decision of 2 January 2027: not declared as shared, on both of Google's exceptions, once Android shows the notice.
  const all = read('console-answers.md');
  for (const words of [/\*\*Not declared as shared \(the owner's decision, 2 January 2027\)/, /\*\*An action the user starts and expects/, /\*\*A prominent in-app disclosure and consent\*\*/,
    /do not submit the form with this left out until the Android version that shows the AI notice is live, and no version without it is still distributed on the production, open or closed testing tracks/, /the AI notice, which names the AI providers, OpenRouter, TypeSafe and Composio\./, /timed reads through Composio, and an action [^\n]*rest on the notice, which says that Composio gets them/]) assert.match(all, words);
});

test('Data safety says where the username of a saved login goes, and promises no more about its password than is true', () => {
  const answers = read('console-answers.md');
  // The owner's decision of 2 January 2027: shared, in the row, in its explanation and where the page says what is not.
  assert.match(answers, /\| Personal info → Email address [^\n|]*"Username or email"[^\n|]*\| Yes \| Yes \(the providers of the account's AI models\) \| Yes \| App functionality \|/);
  assert.match(answers, /not as shared, with one exception: the username of a saved login/);
  assert.match(answers, /None of this is declared as shared, except the username of a saved login/);
  assert.match(answers, /\*\*Not declared as shared [^\n]*The one exception is the username of a saved login, declared as shared/);
  const where = answers.slice(answers.indexOf('\n**Email address** is there'), answers.indexOf('\n**Analytics** is there'));
  for (const words of [/It is \*\*Shared: Yes\*\*, with the providers of the account's AI models, for App functionality/, /The reason for Yes is the Chief of Staff's list[^\n]*the notice does not name saved logins/, /Bitwarden/, /additional sites/, /script job, a Board tile, a project's card/, /boat\.dev/, /another server/, /AI model provider[^\n]*Chief of Staff/, /off-site backup[^\n]*, encrypted before it leaves/, /not a guarantee/]) assert.match(where, words);
  assert.doesNotMatch(where, /Shared: No/);
});

test('Play Console names the site\'s privacy and deletion pages, the ones the App Store names', () => {
  const answers = read('console-answers.md');
  assert.match(answers, /`https:\/\/botdot\.app\/privacy`/);
  assert.match(answers, /deletion URL: `https:\/\/botdot\.app\/account-deletion`/);
  assert.doesNotMatch(answers, /github\.com\/(?:Kordal|ladrok)\/bot-dot\/blob/);
  const store = fs.readFileSync(path.join(__dirname, '../docs/app-store/connect-answers.md'), 'utf8');
  assert.match(store, /https:\/\/botdot\.app\/privacy\b/);
});

test('png.cjs saves a picture with or without alpha and keeps its pixels', () => {
  const rgba = Buffer.from([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 10, 20, 30, 255]);
  for (const alpha of [true, false]) {
    const file = png.encode({ width: 2, height: 2, rgba }, alpha);
    const i = png.info(file);
    assert.deepEqual([i.width, i.height, i.colorType, i.alpha], [2, 2, alpha ? 6 : 2, alpha]);
    assert.deepEqual(png.decode(file).rgba, rgba);
  }
  const seeThrough = Buffer.from(rgba); seeThrough[3] = 0;
  assert.throws(() => png.encode({ width: 2, height: 2, rgba: seeThrough }, false), /not opaque/);
  // A real picture, as Chromium filters its lines: decoded, saved again and decoded, the same pixels.
  const icon = fs.readFileSync(path.join(DIR, 'graphics', 'icon-512.png'));
  assert.deepEqual(png.decode(png.encode(png.decode(icon), false)).rgba, png.decode(icon).rgba);
});

test('png.cjs check names what Play would refuse, by the kind of picture', () => {
  const at = (width, height, colorType, alpha = colorType === 6) => ({ width, height, bitDepth: 8, colorType, alpha });
  assert.deepEqual(png.problems('graphics/icon-512.png', at(512, 512, 6)), []);
  assert.match(png.problems('graphics/icon-512.png', at(512, 512, 2)).join(), /32-bit/);
  assert.deepEqual(png.problems('graphics/feature-1024x500.png', at(1024, 500, 2)), []);
  assert.match(png.problems('graphics/feature-1024x500-pl.png', at(1024, 500, 6)).join(), /no alpha/);
  assert.deepEqual(png.problems('screenshots/en/1-home.png', at(1080, 1920, 2)), []);
  assert.match(png.problems('screenshots/en/1-home.png', at(1080, 2400, 2)).join(), /9:16/);
  assert.match(png.problems('screenshots/en/1-home.png', at(2250, 4000, 2)).join(), /320 to 3840/);
  assert.match(png.problems('screenshots/raw/1-home.png', at(1080, 1920, 6)).join(), /no alpha/);
});

test('the foreground service video is made by a workflow Play Console\'s answers and the README name', () => {
  const root = path.join(__dirname, '..');
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/play-video.yml'), 'utf8');
  const record = fs.readFileSync(path.join(DIR, 'video/record.cjs'), 'utf8');
  assert.match(workflow, /name: play-fgs-video/);
  assert.match(workflow, /scene\.cjs "\$RUNNER_TEMP\/scene" video/); // the scene's scripted reply
  assert.match(workflow, /video\/record\.cjs/);
  assert.match(record, /fgs-video\.mp4/);
  assert.match(fs.readFileSync(path.join(DIR, 'screenshots/scene.cjs'), 'utf8'), /process\.argv\[3\] === 'video'/);
  assert.match(read('console-answers.md'), /Play video.*README\.md#making-the-foreground-service-video/);
  assert.match(read('README.md'), /### Making the foreground service video/);
  // Play takes a video of at most 60 seconds from YouTube.
  assert.match(record, /seconds > 60/);
  assert.match(read('README.md'), /YouTube as \*\*Unlisted\*\*/);
});
