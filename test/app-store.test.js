// The App Store listing and its App Store Connect answers (docs/app-store, #1374): within Apple's limits, free of what
// review rejects in metadata, and in step with the data types the app's privacy manifests declare.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DIR = path.join(__dirname, '../docs/app-store');
const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8');
/** The text of the code block under a heading. */
const block = (md, heading) => {
  const m = md.match(new RegExp(`^## ${heading}[^\\n]*\\n+\`\`\`\\n([\\s\\S]*?)\\n\`\`\``, 'm'));
  assert.ok(m, `no block under "${heading}"`);
  return m[1];
};

const LIMITS = [['App name', 30], ['Subtitle', 30], ['Promotional text', 170], ['Description', 4000], ['Keywords', 100]];

// One listing for each language the app speaks: English, and each folder of lib/i18n (pl included).
const LANGUAGES = fs.readdirSync(path.join(__dirname, '../lib/i18n'), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

test('every language the app speaks has an App Store listing', () => {
  assert.ok(LANGUAGES.includes('pl') && LANGUAGES.length > 2, 'lib/i18n lists the languages beside English');
  for (const code of ['en', ...LANGUAGES]) assert.ok(fs.existsSync(path.join(DIR, `listing-${code}.md`)), `no listing-${code}.md`);
});

for (const file of fs.readdirSync(DIR).filter((f) => /^listing-.+\.md$/.test(f))) {
  test(`${file} keeps to the App Store's lengths and says nothing review rejects`, () => {
    const md = read(file);
    for (const [heading, max] of LIMITS) {
      const text = block(md, heading);
      assert.ok(text.trim().length > 0, `${file} ${heading} is empty`);
      assert.ok([...text].length <= max, `${file} ${heading}: ${[...text].length} > ${max}`);
    }
    // 3.1.1 and 2.3.10: no price, purchase or other platform; 2.3.7: no other company's trademark as a keyword.
    const all = LIMITS.map(([h]) => block(md, h)).join('\n');
    assert.doesNotMatch(all, /€|\$|\bprice|\bcena|\bpreis|\bprix|\bprecio|\bpreço|\bprezzo|\bprijs|\bharga|\bfiyat|цена|価格|가격|价格|\bsubscribe now|google play|android/i);
    assert.doesNotMatch(block(md, 'Keywords'), /claude|anthropic|openai|chatgpt|apple|iphone/i);
    assert.doesNotMatch(block(md, 'Keywords'), /, /, 'keywords are separated by commas alone');
    // Voice goes to ElevenLabs (VoiceConversation, ios/BotDot/VoiceAudio.swift): the privacy paragraph says so (#2455).
    assert.match(block(md, 'Description'), /ElevenLabs/, `${file} says where voice goes`);
    // A Boat PC's screen (ios/BotDot/BoatView.swift) and a bot's interactive page (ADR 363) connect directly too: one sentence names both.
    assert.match(block(md, 'Description').split('\n').find((l) => l.includes('ElevenLabs')), /Boat PC/, `${file} says what else connects directly`);
    for (const heading of ['Support URL', 'Marketing URL']) assert.match(block(md, heading), /^https:\/\/\S+$/);
  });
}

test('App Privacy names every data type the privacy manifests declare, and no tracking', () => {
  const answers = read('connect-answers.md');
  for (const target of ['BotDot', 'BotDotShare']) {
    const manifest = fs.readFileSync(path.join(__dirname, '../ios', target, 'PrivacyInfo.xcprivacy'), 'utf8');
    const types = [...manifest.matchAll(/<string>(NSPrivacyCollectedDataType(?!Purpose)\w+)<\/string>/g)].map((m) => m[1]);
    assert.ok(types.length > 0, target);
    for (const type of types) assert.match(answers, new RegExp('`' + type + '`'), `${target}: ${type} is not in connect-answers.md`);
    assert.match(manifest, /<key>NSPrivacyTracking<\/key>\s*<false\/>/, `${target} tracks nobody`);
  }
  assert.match(answers, /Used for tracking\? \*\*No\*\*/);
  assert.match(answers, /^`https:\/\/botdot\.app\/privacy`$/m);
});

/** A type's entry in a privacy manifest: linked to the user, no tracking, for App Functionality alone. */
const declared = (type) => new RegExp(`<string>NSPrivacyCollectedDataType${type}</string>\\s*<key>NSPrivacyCollectedDataTypeLinked</key>\\s*<true/>\\s*<key>NSPrivacyCollectedDataTypeTracking</key>\\s*<false/>\\s*<key>NSPrivacyCollectedDataTypePurposes</key>\\s*<array><string>NSPrivacyCollectedDataTypePurposeAppFunctionality</string></array>`);

test('the voice conversation\'s audio is declared, and the answers and the AI notice name where it goes (#2455)', () => {
  const manifest = fs.readFileSync(path.join(__dirname, '../ios/BotDot/PrivacyInfo.xcprivacy'), 'utf8');
  assert.match(manifest, declared('AudioData'));
  assert.match(read('connect-answers.md'), /\| User Content → Audio Data [^\n]*ElevenLabs[^\n]*\| `NSPrivacyCollectedDataTypeAudioData` \| Yes \| No \| App Functionality \|/);
  const notice = fs.readFileSync(path.join(__dirname, '../android/shared/src/commonMain/kotlin/dev/botdot/app/data/AiNotice.kt'), 'utf8');
  assert.match(notice, /tr\("[^"]*Background work, [^"]* can go to the provider of another model of your account\./, 'a bot on another provider still has its memory reviewed by the account\'s (lib/bots.js, reviewLlm)');
  assert.match(notice, /tr\("[^"]*In a voice conversation, what you say and the replies also go to ElevenLabs\."\)/, 'the 5.1.2(i) notice names ElevenLabs');
});

test('the AI notice names the provider of every engine, in every language, and so does the App Review row (5.1.2(i))', () => {
  // Who each engine of lib/engines.js sends to on its own account. A new engine needs its company here, in the notice
  // (and a higher AiNotice.VERSION, so that everyone is asked again) and in the row.
  const PROVIDERS = { claude: 'Anthropic', codex: 'OpenAI', vibe: 'Mistral', agy: 'Google' };
  const JEV = ['OpenRouter', 'TypeSafe']; // the admin's choice for short decisions (ADR 082, lib/group-router.js)
  const { ENGINES } = require('../lib/engines');
  assert.deepEqual(Object.keys(ENGINES).sort(), Object.keys(PROVIDERS).sort());
  const source = fs.readFileSync(path.join(__dirname, '../android/shared/src/commonMain/kotlin/dev/botdot/app/data/AiNotice.kt'), 'utf8');
  const text = source.match(/val text: String get\(\) =\s*tr\("([^"]+)"\)/)[1];
  const texts = Object.fromEntries(LANGUAGES.map((code) => [code, JSON.parse(fs.readFileSync(path.join(__dirname, '../lib/i18n', code, 'android.json'), 'utf8'))[text]]));
  const row = read('README.md').split('\n').find((l) => l.startsWith('| 5.1.2(i) '));
  for (const [where, said] of Object.entries({ en: text, ...texts, 'the App Review row': row })) {
    for (const company of [...Object.values(PROVIDERS), ...JEV, 'Composio', 'ElevenLabs']) assert.ok(said?.includes(company), `${where}: ${company}`);
  }
});

test('App Privacy declares a Boat PC\'s screen, interactive pages and Feedback to the developers', () => {
  const answers = read('connect-answers.md');
  assert.match(answers, /\| User Content → Other User Content [^\n]*Boat PC[^\n]*interactive page[^\n]*\| Yes \| No \| App Functionality \|/);
  assert.match(answers, /\| User Content → Customer Support [^\n]*Feedback[^\n]*\| Yes \| No \| App Functionality \|/);
  assert.match(answers, /\| User Content → Photos or Videos [^\n]*Feedback[^\n]*\| Yes \| No \| App Functionality \|/);
  assert.match(fs.readFileSync(path.join(__dirname, '../ios/BotDot/PrivacyInfo.xcprivacy'), 'utf8'), declared('CustomerSupport'));
});

test('App Privacy declares the email address a saved login can hold', () => {
  const types = fs.readFileSync(path.join(__dirname, '../android/shared/src/commonMain/kotlin/dev/botdot/app/data/VaultTypes.kt'), 'utf8');
  assert.match(types, /Type\(LOGIN, tr\("Login"\), tr\("Username or email"\)/, 'the field that asks for it');
  // The labels from before the server kept types, in a login request's card and in the editor.
  assert.match(types, /fun requestFields\([^\n]*\n\s*if \(!shows\(features\)\) return Fields\(tr\("Username or email"\)/, 'the card, with an older server');
  assert.match(types, /fun editorFields\([^\n]*\n\s*if \(!shows\(features\)\) return Fields\(tr\("Username, email or token ID"\)/, 'the editor, with an older server');
  const answers = read('connect-answers.md');
  assert.doesNotMatch(answers, /Not collected: contact info/);
  assert.match(answers, /\| Contact Info → Email Address [^\n]*"Username or email"[^\n]*\| `NSPrivacyCollectedDataTypeEmailAddress` \| Yes \| No \| App Functionality \|/);
  assert.match(fs.readFileSync(path.join(__dirname, '../ios/BotDot/PrivacyInfo.xcprivacy'), 'utf8'), declared('EmailAddress'));
});

test('the app links the same privacy policy App Store Connect names, on the address screen and in Settings (5.1.1(i))', () => {
  const url = read('connect-answers.md').match(/## Privacy Policy URL\n+`([^`]+)`/)[1];
  const ios = (f) => fs.readFileSync(path.join(__dirname, '../ios/BotDot', f), 'utf8');
  assert.ok(ios('Screens.swift').includes(`static let privacyPolicy = URL(string: "${url}")!`), 'Legal.privacyPolicy');
  const address = ios('Screens.swift').match(/struct AddressView: View \{[\s\S]*?\n\}\n/)[0];
  assert.match(address, /Link\(tr\("Privacy policy"\), destination: Legal\.privacyPolicy\)/, 'the address screen');
  assert.match(ios('SettingsView.swift'), /Link\(tr\("Privacy policy"\), destination: Legal\.privacyPolicy\)/, 'Settings');
});

test('the App Store screenshots are the sizes App Store Connect takes, without alpha (docs/app-store/screenshots)', () => {
  const { info } = require('../docs/google-play/png.cjs');
  const subjects = ['home', 'chief', 'needs-you', 'server', 'spending', 'group', 'project', 'board'];
  // The iPad's Home shows Needs you's cards beside its list, so it has no picture of its own there.
  for (const [device, width, height, shown] of [['iphone', 1320, 2868, subjects], ['ipad', 2064, 2752, subjects.filter((s) => s !== 'needs-you')]]) {
    const dir = path.join(DIR, 'screenshots', device);
    assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort(), shown.map((s, i) => `${i + 1}-${s}.png`).sort(), device);
    for (const f of fs.readdirSync(dir)) {
      const i = info(fs.readFileSync(path.join(dir, f)));
      assert.deepEqual([i.width, i.height, i.alpha], [width, height, false], `${device}/${f}`);
    }
  }
});

test('the iPad group screenshot shows the conversation beside the list, not an empty Board', () => {
  const { decode } = require('../docs/google-play/png.cjs');
  const { width, height, rgba } = decode(fs.readFileSync(path.join(DIR, 'screenshots/ipad/5-group.png')));
  // Only the chat pane, clear of the list, header and message field. The quotes table has white text.
  let ink = 0;
  for (let y = Math.floor(height / 4); y < height * 0.9; y++) {
    for (let x = Math.floor(width / 2); x < width; x++) {
      const i = (y * width + x) * 4;
      if (rgba[i] > 200 && rgba[i + 1] > 200 && rgba[i + 2] > 200) ink++;
    }
  }
  assert.ok(ink > 1000, 'the group reply must be visible in the iPad chat pane');
});
